import { test } from "node:test";
import assert from "node:assert/strict";
import { agentDepthText, childDepth, DEFAULT_DEPTH, DEPTH_ENTRY, depthForChild, depthSetText, lastDepthEntry, parseDepth, topLevelDepth } from "./depth.ts";

test("the /agent depth text: depth 1 by default, with the source otherwise (depth 3 (flag))", () => {
  assert.equal(agentDepthText({ value: 1, source: "default" }), "depth 1");
  assert.equal(agentDepthText({ value: 3, source: "flag" }), "depth 3 (flag)");
  assert.equal(agentDepthText({ value: 1, source: "session" }), "depth 1 (session)");
});

test("parseDepth accepts non-negative integers only", () => {
  assert.equal(parseDepth("0"), 0);
  assert.equal(parseDepth("3"), 3);
  assert.equal(parseDepth(" 12 "), 12);
  for (const bad of ["-1", "1.5", "x", "abc", "", "1e2", "+1", "0x2", undefined]) assert.equal(parseDepth(bad), undefined, String(bad));
});

test("a subagent's depth is its env value", () => {
  assert.deepEqual(childDepth("3", undefined), { value: 3, source: "env" });
});

test("a subagent with PI_AGENT_DEPTH missing, -1, 1.5 or abc has depth 0", () => {
  for (const env of [undefined, "-1", "1.5", "abc"]) assert.deepEqual(childDepth(env, undefined), { value: 0, source: "env" }, String(env));
});

test("a role's maxDepth is a ceiling for a subagent: env 5 with maxDepth 2 → 2 (profile), env 1 with maxDepth 2 → 1", () => {
  assert.deepEqual(childDepth("5", 2), { value: 2, source: "profile" });
  assert.deepEqual(childDepth("1", 2), { value: 1, source: "env" });
});

test("top level with no flag, entry or preset has the default depth 1", () => {
  assert.equal(DEFAULT_DEPTH, 1);
  assert.deepEqual(topLevelDepth({ flag: undefined, lastEntry: undefined, profilePreset: undefined }), { value: 1, source: "default" });
});

test("top-level precedence: flag over the last entry over the profile preset (the scenario's depth)", () => {
  const lastEntry = { depth: 2, by: "command" as const, ts: 1 };
  assert.deepEqual(topLevelDepth({ flag: "5", lastEntry, profilePreset: 4 }), { value: 5, source: "flag" });
  assert.deepEqual(topLevelDepth({ flag: undefined, lastEntry, profilePreset: 4 }), { value: 2, source: "session" });
  assert.deepEqual(topLevelDepth({ flag: undefined, lastEntry: undefined, profilePreset: 4 }), { value: 4, source: "profile" });
});

test("an invalid --depth at the top level throws the flag error", () => {
  for (const flag of ["-1", "x", ""]) {
    assert.throws(() => topLevelDepth({ flag, lastEntry: undefined, profilePreset: undefined }), { message: "--depth must be an integer ≥ 0" });
  }
});

test("a child gets its parent's depth − 1, never below 0", () => {
  assert.equal(depthForChild(3), 2);
  assert.equal(depthForChild(1), 0);
  assert.equal(depthForChild(0), 0);
});

test("--depth 3: child 2, grandchild 1, great-grandchild 0", () => {
  const top = topLevelDepth({ flag: "3", lastEntry: undefined, profilePreset: undefined }).value;
  const chain = [top];
  for (let i = 0; i < 3; i++) chain.push(childDepth(String(depthForChild(chain.at(-1)!)), undefined).value);
  assert.deepEqual(chain, [3, 2, 1, 0]);
});

test("lastDepthEntry finds the newest valid depth entry and skips invalid ones", () => {
  const entry = (data: unknown) => ({ type: "custom", customType: DEPTH_ENTRY, data });
  const branch = [entry({ depth: 2, by: "flag", ts: 1 }), { type: "custom", customType: "other", data: { depth: 9 } }, entry({ depth: 4, by: "command", ts: 2 }), entry({ depth: -1 })];
  assert.deepEqual(lastDepthEntry(branch), { depth: 4, by: "command", ts: 2 });
  assert.equal(lastDepthEntry([]), undefined);
});

test("/depth feedback: children get N−1; depth 0 turns spawning off", () => {
  assert.equal(depthSetText(3), "depth 3: children get 2");
  assert.equal(depthSetText(1), "depth 1: children get 0");
  assert.equal(depthSetText(0), "depth 0: spawning is off");
});
