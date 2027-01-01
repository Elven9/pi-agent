import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall, getCurrentSystemPrompt, type Context } from "@earendil-works/pi-ai";
import { type ExtensionAPI, type ExtensionFactory, SessionManager } from "@earendil-works/pi-coding-agent";
import { makeSession as makeHarnessSession, type TestSessionOptions } from "../tool-ref/test-harness.ts";
import { ROLE_CHANNEL, SCENARIO_CHANNEL } from "../shared/protocol.ts";
import { createRegistry, getRole, getScenario, roleNames, type Role, type Scenario, scenarioNames } from "../shared/profiles/index.ts";
import { registerChild } from "./child.ts";
import { DEPTH_ENTRY, depthSection } from "./depth.ts";
import subagent, { residentChildEnv, type SubagentOptions, taskChildEnv } from "./index.ts";
import { RESIDENT_ENTRY, type ResidentStartRecord, type StartRecord } from "./protocol.ts";
import { FakeChild } from "./test-child.ts";

const TOOLS = ["subagent_spawn", "subagent_kill", "subagent_restart", "subagent_get", "subagent_grep", "subagent_send", "subagent_abort", "subagent_list"];

/** "preset": a scenario with depth 2 (spawning code-writer) at the top level, a role (code-writer) with maxDepth 2 in a child. */
const PRESET: Scenario = { name: "preset", systemPrompt: "p", tools: [], depth: 2, roles: ["code-writer"] };
const PRESET_ROLE: Role = { ...getRole("code-writer"), name: "preset", maxDepth: 2 };
/** The registered profiles plus the "preset" scenario. */
const REGISTRY = createRegistry([PRESET, ...scenarioNames().map(getScenario)], roleNames().map(getRole));
const lookupRole = (name: string): Role => (name === PRESET_ROLE.name ? PRESET_ROLE : getRole(name));

/** Announces a scenario at session start, as the scenario profile extension (loaded before subagent) does. */
const announce = (name: string): ExtensionFactory => (pi) => void pi.on("session_start", () => pi.events.emit(SCENARIO_CHANNEL, { name }));

function recordingUi() {
  const notified: Array<[string, string | undefined]> = [];
  const base: Record<string, unknown> = {
    notify: (m: string, type?: string) => void notified.push([m, type]),
    confirm: async () => true,
    theme: { fg: (_c: string, s: string) => s, bold: (s: string) => s },
  };
  const ui = new Proxy(base, { get: (t, k) => (k in t ? t[k as string] : k === "then" ? undefined : () => undefined) });
  return { ui: ui as any, notified, last: () => notified.at(-1) };
}

/** A leader session with fake children; `before` extensions load first (e.g. a scenario announcement). */
async function leader(opts: Partial<TestSessionOptions> & { before?: ExtensionFactory[] } = {}, subagentOptions: SubagentOptions = {}) {
  const taskStarts: StartRecord[] = [];
  const residentStarts: Array<{ start: ResidentStartRecord; revive?: { file: string } }> = [];
  const residents = new Map<number, FakeChild[]>();
  const errors: string[] = [];
  let shutdown = false;
  const r = recordingUi();
  const { before = [], ...rest } = opts;
  const made = await makeHarnessSession({
    tools: TOOLS,
    bindings: { uiContext: r.ui, mode: "rpc", shutdownHandler: () => void (shutdown = true) },
    extensions: [
      ...before,
      (pi) =>
        subagent(pi, {
          child: false,
          graceMs: 50,
          registry: REGISTRY,
          stderr: (l) => void errors.push(l),
          startChild: (start) => {
            taskStarts.push(start);
            return new FakeChild();
          },
          startResident: (start, revive) => {
            residentStarts.push({ start, ...(revive && { revive }) });
            const c = new FakeChild();
            residents.set(start.id, [...(residents.get(start.id) ?? []), c]);
            return c;
          },
          ...subagentOptions,
        }),
    ],
    ...rest,
  });
  /** `/depth` without argument: the notified text. */
  const shown = async () => {
    await made.session.prompt("/depth");
    return r.last()?.[0];
  };
  return { ...made, taskStarts, residentStarts, residents, errors, ui: r, shown, isShutdown: () => shutdown };
}

const call = (name: string, args: object, id: string) =>
  fauxAssistantMessage([fauxToolCall(name, args as Parameters<typeof fauxToolCall>[1], { id })], { stopReason: "toolUse" });

const depthEntries = (sm: SessionManager) => sm.getBranch().filter((e: any) => e.type === "custom" && e.customType === DEPTH_ENTRY).map((e: any) => ({ depth: e.data.depth, by: e.data.by }));

/** Spawns a code-writer task (a role child: a general one always gets depth 0). */
async function spawnTask(s: Awaited<ReturnType<typeof leader>>) {
  s.faux.setResponses([call("subagent_spawn", { role: "code-writer", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  return s.taskStarts.at(-1)!;
}

/** One model turn: pi writes the session file only once it has an assistant message. */
async function talk(s: Awaited<ReturnType<typeof leader>>) {
  s.faux.setResponses([fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("hi");
}

async function until(check: () => boolean, ms = 2000) {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

// ── top level ──

test("top level with no flag, entry or preset: depth 1 (default); its children get 0 in the record and PI_AGENT_DEPTH", async () => {
  const s = await leader();
  assert.equal(await s.shown(), "depth 1 (default)");
  const start = await spawnTask(s);
  assert.equal(start.depth, 0);
  assert.equal(taskChildEnv(start, "lead-1", {}).PI_AGENT_DEPTH, "0");
  assert.deepEqual(depthEntries(s.sessionManager), []);
  s.session.dispose();
});

test("--depth 3: depth 3 (flag), recorded; a child gets 2 in its start record and environment", async () => {
  const s = await leader({ flags: { depth: "3" } });
  assert.equal(await s.shown(), "depth 3 (flag)");
  assert.deepEqual(depthEntries(s.sessionManager), [{ depth: 3, by: "flag" }]);
  const start = await spawnTask(s);
  assert.equal(start.depth, 2);
  const recorded = s.sessionManager.getEntries().find((e: any) => e.customType === "subagent-start") as any;
  assert.equal(recorded.data.depth, 2);
  assert.equal(taskChildEnv(start, "lead-1", {}).PI_AGENT_DEPTH, "2");
  s.session.dispose();
});

test("/agent shows depth 1 by default", async () => {
  const s = await leader();
  await spawnTask(s);
  await s.session.prompt("/agent");
  assert.match(s.ui.last()![0], /^depth 1\n\na1 · /);
  s.session.dispose();
});

test("/agent shows depth 3 (flag) after --depth 3", async () => {
  const s = await leader({ flags: { depth: "3" } });
  await spawnTask(s);
  await s.session.prompt("/agent");
  assert.match(s.ui.last()![0], /^depth 3 \(flag\)\n\na1 · /);
  s.session.dispose();
});

test("/depth 2 then resume without the flag: depth 2 (session)", async () => {
  const first = await leader();
  await first.session.prompt("/depth 2");
  await talk(first);
  first.session.dispose();
  const next = await leader({ root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!) });
  assert.equal(await next.shown(), "depth 2 (session)");
  assert.deepEqual(depthEntries(next.sessionManager), [{ depth: 2, by: "command" }]);
  next.session.dispose();
});

test("resume with --depth 5 after /depth 2: depth 5 (flag) and a new entry", async () => {
  const first = await leader();
  await first.session.prompt("/depth 2");
  await talk(first);
  first.session.dispose();
  const next = await leader({ root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!), flags: { depth: "5" } });
  assert.equal(await next.shown(), "depth 5 (flag)");
  assert.deepEqual(depthEntries(next.sessionManager), [{ depth: 2, by: "command" }, { depth: 5, by: "flag" }]);
  next.session.dispose();
});

test("resume with the same --depth as the last entry records nothing new", async () => {
  const first = await leader({ flags: { depth: "3" } });
  await talk(first);
  first.session.dispose();
  const next = await leader({ root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!), flags: { depth: "3" } });
  assert.deepEqual(depthEntries(next.sessionManager), [{ depth: 3, by: "flag" }]);
  next.session.dispose();
});

test("a scenario with depth 2: the top level starts at 2 (profile)", async () => {
  const s = await leader({ before: [announce("preset")] });
  assert.equal(await s.shown(), "depth 2 (profile)");
  assert.equal((await spawnTask(s)).depth, 1);
  s.session.dispose();
});

test("a scenario announced during the session does not change the depth", async () => {
  let api!: ExtensionAPI;
  const s = await leader({ before: [(pi) => void (api = pi)] });
  api.events.emit(SCENARIO_CHANNEL, { name: "preset" });
  assert.equal(await s.shown(), "depth 1 (default)");
  s.session.dispose();
});

for (const flag of ["-1", "x"]) {
  test(`--depth ${flag} at the top level: start fails with the message (stderr, error entry, shutdown)`, async () => {
    const s = await leader({ flags: { depth: flag } });
    assert.deepEqual(s.errors, ["[pi-agent] --depth must be an integer ≥ 0"]);
    const errors = s.sessionManager.getEntries().filter((e: any) => e.customType === "pi-agent.error").map((e: any) => e.data.message);
    assert.deepEqual(errors, ["--depth must be an integer ≥ 0"]);
    assert.equal(s.isShutdown(), true);
    assert.deepEqual(depthEntries(s.sessionManager), []);
    s.session.dispose();
  });
}

test("/depth N records it, applies at once to the next spawn and says what children get", async () => {
  const s = await leader();
  await s.session.prompt("/depth 3");
  assert.deepEqual(s.ui.last(), ["depth 3: children get 2", "info"]);
  assert.deepEqual(depthEntries(s.sessionManager), [{ depth: 3, by: "command" }]);
  assert.equal(await s.shown(), "depth 3 (session)");
  assert.equal((await spawnTask(s)).depth, 2);
  s.session.dispose();
});

test("/depth 0 says spawning is off; children get 0", async () => {
  const s = await leader();
  await s.session.prompt("/depth 0");
  assert.deepEqual(s.ui.last(), ["depth 0: spawning is off", "info"]);
  assert.equal(await s.shown(), "depth 0 (session)");
  s.session.dispose();
});

test("top level at depth 0: the spawn tools stay, and subagent_spawn of a task or a resident fails with the depth-0 error", async () => {
  const s = await leader({ flags: { depth: "0" } });
  s.faux.setResponses([
    call("subagent_spawn", { task: "t" }, "s1"),
    call("subagent_spawn", { kind: "resident", task: "r" }, "s2"),
    fauxAssistantMessage(fauxText("alone")),
  ]);
  await s.session.prompt("go");
  const results = (s.session.messages as any[]).filter((m) => m.role === "toolResult").map((m) => [m.content[0].text, m.isError]);
  const error = "depth 0: spawning is off (the user sets it with /depth)";
  assert.deepEqual(results, [[error, true], [error, true]]);
  // The tool ran (it is registered) and refused: nothing started.
  assert.deepEqual([s.taskStarts.length, s.residentStarts.length], [0, 0]);
  s.session.dispose();
});

test("top level after /depth 0: subagent_restart by the model fails with the depth-0 error; /agent restart by the user still runs", async () => {
  const s = await leader();
  await spawnTask(s);
  await s.session.prompt("/depth 0");
  s.faux.setResponses([call("subagent_kill", { id: "a1" }, "k1"), call("subagent_restart", { id: "a1" }, "r1"), fauxAssistantMessage(fauxText("alone"))]);
  await s.session.prompt("again");
  const restart = (s.session.messages as any[]).find((m) => m.role === "toolResult" && m.toolName === "subagent_restart");
  assert.deepEqual([restart.content[0].text, restart.isError], ["depth 0: spawning is off (the user sets it with /depth)", true]);
  assert.equal(s.taskStarts.length, 1);
  await s.session.prompt("/agent restart a1");
  assert.equal(s.taskStarts.length, 2);
  s.session.dispose();
});

test("/depth with an invalid argument notifies an error and changes nothing", async () => {
  const s = await leader({ flags: { depth: "3" } });
  for (const arg of ["-1", "1.5", "abc"]) {
    await s.session.prompt(`/depth ${arg}`);
    assert.deepEqual(s.ui.last(), ["/depth: expected an integer ≥ 0", "error"], arg);
  }
  assert.deepEqual(depthEntries(s.sessionManager), [{ depth: 3, by: "flag" }]);
  assert.equal(await s.shown(), "depth 3 (flag)");
  s.session.dispose();
});

test("a resident spawned at depth 2 revives with 2 after /depth 0 in the leader", async () => {
  const first = await leader({ flags: { depth: "3" } });
  first.faux.setResponses([call("subagent_spawn", { kind: "resident", role: "code-writer", task: "review" }, "s1"), fauxAssistantMessage(fauxText("spawned"))]);
  await first.session.prompt("start one");
  first.faux.setResponses([fauxAssistantMessage(fauxText("got it"))]);
  const child = first.residents.get(1)![0]!;
  child.sendMessage("reply", "hi");
  child.emit({ type: "agent_settled" });
  await until(() => first.faux.getPendingResponseCount() === 0);
  await first.session.agent.waitForIdle?.();
  assert.equal(first.residentStarts[0]!.start.depth, 2);
  await first.session.prompt("/depth 0");
  await first.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as any);
  const start = first.sessionManager.getBranch().find((e: any) => e.customType === RESIDENT_ENTRY.start) as any;
  const dir = join(dirname(first.sessionManager.getSessionFile()!), "subagents");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `2026-12-30T00-00-00-000Z_${start.data.childSessionId}.jsonl`), "{}\n");
  first.session.dispose();

  const next = await leader({ root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!) });
  assert.equal(await next.shown(), "depth 0 (session)");
  next.faux.setResponses([call("subagent_send", { id: "a1", message: "go on" }, "m1"), fauxAssistantMessage(fauxText("sent"))]);
  await next.session.prompt("continue");
  const revived = next.residentStarts.at(-1)!;
  assert.ok(revived.revive, "woken from its session file");
  assert.equal(revived.start.depth, 2);
  assert.equal(residentChildEnv(revived.start, {}).PI_AGENT_DEPTH, "2");
  next.session.dispose();
});

test("a resident record without depth revives with PI_AGENT_DEPTH 0", () => {
  const start: ResidentStartRecord = { id: 4, kind: "resident", startedAt: 0, childSessionId: "c-4", leaderSessionId: "lead-1", cwd: "/w" };
  assert.equal(residentChildEnv(start, { PI_AGENT_DEPTH: "7" }).PI_AGENT_DEPTH, "0");
  assert.equal(residentChildEnv({ ...start, depth: 2 }, {}).PI_AGENT_DEPTH, "2");
});

test("a task child's environment: marker, recorded depth (older records 0, inherited value replaced), parent link with a child session", () => {
  const start: StartRecord = { id: 3, kind: "task", task: "t", startedAt: 0, taskMessageId: "m", depth: 2, childSessionId: "c-3" };
  assert.deepEqual(taskChildEnv(start, "lead-1", { PATH: "/bin", PI_AGENT_DEPTH: "9" }), {
    PATH: "/bin",
    PI_AGENT_SUBAGENT: "1",
    PI_AGENT_DEPTH: "2",
    PI_AGENT_PARENT_SESSION: "lead-1",
    PI_AGENT_PARENT_AGENT: "a3",
  });
  const { depth: _d, childSessionId: _c, ...old } = start;
  assert.deepEqual(taskChildEnv(old, "lead-1", {}), { PI_AGENT_SUBAGENT: "1", PI_AGENT_DEPTH: "0" });
});

test("a task spawned by a middle resident: no resident kind, ID or label, and no inherited parent link", () => {
  const start: StartRecord = { id: 2, kind: "task", task: "t", startedAt: 0, taskMessageId: "m", depth: 0 };
  const inherited = {
    PI_AGENT_SUBAGENT_KIND: "resident",
    PI_AGENT_SUBAGENT_ID: "a4",
    PI_AGENT_SUBAGENT_LABEL: "reviewer",
    PI_AGENT_PARENT_SESSION: "top-1",
    PI_AGENT_PARENT_AGENT: "a4",
  };
  assert.deepEqual(taskChildEnv(start, "mid-1", inherited), { PI_AGENT_SUBAGENT: "1", PI_AGENT_DEPTH: "0" });
  assert.deepEqual(taskChildEnv({ ...start, childSessionId: "c-2" }, "mid-1", inherited), {
    PI_AGENT_SUBAGENT: "1",
    PI_AGENT_DEPTH: "0",
    PI_AGENT_PARENT_SESSION: "mid-1",
    PI_AGENT_PARENT_AGENT: "a2",
  });
});

// ── prompt ──

test("the leader's system prompt states its depth and what children get, and follows /depth", async () => {
  const s = await leader({ flags: { depth: "3" } });
  const prompts: string[] = [];
  const respond = (context: Context) => {
    prompts.push(getCurrentSystemPrompt(context.messages));
    return fauxAssistantMessage("ok");
  };
  s.faux.setResponses([respond, respond]);
  await s.session.prompt("hi");
  await s.session.prompt("/depth 0");
  await s.session.prompt("again");
  assert.ok(prompts[0]!.includes(`<pi-agent-depth>\n${depthSection(3, "top")}\n</pi-agent-depth>`), prompts[0]);
  assert.ok(prompts[0]!.includes("Every subagent you spawn gets your subagent depth − 1 (your current depth is in <pi-agent-depth>)"), "tool guideline");
  assert.ok(prompts[1]!.includes(depthSection(0, "top")), prompts[1]);
  s.session.dispose();
});

test("depth section text: depth, children's depth, depth 0 at the top level and in a subagent", () => {
  assert.equal(depthSection(3, "top"), "Your subagent depth is 3: every subagent you spawn gets depth 2, and each level below gets one less (depth 0 cannot spawn).");
  assert.equal(depthSection(1, "subagent"), "Your subagent depth is 1: every subagent you spawn gets depth 0 and cannot spawn subagents of its own.");
  assert.equal(depthSection(0, "top"), "Your subagent depth is 0: spawning is off (the user sets it with /depth).");
  assert.equal(depthSection(0, "subagent"), "Your subagent depth is 0: you cannot spawn subagents.");
});

// ── subagent ──

/** Records what the child side registers; `flags` as on the command line. */
function fakePi(flags: Record<string, string> = {}) {
  const registered: string[] = [];
  const commands: string[] = [];
  const handlers = new Map<string, Array<(event: any, ctx?: any) => unknown>>();
  const listeners = new Map<string, (data: unknown) => void>();
  const pi = {
    registerTool: () => {},
    registerCommand: (name: string) => void commands.push(name),
    registerMessageRenderer: () => {},
    registerFlag: (name: string) => void registered.push(name),
    getFlag: (name: string) => (registered.includes(name) ? flags[name] : undefined),
    getActiveTools: () => [],
    getAllTools: () => [],
    appendEntry: () => {},
    on: (event: string, fn: (event: any, ctx?: any) => unknown) => void handlers.set(event, [...(handlers.get(event) ?? []), fn]),
    events: { on: (channel: string, fn: (data: unknown) => void) => void listeners.set(channel, fn) },
  } as unknown as ExtensionAPI;
  const emit = (event: string, data: unknown, ctx: unknown = { sessionManager: { getEntries: () => [] } }) => (handlers.get(event) ?? []).forEach((fn) => fn(data, ctx));
  return { pi, registered, commands, emit, announce: (c: string, d: unknown) => listeners.get(c)?.(d) };
}

/** The depth section a before_agent_start run leaves in the prompt sections. */
function sectionAfterRun(f: ReturnType<typeof fakePi>): string | undefined {
  const systemPromptOptions = { sections: {} as Record<string, string> };
  f.emit("before_agent_start", { type: "before_agent_start", systemPromptOptions });
  return systemPromptOptions.sections["pi-agent-depth"];
}

test("a subagent's depth is PI_AGENT_DEPTH from its parent", () => {
  const f = fakePi();
  assert.deepEqual(registerChild(f.pi, { PI_AGENT_DEPTH: "2" }).depth(), { value: 2, source: "env" });
});

test("a subagent with PI_AGENT_DEPTH missing, -1, 1.5 or abc has depth 0", () => {
  for (const value of [undefined, "-1", "1.5", "abc"]) {
    const env = value === undefined ? {} : { PI_AGENT_DEPTH: value };
    assert.equal(registerChild(fakePi().pi, env).depth().value, 0, String(value));
  }
});

test("a subagent running a role with maxDepth 2: env 5 → 2, env 1 → 1", () => {
  for (const [env, expected] of [["5", 2], ["1", 1]] as const) {
    const f = fakePi();
    const child = registerChild(f.pi, { PI_AGENT_DEPTH: env }, { getRole: lookupRole });
    f.announce(ROLE_CHANNEL, { name: "preset" });
    assert.equal(child.depth().value, expected, env);
  }
});

test("a subagent with --depth 9 and env 0 has depth 0 and prints one stderr line", () => {
  const f = fakePi({ depth: "9" });
  const lines: string[] = [];
  subagent(f.pi, { child: true, env: { PI_AGENT_DEPTH: "0" }, stderr: (l) => void lines.push(l) });
  assert.ok(f.registered.includes("depth"), "pi accepts --depth in a subagent");
  f.emit("session_start", { reason: "startup" });
  f.emit("session_start", { reason: "reload" });
  assert.deepEqual(lines, ["[pi-agent] --depth ignored in a subagent (depth 0 from the parent)"]);
});

test("a subagent without --depth prints nothing", () => {
  const f = fakePi();
  const lines: string[] = [];
  registerChild(f.pi, { PI_AGENT_DEPTH: "2" }, { stderr: (l) => void lines.push(l) });
  f.emit("session_start", { reason: "startup" });
  assert.deepEqual(lines, []);
});

test("/depth is not registered in a subagent; --depth is", () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: { PI_AGENT_DEPTH: "3" } });
  assert.deepEqual(f.commands, []);
  assert.deepEqual(f.registered, ["depth"]);
});

test("a subagent that can spawn (depth ≥ 1, a role with roles) states its depth in its system prompt; one at depth 0 has no depth section", () => {
  const two = fakePi();
  registerChild(two.pi, { PI_AGENT_DEPTH: "2" });
  two.announce(ROLE_CHANNEL, { name: "debugger" });
  assert.equal(sectionAfterRun(two), depthSection(2, "subagent"));
  const resident = fakePi();
  registerChild(resident.pi, { PI_AGENT_DEPTH: "1", PI_AGENT_SUBAGENT_KIND: "resident", PI_AGENT_SUBAGENT_ID: "a4" });
  resident.announce(ROLE_CHANNEL, { name: "debugger" });
  assert.equal(sectionAfterRun(resident), depthSection(1, "subagent"));
  const zero = fakePi();
  registerChild(zero.pi, { PI_AGENT_DEPTH: "0" });
  zero.announce(ROLE_CHANNEL, { name: "debugger" });
  assert.equal(sectionAfterRun(zero), undefined);
  const clamped = fakePi();
  registerChild(clamped.pi, { PI_AGENT_DEPTH: "3" }, { getRole: (name: string) => ({ ...lookupRole(name), maxDepth: 0 }) });
  clamped.announce(ROLE_CHANNEL, { name: "debugger" });
  assert.equal(sectionAfterRun(clamped), undefined);
});

test("a subagent that cannot spawn has no depth section: a general child or a role without roles, at depth 2", () => {
  const general = fakePi();
  registerChild(general.pi, { PI_AGENT_DEPTH: "2" });
  assert.equal(sectionAfterRun(general), undefined);
  const writer = fakePi();
  registerChild(writer.pi, { PI_AGENT_DEPTH: "2" });
  writer.announce(ROLE_CHANNEL, { name: "code-writer" });
  assert.equal(sectionAfterRun(writer), undefined);
});
