import { test } from "node:test";
import assert from "node:assert/strict";
import { SubagentManager } from "./manager.ts";
import type { ModelUsage, SessionUsage } from "./cost.ts";
import { type ResultDetails, type StartRecord, SUBTREE_STATUS_KEY } from "./protocol.ts";
import { FakeChild } from "./test-child.ts";

function setup(sessionUsage?: (file: string, fallbackModel?: string) => SessionUsage | undefined) {
  const children = new Map<number, FakeChild>();
  const results: ResultDetails[] = [];
  const usages: Array<{ id: number; usage: ModelUsage[] }> = [];
  let changes = 0;
  let t = 1_000_000;
  const manager = new SubagentManager({
    startChild: (s) => {
      const c = new FakeChild();
      children.set(s.id, c);
      return c;
    },
    prompt: (s) => `task: ${s.task}`,
    onResult: (r) => results.push(r),
    onChange: () => changes++,
    now: () => (t += 1000),
    graceMs: 100,
    sessionUsage: sessionUsage ?? (() => undefined),
    onUsage: (s, usage) => usages.push({ id: s.id, usage }),
  });
  const start = (id: number, extra: Partial<StartRecord> = {}): StartRecord => ({
    id,
    scenario: "review",
    kind: "task",
    task: `task ${id}`,
    startedAt: 1_000_000,
    taskMessageId: `m${id}`,
    ...extra,
  });
  return { manager, children, results, usages, start, changes: () => changes };
}

const tick = () => new Promise((r) => setImmediate(r));

const modelUsage = (total: number): ModelUsage => ({
  provider: "anthropic",
  model: "opus",
  usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total } },
});

test("a result records the cost of the child's session file and reports its usage once; none when it is unknown", async () => {
  const files: Array<[string, string | undefined]> = [];
  const { manager, children, results, usages, start } = setup((file, fallback) => (files.push([file, fallback]), { costUsd: 0.0641, byModel: [modelUsage(0.0641)] }));
  manager.spawn(start(1, { model: "anthropic/opus" }));
  await tick();
  children.get(1)!.sendResult("ok", "done");
  children.get(1)!.sendResult("ok", "again"); // a second result is ignored
  assert.deepEqual(files, [["/s/child.jsonl", "anthropic/opus"]]);
  assert.equal(results[0]!.costUsd, 0.0641);
  assert.deepEqual(usages, [{ id: 1, usage: [modelUsage(0.0641)] }]);

  const none = setup();
  none.manager.spawn(none.start(2));
  await tick();
  none.children.get(2)!.sendResult("ok", "done");
  assert.equal("costUsd" in none.results[0]!, false);
  assert.deepEqual(none.usages, []);
});

test("shutdown reports the usage of children it aborts", async () => {
  const { manager, usages, start } = setup(() => ({ costUsd: 0.01, byModel: [modelUsage(0.01)] }));
  manager.spawn(start(1));
  await tick();
  const ended = await manager.shutdown("leader_exit");
  assert.equal(ended[0]!.envelope.body.status, "aborted");
  assert.deepEqual(usages.map((u) => u.id), [1]);
});

test("spawn sends the prompt, tracks progress from tool calls, and reports the child's result once", async () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  const c = children.get(1)!;
  assert.deepEqual(c.requests.map((r) => r.type), ["prompt", "get_state"]);
  assert.equal(c.requests[0]!.fields!.message, "task: task 1");
  assert.equal(manager.views()[0]!.state, "spawning");
  await tick();
  assert.equal(manager.views()[0]!.state, "busy");

  c.emit({ type: "tool_execution_start", toolName: "codemode", args: { code: "// intent: read the auth code\nreturn 1" } });
  c.emit({ type: "tool_execution_start", toolName: "bash", args: { command: "ls -la" } });
  assert.equal(manager.views()[0]!.line, "bash ls -la");
  assert.deepEqual(manager.views()[0]!.progress, ["read the auth code", "bash ls -la"]);

  c.sendResult("ok", "all good");
  c.emit({ type: "agent_settled", aborted: false });
  assert.equal(results.length, 1);
  const r = results[0]!;
  assert.equal(r.agentId, "a1");
  assert.equal(r.resultId, "a1");
  assert.equal(r.envelope.body.status, "ok");
  assert.equal(r.envelope.reply_to, "m1");
  assert.equal(r.envelope.from, "agent:a1");
  assert.equal(r.childSessionFile, "/s/child.jsonl");
  assert.equal(c.stopped, 1, "the process is reaped after its result");
  assert.equal(manager.size, 0);
});

test("a child that settles without send_to_leader fails", () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  children.get(1)!.emit({ type: "agent_settled", aborted: false });
  assert.equal(results[0]!.envelope.body.status, "failed");
  assert.match(results[0]!.envelope.body.summary, /without calling send_to_leader/);
});

test("a child that exits without a result fails, with the exit and stderr in the summary", () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  children.get(1)!.exitNow({ code: 3, signal: null });
  assert.equal(results.length, 1);
  assert.equal(results[0]!.envelope.body.status, "failed");
  assert.match(results[0]!.envelope.body.summary, /exited with code 3 without a result\nboom on stderr/);
});

test("kill: a killed result with who killed it; a later result is ignored", async () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  const r = await manager.kill(1, "user");
  assert.equal(r?.envelope.body.status, "killed");
  assert.equal(r?.envelope.body.reason, "user");
  children.get(1)!.sendResult("ok", "too late");
  assert.equal(results.length, 1);
  assert.equal(await manager.kill(1, "user"), undefined, "not live anymore");
});

test("kill race: a result that arrives before the process is gone wins", async () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  const c = children.get(1)!;
  c.exitOnStop = false;
  const killing = manager.kill(1, "leader");
  c.sendResult("ok", "made it");
  c.exitNow({ code: null, signal: "SIGTERM" });
  const r = await killing;
  assert.equal(r?.envelope.body.status, "ok");
  assert.deepEqual(results.map((x) => x.envelope.body.status), ["ok"]);
});

test("shutdown: unfinished children end aborted with the reason, not through onResult; a result arriving meanwhile wins", async () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  manager.spawn(start(2));
  const c2 = children.get(2)!;
  c2.exitOnStop = false;
  const done = manager.shutdown("reload");
  c2.sendResult("error", "partial");
  c2.exitNow();
  const ended = await done;
  assert.equal(results.length, 0);
  const by = Object.fromEntries(ended.map((r) => [r.agentId, r.envelope.body]));
  assert.equal(by.a1!.status, "aborted");
  assert.equal(by.a1!.reason, "reload");
  assert.equal(by.a2!.status, "error");
  assert.equal(manager.size, 0);
});

// --- subtree reports and waiting (middle agents) -------------------------------------------------

/** A child's subtree report, as pi writes `ctx.ui.setStatus(SUBTREE_STATUS_KEY, …)`. */
const report = (c: FakeChild, running: number, below = running) =>
  c.emitUi({ method: "setStatus", statusKey: SUBTREE_STATUS_KEY, statusText: JSON.stringify({ v: 1, running, below }) });

test("a subtree report updates the child's view and calls onChange", async () => {
  const { manager, children, start, changes } = setup();
  manager.spawn(start(1));
  await tick();
  assert.equal(manager.view(1)!.report, undefined);
  const before = changes();
  report(children.get(1)!, 2, 5);
  assert.deepEqual(manager.view(1)!.report, { v: 1, running: 2, below: 5 });
  assert.equal(changes(), before + 1);
});

test("a malformed report and other UI requests are ignored; the last good report is kept", async () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  await tick();
  const c = children.get(1)!;
  report(c, 1, 2);
  c.emitUi({ method: "setStatus", statusKey: SUBTREE_STATUS_KEY, statusText: "{not json" });
  c.emitUi({ method: "setStatus", statusKey: SUBTREE_STATUS_KEY, statusText: JSON.stringify({ v: 1, running: -1, below: 0 }) });
  c.emitUi({ method: "setStatus", statusKey: SUBTREE_STATUS_KEY });
  c.emitUi({ method: "setStatus", statusKey: "other", statusText: JSON.stringify({ v: 1, running: 9, below: 9 }) });
  c.emitUi({ method: "notify", message: "hi" });
  assert.deepEqual(manager.view(1)!.report, { v: 1, running: 1, below: 2 });
  assert.equal(results.length, 0, "reports produce no result");
});

test("a child that settles without a result while its report has running tasks is waiting, not failed", async () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  await tick();
  const c = children.get(1)!;
  report(c, 2);
  c.emit({ type: "agent_settled", aborted: false });
  assert.equal(results.length, 0);
  assert.equal(manager.view(1)!.state, "waiting");
  assert.equal(manager.view(1)!.line, "waiting for 2 subagents");
  assert.equal(c.stopped, 0, "the process keeps running");
});

test("a waiting child's later result is its result", async () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  await tick();
  const c = children.get(1)!;
  report(c, 1);
  c.emit({ type: "agent_settled", aborted: false });
  report(c, 0);
  c.emit({ type: "turn_start" });
  assert.equal(manager.view(1)!.state, "busy");
  c.sendResult("ok", "all subtasks done");
  c.emit({ type: "agent_settled", aborted: false });
  assert.deepEqual(results.map((r) => [r.envelope.body.status, r.envelope.body.summary]), [["ok", "all subtasks done"]]);
});

test("a waiting child that later settles with running 0 and no result fails as before", async () => {
  const { manager, children, results, start } = setup();
  manager.spawn(start(1));
  await tick();
  const c = children.get(1)!;
  report(c, 1);
  c.emit({ type: "agent_settled", aborted: false });
  report(c, 0);
  c.emit({ type: "turn_start" });
  c.emit({ type: "agent_settled", aborted: false });
  assert.equal(results.length, 1);
  assert.equal(results[0]!.envelope.body.status, "failed");
  assert.match(results[0]!.envelope.body.summary, /ended without calling send_to_leader/);
});

test("running counts every live task, waiting ones included; reports lists the children's last reports", async () => {
  const { manager, children, start } = setup();
  manager.spawn(start(1));
  manager.spawn(start(2));
  manager.spawn(start(3));
  await tick();
  report(children.get(1)!, 1, 4);
  children.get(1)!.emit({ type: "agent_settled", aborted: false });
  report(children.get(2)!, 0, 0);
  assert.equal(manager.view(1)!.state, "waiting");
  assert.equal(manager.running(), 3);
  assert.deepEqual(manager.reports(), [{ v: 1, running: 1, below: 4 }, { v: 1, running: 0, below: 0 }]);
  children.get(3)!.sendResult("ok", "done");
  assert.equal(manager.running(), 2);
});
