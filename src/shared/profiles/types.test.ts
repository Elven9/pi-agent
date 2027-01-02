import { test } from "node:test";
import assert from "node:assert/strict";
import { Type } from "typebox";
import { defineRole, defineScenario, type Role, type Scenario } from "./types.ts";

const scenario: Scenario = { name: "x", systemPrompt: "p", tools: [] };
const role: Role = { name: "x", description: "Does x.", detailKind: "x/v1", systemPrompt: "p", tools: [], detailSchema: Type.Object({}) };
const define = { scenario: (p: Partial<Scenario>) => defineScenario({ ...scenario, ...p }), role: (p: Partial<Role>) => defineRole({ ...role, ...p }) };

test("defineScenario and defineRole trim the system prompt and rules", () => {
  for (const def of [define.scenario, define.role]) {
    const p = def({ systemPrompt: "\nprompt\n", rules: "\n- a\n- b\n" });
    assert.equal(p.systemPrompt, "prompt");
    assert.equal(p.rules, "- a\n- b");
    assert.equal(def({}).rules, undefined);
  }
});

test("a profile name must be lowercase letters, digits and dashes, starting with a letter", () => {
  for (const def of [define.scenario, define.role]) {
    assert.equal(def({ name: "code-lead2" }).name, "code-lead2");
    for (const name of ["", "Code", "2x", "-x", "x_y", "x y", "x/y"]) {
      assert.throws(() => def({ name }), { message: `Profile "${name}": name must match /^[a-z][a-z0-9-]*$/` }, name);
    }
  }
});

test("a profile's rules must not be empty", () => {
  for (const def of [define.scenario, define.role]) {
    assert.throws(() => def({ rules: " \n " }), { message: 'Profile "x": rules must not be empty' });
  }
});

test("a profile's allowed skills must not repeat a name or be empty", () => {
  for (const def of [define.scenario, define.role]) {
    assert.deepEqual(def({ allowedSkills: ["a", "b"] }).allowedSkills, ["a", "b"]);
    assert.throws(() => def({ allowedSkills: ["a", "a"] }), { message: 'Profile "x": allowedSkills lists "a" twice' });
    assert.throws(() => def({ allowedSkills: [" "] }), { message: 'Profile "x": allowedSkills has an empty skill name' });
  }
});

test("a profile's roles default to none and must not repeat a role", () => {
  for (const def of [define.scenario, define.role]) {
    assert.equal(def({}).roles, undefined);
    assert.deepEqual(def({ roles: ["a", "b"] }).roles, ["a", "b"]);
    assert.throws(() => def({ roles: ["a", "b", "a"] }), { message: 'Profile "x": roles lists "a" twice' });
  }
});

test("a scenario's depth is an integer ≥ 0 or unset", () => {
  assert.equal(define.scenario({ depth: 0 }).depth, 0);
  assert.equal(define.scenario({ depth: 3 }).depth, 3);
  assert.equal(define.scenario({}).depth, undefined);
  for (const depth of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => define.scenario({ depth }), { message: 'Profile "x": depth must be an integer ≥ 0' }, String(depth));
  }
});

test("a role's maxDepth is an integer ≥ 0 or unset", () => {
  assert.equal(define.role({ maxDepth: 0 }).maxDepth, 0);
  assert.equal(define.role({ maxDepth: 2 }).maxDepth, 2);
  assert.equal(define.role({}).maxDepth, undefined);
  for (const maxDepth of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => define.role({ maxDepth }), { message: 'Profile "x": maxDepth must be an integer ≥ 0' }, String(maxDepth));
  }
});

test("a role's description is one line of 1–120 characters", () => {
  assert.equal(define.role({ description: "d".repeat(120) }).description, "d".repeat(120));
  for (const description of ["", "  ", "d".repeat(121), "two\nlines", "cr\rline"]) {
    assert.throws(() => define.role({ description }), { message: 'Profile "x": description must be one line of 1–120 characters' }, JSON.stringify(description));
  }
});
