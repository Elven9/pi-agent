import { test } from "node:test";
import assert from "node:assert/strict";
import { Type } from "typebox";
import { codeWriter } from "./roles/code-writer.ts";
import { checkRegistry, createRegistry, getRole, getScenario, profileNames, roleNames, scenarioNames, type Role, type Scenario } from "./index.ts";

const scenario = (name: string, p: Partial<Scenario> = {}): Scenario => ({ name, systemPrompt: "p", tools: [], ...p });
const role = (name: string, p: Partial<Role> = {}): Role => ({
  name,
  description: "d",
  detailKind: `${name}/v1`,
  systemPrompt: "p",
  tools: [],
  detailSchema: Type.Object({}),
  ...p,
});

test("registered: scenarios sculptor-lead and code-lead; roles code-writer, the-sculptor and debugger", () => {
  assert.deepEqual(scenarioNames(), ["sculptor-lead", "code-lead"]);
  assert.deepEqual(roleNames(), ["code-writer", "the-sculptor", "debugger"]);
  assert.deepEqual(profileNames(), ["sculptor-lead", "code-lead", "code-writer", "the-sculptor", "debugger"]);
});

test("getRole(\"code-writer\") has today's detailKind and schema; getScenario(\"code-writer\") throws with the role hint", () => {
  const writer = getRole("code-writer");
  assert.equal(writer, codeWriter);
  assert.equal(writer.detailKind, "code-writer/v2");
  assert.deepEqual(Object.keys(writer.detailSchema.properties), ["filesChanged", "commits", "assumptions"]);
  assert.throws(() => getScenario("code-writer"), {
    message: 'Unknown scenario "code-writer" (known: sculptor-lead, code-lead). code-writer is a role: spawn it with subagent_spawn role: "code-writer"',
  });
});

test("profileNames lists scenarios then roles", () => {
  const r = createRegistry([scenario("lead-b"), scenario("lead-a")], [role("worker")]);
  assert.deepEqual(r.scenarioNames(), ["lead-b", "lead-a"]);
  assert.deepEqual(r.roleNames(), ["worker"]);
  assert.deepEqual(r.profileNames(), ["lead-b", "lead-a", "worker"]);
});

test("getScenario and getRole name the known ones; a name of the other type gets a hint", () => {
  const r = createRegistry([scenario("lead")], [role("worker")]);
  assert.equal(r.getScenario("lead").name, "lead");
  assert.equal(r.getRole("worker").name, "worker");
  assert.throws(() => r.getScenario("nope"), { message: 'Unknown scenario "nope" (known: lead)' });
  assert.throws(() => r.getRole("nope"), { message: 'Unknown role "nope" (known: worker)' });
  assert.throws(() => r.getScenario("worker"), { message: 'Unknown scenario "worker" (known: lead). worker is a role: spawn it with subagent_spawn role: "worker"' });
  assert.throws(() => r.getRole("lead"), { message: 'Unknown role "lead" (known: worker). lead is a scenario: run it with --scenario lead' });
});

test("checkRegistry: a profile named like one of the other type fails", () => {
  assert.throws(() => checkRegistry([scenario("x")], [role("x")]), { message: 'Profile name "x" is both a scenario and a role' });
  assert.throws(() => createRegistry([scenario("x")], [role("x")]), { message: 'Profile name "x" is both a scenario and a role' });
});

test("checkRegistry: a name registered twice in one type fails", () => {
  assert.throws(() => checkRegistry([scenario("x"), scenario("x")], []), { message: 'Profile name "x" is registered twice' });
  assert.throws(() => checkRegistry([], [role("x"), role("x")]), { message: 'Profile name "x" is registered twice' });
});

test("checkRegistry: roles must name registered roles, not scenarios or unknown names", () => {
  checkRegistry([scenario("sculptor-lead", { roles: ["debugger"] })], [role("debugger"), role("code-writer", { roles: ["debugger"] })]);
  assert.throws(() => checkRegistry([scenario("sculptor-lead")], [role("x", { roles: ["sculptor-lead"] })]), {
    message: 'Profile "x": roles lists unknown role "sculptor-lead" (sculptor-lead is a scenario)',
  });
  assert.throws(() => checkRegistry([scenario("lead", { roles: ["nope"] })], []), { message: 'Profile "lead": roles lists unknown role "nope"' });
  assert.throws(() => checkRegistry([], [role("x", { roles: ["nope"] })]), { message: 'Profile "x": roles lists unknown role "nope"' });
});

test("checkRegistry: a tool in both tools and disabledTools fails", () => {
  checkRegistry([scenario("lead", { tools: ["read"], disabledTools: ["worktree_add"] })], []);
  assert.throws(() => checkRegistry([scenario("lead", { tools: ["read", "worktree_add"], disabledTools: ["worktree_add"] })], []), {
    message: 'Profile "lead": "worktree_add" is in both tools and disabledTools',
  });
  assert.throws(() => checkRegistry([], [role("x", { tools: ["ask_user"], disabledTools: ["ask_user"] })]), {
    message: 'Profile "x": "ask_user" is in both tools and disabledTools',
  });
});

test("checkRegistry: a role with maxDepth 0 and roles to spawn fails", () => {
  checkRegistry([], [role("debugger"), role("x", { maxDepth: 0 }), role("y", { maxDepth: 1, roles: ["debugger"] })]);
  assert.throws(() => checkRegistry([], [role("debugger"), role("x", { maxDepth: 0, roles: ["debugger"] })]), {
    message: 'Profile "x": maxDepth 0 with roles to spawn (it could never spawn them)',
  });
});
