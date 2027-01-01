import assert from "node:assert/strict";
import test from "node:test";
import { getScenario, scenarioNames } from "../index.ts";
import { sculptorLead } from "./sculptor-lead.ts";

test("sculptor-lead is registered with ask_user, depth 2 and roles the-sculptor, debugger", () => {
  assert.ok(scenarioNames().includes("sculptor-lead"));
  assert.equal(getScenario("sculptor-lead"), sculptorLead);
  assert.deepEqual(sculptorLead.tools, ["codemode", "read", "bash", "write", "ask_user"]);
  assert.deepEqual(sculptorLead.roles, ["the-sculptor", "debugger"]);
  assert.equal(sculptorLead.depth, 2);
  assert.equal(sculptorLead.mcpServers, undefined);
});

test("sculptor-lead's prompt has its seven sections in order", () => {
  const p = sculptorLead.systemPrompt;
  assert.match(p, /^You are a design lead\..*Implementation goes to `code-lead`\./s);
  const headings = [...p.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(headings, ["How you work", "How to ask", "Delegating", "Goals", "Recording the design", "Skills"]);
  assert.ok(p.indexOf("You are a design lead") < p.indexOf("## How you work"));
  assert.match(p, /follow the `goal-folder` skill/);
});

test("sculptor-lead's prompt has no subagent section", () => {
  assert.doesNotMatch(sculptorLead.systemPrompt, /As a subagent/);
});

test("sculptor-lead's rules are the-sculptor's four, allowing design records and goal files", () => {
  const rules = sculptorLead.rules ?? "";
  assert.equal(rules.split("\n").length, 4);
  assert.match(rules, /^- Never write, edit or generate source code/);
  assert.match(rules, /Exceptions: design records and goal files, committed in the repo that holds them, and issue comments that hold a design\./);
});
