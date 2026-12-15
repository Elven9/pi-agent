import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { detailErrors } from "./detail.ts";
import { getScenario, scenarioNames } from "./index.ts";
import { theSculptor } from "./the-sculptor.ts";

const valid = {
  problem: "Cache invalidation across services",
  solutions: [{ title: "TTL cache", summary: "Expire entries after 60s.", pros: ["simple"], cons: ["stale reads"], risks: [] }],
  recommended: "TTL cache",
  openQuestions: [],
  documentsWritten: [],
};

test("the-sculptor is registered without edit", () => {
  assert.ok(scenarioNames().includes("the-sculptor"));
  assert.equal(getScenario("the-sculptor"), theSculptor);
  assert.equal(theSculptor.detailKind, "the-sculptor/v1");
  assert.deepEqual(theSculptor.tools, ["codemode", "read", "bash", "write"]);
  assert.match(theSculptor.rules ?? "", /^- Never write, edit or generate source code/);
  assert.equal(theSculptor.rules?.split("\n").length, 4);
  assert.doesNotMatch(theSculptor.systemPrompt, /## Rules/);
});

test("the-sculptor's skills are manual-only and listed in its prompt", async () => {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../skills/the-sculptor");
  const skills = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  assert.ok(skills.includes("design-docs"));
  for (const name of skills) {
    const skill = await readFile(join(dir, name, "SKILL.md"), "utf8");
    assert.match(skill, /^disable-model-invocation: true$/m, `${name} must be manual-only`);
    assert.ok(theSculptor.systemPrompt.includes(`- \`${name}\`:`), `${name} must be listed in the prompt`);
  }
});

test("the-sculptor validates detail", () => {
  assert.deepEqual(detailErrors(theSculptor, valid), []);
  assert.notDeepEqual(detailErrors(theSculptor, { ...valid, solutions: [] }), []);
  assert.notDeepEqual(detailErrors(theSculptor, { ...valid, extra: 1 }), []);
});
