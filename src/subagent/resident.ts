import type { Usage } from "@earendil-works/pi-ai";
import { exitText, type ChildExit, type ChildHandle, type RpcRecord } from "./rpc.ts";
import { PROGRESS_KEEP, progressLine, roleLabel } from "./format.ts";
import { type ModelUsage, type SessionUsage, sessionUsage } from "./cost.ts";
import {
  agentId,
  type Deliver,
  MAX_RESIDENTS,
  type MessageDetails,
  recordedRole,
  type ResidentStartRecord,
  SEND_TO_LEADER,
  type SubtreeReport,
  subtreeReportOf,
  type ThinkingLevel,
} from "./protocol.ts";

/** States of a resident (design 2026-12-tidal-badger, plan resident-manager "States"). */
export type ResidentState = "spawning" | "busy" | "idle" | "stopping" | "hibernated" | "waking" | "killed" | "failed";

/** A resident for the display. */
export interface ResidentView {
  id: string;
  label?: string;
  /** The role's name, or GENERAL. */
  role: string;
  state: ResidentState;
  /** Epoch ms of the spawn (start record). */
  startedAt: number;
  /** Epoch ms of the last state change. */
  stateSince: number;
  line: string;
  progress: string[];
  model?: string;
  thinking?: ThinkingLevel;
  /** The running child's last subtree report (none: it never reported in this run). */
  report?: SubtreeReport;
}

/** An agent message or notice as the manager makes it; the leader adds the IDs, number and time. */
export type AgentMessage = Omit<MessageDetails, "messageId" | "n" | "ts" | "agentId" | "role" | "scenario" | "label">;

export interface ResidentDeps {
  /** New child (--session-dir/--session-id) or revive (--session <file>). */
  startChild(start: ResidentStartRecord, revive?: { file: string }): ChildHandle;
  /** Current child session file, or undefined when missing (records.residentSessionFile). */
  sessionFile(start: ResidentStartRecord): string | undefined;
  /** An agent message or notice; the leader assigns n/messageId, records and delivers it. */
  onMessage(start: ResidentStartRecord, msg: AgentMessage): void;
  /** The resident ended for good (records a subagent-resident-end). */
  onEnd(start: ResidentStartRecord, end: { status: "killed" | "failed"; reason: string }): void;
  /** Usage of the child session since the last report, per model. */
  onUsage?(start: ResidentStartRecord, delta: ModelUsage[]): void;
  onChange(): void;
  now(): number;
  /** SIGTERM → SIGKILL grace period (v1 GRACE_MS). */
  graceMs: number;
  /** An idle resident hibernates after this long (RESIDENT_IDLE_MS). */
  idleMs: number;
  /** Longest wait of a send for a spawning, waking or stopping resident to settle. */
  readyTimeoutMs: number;
  /** What a child's session file records (default: sessionUsage); `fallbackModel` is `provider/id`. */
  sessionUsage?(file: string, fallbackModel?: string): SessionUsage | undefined;
}

/** How a send reached the resident. */
export interface SendOutcome {
  deliver: Deliver;
  woke: boolean;
}

/** Text of an implicit reply when the turn left no assistant text. */
export const NO_TEXT = "(the agent ended its turn without text)";

/** States a send waits out before it acts (bounded by readyTimeoutMs). */
const TRANSIENT: ReadonlySet<ResidentState> = new Set(["spawning", "waking", "stopping"]);
/** States in which a turn runs: a process exit there cuts it. */
const IN_TURN: ReadonlySet<ResidentState> = new Set(["spawning", "waking", "busy"]);

interface Resident {
  start: ResidentStartRecord;
  state: ResidentState;
  stateSince: number;
  line: string;
  progress: string[];
  /** The running process; none while hibernated or ended. */
  child?: ChildHandle;
  /** The child's session file as the child reported it (get_state) or as revived. */
  sessionFile?: string;
  /** The running child's last good subtree report; cleared when its process ends. */
  report?: SubtreeReport;
  /** A send_to_leader ended without error in this run: no implicit reply. */
  replied: boolean;
  /** abort() was called in this run: no implicit reply. */
  aborting: boolean;
  /** Runs settled so far (shutdown tells cut turns from ones that ended during the stop). */
  settles: number;
  idleTimer?: ReturnType<typeof setTimeout>;
  /** kill() is stopping the process: its exit is not a crash or hibernation. */
  killing?: "user" | "leader";
  /** The first message was rejected while the process lived: the crash reason says so. */
  notAccepted?: string;
  /** How the process of the last wake ended, for the wake error. */
  wakeExit?: ChildExit;
  /** Per-model usage reported so far (`provider/model` → totals). */
  reported: Map<string, Usage>;
  /** Tail of this resident's send chain: sends run one at a time. */
  chain: Promise<unknown>;
  /** Called on every state change (readiness waits). */
  waiters: Set<() => void>;
}

/** Last 5 lines of a child's stderr ("" when none). */
function stderrLines(child: ChildHandle): string {
  return child.stderrTail().trim().split("\n").slice(-5).join("\n");
}

const withTail = (text: string, tail: string): string => (tail ? `${text}\n${tail}` : text);

/** `now - before` per field: what a session used since the last report. */
export function usageDelta(now: Usage, before: Usage): Usage {
  const opt = (x: number | undefined, y: number | undefined) => (x !== undefined || y !== undefined ? (x ?? 0) - (y ?? 0) : undefined);
  const cacheWrite1h = opt(now.cacheWrite1h, before.cacheWrite1h);
  const reasoning = opt(now.reasoning, before.reasoning);
  const imageOutput = opt(now.imageOutput, before.imageOutput);
  return {
    input: now.input - before.input,
    output: now.output - before.output,
    cacheRead: now.cacheRead - before.cacheRead,
    cacheWrite: now.cacheWrite - before.cacheWrite,
    ...(cacheWrite1h !== undefined && { cacheWrite1h }),
    ...(reasoning !== undefined && { reasoning }),
    ...(imageOutput !== undefined && { imageOutput }),
    totalTokens: now.totalTokens - before.totalTokens,
    cost: {
      input: now.cost.input - before.cost.input,
      output: now.cost.output - before.cost.output,
      cacheRead: now.cost.cacheRead - before.cost.cacheRead,
      cacheWrite: now.cost.cacheWrite - before.cost.cacheWrite,
      total: now.cost.total - before.cost.total,
      ...(now.cost.totalFromProvider === true && before.cost.totalFromProvider === true && { totalFromProvider: true }),
    },
  };
}

const usageKey = (m: { provider: string; model: string }): string => `${m.provider}/${m.model}`;

/**
 * The leader's residents: which process (if any) runs each one, its state, delivery of leader
 * messages over RPC, and turning child events into agent messages. Records and text are the
 * leader's job (through deps). Killed and failed residents stay known (for their errors) but
 * leave `views()` and `count()`.
 */
export class ResidentManager {
  private readonly residents = new Map<number, Resident>();
  private readonly deps: ResidentDeps;

  constructor(deps: ResidentDeps) {
    this.deps = deps;
  }

  /**
   * session_start: the alive residents of the index enter as hibernated; usage already reported
   * is the baseline of later deltas. Replaces the table (the previous session was shut down).
   */
  load(residents: Array<{ start: ResidentStartRecord; reportedUsage: ModelUsage[] }>): void {
    for (const r of this.residents.values()) this.clearIdle(r);
    this.residents.clear();
    for (const { start, reportedUsage } of residents) {
      const r = this.make(start, "hibernated");
      for (const m of reportedUsage) r.reported.set(usageKey(m), m.usage);
      this.residents.set(start.id, r);
    }
    this.deps.onChange();
  }

  /** Number of residents not killed/failed (cap check). */
  count(): number {
    return this.alive().length;
  }

  /** Whether `id` is a resident of this session, ended ones included. */
  has(id: number): boolean {
    return this.residents.has(id);
  }

  state(id: number): ResidentState | undefined {
    return this.residents.get(id)?.state;
  }

  /** Residents not killed/failed, in spawn order. */
  views(): ResidentView[] {
    return this.alive().map((r) => ({
      id: agentId(r.start.id),
      ...(r.start.label !== undefined && { label: r.start.label }),
      role: roleLabel(recordedRole(r.start)),
      state: r.state,
      startedAt: r.start.startedAt,
      stateSince: r.stateSince,
      line: r.line,
      progress: r.progress,
      ...(r.start.model !== undefined && { model: r.start.model }),
      ...(r.start.thinking !== undefined && { thinking: r.start.thinking }),
      ...(r.report && { report: r.report }),
    }));
  }

  /** The last report of each running resident that reported (for this agent's own `below`). */
  reports(): SubtreeReport[] {
    return this.alive().flatMap((r) => (r.report ? [r.report] : []));
  }

  /** Starts the child and sends the first message (prompt). Throws at the cap. */
  spawn(start: ResidentStartRecord, firstMessage: string): void {
    if (this.count() >= MAX_RESIDENTS) throw new Error(`resident cap reached (${MAX_RESIDENTS}): kill a resident first`);
    const child = this.deps.startChild(start);
    const r = this.make(start, "spawning");
    r.child = child;
    this.residents.set(start.id, r);
    this.attach(r, child);
    child.request("prompt", { message: firstMessage }).then(
      (data) => {
        if (r.child !== child || r.state !== "spawning") return;
        if ((data as { disposition?: unknown } | undefined)?.disposition === "handled") this.toIdle(r);
        else this.setState(r, "busy");
      },
      (err: Error) => {
        // A process that is gone reported through onExit already; a living one is stopped and
        // its exit cuts the turn.
        if (r.child !== child || r.state !== "spawning") return;
        r.notAccepted = err.message;
        void child.stop(this.deps.graceMs);
      },
    );
    child.request("get_state").then(
      (data) => {
        const file = (data as { sessionFile?: unknown } | undefined)?.sessionFile;
        if (typeof file === "string" && r.child === child) r.sessionFile = file;
      },
      () => {},
    );
    this.deps.onChange();
  }

  /**
   * Delivers one leader message; resolves once RPC accepted it. Sends to one resident run one at
   * a time, so two sends never race a wake.
   */
  send(id: number, text: string, busyDeliver: "steer" | "followUp"): Promise<SendOutcome> {
    const r = this.get(id);
    const run = r.chain.then(() => this.deliver(r, text, busyDeliver));
    r.chain = run.catch(() => {});
    return run;
  }

  /** Aborts the current turn (RPC abort); the agent stays. Resolves false when it was not busy. */
  async abort(id: number): Promise<boolean> {
    const r = this.get(id);
    this.ensureAlive(r);
    if (r.state !== "busy" || !r.child) return false;
    r.aborting = true;
    await r.child.request("abort");
    return true;
  }

  /** Ends the resident for good: stops its process (if any), then reports the end. */
  async kill(id: number, by: "user" | "leader"): Promise<void> {
    const r = this.get(id);
    this.ensureAlive(r);
    if (r.killing) throw new Error(`${agentId(id)} is being killed`);
    r.killing = by;
    this.clearIdle(r);
    const child = r.child;
    if (child) {
      this.setState(r, "stopping", `killed by ${by}`);
      await child.stop(this.deps.graceMs);
    }
    r.child = undefined;
    this.setState(r, "killed", `killed by ${by}`);
    this.deps.onEnd(r.start, { status: "killed", reason: by });
    if (by === "user") this.deps.onMessage(r.start, { kind: "killed", text: "killed by user", reason: "user" });
  }

  /**
   * Session end: stops every running child in parallel (stdin close + SIGTERM, SIGKILL after
   * graceMs); all residents end hibernated. Returns the residents whose turn was cut: spawning,
   * waking or busy at the call, unless their run settled during the stop. Messages arriving
   * during the stop still go to onMessage.
   */
  async shutdown(_reason: string): Promise<number[]> {
    const running = this.alive().filter((r) => r.child && !r.killing);
    const cut = running.filter((r) => IN_TURN.has(r.state)).map((r) => ({ r, settles: r.settles }));
    const stops = running.map((r) => {
      this.clearIdle(r);
      const child = r.child!;
      this.setState(r, "stopping");
      return child.stop(this.deps.graceMs);
    });
    await Promise.all(stops);
    return cut.filter(({ r, settles }) => r.settles === settles).map(({ r }) => r.start.id);
  }

  // --- internals -------------------------------------------------------------------------------

  private make(start: ResidentStartRecord, state: ResidentState): Resident {
    return {
      start,
      state,
      stateSince: this.deps.now(),
      line: this.stateLine(start, state),
      progress: [],
      replied: false,
      aborting: false,
      settles: 0,
      reported: new Map(),
      chain: Promise.resolve(),
      waiters: new Set(),
    };
  }

  private alive(): Resident[] {
    return [...this.residents.values()].filter((r) => r.state !== "killed" && r.state !== "failed");
  }

  private get(id: number): Resident {
    const r = this.residents.get(id);
    if (!r) throw new Error(`no resident ${agentId(id)}`);
    return r;
  }

  private ensureAlive(r: Resident): void {
    if (r.state === "killed") throw new Error(`${agentId(r.start.id)} was killed`);
    if (r.state === "failed") throw new Error(`${agentId(r.start.id)} failed`);
  }

  private stateLine(start: ResidentStartRecord, state: ResidentState): string {
    switch (state) {
      case "spawning":
        return `starting ${roleLabel(recordedRole(start))}…`;
      case "busy":
        return "thinking…";
      case "waking":
        return "waking…";
      case "stopping":
        return "stopping…";
      default:
        return state;
    }
  }

  private setState(r: Resident, state: ResidentState, line?: string): void {
    r.state = state;
    r.stateSince = this.deps.now();
    r.line = line ?? this.stateLine(r.start, state);
    for (const w of [...r.waiters]) w();
    this.deps.onChange();
  }

  /** Tasks of its own still run: hibernating or taking the turn as its reply would orphan them. */
  private leads(r: Resident): boolean {
    return (r.report?.running ?? 0) > 0;
  }

  private toIdle(r: Resident): void {
    this.setState(r, "idle");
    this.startIdle(r);
  }

  /** (Re)starts the idle → hibernate timer; not while the resident's own tasks run. */
  private startIdle(r: Resident): void {
    this.clearIdle(r);
    if (this.leads(r)) return;
    const timer = setTimeout(() => {
      if (r.idleTimer !== timer) return;
      r.idleTimer = undefined;
      if (r.state !== "idle" || !r.child) return;
      this.setState(r, "stopping");
      void r.child.stop(this.deps.graceMs);
    }, this.deps.idleMs);
    // An idle resident must not keep the leader process alive.
    (timer as { unref?: () => void }).unref?.();
    r.idleTimer = timer;
  }

  private clearIdle(r: Resident): void {
    if (r.idleTimer !== undefined) clearTimeout(r.idleTimer);
    r.idleTimer = undefined;
  }

  private startTurn(r: Resident): void {
    r.replied = false;
    r.aborting = false;
    r.notAccepted = undefined;
    this.clearIdle(r);
  }

  private attach(r: Resident, child: ChildHandle): void {
    child.onEvent((event) => {
      if (r.child === child) this.event(r, event);
    });
    child.onUiRequest((req) => {
      if (r.child === child) this.uiRequest(r, req);
    });
    child.onExit((exit) => this.exited(r, child, exit));
  }

  private event(r: Resident, event: RpcRecord): void {
    if (event.type === "tool_execution_start") {
      if (event.toolName === SEND_TO_LEADER) return;
      const line = progressLine(String(event.toolName), event.args);
      r.progress.push(line);
      if (r.progress.length > PROGRESS_KEEP) r.progress.shift();
      if (r.state === "spawning" || r.state === "waking") this.setState(r, "busy", line);
      else {
        r.line = line;
        this.deps.onChange();
      }
    } else if (event.type === "tool_execution_end" && event.toolName === SEND_TO_LEADER && event.isError !== true) {
      const body = (event.result as { details?: { body?: { kind?: unknown; text?: unknown; detail?: unknown; detailKind?: unknown } } } | undefined)?.details?.body;
      if (!body || (body.kind !== "reply" && body.kind !== "question")) return;
      r.replied = true;
      this.deps.onMessage(r.start, this.withSession(r, {
        kind: body.kind,
        text: typeof body.text === "string" ? body.text : "",
        ...(body.detail !== undefined && { detail: body.detail }),
        ...(typeof body.detailKind === "string" && { detailKind: body.detailKind }),
      }));
    } else if (event.type === "agent_settled") {
      this.settled(r);
    } else if (event.type === "turn_start" || event.type === "message_start") {
      if (r.state === "spawning" || r.state === "waking") this.setState(r, "busy");
      else if (r.state === "idle" && event.type === "turn_start") {
        // A message queued just before the run settled started another run.
        this.startTurn(r);
        this.setState(r, "busy");
      }
    }
  }

  /**
   * A subtree report updates the resident's report (malformed: ignored). While idle, the
   * hibernate timer runs only when no own task runs: it starts when `running` drops to 0.
   * Other requests are ignored.
   */
  private uiRequest(r: Resident, req: RpcRecord): void {
    const report = subtreeReportOf(req);
    if (!report) return;
    r.report = report;
    if (r.state === "idle") {
      if (report.running > 0) this.clearIdle(r);
      else if (r.idleTimer === undefined) this.startIdle(r);
    }
    this.deps.onChange();
  }

  /**
   * A run ended: implicit reply when needed (not while its own tasks run: it waits for them),
   * usage delta, idle with the timer running.
   */
  private settled(r: Resident): void {
    if (!IN_TURN.has(r.state) && r.state !== "stopping") return;
    r.settles++;
    const implicit = !r.replied && !r.aborting && !this.leads(r);
    r.replied = false;
    r.aborting = false;
    const child = r.child;
    if (implicit && child) {
      child.request("get_last_assistant_text").then(
        (data) => (data as { text?: unknown } | undefined)?.text,
        () => undefined,
      ).then((text) => {
        this.deps.onMessage(r.start, this.withSession(r, { kind: "implicit", text: typeof text === "string" && text.trim() ? text : NO_TEXT }));
      });
    }
    this.reportUsage(r);
    if (IN_TURN.has(r.state)) this.toIdle(r);
  }

  private exited(r: Resident, child: ChildHandle, exit: ChildExit): void {
    if (r.child !== child) return;
    r.child = undefined;
    r.report = undefined;
    this.clearIdle(r);
    this.reportUsage(r);
    if (r.killing) return; // kill() ends it
    const was = r.state;
    if (was === "waking") {
      // The pending send reports it as a wake failure.
      r.wakeExit = exit;
      this.setState(r, "hibernated");
      return;
    }
    this.setState(r, "hibernated");
    if (was === "spawning" || was === "busy") {
      const why = r.notAccepted !== undefined ? `the first message was not accepted: ${r.notAccepted}` : exitText(exit);
      const reason = withTail(`crashed: ${why}`, stderrLines(child));
      this.deps.onMessage(r.start, this.withSession(r, { kind: "interrupted", text: `the process ${exitText(exit)} during the turn`, reason }));
    }
  }

  private async deliver(r: Resident, text: string, busyDeliver: "steer" | "followUp"): Promise<SendOutcome> {
    this.ensureAlive(r);
    await this.ready(r);
    this.ensureAlive(r);
    const name = agentId(r.start.id);
    if (r.state === "busy" && r.child) {
      try {
        await r.child.request(busyDeliver === "steer" ? "steer" : "follow_up", { message: text });
      } catch (err) {
        throw new Error(`could not send to ${name}: ${(err as Error).message}`);
      }
      return { deliver: busyDeliver, woke: false };
    }
    if (r.state === "idle" && r.child) {
      const child = r.child;
      this.startTurn(r);
      this.setState(r, "busy");
      try {
        const data = await child.request("prompt", { message: text });
        if ((data as { disposition?: unknown } | undefined)?.disposition === "handled" && this.runs(r, child, "busy")) this.toIdle(r);
      } catch (err) {
        if (this.runs(r, child, "busy")) this.toIdle(r);
        throw new Error(`could not send to ${name}: ${(err as Error).message}`);
      }
      return { deliver: "prompt", woke: false };
    }
    return this.wake(r, text);
  }

  /** `child` still runs `r` in `state` (after an await: the state may have moved on). */
  private runs(r: Resident, child: ChildHandle, state: ResidentState): boolean {
    return r.child === child && r.state === state;
  }

  /** Waits (at most readyTimeoutMs) until the resident is not spawning, waking or stopping. */
  private ready(r: Resident): Promise<void> {
    if (!TRANSIENT.has(r.state)) return Promise.resolve();
    const ms = this.deps.readyTimeoutMs;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        r.waiters.delete(check);
        reject(new Error(`${agentId(r.start.id)} did not become ready in ${Math.round(ms / 1000)} s`));
      }, ms);
      const check = () => {
        if (TRANSIENT.has(r.state)) return;
        clearTimeout(timer);
        r.waiters.delete(check);
        resolve();
      };
      r.waiters.add(check);
    });
  }

  /** hibernated → waking → busy: revive the child from its session file and prompt it. */
  private async wake(r: Resident, text: string): Promise<SendOutcome> {
    const name = agentId(r.start.id);
    const file = this.deps.sessionFile(r.start);
    if (!file) {
      this.setState(r, "failed");
      this.deps.onEnd(r.start, { status: "failed", reason: "session_missing" });
      this.deps.onMessage(r.start, { kind: "failed", text: "its session file is gone", reason: "session_missing" });
      throw new Error(`${name} failed: its session file is gone`);
    }
    let child: ChildHandle;
    try {
      child = this.deps.startChild(r.start, { file });
    } catch (err) {
      throw new Error(`could not wake ${name}: ${(err as Error).message}`);
    }
    r.child = child;
    r.sessionFile = file;
    r.wakeExit = undefined;
    r.progress = [];
    this.startTurn(r);
    this.attach(r, child);
    this.setState(r, "waking");
    try {
      await child.request("prompt", { message: text });
    } catch (err) {
      const gone = r.wakeExit;
      if (r.child === child) await child.stop(this.deps.graceMs);
      throw new Error(withTail(`could not wake ${name}: ${gone ? exitText(gone) : (err as Error).message}`, stderrLines(child)));
    }
    if (r.state === "waking") this.setState(r, "busy");
    else if (r.state === "hibernated" && r.wakeExit) {
      throw new Error(withTail(`could not wake ${name}: ${exitText(r.wakeExit)}`, stderrLines(child)));
    }
    return { deliver: "prompt", woke: true };
  }

  /** Adds the child session file and its total cost when known. */
  private withSession(r: Resident, msg: AgentMessage): AgentMessage {
    const file = r.sessionFile ?? this.deps.sessionFile(r.start);
    if (!file) return msg;
    const cost = (this.deps.sessionUsage ?? sessionUsage)(file, r.start.model)?.costUsd;
    return { ...msg, childSessionFile: file, ...(cost !== undefined && { costUsd: cost }) };
  }

  /** Reports what the child session used since the last report (positive deltas only). */
  private reportUsage(r: Resident): void {
    if (!this.deps.onUsage) return;
    const file = r.sessionFile ?? this.deps.sessionFile(r.start);
    if (!file) return;
    const usage = (this.deps.sessionUsage ?? sessionUsage)(file, r.start.model);
    if (!usage) return;
    const deltas: ModelUsage[] = [];
    for (const m of usage.byModel) {
      const key = usageKey(m);
      const before = r.reported.get(key);
      const delta = before ? usageDelta(m.usage, before) : m.usage;
      if (delta.cost.total <= 0 && delta.totalTokens <= 0) continue;
      r.reported.set(key, m.usage);
      deltas.push({ provider: m.provider, model: m.model, usage: delta });
    }
    if (deltas.length) this.deps.onUsage(r.start, deltas);
  }
}
