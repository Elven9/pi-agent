import { test } from "node:test";
import assert from "node:assert/strict";
import { getScenario } from "./scenarios/index.ts";
import { detailErrors } from "./result.ts";

const writer = getScenario("code-writer");

test("detailErrors reports paths under /detail", () => {
  assert.deepEqual(detailErrors(writer, { filesChanged: ["src/a.ts"] }), []);
  const errors = detailErrors(writer, { filesChanged: [1] });
  assert.ok(errors.length > 0 && errors.every((e) => e.startsWith("/detail")), errors.join("\n"));
});

test("getScenario rejects unknown names", () => {
  assert.throws(() => getScenario("nope"), /Unknown scenario "nope" \(known: work-request-triage, code-writer, the-sculptor, debugger\)/);
});
