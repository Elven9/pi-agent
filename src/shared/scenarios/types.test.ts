import { test } from "node:test";
import assert from "node:assert/strict";
import { Type } from "typebox";
import { defineScenario } from "./types.ts";

const base = { name: "x", detailKind: "x/v1", systemPrompt: "p", tools: [], detailSchema: Type.Object({}) };

test("defineScenario keeps a subagentDepth that is an integer ≥ 0", () => {
  assert.equal(defineScenario({ ...base, subagentDepth: 0 }).subagentDepth, 0);
  assert.equal(defineScenario({ ...base, subagentDepth: 3 }).subagentDepth, 3);
  assert.equal(defineScenario(base).subagentDepth, undefined);
});

test("defineScenario rejects a subagentDepth that is negative or not an integer", () => {
  for (const subagentDepth of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => defineScenario({ ...base, subagentDepth }), { message: 'Scenario "x": subagentDepth must be an integer ≥ 0' }, String(subagentDepth));
  }
});
