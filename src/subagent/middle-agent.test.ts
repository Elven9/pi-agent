import { test } from "node:test";
import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { makeSession, type TestSessionOptions } from "../tool-ref/test-harness.ts";
import { ROLE_CHANNEL } from "../shared/protocol.ts";
import { createRegistry, defineRole, getRole, getScenario, type Registry, roleNames, scenarioNames } from "../shared/profiles/index.ts";
import subagent, { middleGraceMs, type SubagentOptions } from "./index.ts";
import { ENTRY, MAX_RUNNING_TASKS_SUBAGENT, type StartRecord, SUBTREE_STATUS_KEY } from "./protocol.ts";
import { FakeChild } from "./test-child.ts";

/**
 * Middle agents (design 2026-12-ember-wren, plan middle-agent): a subagent with depth ≥ 1 leads
 * tasks of its own. In-process with the faux model and fake children; the real process tree is
 * in middle-agent-e2e.test.ts.
 */

const TASK_TOOLS = ["subagent_spawn", "subagent_kill", "subagent_get", "subagent_grep", "subagent_list"];

/** Records what an extension registers; `start(role)` announces a role (or none) and runs session_start, as pi and the scenario profile extension do. */
function fakePi() {
  const tools = new Map<string, any>();
  const commands: string[] = [];
  const renderers: string[] = [];
  const handlers = new Map<string, Array<(event: any, ctx?: any) => unknown>>();
  const listeners = new Map<string, Array<(data: unknown) => void>>();
  const pi = {
    registerTool: (t: any) => void tools.set(t.name, t),
    registerCommand: (name: string) => void commands.push(name),
    registerFlag: () => {},
    getFlag: () => undefined,
    registerMessageRenderer: (name: string) => void renderers.push(name),
    getActiveTools: () => [],
    getAllTools: () => [],
    appendEntry: () => {},
    sendMessage: () => {},
    on: (event: string, fn: (event: any, ctx?: any) => unknown) => void handlers.set(event, [...(handlers.get(event) ?? []), fn]),
    events: { on: (channel: string, fn: (data: unknown) => void) => (listeners.set(channel, [...(listeners.get(channel) ?? []), fn]), () => {}) },
  } as unknown as ExtensionAPI;
  const ctx = { sessionManager: { getEntries: () => [], getBranch: () => [], getSessionFile: () => undefined, getHeader: () => undefined, getSessionId: () => "s" }, hasUI: false, ui: {} };
  const start = (role?: string) => {
    if (role !== undefined) for (const fn of listeners.get(ROLE_CHANNEL) ?? []) fn({ name: role });
    for (const fn of handlers.get("session_start") ?? []) fn({ type: "session_start", reason: "startup" }, ctx);
  };
  return { pi, tools, commands, renderers, start };
}

/** The registered profiles plus "lead-writer", a role that spawns code-writer tasks. */
const LEAD_WRITER = defineRole({ ...getRole("code-writer"), name: "lead-writer", roles: ["code-writer"] });
const REGISTRY: Registry = createRegistry(scenarioNames().map(getScenario), [...roleNames().map(getRole), LEAD_WRITER]);

/** A UI that records every setStatus, setWidget and setFooter call. */
function recordingUi() {
  const calls: Array<[string, string, unknown]> = [];
  const base: Record<string, unknown> = {
    setStatus: (key: string, text: unknown) => void calls.push(["setStatus", key, text]),
    setWidget: (key: string, lines: unknown) => void calls.push(["setWidget", key, lines]),
    setFooter: (f: unknown) => void calls.push(["setFooter", "", f]),
    notify: () => {},
    confirm: async () => true,
    theme: { fg: (_c: string, s: string) => s, bold: (s: string) => s },
  };
  const ui = new Proxy(base, { get: (t, k) => (k in t ? t[k as string] : k === "then" ? undefined : () => undefined) });
  return { ui: ui as any, calls, reports: () => calls.filter(([m, k]) => m === "setStatus" && k === SUBTREE_STATUS_KEY).map(([, , t]) => JSON.parse(String(t))) };
}

/** A middle agent session (child mode, PI_AGENT_DEPTH `depth`) with fake children of its own. */
async function middleSession(
  opts: { depth?: string; env?: NodeJS.ProcessEnv; mode?: "rpc" | "tui"; before?: ExtensionFactory[] } & Partial<TestSessionOptions> = {},
  subagentOptions: SubagentOptions = {},
) {
  // A role that may spawn (debugger lists itself) unless the test announces another.
  const { depth = "1", env = {}, mode = "rpc", before = [announce("debugger")], ...rest } = opts;
  const children = new Map<number, FakeChild>();
  const starts: StartRecord[] = [];
  const r = recordingUi();
  const made = await makeSession({
    tools: ["send_to_leader", ...TASK_TOOLS],
    bindings: { uiContext: r.ui, mode },
    extensions: [
      ...before,
      (pi) =>
        subagent(pi, {
          child: true,
          env: { PI_AGENT_DEPTH: depth, ...env },
          graceMs: 50,
          startChild: (start) => {
            starts.push(start);
            const c = new FakeChild();
            children.set(start.id, c);
            return c;
          },
          ...subagentOptions,
        }),
    ],
    ...rest,
  });
  return { ...made, children, starts, ui: r };
}

/** Announces the child's role at session start, as the scenario profile extension (loaded before subagent) does. */
const announce = (name: string): ExtensionFactory => (pi) => void pi.on("session_start", () => pi.events.emit(ROLE_CHANNEL, { name }));

const call = (name: string, args: object, id: string) =>
  fauxAssistantMessage([fauxToolCall(name, args as Parameters<typeof fauxToolCall>[1], { id })], { stopReason: "toolUse" });

/** Tool results of the session, in order: [text, isError]. */
const toolResults = (session: { messages: unknown[] }) =>
  (session.messages as any[]).filter((m) => m.role === "toolResult").map((m) => [m.content[0]?.text as string, m.isError === true] as const);

async function until(check: () => boolean, ms = 2000) {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

// ── who is a middle agent ──

for (const [kind, env] of [["task", {}], ["resident", { PI_AGENT_SUBAGENT_KIND: "resident", PI_AGENT_SUBAGENT_ID: "a4" }]] as const) {
  test(`a depth-1 ${kind} whose role lists roles registers the task tools next to send_to_leader: no send, abort, restart, commands or renderers`, () => {
    const f = fakePi();
    subagent(f.pi, { child: true, env: { PI_AGENT_DEPTH: "1", ...env } });
    f.start("debugger");
    assert.deepEqual([...f.tools.keys()], ["codemode", "send_to_leader", ...TASK_TOOLS]);
    assert.deepEqual(f.commands, []);
    assert.deepEqual(f.renderers, []);
  });

  test(`a depth-0 ${kind} has exactly today's tool list`, () => {
    const f = fakePi();
    subagent(f.pi, { child: true, env: { PI_AGENT_DEPTH: "0", ...env } });
    f.start("debugger");
    assert.deepEqual([...f.tools.keys()], ["codemode", "send_to_leader"]);
    assert.deepEqual(f.commands, []);
  });

  test(`a depth-2 ${kind} whose role has roles: [] has no subagent_spawn (only send_to_leader)`, () => {
    const f = fakePi();
    subagent(f.pi, { child: true, env: { PI_AGENT_DEPTH: "2", ...env } });
    f.start("code-writer");
    assert.deepEqual([...f.tools.keys()], ["codemode", "send_to_leader"]);
  });

  test(`a general depth-2 ${kind} (no role) never spawns: only send_to_leader`, () => {
    const f = fakePi();
    subagent(f.pi, { child: true, env: { PI_AGENT_DEPTH: "2", ...env } });
    f.start();
    assert.deepEqual([...f.tools.keys()], ["codemode", "send_to_leader"]);
  });
}

test("a role child at depth 2 with roles: [\"code-writer\"] may spawn code-writer tasks only: the enum lists just it", () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: { PI_AGENT_DEPTH: "2" }, registry: REGISTRY });
  f.start("lead-writer");
  const spawn = f.tools.get("subagent_spawn");
  assert.deepEqual(spawn.parameters.properties.role.enum, ["code-writer"]);
  assert.match(spawn.description, new RegExp(`- code-writer: ${getRole("code-writer").description.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.doesNotMatch(spawn.description, /- debugger/);
});

test("a debugger task at depth 1 can spawn debugger tasks only; another role fails with the allowlist error", async () => {
  const s = await middleSession({ depth: "1" });
  s.faux.setResponses([
    call("subagent_spawn", { role: "code-writer", task: "write it" }, "s1"),
    call("subagent_spawn", { role: "debugger", task: "scan the logs" }, "s2"),
    fauxAssistantMessage(fauxText("waiting")),
  ]);
  await s.session.prompt("go");
  assert.deepEqual(toolResults(s.session)[0], ['Role "code-writer" is not spawnable here. Spawnable: debugger (or leave role out for a general agent)', true]);
  assert.deepEqual(s.starts.map((st) => [st.scenario, st.depth]), [["debugger", 0]]);
  s.session.dispose();
});

test("a middle agent's subagent_spawn takes no kind and no label, and speaks of tasks only", () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: { PI_AGENT_DEPTH: "2" } });
  f.start("debugger");
  const spawn = f.tools.get("subagent_spawn");
  assert.deepEqual(Object.keys(spawn.parameters.properties), ["role", "task", "project", "cwd", "model", "thinking"]);
  assert.doesNotMatch(spawn.description + spawn.promptGuidelines.join("\n"), /resident/);
  for (const name of ["subagent_kill", "subagent_get", "subagent_grep", "subagent_list"]) assert.doesNotMatch(f.tools.get(name).description, /resident/, name);
});

test("a middle agent's task: depth − 1 in its start record, recorded in the middle agent's own session", async () => {
  const s = await middleSession({ depth: "2" });
  s.faux.setResponses([call("subagent_spawn", { role: "debugger", task: "part one" }, "s1"), fauxAssistantMessage(fauxText("waiting"))]);
  await s.session.prompt("Task from your leader: do it");
  assert.equal(s.starts.length, 1);
  assert.equal(s.starts[0]!.depth, 1);
  const recorded = s.sessionManager.getEntries().find((e: any) => e.customType === ENTRY.start) as any;
  assert.equal(recorded.data.task, "part one");
  assert.ok(recorded.data.childSessionId, "its child gets a session in the middle agent's subagents folder");
  s.session.dispose();
});

// ── waiting and ending ──

test("a middle task's send_to_leader while two tasks run fails listing them; no result is sent", async () => {
  const s = await middleSession();
  s.faux.setResponses([
    call("subagent_spawn", { task: "one" }, "s1"),
    call("subagent_spawn", { task: "two" }, "s2"),
    call("send_to_leader", { status: "ok", summary: "too early" }, "r1"),
    fauxAssistantMessage(fauxText("waiting")),
  ]);
  await s.session.prompt("go");
  const sent = (s.session.messages as any[]).find((m) => m.role === "toolResult" && m.toolName === "send_to_leader");
  assert.equal(sent.isError, true);
  assert.equal(sent.content[0].text, "2 subagents still running (a1, a2): wait for their results or kill them first");
  assert.equal(sent.details?.body, undefined, "no result body for the parent");
  s.session.dispose();
});

test("a middle task's grandchild result wakes it; its send_to_leader then ends it with the result", async () => {
  const s = await middleSession();
  s.faux.setResponses([call("subagent_spawn", { task: "one" }, "s1"), fauxAssistantMessage(fauxText("waiting for a1"))]);
  await s.session.prompt("go");
  s.faux.setResponses([call("send_to_leader", { status: "ok", summary: "a1 found 3" }, "r1")]);
  s.children.get(1)!.sendResult("ok", "3");
  await until(() => s.faux.getPendingResponseCount() === 0);
  await s.session.agent.waitForIdle?.();
  const roles = (s.session.messages as any[]).map((m) => (m.role === "custom" ? m.customType : m.role));
  assert.ok(roles.includes(ENTRY.result), roles.join(","));
  const sent = (s.session.messages as any[]).find((m) => m.role === "toolResult" && m.toolName === "send_to_leader");
  assert.equal(sent.isError, false);
  assert.deepEqual(sent.details.body, { status: "ok", summary: "a1 found 3" });
  s.session.dispose();
});

test("a middle resident's send_to_leader is allowed while its task runs", async () => {
  const s = await middleSession({ env: { PI_AGENT_SUBAGENT_KIND: "resident", PI_AGENT_SUBAGENT_ID: "a4" } });
  s.faux.setResponses([call("subagent_spawn", { task: "one" }, "s1"), call("send_to_leader", { kind: "reply", text: "started a1" }, "r1")]);
  await s.session.prompt("go");
  const sent = (s.session.messages as any[]).find((m) => m.role === "toolResult" && m.toolName === "send_to_leader");
  assert.equal(sent.isError, false);
  s.session.dispose();
});

test("session end of a middle agent stops its tasks and records them", async () => {
  const s = await middleSession();
  s.faux.setResponses([call("subagent_spawn", { task: "one" }, "s1"), fauxAssistantMessage(fauxText("waiting"))]);
  await s.session.prompt("go");
  await s.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as any);
  assert.equal(s.children.get(1)!.stopped, 1);
  const ends = s.sessionManager.getEntries().filter((e: any) => e.customType === ENTRY.end) as any[];
  assert.deepEqual(ends.map((e) => [e.data.result.agentId, e.data.result.envelope.body.status]), [["a1", "aborted"]]);
  s.session.dispose();
});

test("a middle agent stops its tasks within a shorter grace period than its parent's", () => {
  // Top level: 2000 ms; each level below gives its tasks less than its parent gave it.
  const graces = [3, 2, 1].map(middleGraceMs);
  assert.deepEqual(graces, [1500, 1333, 1000]);
  assert.ok(graces[0]! < 2000);
});

// ── running cap ──

test(`the ${MAX_RUNNING_TASKS_SUBAGENT + 1}th concurrent spawn in a subagent fails with the cap error`, async () => {
  const s = await middleSession();
  const spawns = Array.from({ length: MAX_RUNNING_TASKS_SUBAGENT + 1 }, (_, i) => call("subagent_spawn", { task: `t${i}` }, `s${i}`));
  s.faux.setResponses([...spawns, fauxAssistantMessage(fauxText("waiting"))]);
  await s.session.prompt("go");
  const results = toolResults(s.session);
  assert.equal(s.starts.length, MAX_RUNNING_TASKS_SUBAGENT);
  assert.ok(results.slice(0, -1).every(([, err]) => !err));
  assert.deepEqual(results.at(-1), ["running-task cap reached (10): wait for a result or kill a task", true]);
  s.session.dispose();
});

test("a subagent at the cap spawns again once a task ended", async () => {
  const s = await middleSession();
  const spawns = Array.from({ length: MAX_RUNNING_TASKS_SUBAGENT }, (_, i) => call("subagent_spawn", { task: `t${i}` }, `s${i}`));
  s.faux.setResponses([...spawns, fauxAssistantMessage(fauxText("waiting"))]);
  await s.session.prompt("go");
  s.faux.setResponses([call("subagent_spawn", { task: "next" }, "n1"), fauxAssistantMessage(fauxText("waiting again"))]);
  s.children.get(1)!.sendResult("ok", "done");
  await until(() => s.starts.length === MAX_RUNNING_TASKS_SUBAGENT + 1);
  s.session.dispose();
});

// ── depth at call time ──

test("a role child whose maxDepth lowers its depth to 0 gets no task tools", () => {
  const f = fakePi();
  const registry: Registry = { ...REGISTRY, getRole: (name) => ({ ...getRole(name), maxDepth: 0 }) };
  subagent(f.pi, { child: true, env: { PI_AGENT_DEPTH: "3" }, registry });
  f.start("debugger");
  assert.deepEqual([...f.tools.keys()], ["codemode", "send_to_leader"]);
});

// ── reports ──

test("reports: sent at spawn, on a child's report change and on task end; identical reports are not sent again", async () => {
  const s = await middleSession();
  s.faux.setResponses([call("subagent_spawn", { task: "one" }, "s1"), fauxAssistantMessage(fauxText("waiting"))]);
  await s.session.prompt("go");
  assert.deepEqual(s.ui.reports(), [{ v: 1, running: 1, below: 1 }], "the spawn report, before the turn ended");
  const child = s.children.get(1)!;
  child.emit({ type: "tool_execution_start", toolName: "read", args: { path: "x" } });
  const report = (running: number, below: number) => child.emitUi({ method: "setStatus", statusKey: SUBTREE_STATUS_KEY, statusText: JSON.stringify({ v: 1, running, below }) });
  report(2, 3);
  report(2, 3);
  child.exitNow();
  assert.deepEqual(s.ui.reports(), [
    { v: 1, running: 1, below: 1 },
    { v: 1, running: 1, below: 4 },
    { v: 1, running: 0, below: 0 },
  ]);
  s.session.dispose();
});

for (const mode of ["rpc", "tui"] as const) {
  test(`a middle agent (${mode} mode) emits no setStatus, setWidget or setFooter other than its subtree report`, async () => {
    const s = await middleSession({ mode });
    s.faux.setResponses([call("subagent_spawn", { task: "one" }, "s1"), call("subagent_list", {}, "l1"), fauxAssistantMessage(fauxText("waiting"))]);
    await s.session.prompt("go");
    s.faux.setResponses([call("send_to_leader", { status: "ok", summary: "done" }, "r1")]);
    s.children.get(1)!.sendResult("ok", "3");
    await until(() => s.faux.getPendingResponseCount() === 0);
    await s.session.agent.waitForIdle?.();
    await s.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as any);
    assert.ok(s.ui.calls.length > 0);
    assert.deepEqual(s.ui.calls.filter(([m, k]) => !(m === "setStatus" && k === SUBTREE_STATUS_KEY)), []);
    s.session.dispose();
  });
}

test("a middle agent's subagent_list shows its tasks and no residents line", async () => {
  const s = await middleSession();
  s.faux.setResponses([call("subagent_list", {}, "l0"), call("subagent_spawn", { task: "one" }, "s1"), call("subagent_list", {}, "l1"), fauxAssistantMessage(fauxText("waiting"))]);
  await s.session.prompt("go");
  const lists = (s.session.messages as any[]).filter((m) => m.role === "toolResult" && m.toolName === "subagent_list").map((m) => m.content[0].text);
  assert.equal(lists[0], "No running subagents.");
  assert.match(lists[1], /^a1 task \(general\) · /);
  assert.doesNotMatch(lists[1], /residents/);
  s.session.dispose();
});

test("a depth-0 subagent never reports", async () => {
  const s = await middleSession({ depth: "0", tools: ["send_to_leader"] });
  s.faux.setResponses([call("send_to_leader", { status: "ok", summary: "done" }, "r1")]);
  await s.session.prompt("go");
  assert.deepEqual(s.ui.calls, []);
  s.session.dispose();
});
