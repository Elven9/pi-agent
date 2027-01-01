import { test } from "node:test";
import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { type ExtensionAPI, type ExtensionFactory, SessionManager } from "@earendil-works/pi-coding-agent";
import { makeSession, type TestSessionOptions } from "../tool-ref/test-harness.ts";
import { ROLE_CHANNEL, SCENARIO_CHANNEL } from "../shared/protocol.ts";
import { createRegistry, defineRole, getRole, getScenario, type Registry, roleNames, scenarioNames } from "../shared/profiles/index.ts";
import { registerChild } from "./child.ts";
import { depthSection } from "./depth.ts";
import subagent, { childArgs, residentChildEnv, spawnableRoles, type SubagentOptions, taskChildEnv } from "./index.ts";
import { ENTRY, RESIDENT_ENTRY, type ResidentStartRecord, type StartRecord } from "./protocol.ts";
import { FakeChild } from "./test-child.ts";

/**
 * Spawning by role (design 2027-01-north-kestrel, plan subagent): the `role` parameter and its
 * allowlist, general children, depth from the profile fields and which children may spawn.
 * Sessions use the real registry unless a test needs a role it does not have.
 */

const TOOLS = ["subagent_spawn", "subagent_kill", "subagent_restart", "subagent_get", "subagent_grep", "subagent_send", "subagent_abort", "subagent_list"];

const announceScenario = (name: string): ExtensionFactory => (pi) => void pi.on("session_start", () => pi.events.emit(SCENARIO_CHANNEL, { name }));

const call = (name: string, args: object, id: string) =>
  fauxAssistantMessage([fauxToolCall(name, args as Parameters<typeof fauxToolCall>[1], { id })], { stopReason: "toolUse" });

/** pi's API with registerTool recorded (the last registration of each name wins, as in pi). */
function recordTools(pi: ExtensionAPI, tools: Map<string, any>): ExtensionAPI {
  return new Proxy(pi, {
    get(target, key) {
      if (key === "registerTool") return (t: any) => (tools.set(t.name, t), target.registerTool(t));
      const v = Reflect.get(target, key);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** A top-level session with fake children; `scenario`: announced at session start, as the scenario profile extension does. */
async function leader(opts: Partial<TestSessionOptions> & { scenario?: string } = {}, subagentOptions: SubagentOptions = {}) {
  const tools = new Map<string, any>();
  const starts: StartRecord[] = [];
  const residentStarts: ResidentStartRecord[] = [];
  const children = new Map<number, FakeChild>();
  const notified: string[] = [];
  const base: Record<string, unknown> = { notify: (m: string) => void notified.push(m), confirm: async () => true, theme: { fg: (_c: string, s: string) => s, bold: (s: string) => s } };
  const ui = new Proxy(base, { get: (t, k) => (k in t ? t[k as string] : k === "then" ? undefined : () => undefined) });
  const { scenario, ...rest } = opts;
  const made = await makeSession({
    tools: TOOLS,
    bindings: { uiContext: ui as any, mode: "rpc" },
    extensions: [
      ...(scenario ? [announceScenario(scenario)] : []),
      (pi) =>
        subagent(recordTools(pi, tools), {
          child: false,
          graceMs: 50,
          startChild: (start) => {
            starts.push(start);
            const c = new FakeChild();
            children.set(start.id, c);
            return c;
          },
          startResident: (start) => {
            residentStarts.push(start);
            return new FakeChild();
          },
          ...subagentOptions,
        }),
    ],
    ...rest,
  });
  const results = () => (made.session.messages as any[]).filter((m) => m.role === "toolResult").map((m) => [m.content[0]?.text as string, m.isError === true] as const);
  return { ...made, tools, starts, residentStarts, children, notified, results };
}

/** Child side: what a subagent registers, with `start(role)` announcing its role and running session_start. */
function fakeChild(env: NodeJS.ProcessEnv, options: SubagentOptions = {}) {
  const tools = new Map<string, any>();
  const handlers = new Map<string, Array<(event: any, ctx?: any) => unknown>>();
  const listeners = new Map<string, Array<(data: unknown) => void>>();
  const pi = {
    registerTool: (t: any) => void tools.set(t.name, t),
    registerCommand: () => {},
    registerFlag: () => {},
    getFlag: () => undefined,
    registerMessageRenderer: () => {},
    getActiveTools: () => [],
    getAllTools: () => [],
    appendEntry: () => {},
    sendMessage: () => {},
    on: (event: string, fn: (event: any, ctx?: any) => unknown) => void handlers.set(event, [...(handlers.get(event) ?? []), fn]),
    events: { on: (channel: string, fn: (data: unknown) => void) => (listeners.set(channel, [...(listeners.get(channel) ?? []), fn]), () => {}) },
  } as unknown as ExtensionAPI;
  subagent(pi, { child: true, env, ...options });
  const ctx = { sessionManager: { getEntries: () => [], getBranch: () => [], getSessionFile: () => undefined, getHeader: () => undefined, getSessionId: () => "s" }, hasUI: false, ui: {} };
  const start = (role?: string) => {
    if (role !== undefined) for (const fn of listeners.get(ROLE_CHANNEL) ?? []) fn({ name: role });
    for (const fn of handlers.get("session_start") ?? []) fn({ type: "session_start", reason: "startup" }, ctx);
  };
  const depthSectionText = () => {
    const systemPromptOptions = { sections: {} as Record<string, string> };
    for (const fn of handlers.get("before_agent_start") ?? []) fn({ type: "before_agent_start", systemPromptOptions });
    return systemPromptOptions.sections["pi-agent-depth"];
  };
  return { tools, start, depthSectionText };
}

// ── spawnableRoles ──

test("spawnableRoles: top level without a scenario every role, with one its roles; a subagent its role's roles", () => {
  assert.deepEqual(spawnableRoles({ subagent: false }), roleNames());
  assert.deepEqual(spawnableRoles({ subagent: false }, ["a", "b"]), ["a", "b"]);
  assert.deepEqual(spawnableRoles({ scenario: getScenario("code-lead"), subagent: false }), ["code-writer", "debugger"]);
  assert.deepEqual(spawnableRoles({ scenario: { name: "s", systemPrompt: "p", tools: [] }, subagent: false }), []);
  assert.deepEqual(spawnableRoles({ role: getRole("debugger"), subagent: true }), ["debugger"]);
  assert.deepEqual(spawnableRoles({ role: getRole("code-writer"), subagent: true }), []);
});

// ── the role parameter at the top level ──

test("code-lead session: the spawn enum is the scenario's roles, the description lists each with its description", async () => {
  const s = await leader({ scenario: "code-lead" });
  const spawn = s.tools.get("subagent_spawn");
  assert.deepEqual(spawn.parameters.properties.role.enum, getScenario("code-lead").roles);
  for (const name of getScenario("code-lead").roles!) assert.ok(spawn.description.includes(`- ${name}: ${getRole(name).description}`), spawn.description);
  assert.doesNotMatch(spawn.description, /- the-sculptor/);
  assert.match(spawn.description, /Leave `role` out to start a general pi agent/);
  assert.equal("scenario" in spawn.parameters.properties, false);
  s.session.dispose();
});

test("code-lead session: role the-sculptor fails with the allowlist error; leaving role out spawns a general agent", async () => {
  const s = await leader({ scenario: "code-lead" });
  s.faux.setResponses([
    call("subagent_spawn", { role: "the-sculptor", task: "design it" }, "s1"),
    call("subagent_spawn", { task: "anything" }, "s2"),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("go");
  assert.deepEqual(s.results()[0], ['Role "the-sculptor" is not spawnable here. Spawnable: code-writer, debugger (or leave role out for a general agent)', true]);
  assert.match(s.results()[1]![0], /^Started subagent a1 \(general\)/);
  assert.equal(s.starts.length, 1);
  assert.equal("role" in s.starts[0]!, false);
  assert.equal("scenario" in s.starts[0]!, false);
  s.session.dispose();
});

test("sculptor-lead session: depth 2 at start, spawn enum the-sculptor, debugger", async () => {
  const s = await leader({ scenario: "sculptor-lead" });
  assert.deepEqual(s.tools.get("subagent_spawn").parameters.properties.role.enum, ["the-sculptor", "debugger"]);
  await s.session.prompt("/depth");
  assert.equal(s.notified.at(-1), "depth 2 (profile)");
  s.session.dispose();
});

test("code-lead session: depth 1; its code-writer children get depth 0 and cannot spawn", async () => {
  const s = await leader({ scenario: "code-lead" });
  await s.session.prompt("/depth");
  assert.equal(s.notified.at(-1), "depth 1 (profile)");
  s.faux.setResponses([call("subagent_spawn", { role: "code-writer", task: "implement" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  const start = s.starts[0]!;
  assert.deepEqual([start.role, start.depth], ["code-writer", 0]);
  const child = fakeChild(taskChildEnv(start, "lead-1", {}));
  child.start("code-writer");
  assert.deepEqual([...child.tools.keys()], ["codemode", "send_to_leader"]);
  s.session.dispose();
});

test("top-level session without a scenario: every registered role is spawnable", async () => {
  const s = await leader();
  assert.deepEqual(s.tools.get("subagent_spawn").parameters.properties.role.enum, roleNames());
  s.faux.setResponses([...roleNames().map((r, i) => call("subagent_spawn", { role: r, task: "t" }, `s${i}`)), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  assert.deepEqual(s.starts.map((st) => st.role), roleNames());
  s.session.dispose();
});

test("a scenario without roles: no role parameter; the description says to leave role out", async () => {
  const registry = createRegistry([{ name: "solo", systemPrompt: "p", tools: [] }], roleNames().map(getRole));
  const s = await leader({ scenario: "solo" }, { registry });
  const spawn = s.tools.get("subagent_spawn");
  assert.equal("role" in spawn.parameters.properties, false);
  assert.match(spawn.description, /You may spawn no role: leave `role` out to start a general pi agent/);
  s.faux.setResponses([call("subagent_spawn", { role: "debugger", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  assert.deepEqual(s.results()[0], ['Role "debugger" is not spawnable here. Spawnable: none (or leave role out for a general agent)', true]);
  s.session.dispose();
});

test("subagent_spawn with scenario: \"code-writer\" fails with use role; nothing starts", async () => {
  const s = await leader();
  s.faux.setResponses([call("subagent_spawn", { scenario: "code-writer", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  assert.deepEqual(s.results(), [["Unknown parameter scenario: use role", true]]);
  assert.equal(s.starts.length, 0);
  s.session.dispose();
});

// ── general children ──

test("a general child spawned from a depth-3 leader records depth 0, gets PI_AGENT_DEPTH 0 and has no subagent_spawn", async () => {
  const s = await leader({ flags: { depth: "3" } });
  s.faux.setResponses([call("subagent_spawn", { task: "anything" }, "s1"), call("subagent_spawn", { role: "debugger", task: "scan" }, "s2"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  const [general, role] = s.starts;
  const recorded = s.sessionManager.getEntries().filter((e: any) => e.customType === ENTRY.start).map((e: any) => e.data.depth);
  assert.deepEqual(recorded, [0, 2], "a role child still gets depth − 1");
  const env = taskChildEnv(general!, "lead-1", { PI_AGENT_DEPTH: "3" });
  assert.equal(env.PI_AGENT_DEPTH, "0");
  assert.ok(childArgs(general!, {}, undefined).includes("+codemode"), "a general child keeps --tools +codemode");
  assert.ok(childArgs(role!, {}, undefined).join(" ").includes("--role debugger"));
  const child = fakeChild(env);
  child.start();
  assert.equal(child.tools.has("subagent_spawn"), false);
  s.session.dispose();
});

test("a general resident spawned from a depth-3 leader records depth 0 and gets PI_AGENT_DEPTH 0", async () => {
  const s = await leader({ flags: { depth: "3" } });
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "stay" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  assert.equal(s.residentStarts[0]!.depth, 0);
  assert.equal(residentChildEnv(s.residentStarts[0]!, { PI_AGENT_DEPTH: "3" }).PI_AGENT_DEPTH, "0");
  s.session.dispose();
});

// ── child depth and spawning ──

const CAPPED = defineRole({ ...getRole("debugger"), name: "capped", maxDepth: 1 });
const CAPPED_REGISTRY: Registry = createRegistry(scenarioNames().map(getScenario), [...roleNames().map(getRole), CAPPED]);

test("a child with maxDepth 1 spawned at depth 3 runs at depth 1", () => {
  const f = fakeChild({ PI_AGENT_DEPTH: "3" }, { registry: CAPPED_REGISTRY });
  f.start("capped");
  assert.equal(f.depthSectionText(), depthSection(1, "subagent"));
  const listeners: Array<(data: unknown) => void> = [];
  const pi = { registerTool: () => {}, on: () => {}, getActiveTools: () => [], getAllTools: () => [], events: { on: (_c: string, fn: (d: unknown) => void) => void listeners.push(fn) } } as unknown as ExtensionAPI;
  const child = registerChild(pi, { PI_AGENT_DEPTH: "3" }, { getRole: CAPPED_REGISTRY.getRole });
  for (const fn of listeners) fn({ name: "capped" });
  assert.deepEqual(child.depth(), { value: 1, source: "profile" });
});

test("a role child at depth 2 with roles: [] has no subagent_spawn; with roles: [\"debugger\"] only debugger tasks", () => {
  const writer = fakeChild({ PI_AGENT_DEPTH: "2" });
  writer.start("code-writer");
  assert.equal(writer.tools.has("subagent_spawn"), false);
  const dbg = fakeChild({ PI_AGENT_DEPTH: "2" });
  dbg.start("debugger");
  const spawn = dbg.tools.get("subagent_spawn");
  assert.deepEqual(spawn.parameters.properties.role.enum, ["debugger"]);
  assert.equal("kind" in spawn.parameters.properties, false, "tasks only");
  assert.throws(() => spawn.prepareArguments({ role: "code-writer", task: "t" }), { message: 'Role "code-writer" is not spawnable here. Spawnable: debugger (or leave role out for a general agent)' });
});

test("a debugger task at depth 0 has no spawn tool", () => {
  const f = fakeChild({ PI_AGENT_DEPTH: "0" });
  f.start("debugger");
  assert.deepEqual([...f.tools.keys()], ["codemode", "send_to_leader"]);
});

// ── restart, revive and the user skip the allowlist ──

/** A finished the-sculptor task a1 in a session without a scenario, reopened as a code-lead session. */
async function sculptorTaskInCodeLead() {
  const first = await leader();
  first.faux.setResponses([call("subagent_spawn", { role: "the-sculptor", task: "design it" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await first.session.prompt("go");
  first.faux.setResponses([fauxAssistantMessage(fauxText("noted"))]);
  first.children.get(1)!.sendResult("ok", "done");
  await until(() => first.faux.getPendingResponseCount() === 0);
  await first.session.agent.waitForIdle?.();
  first.session.dispose();
  return leader({ scenario: "code-lead", root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!) });
}

test("/agent restart by the user restarts a role outside the allowlist", async () => {
  const s = await sculptorTaskInCodeLead();
  await s.session.prompt("/agent restart a1");
  assert.equal(s.notified.at(-1), "Restarted a1 as a2 (the-sculptor).");
  assert.deepEqual(s.starts.map((st) => [st.role, st.startedBy]), [["the-sculptor", "user"]]);
  assert.ok(childArgs(s.starts[0]!, {}, undefined).join(" ").includes("--role the-sculptor"));
  s.session.dispose();
});

test("subagent_restart by the model skips the allowlist: the recorded role was allowed at spawn", async () => {
  const s = await sculptorTaskInCodeLead();
  s.faux.setResponses([call("subagent_restart", { id: "a1" }, "r1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("again");
  assert.deepEqual(s.results().at(-1), ["Restarted a1 as a2 (the-sculptor).", false]);
  assert.equal(s.starts[0]!.role, "the-sculptor");
  s.session.dispose();
});

test("restarting a task whose role is no longer registered fails with the unknown role error", async () => {
  const first = await leader();
  first.faux.setResponses([call("subagent_spawn", { role: "the-sculptor", task: "design it" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await first.session.prompt("go");
  first.children.get(1)!.exitNow({ code: 1, signal: null });
  await until(() => first.faux.getPendingResponseCount() === 0);
  first.session.dispose();
  const registry = createRegistry([], ["code-writer", "debugger"].map(getRole).map((r) => ({ ...r, roles: [] })));
  const s = await leader({ root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!) }, { registry });
  await s.session.prompt("/agent restart a1");
  assert.equal(s.notified.at(-1), 'Unknown role "the-sculptor". Roles: code-writer, debugger');
  assert.equal(s.starts.length, 0);
  s.session.dispose();
});

test("a resident running a role outside the allowlist revives with it", async () => {
  const first = await leader();
  first.faux.setResponses([call("subagent_spawn", { kind: "resident", role: "the-sculptor", task: "stay" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await first.session.prompt("go");
  await first.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as any);
  first.session.dispose();
  const s = await leader(
    { scenario: "code-lead", root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!) },
    { residentSessionFile: () => "/sessions/child.jsonl" },
  );
  s.faux.setResponses([call("subagent_send", { id: "a1", message: "go on" }, "m1"), fauxAssistantMessage(fauxText("sent"))]);
  await s.session.prompt("continue");
  assert.equal(s.residentStarts.at(-1)?.role, "the-sculptor");
  const recorded = s.sessionManager.getEntries().filter((e: any) => e.customType === RESIDENT_ENTRY.start);
  assert.equal(recorded.length, 1, "revived, not spawned again");
  s.session.dispose();
});

async function until(check: () => boolean, ms = 2000) {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}
