import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMessageRef, residentMessageId } from "./protocol.ts";

test("parseMessageRef: an agent ID or an agent message ID, with or without the a, any case", () => {
  assert.deepEqual(parseMessageRef("a4"), { id: 4 });
  assert.deepEqual(parseMessageRef("A4.3"), { id: 4, n: 3 });
  assert.deepEqual(parseMessageRef("4.3"), { id: 4, n: 3 });
  assert.deepEqual(parseMessageRef(" a12.10 "), { id: 12, n: 10 });
});

test("parseMessageRef: zero numbers, a trailing dot and other text are not references", () => {
  for (const bad of ["a0", "a4.", "a4.0", "a0.1", "", "x4", "a4.3.1", "a-4"]) {
    assert.equal(parseMessageRef(bad), undefined, bad);
  }
});

test("residentMessageId round-trips through parseMessageRef", () => {
  assert.equal(residentMessageId(4, 3), "a4.3");
  assert.deepEqual(parseMessageRef(residentMessageId(4, 3)), { id: 4, n: 3 });
});
