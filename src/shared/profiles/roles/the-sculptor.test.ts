import assert from "node:assert/strict";
import test from "node:test";
import { detailErrors } from "../detail.ts";
import { getRole, roleNames } from "../index.ts";
import { theSculptor } from "./the-sculptor.ts";

const valid = {
  problem: "Cache invalidation across services",
  constraints: ["reads under 50 ms"],
  options: [{ title: "TTL cache", summary: "Expire entries after 60s.", pros: ["simple"], cons: ["stale reads"], risks: [], effort: "1 day" }],
  recommended: "TTL cache",
  decisions: [{ decision: "Accept 60s staleness", reason: "Prices change hourly" }],
  assumptions: [],
  openQuestions: [],
  documentsWritten: [],
  suggestedSkills: ["design-docs"],
};

test("the-sculptor is registered as a role without edit or ask_user", () => {
  assert.ok(roleNames().includes("the-sculptor"));
  assert.equal(getRole("the-sculptor"), theSculptor);
  assert.equal(theSculptor.detailKind, "the-sculptor/v2");
  assert.deepEqual(theSculptor.tools, ["codemode", "read", "bash", "write"]);
  assert.equal(theSculptor.externalSkills, undefined);
  assert.match(theSculptor.rules ?? "", /^- Never write, edit or generate source code/);
  assert.equal(theSculptor.rules?.split("\n").length, 4);
  assert.match(theSculptor.rules ?? "", /committing design records/);
  assert.doesNotMatch(theSculptor.systemPrompt, /## Rules/);
});

test("the-sculptor validates detail", () => {
  assert.deepEqual(detailErrors(theSculptor, valid), []);
  // Framing only: no options yet.
  assert.deepEqual(detailErrors(theSculptor, { ...valid, options: [], recommended: undefined, suggestedSkills: undefined }), []);
  assert.notDeepEqual(detailErrors(theSculptor, { ...valid, decisions: [{ decision: "x" }] }), []);
  const { constraints: _, ...missing } = valid;
  assert.notDeepEqual(detailErrors(theSculptor, missing), []);
  assert.notDeepEqual(detailErrors(theSculptor, { ...valid, extra: 1 }), []);
});
