import { test } from "node:test";
import assert from "node:assert/strict";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import scenarioProfile from "../scenario-profile/index.ts";
import { createRegistry, defineScenario } from "../shared/profiles/index.ts";
import { makeSession } from "../tool-ref/test-harness.ts";
import askUser from "./index.ts";
import { ASK_USER } from "./model.ts";

function fakePi() {
  const registered: any[] = [];
  const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
  const pi = {
    registerTool: (t: any) => void registered.push(t),
    on: (event: string, h: (event: unknown, ctx: unknown) => void) => void handlers.set(event, h),
  } as unknown as ExtensionAPI;
  askUser(pi);
  return { registered, start: (mode: string) => handlers.get("session_start")!({}, { mode }) };
}

const question = { header: "Storage", question: "Where?", options: [{ label: "SQLite", recommended: true }] };

test("registered inactive and model-only; withdrawn (hidden) without the terminal UI", () => {
  const tui = fakePi();
  assert.equal(tui.registered.length, 1);
  assert.equal(tui.registered[0].name, ASK_USER);
  assert.equal(tui.registered[0].exposure, "model-only");
  assert.equal(tui.registered[0].defaultActive, false);
  assert.equal(tui.registered[0].executionMode, "sequential");
  tui.start("tui");
  assert.equal(tui.registered.length, 1);

  for (const mode of ["rpc", "print", "json"]) {
    const f = fakePi();
    f.start(mode);
    assert.equal(f.registered.at(-1).exposure, "hidden", mode);
  }
});

test("execute: invalid questions throw; without the terminal UI it answers with an assumption hint", async () => {
  const { registered } = fakePi();
  const tool = registered[0];
  const two = { ...question, options: [{ label: "a", recommended: true }, { label: "b", recommended: true }] };
  await assert.rejects(tool.execute("1", { questions: [two] }, undefined, undefined, { mode: "tui" }), /at most one recommended/);
  const out = await tool.execute("1", { questions: [question] }, undefined, undefined, { mode: "rpc" });
  assert.match(out.content[0].text, /^No terminal UI .* make the most reasonable assumption/);
  assert.deepEqual(out.details.answers, [null]);
});

test("execute in the TUI: the dialog's details become the result", async () => {
  const { registered } = fakePi();
  const details = { questions: [question], answers: [{ choices: [{ index: 0 }] }], cancelled: false };
  const ui = { custom: async () => details };
  const out = await registered[0].execute("1", { questions: [question] }, undefined, undefined, { mode: "tui", ui });
  assert.equal(out.details, details);
  assert.equal(out.content[0].text, "The user's answers:\n\n1. Storage: Where?\n   - SQLite (recommended)");
});

/** Tool names declared to the model on the first request of a session. */
async function declared(extensions: ExtensionFactory[], scenario: string): Promise<string[]> {
  // No allowlist: one naming ask_user would activate it in every scenario, as `--tools` does.
  const { session, faux } = await makeSession({ extensions, tools: undefined as unknown as string[], flags: { scenario } });
  let seen: string[] = [];
  faux.setResponses([
    (context) => {
      seen = ((context.messages[0] as { toolsAdded?: { name: string }[] }).toolsAdded ?? []).map((t) => t.name);
      return fauxAssistantMessage("ok");
    },
  ]);
  await session.prompt("hi");
  session.dispose();
  return seen;
}

test("a scenario that lists the opt-in tool gets it; other scenarios and non-TUI sessions don't", async () => {
  // Stand-in with ask_user's registration but no TUI check, as in a terminal session.
  const standIn: ExtensionFactory = (pi) =>
    pi.registerTool({
      name: ASK_USER,
      label: "Ask",
      description: "Ask",
      parameters: Type.Object({}),
      exposure: "model-only",
      defaultActive: false,
      execute: async () => ({ content: [], details: undefined }),
    });
  // Test-local top-level scenarios: one lists ask_user, one does not.
  const registry = createRegistry(
    [
      defineScenario({ name: "asker", systemPrompt: "You ask.", tools: ["read", ASK_USER] }),
      defineScenario({ name: "silent", systemPrompt: "You do not ask.", tools: ["read"] }),
    ],
    [],
  );
  const profile: ExtensionFactory = (pi) => scenarioProfile(pi, undefined, undefined, undefined, undefined, { registry, env: {} });
  assert.ok((await declared([profile, standIn], "asker")).includes(ASK_USER));
  assert.ok(!(await declared([profile, standIn], "silent")).includes(ASK_USER));
  // The SDK session has no terminal UI: the real extension withdraws the tool, in either load order.
  assert.ok(!(await declared([profile, askUser], "asker")).includes(ASK_USER));
  assert.ok(!(await declared([askUser, profile], "asker")).includes(ASK_USER));
});
