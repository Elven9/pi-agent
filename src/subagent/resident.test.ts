import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { type AgentMessage, NO_TEXT, ResidentManager, type ResidentState, usageDelta } from "./resident.ts";
import type { ModelUsage, SessionUsage } from "./cost.ts";
import { MAX_RESIDENTS, type ResidentStartRecord, SUBTREE_STATUS_KEY } from "./protocol.ts";
import { FakeChild } from "./test-child.ts";

interface Options {
  sessionFile?: (s: ResidentStartRecord) => string | undefined;
  sessionUsage?: (file: string, fallbackModel?: string) => SessionUsage | undefined;
  /** Configures each new child before the manager uses it (revive set for wakes). */
  onChild?: (c: FakeChild, revive: { file: string } | undefined) => void;
  idleMs?: number;
}

function setup(opts: Options = {}) {
  const started: Array<{ id: number; child: FakeChild; revive?: { file: string } }> = [];
  const messages: Array<{ id: number; msg: AgentMessage }> = [];
  const ends: Array<{ id: number; status: string; reason: string }> = [];
  const usages: Array<{ id: number; delta: ModelUsage[] }> = [];
  let t = 1_000_000;
  const manager = new ResidentManager({
    startChild: (s, revive) => {
      const child = new FakeChild();
      opts.onChild?.(child, revive);
      started.push({ id: s.id, child, ...(revive && { revive }) });
      return child;
    },
    sessionFile: opts.sessionFile ?? ((s) => `/s/a${s.id}.jsonl`),
    onMessage: (s, msg) => messages.push({ id: s.id, msg }),
    onEnd: (s, end) => ends.push({ id: s.id, ...end }),
    onUsage: (s, delta) => usages.push({ id: s.id, delta }),
    onChange: () => {},
    now: () => (t += 1000),
    graceMs: 100,
    idleMs: opts.idleMs ?? 60_000,
    readyTimeoutMs: 30_000,
    sessionUsage: opts.sessionUsage ?? (() => undefined),
  });
  const start = (id: number, extra: Partial<ResidentStartRecord> = {}): ResidentStartRecord => ({
    id,
    kind: "resident",
    scenario: "review",
    startedAt: 1_000_000,
    childSessionId: `c${id}`,
    leaderSessionId: "L",
    cwd: "/w",
    ...extra,
  });
  const children = (id: number) => started.filter((s) => s.id === id);
  const child = (id: number) => children(id).at(-1)!.child;
  return { manager, started, children, child, messages, ends, usages, start };
}

const tick = () => new Promise((r) => setImmediate(r));

/** A spawned resident whose first turn is running (busy). */
async function busy(opts: Options = {}, id = 1) {
  const s = setup(opts);
  s.manager.spawn(s.start(id), "hello");
  await tick();
  return s;
}

/** A resident whose first turn ended with a reply (idle). */
async function idle(opts: Options = {}) {
  const s = await busy(opts);
  s.child(1).sendMessage("reply", "hi");
  s.child(1).emit({ type: "agent_settled", aborted: false });
  await tick();
  s.messages.length = 0;
  return s;
}

/** A resident that hibernated after its idle timeout (needs mock timers). */
async function hibernated(t: TestContext, opts: Options = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = await idle({ idleMs: 200, ...opts });
  t.mock.timers.tick(200);
  return s;
}

const modelUsage = (total: number, tokens = total * 1000, model = "opus"): ModelUsage => ({
  provider: "anthropic",
  model,
  usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens, cost: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total } },
});

// --- spawn, messages, turns -------------------------------------------------------------------

test("spawn starts a new child, prompts the first message, and is busy once the prompt is accepted", async () => {
  const { manager, started, start } = setup();
  manager.spawn(start(1, { label: "auth" }), "hello");
  const { child, revive } = started[0]!;
  assert.equal(revive, undefined, "a new child, not a revive");
  assert.deepEqual(child.requests.map((r) => r.type), ["prompt", "get_state"]);
  assert.equal(child.requests[0]!.fields!.message, "hello");
  assert.equal(manager.state(1), "spawning");
  assert.equal(manager.views()[0]!.label, "auth");
  await tick();
  assert.equal(manager.state(1), "busy");
  assert.equal(manager.views()[0]!.line, "thinking…");
});

test("a first turn_start makes a spawning resident busy before the prompt response", () => {
  const { manager, child, start } = setup({ onChild: (c) => void c.hold("prompt") });
  manager.spawn(start(1), "hello");
  child(1).emit({ type: "turn_start" });
  assert.equal(manager.state(1), "busy");
});

test("a reply or question from send_to_leader becomes an agent message with the session file and cost", async () => {
  const { child, messages } = await busy({ sessionUsage: () => ({ costUsd: 0.25, byModel: [] }) });
  child(1).sendMessage("question", "which branch?");
  child(1).sendMessage("reply", "done", { detail: { files: 2 }, detailKind: "review" });
  assert.deepEqual(messages.map((m) => m.msg), [
    { kind: "question", text: "which branch?", childSessionFile: "/s/child.jsonl", costUsd: 0.25 },
    { kind: "reply", text: "done", detail: { files: 2 }, detailKind: "review", childSessionFile: "/s/child.jsonl", costUsd: 0.25 },
  ]);
});

test("a send_to_leader that ended with an error is no message", async () => {
  const { child, messages } = await busy();
  child(1).sendMessage("reply", "bad detail", { isError: true });
  assert.deepEqual(messages, []);
});

test("a turn that replied goes idle without an implicit message", async () => {
  const { manager, child, messages } = await busy();
  child(1).sendMessage("reply", "done");
  child(1).emit({ type: "agent_settled", aborted: false });
  await tick();
  assert.equal(manager.state(1), "idle");
  assert.deepEqual(messages.map((m) => m.msg.kind), ["reply"]);
  assert.equal(child(1).requests.some((r) => r.type === "get_last_assistant_text"), false);
});

test("a turn without send_to_leader yields one implicit message with the last assistant text", async () => {
  const { manager, child, messages } = await busy();
  child(1).emit({ type: "agent_settled", aborted: false });
  await tick();
  assert.equal(manager.state(1), "idle");
  assert.deepEqual(messages.map((m) => [m.msg.kind, m.msg.text]), [["implicit", "last assistant words"]]);
});

test("an implicit message without assistant text says the agent ended its turn without text", async () => {
  const { child, messages } = await busy({ onChild: (c) => (c.lastAssistantText = null) });
  child(1).emit({ type: "agent_settled", aborted: false });
  await tick();
  assert.equal(messages[0]!.msg.text, NO_TEXT);
  assert.equal(NO_TEXT, "(the agent ended its turn without text)");
});

test("abort sends RPC abort and the aborted turn yields no implicit message", async () => {
  const { manager, child, messages } = await busy();
  assert.equal(await manager.abort(1), true);
  assert.equal(child(1).requests.at(-1)!.type, "abort");
  child(1).emit({ type: "agent_settled", aborted: true });
  await tick();
  assert.deepEqual(messages, []);
  assert.equal(manager.state(1), "idle", "the agent stays");
});

test("the turn after an aborted one gets its implicit message again", async () => {
  const { manager, child, messages } = await busy();
  await manager.abort(1);
  child(1).emit({ type: "agent_settled", aborted: true });
  await manager.send(1, "next", "steer");
  child(1).emit({ type: "agent_settled", aborted: false });
  await tick();
  assert.deepEqual(messages.map((m) => m.msg.kind), ["implicit"]);
});

test("abort resolves false when the resident is not busy", async () => {
  const { manager } = await idle();
  assert.equal(await manager.abort(1), false);
});

test("progress lines follow tool calls as in v1, skipping send_to_leader", async () => {
  const { manager, child } = await busy();
  child(1).emit({ type: "tool_execution_start", toolName: "codemode", args: { code: "// intent: read the auth code\nreturn 1" } });
  child(1).emit({ type: "tool_execution_start", toolName: "bash", args: { command: "ls -la" } });
  child(1).emit({ type: "tool_execution_start", toolName: "send_to_leader", args: { kind: "reply", text: "x" } });
  assert.equal(manager.views()[0]!.line, "bash ls -la");
  assert.deepEqual(manager.views()[0]!.progress, ["read the auth code", "bash ls -la"]);
});

// --- sending ----------------------------------------------------------------------------------

test("a send to an idle resident prompts it and makes it busy", async () => {
  const { manager, child } = await idle();
  assert.deepEqual(await manager.send(1, "next task", "steer"), { deliver: "prompt", woke: false });
  assert.deepEqual(child(1).requests.at(-1), { type: "prompt", fields: { message: "next task" } });
  assert.equal(manager.state(1), "busy");
});

test("a send to a busy resident with steer reaches the child as RPC steer; with followUp as follow_up", async () => {
  const { manager, child } = await busy();
  assert.deepEqual(await manager.send(1, "fix that", "steer"), { deliver: "steer", woke: false });
  assert.deepEqual(await manager.send(1, "then this", "followUp"), { deliver: "followUp", woke: false });
  assert.deepEqual(child(1).requests.slice(-2), [
    { type: "steer", fields: { message: "fix that" } },
    { type: "follow_up", fields: { message: "then this" } },
  ]);
  assert.equal(manager.state(1), "busy");
});

test("an idle resident's child is stopped after idleMs and the resident becomes hibernated", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, child } = await idle({ idleMs: 200 });
  t.mock.timers.tick(199);
  assert.equal(child(1).stopped, 0);
  t.mock.timers.tick(1);
  assert.equal(child(1).stopped, 1);
  assert.equal(manager.state(1), "hibernated");
});

test("a send to an idle resident clears its idle timer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, child } = await idle({ idleMs: 200 });
  t.mock.timers.tick(100);
  await manager.send(1, "next", "steer");
  t.mock.timers.tick(500);
  assert.equal(child(1).stopped, 0);
  assert.equal(manager.state(1), "busy");
});

test("a send to a hibernated resident revives it from its session file and prompts it", async (t) => {
  const { manager, started, child, messages } = await hibernated(t);
  assert.deepEqual(await manager.send(1, "wake up", "steer"), { deliver: "prompt", woke: true });
  assert.equal(started.length, 2);
  assert.deepEqual(started[1]!.revive, { file: "/s/a1.jsonl" });
  assert.deepEqual(child(1).requests, [{ type: "prompt", fields: { message: "wake up" } }]);
  assert.equal(manager.state(1), "busy");
  child(1).sendMessage("reply", "awake");
  assert.equal(messages[0]!.msg.childSessionFile, "/s/a1.jsonl");
});

test("two concurrent sends to a hibernated resident start one process", async (t) => {
  const { manager, started } = await hibernated(t);
  const outcomes = await Promise.all([manager.send(1, "one", "steer"), manager.send(1, "two", "followUp")]);
  assert.equal(started.length, 2, "the spawn and one wake");
  assert.deepEqual(outcomes, [{ deliver: "prompt", woke: true }, { deliver: "followUp", woke: false }]);
});

test("a send during spawning waits until the resident is busy, then steers", async () => {
  let accept!: (data?: unknown) => void;
  const { manager, child, start } = setup({ onChild: (c) => (accept = c.hold("prompt").resolve) });
  manager.spawn(start(1), "hello");
  const sending = manager.send(1, "more", "steer");
  await tick();
  assert.equal(child(1).requests.some((r) => r.type === "steer"), false);
  accept({ disposition: "started" });
  assert.deepEqual(await sending, { deliver: "steer", woke: false });
});

test("a send during an idle stop waits for hibernation, then wakes the resident", async (t) => {
  const { manager, started, child } = await hibernated(t, { onChild: (c) => (c.exitOnStop = false) });
  assert.equal(manager.state(1), "stopping");
  const sending = manager.send(1, "again", "steer");
  await tick();
  assert.equal(started.length, 1);
  child(1).exitNow({ code: 0, signal: null });
  assert.deepEqual(await sending, { deliver: "prompt", woke: true });
  assert.equal(started.length, 2);
});

test("a send that waits longer than readyTimeoutMs rejects with did not become ready", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, start } = setup({ onChild: (c) => void c.hold("prompt") });
  manager.spawn(start(1), "hello");
  const sending = manager.send(1, "more", "steer");
  await tick();
  t.mock.timers.tick(30_000);
  await assert.rejects(sending, { message: "a1 did not become ready in 30 s" });
  assert.equal(manager.state(1), "spawning");
});

// --- wake failures ----------------------------------------------------------------------------

test("waking with the session file gone fails the resident for good", async (t) => {
  let file: string | undefined = "/s/a1.jsonl";
  const { manager, started, messages, ends } = await hibernated(t, { sessionFile: () => file });
  file = undefined;
  await assert.rejects(manager.send(1, "hi", "steer"), { message: "a1 failed: its session file is gone" });
  assert.equal(started.length, 1, "no process started");
  assert.equal(manager.state(1), "failed");
  assert.deepEqual(ends, [{ id: 1, status: "failed", reason: "session_missing" }]);
  assert.deepEqual(messages.map((m) => [m.msg.kind, m.msg.reason]), [["failed", "session_missing"]]);
  assert.equal(manager.count(), 0);
  assert.deepEqual(manager.views(), []);
  await assert.rejects(manager.send(1, "hi", "steer"), { message: "a1 failed" });
});

test("a child that exits before taking the wake prompt leaves the resident hibernated and the send rejects", async (t) => {
  const { manager, child, messages } = await hibernated(t, { onChild: (c, revive) => void (revive && c.hold("prompt")) });
  const sending = manager.send(1, "hi", "steer");
  await tick();
  child(1).exitNow({ code: 1, signal: null });
  await assert.rejects(sending, { message: "could not wake a1: exited with code 1\nboom on stderr" });
  assert.equal(manager.state(1), "hibernated");
  assert.deepEqual(messages, [], "no interrupted notice: the send reports it");
});

test("a rejected wake prompt stops the child and the send rejects with the reason", async (t) => {
  let reject!: (err: Error) => void;
  const { manager, child } = await hibernated(t, { onChild: (c, revive) => void (revive && (reject = c.hold("prompt").reject)) });
  const sending = manager.send(1, "hi", "steer");
  await tick();
  reject(new Error("bad prompt"));
  await assert.rejects(sending, { message: "could not wake a1: bad prompt\nboom on stderr" });
  assert.equal(child(1).stopped, 1);
  assert.equal(manager.state(1), "hibernated");
});

test("a resident can be woken again after a failed wake", async (t) => {
  let n = 0;
  const { manager, started } = await hibernated(t, { onChild: (c, revive) => void (revive && n++ === 0 && c.hold("prompt").reject(new Error("no"))) });
  await assert.rejects(manager.send(1, "hi", "steer"));
  assert.deepEqual(await manager.send(1, "hi", "steer"), { deliver: "prompt", woke: true });
  assert.equal(started.length, 3);
});

// --- crashes ----------------------------------------------------------------------------------

test("a SIGKILL of a busy child yields one interrupted message and the resident hibernates", async () => {
  const { manager, child, messages } = await busy({ onChild: (c) => (c.stderr = "") });
  child(1).exitNow({ code: null, signal: "SIGKILL" });
  assert.equal(manager.state(1), "hibernated");
  assert.equal(messages.length, 1);
  assert.equal(messages[0]!.msg.kind, "interrupted");
  assert.equal(messages[0]!.msg.reason, "crashed: exited on SIGKILL");
});

test("a crash reason ends with the last 5 lines of the child's stderr", async () => {
  const { child, messages } = await busy({ onChild: (c) => (c.stderr = "l1\nl2\nl3\nl4\nl5\nl6\n") });
  child(1).exitNow({ code: 2, signal: null });
  assert.equal(messages[0]!.msg.reason, "crashed: exited with code 2\nl2\nl3\nl4\nl5\nl6");
});

test("a crash while spawning yields an interrupted message and the resident hibernates", () => {
  const { manager, child, messages, start } = setup({ onChild: (c) => void c.hold("prompt") });
  manager.spawn(start(1), "hello");
  child(1).exitNow({ code: 1, signal: null });
  assert.equal(manager.state(1), "hibernated");
  assert.deepEqual(messages.map((m) => [m.msg.kind, m.msg.reason]), [["interrupted", "crashed: exited with code 1\nboom on stderr"]]);
});

test("a rejected first message stops the child and yields an interrupted message saying so", async () => {
  let reject!: (err: Error) => void;
  const { manager, child, messages, start } = setup({ onChild: (c) => (reject = c.hold("prompt").reject) });
  manager.spawn(start(1), "hello");
  reject(new Error("bad"));
  await tick();
  assert.equal(child(1).stopped, 1);
  assert.equal(manager.state(1), "hibernated");
  assert.match(messages[0]!.msg.reason!, /^crashed: the first message was not accepted: bad/);
});

test("an idle child that exits leaves the resident hibernated without a message", async () => {
  const { manager, child, messages } = await idle();
  child(1).exitNow({ code: 1, signal: null });
  assert.equal(manager.state(1), "hibernated");
  assert.deepEqual(messages, []);
});

// --- kill -------------------------------------------------------------------------------------

/** A resident in `state`, with the child that runs it (if any). */
async function residentIn(t: TestContext, state: ResidentState) {
  switch (state) {
    case "spawning": {
      const s = setup({ onChild: (c) => void c.hold("prompt") });
      s.manager.spawn(s.start(1), "hello");
      return { ...s, running: s.child(1) };
    }
    case "busy": {
      const s = await busy();
      return { ...s, running: s.child(1) };
    }
    case "idle": {
      const s = await idle();
      return { ...s, running: s.child(1) };
    }
    case "stopping": {
      const s = await hibernated(t, { onChild: (c) => (c.exitOnStop = false) });
      const running = s.child(1);
      setImmediate(() => running.exitNow({ code: null, signal: "SIGTERM" }));
      return { ...s, running };
    }
    case "hibernated": {
      const s = await hibernated(t);
      return { ...s, running: undefined };
    }
    case "waking": {
      const s = await hibernated(t, { onChild: (c, revive) => void (revive && c.hold("prompt")) });
      s.manager.send(1, "hi", "steer").catch(() => {});
      await tick();
      return { ...s, running: s.child(1) };
    }
    default:
      throw new Error(state);
  }
}

for (const state of ["spawning", "busy", "idle", "stopping", "hibernated", "waking"] as const) {
  test(`kill in state ${state} stops the process, records the end and drops the resident from views and count`, async (t) => {
    const s = await residentIn(t, state);
    assert.equal(s.manager.state(1), state);
    const stopsBefore = s.running?.stopped ?? 0;
    await s.manager.kill(1, "leader");
    if (s.running) assert.equal(s.running.stopped, stopsBefore + 1);
    assert.equal(s.manager.state(1), "killed");
    assert.deepEqual(s.ends, [{ id: 1, status: "killed", reason: "leader" }]);
    assert.equal(s.manager.count(), 0);
    assert.deepEqual(s.manager.views(), []);
    assert.equal(s.messages.filter((m) => m.msg.kind === "interrupted").length, 0, "a kill is no crash");
  });
}

test("a kill by the user yields a killed message; by the leader none", async () => {
  const user = await busy();
  await user.manager.kill(1, "user");
  assert.deepEqual(user.messages.map((m) => [m.msg.kind, m.msg.reason]), [["killed", "user"]]);
  assert.deepEqual(user.ends, [{ id: 1, status: "killed", reason: "user" }]);
  const leader = await busy();
  await leader.manager.kill(1, "leader");
  assert.deepEqual(leader.messages, []);
});

test("an unknown resident rejects with no resident aN", async () => {
  const { manager } = setup();
  await assert.rejects(async () => manager.send(7, "x", "steer"), { message: "no resident a7" });
  await assert.rejects(manager.abort(7), { message: "no resident a7" });
  await assert.rejects(manager.kill(7, "user"), { message: "no resident a7" });
  assert.equal(manager.has(7), false);
});

test("a killed resident rejects sends, aborts and kills with aN was killed", async () => {
  const { manager } = await idle();
  await manager.kill(1, "leader");
  assert.equal(manager.has(1), true);
  await assert.rejects(manager.send(1, "x", "steer"), { message: "a1 was killed" });
  await assert.rejects(manager.abort(1), { message: "a1 was killed" });
  await assert.rejects(manager.kill(1, "user"), { message: "a1 was killed" });
});

// --- cap, load --------------------------------------------------------------------------------

test("spawn number 31 throws the cap error; after one kill it succeeds", async () => {
  const { manager, start } = setup();
  for (let id = 1; id <= MAX_RESIDENTS; id++) manager.spawn(start(id), "hi");
  assert.throws(() => manager.spawn(start(31), "hi"), { message: "resident cap reached (30): kill a resident first" });
  await manager.kill(3, "user");
  manager.spawn(start(31), "hi");
  assert.equal(manager.count(), 30);
});

test("load enters residents as hibernated in order, counted toward the cap", () => {
  const { manager, started, start } = setup();
  manager.load([{ start: start(4), reportedUsage: [] }, { start: start(2, { label: "x" }), reportedUsage: [] }]);
  assert.deepEqual(manager.views().map((v) => [v.id, v.state, v.label]), [["a4", "hibernated", undefined], ["a2", "hibernated", "x"]]);
  assert.equal(manager.count(), 2);
  assert.equal(started.length, 0, "no process until a message arrives");
});

// --- shutdown ---------------------------------------------------------------------------------

test("shutdown with 2 busy and 3 idle residents returns the busy IDs and stops every child", async () => {
  const { manager, started, start } = setup();
  for (let id = 1; id <= 5; id++) manager.spawn(start(id), "hi");
  await tick();
  for (const id of [2, 3, 5]) {
    const c = started.find((s) => s.id === id)!.child;
    c.sendMessage("reply", "ok");
    c.emit({ type: "agent_settled", aborted: false });
  }
  const cut = await manager.shutdown("quit");
  assert.deepEqual(cut.sort(), [1, 4]);
  assert.ok(started.every((s) => s.child.stopped === 1));
  assert.ok(manager.views().every((v) => v.state === "hibernated"));
});

test("messages arriving during shutdown still go to onMessage", async () => {
  const { manager, child, messages } = await busy({ onChild: (c) => (c.exitOnStop = false) });
  const done = manager.shutdown("reload");
  child(1).sendMessage("reply", "just made it");
  child(1).exitNow({ code: null, signal: "SIGTERM" });
  await done;
  assert.deepEqual(messages.map((m) => [m.msg.kind, m.msg.text]), [["reply", "just made it"]]);
});

test("shutdown does not count a turn that settled during the stop as cut", async () => {
  const { manager, child } = await busy({ onChild: (c) => (c.exitOnStop = false) });
  const done = manager.shutdown("reload");
  child(1).sendMessage("reply", "done");
  child(1).emit({ type: "agent_settled", aborted: false });
  child(1).exitNow({ code: null, signal: "SIGTERM" });
  assert.deepEqual(await done, []);
});

// --- usage ------------------------------------------------------------------------------------

test("usage deltas summed over three turns equal the child session's total", async () => {
  let total = 0;
  const { manager, child, usages } = await busy({ sessionUsage: () => (total ? { costUsd: total, byModel: [modelUsage(total)] } : undefined) });
  for (const cost of [0.1, 0.25, 0.05]) {
    total += cost;
    child(1).sendMessage("reply", "ok");
    child(1).emit({ type: "agent_settled", aborted: false });
    if (cost !== 0.05) await manager.send(1, "again", "steer");
  }
  const sum = usages.flatMap((u) => u.delta).reduce((a, d) => a + d.usage.cost.total, 0);
  assert.equal(usages.length, 3);
  assert.ok(Math.abs(sum - total) < 1e-12);
});

test("usage already reported at load is the baseline of the first delta", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, child, usages, start } = setup({ sessionUsage: () => ({ costUsd: 0.5, byModel: [modelUsage(0.5)] }) });
  manager.load([{ start: start(1), reportedUsage: [modelUsage(0.2)] }]);
  await manager.send(1, "hi", "steer");
  child(1).sendMessage("reply", "ok");
  child(1).emit({ type: "agent_settled", aborted: false });
  assert.equal(usages.length, 1);
  assert.ok(Math.abs(usages[0]!.delta[0]!.usage.cost.total - 0.3) < 1e-12);
});

test("usage is reported when the child stops", async () => {
  const { child, usages } = await busy({ sessionUsage: () => ({ costUsd: 0.1, byModel: [modelUsage(0.1)] }) });
  assert.equal(usages.length, 0);
  child(1).exitNow({ code: null, signal: "SIGKILL" });
  assert.deepEqual(usages.map((u) => u.delta.map((d) => d.usage.cost.total)), [[0.1]]);
});

test("only models with new usage get a delta", async () => {
  let byModel = [modelUsage(0.1), modelUsage(0.2, 200, "haiku")];
  const { manager, child, usages } = await busy({ sessionUsage: () => ({ costUsd: 0, byModel }) });
  child(1).emit({ type: "agent_settled", aborted: false });
  await manager.send(1, "again", "steer");
  byModel = [modelUsage(0.1), modelUsage(0.3, 300, "haiku")];
  child(1).emit({ type: "agent_settled", aborted: false });
  assert.deepEqual(usages.map((u) => u.delta.map((d) => d.model)), [["opus", "haiku"], ["haiku"]]);
  assert.ok(Math.abs(usages[1]!.delta[0]!.usage.cost.total - 0.1) < 1e-12);
});

test("usageDelta subtracts every field", () => {
  const d = usageDelta(modelUsage(0.5, 500).usage, modelUsage(0.2, 200).usage);
  assert.equal(d.input, 300);
  assert.equal(d.totalTokens, 300);
  assert.ok(Math.abs(d.cost.total - 0.3) < 1e-12);
});

// --- subtree reports (middle residents) ----------------------------------------------------------

const report = (c: FakeChild, running: number, below = running) =>
  c.emitUi({ method: "setStatus", statusKey: SUBTREE_STATUS_KEY, statusText: JSON.stringify({ v: 1, running, below }) });

test("a subtree report updates the resident's view; malformed reports and other requests are ignored", async () => {
  const { manager, child, messages } = await busy();
  report(child(1), 2, 4);
  child(1).emitUi({ method: "setStatus", statusKey: SUBTREE_STATUS_KEY, statusText: "nope" });
  child(1).emitUi({ method: "notify", message: "hi" });
  assert.deepEqual(manager.views()[0]!.report, { v: 1, running: 2, below: 4 });
  assert.deepEqual(manager.reports(), [{ v: 1, running: 2, below: 4 }]);
  assert.deepEqual(messages, [], "reports are no agent messages");
});

test("a turn that settles without send_to_leader while its own tasks run yields no implicit message", async () => {
  const { manager, child, messages } = await busy();
  report(child(1), 1);
  child(1).emit({ type: "agent_settled", aborted: false });
  await tick();
  assert.deepEqual(messages, []);
  assert.equal(manager.state(1), "idle");
});

test("an idle resident whose own tasks run does not hibernate after idleMs", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, child } = await busy({ idleMs: 200 });
  report(child(1), 1);
  child(1).emit({ type: "agent_settled", aborted: false });
  await tick();
  t.mock.timers.tick(1000);
  assert.equal(child(1).stopped, 0);
  assert.equal(manager.state(1), "idle");
});

test("an idle resident hibernates idleMs after its report drops to running 0", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, child } = await busy({ idleMs: 200 });
  report(child(1), 1);
  child(1).emit({ type: "agent_settled", aborted: false });
  await tick();
  t.mock.timers.tick(500);
  report(child(1), 0);
  t.mock.timers.tick(199);
  assert.equal(child(1).stopped, 0);
  t.mock.timers.tick(1);
  assert.equal(child(1).stopped, 1);
  assert.equal(manager.state(1), "hibernated");
  assert.equal(manager.views()[0]!.report, undefined, "the report ends with the process");
});

test("a new report with running tasks stops the idle countdown", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, child } = await idle({ idleMs: 200 });
  t.mock.timers.tick(100);
  report(child(1), 1);
  t.mock.timers.tick(500);
  assert.equal(child(1).stopped, 0);
  assert.equal(manager.state(1), "idle");
});
