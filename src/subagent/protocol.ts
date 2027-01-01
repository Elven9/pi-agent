/**
 * Names and record shapes of the subagent extension. Shared by the
 * leader side (spawns children, stores results) and the child side (`send_to_leader`).
 */

/** Set to "1" in every child's environment: the extension then registers only `send_to_leader` (no nesting). */
export const SUBAGENT_ENV = "PI_AGENT_SUBAGENT";

/**
 * Optional override of the command that starts a child (JSON array of argv, e.g.
 * `["node", "/path/cli.js"]`). Default: the leader's own pi (`process.execPath` + `process.argv[1]`).
 */
export const SUBAGENT_COMMAND_ENV = "PI_AGENT_SUBAGENT_COMMAND";

/** Kind of child, set by the leader: "resident" for a long-lived subagent; missing (or any other value): a task. */
export const SUBAGENT_KIND_ENV = "PI_AGENT_SUBAGENT_KIND";
/** A resident child's agent ID ("a4"), set by the leader. */
export const SUBAGENT_ID_ENV = "PI_AGENT_SUBAGENT_ID";
/** A resident child's optional label, set by the leader. */
export const SUBAGENT_LABEL_ENV = "PI_AGENT_SUBAGENT_LABEL";

/** The only child-side tool: sends the task's result to the leader. */
export const SEND_TO_LEADER = "send_to_leader";

/** Leader tools. */
export const TOOL = {
  spawn: "subagent_spawn",
  kill: "subagent_kill",
  restart: "subagent_restart",
  get: "subagent_get",
  grep: "subagent_grep",
  /** Residents: a leader message to a resident. */
  send: "subagent_send",
  /** Residents: stop the current turn, keep the agent. */
  abort: "subagent_abort",
  /** Residents and running tasks, for finding them again after compaction. */
  list: "subagent_list",
} as const;

/** Session records. `start`/`end`: custom entries (not in context). `result`: custom message (in context). */
export const ENTRY = {
  start: "subagent-start",
  end: "subagent-end",
  result: "subagent-result",
  /** Custom message (in context): a subagent the user started, so the model knows about it. */
  userStart: "subagent-user-start",
} as const;

/**
 * `kind` of the leader's `usage` entries (`pi.appendUsage`) for a subagent's model usage, with
 * the agent ID as `note`: one entry per model the child used, written with its result.
 */
export const USAGE_KIND = "subagent";

/** Who started a subagent: the model (`subagent_spawn`/`subagent_restart`) or the user (`/agent restart`). */
export type StartedBy = "model" | "user";

/** Widget and status key for the progress display. */
export const UI_KEY = "subagents";

export type ChildStatus = "ok" | "error";
export type LeaderStatus = "killed" | "failed" | "aborted";
export type ResultStatus = ChildStatus | LeaderStatus;

/** Body of a `result` envelope. */
export interface ResultBody {
  status: ResultStatus;
  summary: string;
  /** `aborted`: why (`leader_exit`, `reload`, `new`, `resume`, `fork`). `killed`: `user` or `leader`. */
  reason?: string;
  detailKind?: string;
  detail?: unknown;
}

/** The fixed message envelope (design: "Messages"). v1 uses kinds `task` and `result`. */
export interface Envelope<B = unknown> {
  v: 1;
  id: string;
  from: string;
  to: string;
  kind: "task" | "result" | "control";
  reply_to?: string;
  /** Unix seconds. */
  ts: number;
  body: B;
}

/** pi's thinking levels (`--thinking`). */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** Data of a `subagent-start` entry, written at spawn. */
export interface StartRecord {
  /** Agent number: `a<id>`. */
  id: number;
  /** The child's role (`--role`). Missing: a general subagent (pi's own prompt and tools). */
  role?: string;
  /** Written before roles (pi-agent 0.22.0 and older) for the role: read through recordedRole, never written. */
  scenario?: string;
  kind: "task";
  task: string;
  project?: string;
  /** Absolute folder the child runs in, when chosen at spawn. Missing: the leader's entered worktree at child start, else its cwd. */
  cwd?: string;
  /** `provider/id` the child runs on (the leader's at spawn unless chosen). Missing in older records: the leader's current one. */
  model?: string;
  /** Thinking level passed with `--thinking` (pi clamps it to the model). The leader's at spawn unless chosen; missing in older records: the leader's current one. */
  thinking?: ThinkingLevel;
  /** Epoch ms. */
  startedAt: number;
  /** The child's depth (PI_AGENT_DEPTH), fixed at spawn: the leader's depth − 1. Missing in older records: 0. */
  depth?: number;
  /** Agent number this one restarts. */
  restartOf?: number;
  /** Missing in older records: the model. */
  startedBy?: StartedBy;
  /** Id of the `task` envelope sent to the child. */
  taskMessageId: string;
  /**
   * Session ID of the child (`--session-id`), chosen at spawn: its file is
   * `<leader session dir>/subagents/<timestamp>_<childSessionId>.jsonl`. None when the leader has no
   * session file (the child runs with `--no-session`) and in older records.
   */
  childSessionId?: string;
}

/** `details` of a `subagent-result` message, and the payload of a `subagent-end` entry. */
export interface ResultDetails {
  agentId: string;
  /** Equal to `agentId` in v1; herd results will get a suffix (`a4.2`). */
  resultId: string;
  /** From the start record. Missing: a general subagent (no role). */
  role?: string;
  /** Written before roles (pi-agent 0.22.0 and older) for the role: read through recordedRole, never written. */
  scenario?: string;
  kind: "task";
  task: string;
  project?: string;
  /** From the start record (none in older records). */
  model?: string;
  thinking?: ThinkingLevel;
  restartOf?: string;
  /** Set when the user started it (older records and model starts: none). */
  startedBy?: StartedBy;
  /** Epoch ms. */
  startedAt: number;
  endedAt: number;
  /** From the start record (none without a child session and in older records). */
  childSessionId?: string;
  childSessionFile?: string;
  /** USD the child's session cost up to its result (from childSessionFile); none when unknown or in older records. */
  costUsd?: number;
  envelope: Envelope<ResultBody>;
}

/** Data of a `subagent-end` entry: a result recorded at session end, turned into a message by the next session start. */
export interface EndRecord {
  result: ResultDetails;
}

export const agentId = (n: number): string => `a${n}`;

/**
 * Role of a start record, result details or resident message, written now (`role`) or before
 * roles (`scenario`, pi-agent 0.22.0 and older; files are never rewritten). Undefined: general.
 */
export function recordedRole(d: { role?: string; scenario?: string }): string | undefined {
  return d.role ?? d.scenario;
}

/** `{ role }` to spread into a record, or nothing for a general subagent. Writers write `role` only. */
export const withRole = (role: string | undefined): { role?: string } => (role !== undefined ? { role } : {});

/** `a3`, `A3` or `3` -> 3; undefined when not an agent ID. */
export function parseAgentId(text: string): number | undefined {
  const m = /^\s*a?(\d+)\s*$/i.exec(text);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n > 0 ? n : undefined;
}

let seq = 0;
/** A message ID, unique within the process. */
export function messageId(now: number = Date.now()): string {
  return `msg_${now.toString(36)}_${(++seq).toString(36)}`;
}

// ---------------------------------------------------------------------------------------------
// Residents: long-lived subagents (design 2026-12-tidal-badger). Their records use their own entry
// types: the Go session-parser fails on a `subagent-start` whose kind is not `task`.

export const RESIDENT_ENTRY = {
  /** custom entry (out of context): a resident was spawned */
  start: "subagent-resident-start",
  /** custom entry: a leader message was handed to the resident */
  send: "subagent-resident-send",
  /** custom entry: the resident ended for good (killed | failed) */
  end: "subagent-resident-end",
  /** custom entry: an agent message not delivered at session end; becomes a message at next start */
  pending: "subagent-resident-pending",
  /** custom message (in context): one message from a resident, or a notice about it */
  message: "subagent-message",
} as const;

/** At most this many residents not killed or failed (running and hibernated) per leader session. */
export const MAX_RESIDENTS = 30;
/** An idle resident hibernates after this long without a message. */
export const RESIDENT_IDLE_MS = 300_000;
/** Longest resident label, after trimming. */
export const LABEL_MAX = 32;

/** How a leader message reached the resident: `prompt` when it was idle or hibernated. */
export type Deliver = "prompt" | "steer" | "followUp";
export type AgentMessageKind = "reply" | "question" | "implicit" | "interrupted" | "failed" | "killed";

/** Data of a `subagent-resident-start` entry, written at spawn. */
export interface ResidentStartRecord {
  /** Agent number: shares the `a<N>` sequence with tasks. */
  id: number;
  kind: "resident";
  /** Missing: general. */
  role?: string;
  /** Written before roles (pi-agent 0.22.0 and older) for the role: read through recordedRole, never written. */
  scenario?: string;
  /** At most LABEL_MAX chars, trimmed, no newlines. */
  label?: string;
  project?: string;
  /** `provider/id`, the leader's at spawn unless chosen. */
  model?: string;
  thinking?: ThinkingLevel;
  /** Epoch ms. */
  startedAt: number;
  /** Missing: the model. */
  startedBy?: StartedBy;
  /** The resident's depth (PI_AGENT_DEPTH), fixed at spawn and kept on revive. Missing in older records: 0. */
  depth?: number;
  /** Required: residents need a leader session file. */
  childSessionId: string;
  /** The leader session's header id at spawn (fork rule: records with another id are ignored). */
  leaderSessionId: string;
  /** Child cwd at spawn (the chosen `cwd`, else the entered worktree, else the leader's cwd). */
  cwd: string;
}

/** Data of a `subagent-resident-send` entry: one leader message the resident accepted. */
export interface ResidentSendRecord {
  id: number;
  /** 1-based per resident, leader messages only. */
  seq: number;
  text: string;
  /** What actually happened (`prompt` when idle or hibernated). */
  deliver: Deliver;
  /** The send revived a hibernated resident. */
  woke: boolean;
  ts: number;
}

/** `details` of a `subagent-message`, and the `message` of a pending entry. */
export interface MessageDetails {
  /** "a4" */
  agentId: string;
  /** "a4.3" */
  messageId: string;
  /** 1-based per resident, every subagent-message including notices. */
  n: number;
  kind: AgentMessageKind;
  /** Reply/question text, last assistant text, or notice text. */
  text: string;
  detail?: unknown;
  detailKind?: string;
  /** The resident's role; missing: general. */
  role?: string;
  /** Written before roles (pi-agent 0.22.0 and older) for the role: read through recordedRole, never written. */
  scenario?: string;
  label?: string;
  /** interrupted: leader_exit | reload | new | resume | crashed…; killed: user | leader; failed: session_missing. */
  reason?: string;
  ts: number;
  childSessionFile?: string;
  /** The child session's total cost when the message was made. */
  costUsd?: number;
}

/** Data of a `subagent-resident-end` entry. */
export interface ResidentEndRecord {
  id: number;
  status: "killed" | "failed";
  reason: string;
  ts: number;
}

/** Data of a `subagent-resident-pending` entry. */
export interface ResidentPendingRecord {
  message: MessageDetails;
}

/** A resident message ID: `a4.3`. */
export const residentMessageId = (id: number, n: number): string => `a${id}.${n}`;

/** "a4.3", "A4.3" or "4.3" -> { id: 4, n: 3 }; "a4" -> { id: 4 }; undefined when neither. */
export function parseMessageRef(text: string): { id: number; n?: number } | undefined {
  const m = /^\s*a?(\d+)(?:\.(\d+))?\s*$/i.exec(text);
  if (!m) return undefined;
  const id = Number(m[1]);
  if (!(id > 0)) return undefined;
  if (m[2] === undefined) return { id };
  const n = Number(m[2]);
  return n > 0 ? { id, n } : undefined;
}

// ---------------------------------------------------------------------------------------------
// Middle agents (design 2026-12-ember-wren): a subagent that leads tasks reports its subtree to
// its parent over pi's extension-UI subprotocol (`ctx.ui.setStatus`), handled by the parent's
// manager and never put in the parent model's context.

/** statusKey of a child's subtree report (`extension_ui_request` method `setStatus`). */
export const SUBTREE_STATUS_KEY = "pi-agent.subtree";
/** A subagent runs at most this many tasks at once; the top-level session has no cap. */
export const MAX_RUNNING_TASKS_SUBAGENT = 10;

/** statusText of a SUBTREE_STATUS_KEY report: JSON of this. */
export interface SubtreeReport {
  v: 1;
  /** This agent's own tasks not ended (spawning, busy, stopping, waiting). */
  running: number;
  /** All agents running below this one: running + the sum of its children's `below`. */
  below: number;
}

const isCount = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0;

/**
 * Parses a report's statusText; undefined when not valid JSON of the shape above. Callers ignore
 * an undefined result and keep the last good report: a bad report must not erase what is known.
 */
export function parseSubtreeReport(text: string | undefined): SubtreeReport | undefined {
  if (typeof text !== "string") return undefined;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null) return undefined;
  const { v, running, below } = data as Record<string, unknown>;
  if (v !== 1 || !isCount(running) || !isCount(below)) return undefined;
  return { v: 1, running, below };
}

/**
 * The subtree report carried by one `extension_ui_request` record of a child, or undefined when
 * the record is anything else (another method or key) or its text is malformed.
 */
export function subtreeReportOf(req: { [key: string]: unknown }): SubtreeReport | undefined {
  if (req.method !== "setStatus" || req.statusKey !== SUBTREE_STATUS_KEY) return undefined;
  return parseSubtreeReport(typeof req.statusText === "string" ? req.statusText : undefined);
}

/**
 * An agent's own report: `running` are its tasks not ended, `below` adds every direct child's
 * `below` (a child that never reported counts 0: depth-0 children do not report).
 */
export function subtreeReport(running: number, children: Iterable<SubtreeReport | undefined>): SubtreeReport {
  let below = running;
  for (const c of children) below += c?.below ?? 0;
  return { v: 1, running, below };
}
