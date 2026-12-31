import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SUBAGENT_ID_ENV, SUBAGENT_KIND_ENV, type ResidentStartRecord } from "./protocol.ts";
import { type AgentMessage, ResidentManager, type ResidentState } from "./resident.ts";
import { residentSessionFile } from "./resident-records.ts";
import { RpcChild } from "./rpc.ts";
// @ts-expect-error plain JS test helper
import { childPiArgs } from "../../testdata/subagent-pi.mjs";

/**
 * ResidentManager with real `pi --mode rpc` children (the pinned pi, a scripted faux model, the
 * subagent extension in resident mode): spawn in cwd A with a pinned session, reply, hibernate
 * after a short idle time, wake by `--session <file>` from cwd B, hibernate, wake again from cwd C.
 * The scenario runs once (a pi start costs about a second); each test checks one behavior of it.
 */

const IDLE_MS = 200;
const GRACE_MS = 500;
/**
 * Allowed beyond idleMs + graceMs between "idle" and "process gone": timer and event-loop delay
 * plus the exit reaching the leader. The stop itself is bounded by graceMs (SIGKILL after it).
 */
const SLACK_MS = 500;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(check: () => boolean, ms: number) {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
  return true;
}

/** One child process the manager started: how, where, and when it went idle and away. */
interface Started {
  args: string[];
  cwd: string;
  /** The child's PI_CODING_AGENT_DIR (where pi would put per-cwd session folders). */
  agentDir: string;
  child: RpcChild;
  idleAt?: number;
  goneAt?: number;
}

/** What the scenario saw, for the tests. */
interface Run {
  dir: string;
  subagents: string;
  cwds: string[];
  prompts: string[];
  started: Started[];
  messages: AgentMessage[];
  /**
   * Each transition to idle or hibernated, recorded in onChange. Not sampled when a reply
   * arrives: the reply comes at send_to_leader's tool_execution_end, mid-turn, and the resident
   * only turns idle on the later agent_settled, so a sample could still see busy.
   */
  states: ResidentState[];
}

/** Every *.jsonl below `dir`. */
function jsonlFiles(dir: string): string[] {
  return (readdirSync(dir, { recursive: true }) as string[]).filter((n) => n.endsWith(".jsonl"));
}

/** User message texts of a pi session file, in order. */
function userTexts(file: string): string[] {
  const texts: string[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line) as { type?: string; message?: { role?: string; content?: unknown } };
    if (entry.type !== "message" || entry.message?.role !== "user") continue;
    const c = entry.message.content;
    if (typeof c === "string") texts.push(c);
    else if (Array.isArray(c)) texts.push(c.filter((p) => p?.type === "text").map((p) => p.text).join(""));
  }
  return texts;
}

async function scenario(): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), "resident-lifecycle-"));
  const subagents = join(dir, "subagents");
  const cwds = ["a", "b", "c"].map((n) => join(dir, n));
  for (const c of cwds) mkdirSync(c);
  const prompts = ["first prompt", "second prompt", "third prompt"];
  const run: Run = { dir, subagents, cwds, prompts, started: [], messages: [], states: [] };
  const start: ResidentStartRecord = {
    id: 7,
    kind: "resident",
    startedAt: Date.now(),
    childSessionId: randomUUID(),
    leaderSessionId: "leader-1",
    cwd: cwds[0]!,
  };
  const fsx = { exists: existsSync, list: (d: string) => (existsSync(d) ? readdirSync(d) : []) };
  let manager: ResidentManager;
  let last: ResidentState | undefined;
  manager = new ResidentManager({
    startChild: (s, revive) => {
      const n = run.started.length;
      // Each process is a fresh faux model: it answers its one prompt with one reply.
      const { args, options } = childPiArgs([{ tool: "send_to_leader", args: { kind: "reply", text: `reply ${n + 1}` } }], {
        subagent: true,
        env: { [SUBAGENT_KIND_ENV]: "resident", [SUBAGENT_ID_ENV]: "a7" },
      });
      const session = revive ? ["--session", revive.file] : ["--session-dir", subagents, "--session-id", s.childSessionId];
      const full = [...(args as string[]).filter((a) => a !== "--no-session"), ...session];
      const cwd = cwds[n]!;
      const child = new RpcChild(process.execPath, full, { cwd, env: options.env });
      const entry: Started = { args: full, cwd, child, agentDir: options.env.PI_CODING_AGENT_DIR };
      child.onExit(() => (entry.goneAt = Date.now()));
      run.started.push(entry);
      return child;
    },
    sessionFile: (s) => residentSessionFile(s, subagents, fsx),
    onMessage: (_s, msg) => run.messages.push(msg),
    onEnd: () => {},
    onChange: () => {
      const st = manager?.state(7);
      if (st === last) return;
      last = st;
      const cur = run.started.at(-1);
      if (st === "idle" && cur) cur.idleAt = Date.now();
      if (st === "idle" || st === "hibernated") run.states.push(st);
    },
    now: () => Date.now(),
    graceMs: GRACE_MS,
    idleMs: IDLE_MS,
    readyTimeoutMs: 20_000,
  });
  const stderr = () => run.started.at(-1)?.child.stderrTail() ?? "";
  const turn = async (i: number) => {
    assert.ok(await until(() => run.messages.length > i, 20_000), `no reply ${i + 1}; stderr: ${stderr()}`);
    assert.ok(await until(() => manager.state(7) === "hibernated", 5000), `not hibernated after reply ${i + 1}: ${manager.state(7)}`);
  };
  try {
    manager.spawn(start, prompts[0]!);
    await turn(0);
    await manager.send(7, prompts[1]!, "followUp");
    await turn(1);
    await manager.send(7, prompts[2]!, "followUp");
    await turn(2);
  } finally {
    await manager.shutdown("test end");
  }
  return run;
}

let result: Promise<Run>;
before(() => {
  result = scenario();
  // Tests await it; keep an early failure from being reported as unhandled.
  result.catch(() => {});
});
after(async () => {
  const run = await result.catch(() => undefined);
  for (const s of run?.started ?? []) {
    if (s.child.pid !== undefined && alive(s.child.pid)) process.kill(s.child.pid, "SIGKILL");
    rmSync(s.agentDir, { recursive: true, force: true });
  }
  if (run) rmSync(run.dir, { recursive: true, force: true });
});

test("a real resident replies to its first prompt through send_to_leader and to each wake prompt", { timeout: 60_000 }, async () => {
  const run = await result;
  assert.deepEqual(
    run.messages.map((m) => [m.kind, m.text]),
    [["reply", "reply 1"], ["reply", "reply 2"], ["reply", "reply 3"]],
  );
  assert.ok(run.messages.every((m) => m.childSessionFile?.startsWith(run.subagents)), "replies carry the child session file");
});

test(`an idle real resident's process is gone within idleMs + graceMs (+${SLACK_MS} ms slack) and the resident is hibernated`, { timeout: 60_000 }, async () => {
  const run = await result;
  assert.deepEqual(run.states, ["idle", "hibernated", "idle", "hibernated", "idle", "hibernated"]);
  for (const s of run.started) {
    assert.ok(s.idleAt !== undefined && s.goneAt !== undefined, "went idle, then exited");
    const ms = s.goneAt - s.idleAt;
    assert.ok(ms >= IDLE_MS && ms <= IDLE_MS + GRACE_MS + SLACK_MS, `gone ${ms} ms after idle`);
    assert.equal(alive(s.child.pid!), false);
  }
});

test("a real resident is spawned with a pinned session in its cwd and every wake revives it with --session <file> from another cwd", { timeout: 60_000 }, async () => {
  const run = await result;
  assert.equal(run.started.length, 3, "one process per spawn or wake");
  const [spawned, ...woken] = run.started;
  assert.equal(spawned!.cwd, run.cwds[0]);
  assert.ok(spawned!.args.includes("--session-dir") && spawned!.args.includes("--session-id"));
  assert.ok(!spawned!.args.includes("--session"));
  const file = run.messages[0]!.childSessionFile!;
  assert.deepEqual(woken.map((s) => s.cwd), [run.cwds[1], run.cwds[2]]);
  for (const s of woken) {
    const i = s.args.indexOf("--session");
    assert.ok(i >= 0 && s.args[i + 1] === file, s.args.join(" "));
    assert.ok(!s.args.includes("--session-id"));
  }
});

test("a real resident keeps exactly one session file after spawn, hibernate and two wakes from different cwds", { timeout: 60_000 }, async () => {
  const run = await result;
  const files = readdirSync(run.subagents).filter((n) => n.endsWith(".jsonl"));
  assert.equal(files.length, 1, files.join(", "));
  assert.equal(join(run.subagents, files[0]!), run.messages[0]!.childSessionFile);
  // A revive by ID from another cwd would write a second file into a per-cwd folder of pi's agent dir.
  for (const s of run.started) assert.deepEqual(jsonlFiles(s.agentDir), [], `session files in ${s.agentDir}`);
  for (const c of run.cwds) assert.deepEqual(readdirSync(c), [], `files in ${c}`);
});

test("a real resident's session history holds every prompt, in order", { timeout: 60_000 }, async () => {
  const run = await result;
  const file = join(run.subagents, readdirSync(run.subagents).find((n) => n.endsWith(".jsonl"))!);
  assert.deepEqual(userTexts(file), run.prompts);
});
