import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SubagentManager } from "./manager.ts";
import { type AgentMessage, ResidentManager, type ResidentState } from "./resident.ts";
import { type ResultDetails, type StartRecord, SUBAGENT_ID_ENV, SUBAGENT_KIND_ENV, SUBTREE_STATUS_KEY } from "./protocol.ts";
import { type RpcRecord, RpcChild } from "./rpc.ts";
// @ts-expect-error plain JS test helper
import { childPiArgs, subagentCommand } from "../../testdata/subagent-pi.mjs";

/**
 * Middle agents as real process trees: every level is the pinned `pi --mode rpc` with the scripted
 * faux model and the subagent extension (child mode); the test plays the top-level leader with a
 * SubagentManager (or ResidentManager) as the extension does. Levels below start their children
 * through PI_AGENT_SUBAGENT_COMMAND and pick their steps by depth (FAUX_STEPS_BY_DEPTH). The
 * processes of one tree are found by a marker in their environment (Linux /proc).
 *
 * Only a role that lists roles leads (plan subagent): middle levels run the debugger role (it may
 * spawn debugger tasks), started with `--role debugger` and the scenario profile extension.
 */

const GRACE_MS = 2000;
const hasProc = existsSync("/proc/self/environ");

/** PIDs of live processes whose environment has `PI_AGENT_TEST_TREE=<mark>`. */
function treePids(mark: string): number[] {
  const needle = `PI_AGENT_TEST_TREE=${mark}`;
  const pids: number[] = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      if (readFileSync(`/proc/${name}/environ`, "latin1").split("\0").includes(needle)) {
        // A zombie has no environment left to read; one still listed is a live process.
        const stat = readFileSync(`/proc/${name}/stat`, "latin1");
        if (!/\) Z /.test(stat)) pids.push(Number(name));
      }
    } catch {
      // Gone, or not ours.
    }
  }
  return pids;
}

async function until(check: () => boolean, ms: number) {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
  return true;
}

type Step = { tool?: string; args?: Record<string, unknown>; text?: string };

/** The top level's child: a real pi at `depth` running `role`, its tree's steps by depth, marked for treePids. */
function treeChild(mark: string, depth: number, stepsByDepth: Record<number, Step[]>, env: Record<string, string> = {}, role = "debugger") {
  const { args, options } = childPiArgs([], {
    subagent: true,
    role,
    env: {
      PI_AGENT_DEPTH: String(depth),
      PI_AGENT_TEST_TREE: mark,
      PI_AGENT_SUBAGENT_COMMAND: subagentCommand(),
      FAUX_STEPS_BY_DEPTH: JSON.stringify(stepsByDepth),
      ...env,
    },
  });
  return new RpcChild(process.execPath, args, options);
}

/** A middle level: spawns one debugger task, ends its turn waiting, and reports `summary` once woken by its result. */
const middleSteps = (summary: string): Step[] => [
  { tool: "subagent_spawn", args: { role: "debugger", task: "the next level down" } },
  { text: "waiting for my subagent" },
  { tool: "send_to_leader", args: { status: "ok", summary } },
];

/** A leader-side manager over one real child; `records` gets the child's stdout records in order. */
function leader(makeChild: () => RpcChild) {
  const results: ResultDetails[] = [];
  const states: string[] = [];
  const records: RpcRecord[] = [];
  let child: RpcChild | undefined;
  const manager = new SubagentManager({
    startChild: () => {
      child = makeChild();
      child.onEvent((e) => records.push(e));
      child.onUiRequest((r) => records.push(r));
      return child;
    },
    prompt: () => "Task from your leader: run your part",
    onResult: (r) => results.push(r),
    onChange: () => {
      const v = manager.views()[0];
      const state = v && `${v.state}${v.report ? ` ${v.report.running}/${v.report.below}` : ""}`;
      if (state && states.at(-1) !== state) states.push(state);
    },
    now: () => Date.now(),
    graceMs: GRACE_MS,
  });
  const start: StartRecord = { id: 1, kind: "task", task: "t", startedAt: Date.now(), taskMessageId: "m1", depth: 2 };
  return { manager, results, states, records, start, child: () => child!, stderr: () => child?.stderrTail() ?? "" };
}

test("depth 3 tree (leader → a1 → a1's a1 → leaf): a1 waits, the leaf's result climbs up, each level ends and no process is left", { skip: !hasProc, timeout: 90_000 }, async () => {
  const mark = randomUUID();
  const l = leader(() =>
    treeChild(mark, 2, {
      2: middleSteps("a1: my subagent's part is done"),
      1: middleSteps("a1's a1: the leaf is done"),
      0: [{ tool: "send_to_leader", args: { status: "ok", summary: "leaf done" } }],
    }),
  );
  try {
    l.manager.spawn(l.start);
    assert.ok(await until(() => l.results.length > 0, 60_000), `no result; states ${l.states.join(" > ")}; stderr: ${l.stderr()}`);
    assert.deepEqual([l.results[0]!.envelope.body.status, l.results[0]!.envelope.body.summary], ["ok", "a1: my subagent's part is done"]);
    // a1 waited for its subtree (two agents below it at most), never failed.
    assert.ok(l.states.some((s) => s.startsWith("waiting")), l.states.join(" > "));
    assert.ok(l.states.includes("waiting 1/2"), `a1 reported its grandchild below: ${l.states.join(" > ")}`);
    // The leaf ended before a1's a1, which ended before a1 (a1 may not end while a task runs).
    assert.ok(await until(() => treePids(mark).length === 0, 10_000), `left: ${treePids(mark).join(", ")}`);
  } finally {
    await l.manager.shutdown("test end");
    for (const pid of treePids(mark)) process.kill(pid, "SIGKILL");
  }
});

test("a real code-writer child at depth 2 has no subagent_spawn: its call fails, nothing starts below it, and it still reports", { skip: !hasProc, timeout: 90_000 }, async () => {
  const mark = randomUUID();
  const l = leader(() =>
    treeChild(
      mark,
      2,
      {
        2: [{ tool: "subagent_spawn", args: { task: "below" } }, { tool: "send_to_leader", args: { status: "ok", summary: "did it myself" } }],
        1: [{ tool: "send_to_leader", args: { status: "ok", summary: "should never run" } }],
      },
      {},
      "code-writer",
    ),
  );
  try {
    l.manager.spawn(l.start);
    assert.ok(await until(() => l.results.length > 0, 60_000), `no result; stderr: ${l.stderr()}`);
    assert.equal(l.results[0]!.envelope.body.summary, "did it myself");
    const spawnEnd = l.records.find((r) => r.type === "tool_execution_end" && r.toolName === "subagent_spawn");
    assert.equal(spawnEnd?.isError, true, JSON.stringify(spawnEnd));
    assert.ok(!l.states.some((s) => s.startsWith("waiting")), `it never led a task: ${l.states.join(" > ")}`);
    assert.ok(await until(() => treePids(mark).length === 0, 10_000), `left: ${treePids(mark).join(", ")}`);
  } finally {
    await l.manager.shutdown("test end");
    for (const pid of treePids(mark)) process.kill(pid, "SIGKILL");
  }
});

test("a middle agent's spawn report reaches its RPC stream before the turn's agent_settled", { skip: !hasProc, timeout: 90_000 }, async () => {
  const mark = randomUUID();
  const dir = mkdtempSync(join(tmpdir(), "middle-order-"));
  const started = join(dir, "started");
  const l = leader(() =>
    treeChild(mark, 1, {
      1: [{ tool: "subagent_spawn", args: { task: "hold" } }, { text: "waiting" }],
      0: [{ tool: "slow_tool", args: { ms: 60_000, startedFile: started } }],
    }),
  );
  try {
    l.manager.spawn(l.start);
    assert.ok(await until(() => l.records.some((r) => r.type === "agent_settled"), 60_000), `no settle; stderr: ${l.stderr()}`);
    const report = l.records.findIndex((r) => r.type === "extension_ui_request" && r.statusKey === SUBTREE_STATUS_KEY);
    const settled = l.records.findIndex((r) => r.type === "agent_settled");
    assert.ok(report >= 0 && report < settled, `report at ${report}, settle at ${settled}`);
    assert.deepEqual(JSON.parse(String(l.records[report]!.statusText)), { v: 1, running: 1, below: 1 });
    assert.equal(l.manager.views()[0]?.state, "waiting");
    assert.deepEqual(l.results, [], "waiting, not failed");
  } finally {
    await l.manager.shutdown("test end");
    for (const pid of treePids(mark)) process.kill(pid, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("killing a1 with a running grandchild that ignores SIGTERM leaves no process of the subtree after the grace period", { skip: !hasProc, timeout: 90_000 }, async () => {
  const mark = randomUUID();
  const dir = mkdtempSync(join(tmpdir(), "middle-kill-"));
  const started = join(dir, "started");
  const l = leader(() =>
    treeChild(mark, 1, {
      1: [{ tool: "subagent_spawn", args: { task: "hold" } }, { text: "waiting" }],
      // Its tool ignores the abort, so neither stdin EOF nor SIGTERM ends this pi: only SIGKILL.
      0: [{ tool: "slow_tool", args: { ms: 60_000, ignoreAbort: true, startedFile: started } }],
    }),
  );
  try {
    l.manager.spawn(l.start);
    assert.ok(await until(() => existsSync(started) && l.manager.views()[0]?.state === "waiting", 60_000), `grandchild not busy; stderr: ${l.stderr()}`);
    const grandchild = Number(readFileSync(started, "utf8"));
    assert.deepEqual(treePids(mark).sort(), [l.child().pid!, grandchild].sort());
    const t0 = Date.now();
    const result = await l.manager.kill(1, "leader");
    assert.equal(result?.envelope.body.status, "killed");
    assert.ok(Date.now() - t0 <= GRACE_MS + 1000, `kill took ${Date.now() - t0} ms`);
    assert.ok(await until(() => treePids(mark).length === 0, 1000), `left after the grace period: ${treePids(mark).join(", ")}`);
  } finally {
    await l.manager.shutdown("test end");
    for (const pid of treePids(mark)) process.kill(pid, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a real middle resident with a running task: no implicit reply on settle, no hibernation while it runs, hibernates idle-time after it ends", { skip: !hasProc, timeout: 90_000 }, async () => {
  const IDLE_MS = 300;
  const mark = randomUUID();
  const dir = mkdtempSync(join(tmpdir(), "middle-resident-"));
  const messages: AgentMessage[] = [];
  const states: Array<{ state: ResidentState | undefined; at: number }> = [];
  /** When the resident's report first said no task of its own runs (after one ran). */
  let tasksEndedAt: number | undefined;
  let child: RpcChild | undefined;
  let manager: ResidentManager;
  manager = new ResidentManager({
    startChild: () =>
      (child = treeChild(
        mark,
        1,
        {
          1: [{ tool: "subagent_spawn", args: { task: "slow part" } }, { text: "waiting for a1" }, { tool: "send_to_leader", args: { kind: "reply", text: "a1 is done" } }],
          // Runs well past the resident's idle time before it reports.
          0: [{ tool: "slow_tool", args: { ms: 2000 } }, { tool: "send_to_leader", args: { status: "ok", summary: "slow part done" } }],
        },
        { [SUBAGENT_KIND_ENV]: "resident", [SUBAGENT_ID_ENV]: "a1" },
      )),
    sessionFile: () => undefined,
    onMessage: (_s, m) => void messages.push(m),
    onEnd: () => {},
    onChange: () => {
      const state = manager?.state(1);
      if (states.at(-1)?.state !== state) states.push({ state, at: Date.now() });
      const report = manager?.views().find((v) => v.id === "a1")?.report;
      if (report?.running === 0 && tasksEndedAt === undefined) tasksEndedAt = Date.now();
    },
    now: () => Date.now(),
    graceMs: GRACE_MS,
    idleMs: IDLE_MS,
    readyTimeoutMs: 30_000,
  });
  try {
    manager.spawn({ id: 1, kind: "resident", startedAt: Date.now(), childSessionId: randomUUID(), leaderSessionId: "lead-1", cwd: process.cwd(), depth: 1 }, "start your part");
    assert.ok(await until(() => messages.length > 0, 60_000), `no reply; stderr: ${child?.stderrTail()}`);
    assert.deepEqual(messages.map((m) => [m.kind, m.text]), [["reply", "a1 is done"]], "no implicit reply when its first turn settled");
    assert.ok(await until(() => manager.state(1) === "hibernated", 10_000), `not hibernated: ${manager.state(1)}`);
    // Idle through its first settle while the task ran (2 s, far past idleMs), hibernated only after the task ended.
    const firstIdle = states.find((s) => s.state === "idle")!;
    const hibernatedAt = states.find((s) => s.state === "hibernated")!.at;
    assert.ok(hibernatedAt - firstIdle.at > 2000, `hibernated ${hibernatedAt - firstIdle.at} ms after its first settle`);
    assert.ok(tasksEndedAt !== undefined, "the resident reported its task's end");
    const lastIdle = states.findLast((s) => s.state === "idle")!.at;
    assert.ok(hibernatedAt - Math.max(tasksEndedAt, lastIdle) >= IDLE_MS - 20, "hibernated idle-time after its last task ended");
    assert.ok(await until(() => treePids(mark).length === 0, 5000), `left: ${treePids(mark).join(", ")}`);
  } finally {
    await manager.shutdown("test end");
    for (const pid of treePids(mark)) process.kill(pid, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});
