import { test } from "node:test";
import assert from "node:assert/strict";
import { fauxAssistantMessage, getCurrentSystemPrompt, type Context } from "@earendil-works/pi-ai";
import { createCodemodeExtension, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { makeSession } from "../tool-ref/test-harness.ts";
import subagent from "./index.ts";
import { ROLE_CHANNEL } from "../shared/protocol.ts";
import { detailErrors } from "../shared/profiles/detail.ts";
import { getRole } from "../shared/profiles/index.ts";
import { RESIDENT_SECTION, residentSection } from "./child.ts";

/** Records what an extension registers. `flags`: values as on the command line. */
function fakePi(flags: Record<string, string | boolean> = {}) {
  const tools = new Map<string, any>();
  const registeredFlags: string[] = [];
  const commands: string[] = [];
  const handlers: string[] = [];
  const handlerFns = new Map<string, Array<(event: any, ctx?: any) => unknown>>();
  const listeners = new Map<string, (data: unknown) => void>();
  const pi = {
    registerTool: (t: any) => void tools.set(t.name, t),
    registerCommand: (name: string) => void commands.push(name),
    registerFlag: (name: string) => void registeredFlags.push(name),
    getFlag: (name: string) => (registeredFlags.includes(name) ? flags[name] : undefined),
    registerMessageRenderer: () => {},
    getActiveTools: () => [],
    getAllTools: () => [],
    on: (event: string, fn: (event: any, ctx?: any) => unknown) => {
      handlers.push(event);
      handlerFns.set(event, [...(handlerFns.get(event) ?? []), fn]);
    },
    events: { on: (channel: string, fn: (data: unknown) => void) => void listeners.set(channel, fn) },
  } as unknown as ExtensionAPI;
  const emit = (event: string, data: unknown) => (handlerFns.get(event) ?? []).forEach((fn) => fn(data, {}));
  return { pi, tools, commands, handlers, registeredFlags, emit, announce: (c: string, d: unknown) => listeners.get(c)?.(d) };
}

test("no nesting: a child registers only codemode and send_to_leader (no leader tools, commands or handlers)", () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: {} });
  // pi's codemode extension registers its own handlers; the child adds only session_start (parent link, --depth notice).
  const codemodeOnly = fakePi();
  createCodemodeExtension({ mode: "only" })(codemodeOnly.pi);
  assert.deepEqual([...f.tools.keys()], ["codemode", "send_to_leader"]);
  assert.deepEqual(f.commands, []);
  assert.deepEqual(f.handlers, [...codemodeOnly.handlers, "session_start"]);
});

test("a child is codemode-only even with codemode.mode \"on\": the model sees codemode and send_to_leader only", async () => {
  const { session, faux } = await makeSession({
    extensions: [(pi) => subagent(pi, { child: true })],
    // send_to_leader listed: a plain-name allowlist drops unlisted extension tools (the CLI child keeps them).
    tools: ["codemode", "read", "bash", "send_to_leader"],
    settings: { codemode: { mode: "on" } },
  });
  let seen: string[] = [];
  faux.setResponses([
    (context) => {
      // Declarations travel in the leading system message; hidden ones are left out.
      seen = ((context.messages[0] as { toolsAdded?: { name: string }[] }).toolsAdded ?? []).map((t) => t.name);
      return fauxAssistantMessage("ok");
    },
  ]);
  await session.prompt("hi");
  assert.deepEqual(seen.sort(), ["codemode", "send_to_leader"]);
  session.dispose();
});

test("a child records its leader session once as a pi-agent.parent entry; none without the link", async () => {
  const env = { PI_AGENT_PARENT_SESSION: "lead-1", PI_AGENT_PARENT_AGENT: "a3" };
  const { session, sessionManager } = await makeSession({ tools: [], extensions: [(pi) => subagent(pi, { child: true, env })] });
  const parents = () => sessionManager.getEntries().filter((e: any) => e.customType === "pi-agent.parent").map((e: any) => e.data);
  assert.deepEqual(parents(), [{ sessionId: "lead-1", agentId: "a3" }]);
  session.dispose();
  const plain = await makeSession({ tools: [], extensions: [(pi) => subagent(pi, { child: true, env: {} })] });
  assert.equal(plain.sessionManager.getEntries().filter((e: any) => e.customType === "pi-agent.parent").length, 0);
  plain.session.dispose();
});

test("the leader has the leader tools and /agent, and no send_to_leader", () => {
  const f = fakePi();
  subagent(f.pi, { child: false });
  assert.deepEqual([...f.tools.keys()].sort(), [
    "subagent_abort",
    "subagent_get",
    "subagent_grep",
    "subagent_kill",
    "subagent_list",
    "subagent_restart",
    "subagent_send",
    "subagent_spawn",
  ]);
  assert.deepEqual(f.commands.sort(), ["agent", "depth"]);
});

test("send_to_leader: the body goes into details, and the run ends", async () => {
  const f = fakePi();
  subagent(f.pi, { child: true });
  const tool = f.tools.get("send_to_leader");
  const r = await tool.execute("c1", { status: "ok", summary: "done" });
  assert.deepEqual(r.details, { body: { status: "ok", summary: "done" } });
  assert.equal(r.terminate, true);
});

test("send_to_leader: detail is checked against the scenario's schema and tagged with its detailKind", async () => {
  const f = fakePi();
  subagent(f.pi, { child: true });
  f.announce(ROLE_CHANNEL, { name: "code-writer" });
  const scenario = getRole("code-writer");
  const tool = f.tools.get("send_to_leader");
  assert.ok(detailErrors(scenario, {}).length > 0, "test premise: {} is not a valid code-writer detail");
  await assert.rejects(tool.execute("c1", { status: "ok", summary: "s", detail: {} }), /Invalid detail:[\s\S]*call send_to_leader again/);
  const noDetail = await tool.execute("c2", { status: "error", summary: "could not" });
  assert.deepEqual(noDetail.details.body, { status: "error", summary: "could not" });
});

test("send_to_leader of a code-writer task: a detail missing filesChanged is rejected; a complete one is tagged code-writer/v2", async () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: {} });
  f.announce(ROLE_CHANNEL, { name: "code-writer" });
  const tool = f.tools.get("send_to_leader");
  await assert.rejects(tool.execute("c1", { status: "ok", summary: "s", detail: { commits: ["abc1234"], assumptions: [] } }), /Invalid detail:[\s\S]*filesChanged/);
  const detail = { filesChanged: ["a.ts"], commits: ["abc1234"], assumptions: [] };
  const ok = await tool.execute("c2", { status: "ok", summary: "s", detail });
  assert.deepEqual(ok.details.body, { status: "ok", summary: "s", detail, detailKind: getRole("code-writer").detailKind });
});

test("send_to_leader of a general task: detail is not checked and has no detailKind", async () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: {} });
  const r = await f.tools.get("send_to_leader").execute("c1", { status: "ok", summary: "s", detail: { anything: 1 } });
  assert.deepEqual(r.details.body, { status: "ok", summary: "s", detail: { anything: 1 } });
});

// ── residents ──

const RESIDENT = { PI_AGENT_SUBAGENT_KIND: "resident", PI_AGENT_SUBAGENT_ID: "a4" };

/** The resident section a before_agent_start run leaves in the prompt sections. */
function sectionAfterRun(f: ReturnType<typeof fakePi>): string | undefined {
  const systemPromptOptions = { sections: {} as Record<string, string> };
  f.emit("before_agent_start", { type: "before_agent_start", messageType: "user", prompt: "hi", systemPrompt: "", systemPromptOptions });
  return systemPromptOptions.sections[RESIDENT_SECTION];
}

test("a task child's send_to_leader is v1's: same label, description, schema and exposure", () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: {} });
  const t = f.tools.get("send_to_leader");
  assert.equal(
    JSON.stringify({ description: t.description, parameters: t.parameters, exposure: t.exposure, label: t.label }),
    '{"description":"Send the result of your task to the leader that started you. Call it exactly once, when you are done; the leader cannot answer questions.","parameters":{"type":"object","required":["status","summary"],"properties":{"status":{"type":"string","enum":["ok","error"],"description":"\\"ok\\" when the task is done, \\"error\\" when you could not do it"},"summary":{"type":"string","description":"The outcome in a few sentences; the leader reads it first"},"detail":{"type":"object","properties":{},"additionalProperties":true,"description":"Structured result; must follow the result format given in the task"}}},"exposure":"model-only","label":"Send to leader"}',
  );
});

test("an unknown PI_AGENT_SUBAGENT_KIND is a task child (v1 schema, no prompt section handler)", () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: { PI_AGENT_SUBAGENT_KIND: "herd" } });
  assert.deepEqual(f.tools.get("send_to_leader").parameters.required, ["status", "summary"]);
  const codemodeOnly = fakePi();
  createCodemodeExtension({ mode: "only" })(codemodeOnly.pi);
  assert.deepEqual(f.handlers, [...codemodeOnly.handlers, "session_start"]);
});

test("a resident child registers codemode and send_to_leader with kind, text and detail (model-only)", () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: RESIDENT });
  assert.deepEqual([...f.tools.keys()], ["codemode", "send_to_leader"]);
  assert.deepEqual(f.commands, []);
  const t = f.tools.get("send_to_leader");
  assert.deepEqual(t.parameters.required, ["kind", "text"]);
  assert.deepEqual(Object.keys(t.parameters.properties), ["kind", "text", "detail"]);
  assert.deepEqual(t.parameters.properties.kind.enum, ["reply", "question"]);
  assert.equal(t.exposure, "model-only");
});

test("resident send_to_leader reply: the body goes into details, and the run ends", async () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: RESIDENT });
  const r = await f.tools.get("send_to_leader").execute("c1", { kind: "reply", text: "done" });
  assert.deepEqual(r.content, [{ type: "text", text: "Sent to the leader." }]);
  assert.deepEqual(r.details, { body: { kind: "reply", text: "done" } });
  assert.equal(r.terminate, true);
});

test("resident send_to_leader question: kind question with a valid detail tagged with its detailKind", async () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: RESIDENT });
  f.announce(ROLE_CHANNEL, { name: "code-writer" });
  const detail = { filesChanged: ["a.ts"], commits: [], assumptions: [] };
  const r = await f.tools.get("send_to_leader").execute("c1", { kind: "question", text: "which file?", detail });
  assert.deepEqual(r.details.body, { kind: "question", text: "which file?", detail, detailKind: getRole("code-writer").detailKind });
  assert.equal(r.terminate, true);
});

test("resident send_to_leader: an invalid detail throws so the model fixes it and calls again", async () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: RESIDENT });
  f.announce(ROLE_CHANNEL, { name: "code-writer" });
  assert.ok(detailErrors(getRole("code-writer"), {}).length > 0, "test premise: {} is not a valid code-writer detail");
  await assert.rejects(f.tools.get("send_to_leader").execute("c1", { kind: "reply", text: "t", detail: {} }), /Invalid detail:[\s\S]*call send_to_leader again/);
});

test("resident section: ID, label and scenario from the environment and the scenario announcement, then the detail schema", () => {
  const f = fakePi();
  subagent(f.pi, { child: true, env: { ...RESIDENT, PI_AGENT_SUBAGENT_LABEL: "auth-reviewer" } });
  f.announce(ROLE_CHANNEL, { name: "code-writer" });
  const scenario = getRole("code-writer");
  const s = sectionAfterRun(f)!;
  assert.ok(s.startsWith("You are resident subagent a4 (auth-reviewer, scenario code-writer) working for a leader agent."), s);
  assert.ok(s.includes(`(${scenario.detailKind})`));
  assert.ok(s.endsWith("```json\n" + JSON.stringify(scenario.detailSchema, null, 2) + "\n```"));
});

test("resident section: the protocol text", () => {
  assert.equal(
    residentSection({ id: "a4" }),
    [
      "You are resident subagent a4 working for a leader agent. You stay alive across many messages; your conversation is kept between them.",
      "- Every user message comes from the leader.",
      '- End every turn by calling send_to_leader once: kind "reply" when you have handled the message, kind "question" when you need the leader\'s answer to continue. The answer arrives as the next message.',
      "- Keep text short; put structured results in detail.",
      "- You cannot reach the user.",
    ].join("\n"),
  );
});

test("resident section: a missing label or scenario leaves no empty parentheses", () => {
  const scenario = getRole("code-writer");
  const first = (who: Parameters<typeof residentSection>[0]) => residentSection(who).split("\n")[0]!;
  assert.match(first({ id: "a4", label: "auth-reviewer", scenario }), /^You are resident subagent a4 \(auth-reviewer, scenario code-writer\) working/);
  assert.match(first({ id: "a4", scenario }), /^You are resident subagent a4 \(scenario code-writer\) working/);
  assert.match(first({ id: "a4", label: "auth-reviewer" }), /^You are resident subagent a4 \(auth-reviewer\) working/);
  assert.match(first({ id: "a4" }), /^You are resident subagent a4 working/);
  for (const who of [{ id: "a4" }, { id: "a4", label: "" }, {}]) assert.doesNotMatch(residentSection(who), /\(\s*,?\s*\)/);
  // Environment with an empty label: same as none.
  const f = fakePi();
  subagent(f.pi, { child: true, env: { ...RESIDENT, PI_AGENT_SUBAGENT_LABEL: "" } });
  assert.match(sectionAfterRun(f)!, /^You are resident subagent a4 working/);
});

test("a resident's system prompt has its section on the first run, a later run, and after a manual compact", async () => {
  const { session, faux } = await makeSession({
    tools: [],
    extensions: [(pi) => subagent(pi, { child: true, env: RESIDENT })],
    // Keep almost nothing, so a short session has something to compact.
    settings: { compaction: { keepRecentTokens: 1 } },
  });
  const expected = residentSection({ id: "a4" });
  const seen: boolean[] = [];
  // One responder for every request: compaction's summary requests (however many) get a summary.
  const respond = (context: Context) => {
    const prompt = getCurrentSystemPrompt(context.messages);
    if (prompt.includes("summarization assistant")) return fauxAssistantMessage("## Goal\nsummary");
    seen.push(prompt.includes(expected));
    return fauxAssistantMessage("ok");
  };
  faux.setResponses(Array.from({ length: 8 }, () => respond));
  await session.prompt("first");
  await session.prompt("second");
  await session.compact();
  await session.prompt("third");
  assert.deepEqual(seen, [true, true, true]);
  session.dispose();
});
