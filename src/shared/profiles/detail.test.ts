import { test } from "node:test";
import assert from "node:assert/strict";
import { getRole } from "./index.ts";
import { detailErrors } from "./detail.ts";

const writer = getRole("code-writer");

test("detailErrors reports paths under /detail", () => {
  assert.deepEqual(detailErrors(writer, { filesChanged: ["src/a.ts"], commits: [], assumptions: [] }), []);
  const errors = detailErrors(writer, { filesChanged: [1] });
  assert.ok(errors.length > 0 && errors.every((e) => e.startsWith("/detail")), errors.join("\n"));
});

test("getRole rejects unknown names", () => {
  assert.throws(() => getRole("nope"), /Unknown role "nope" \(known: code-writer, the-sculptor, debugger\)/);
});
