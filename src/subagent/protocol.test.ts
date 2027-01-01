import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMessageRef, parseSubtreeReport, recordedRole, residentMessageId, SUBTREE_STATUS_KEY, subtreeReport, subtreeReportOf } from "./protocol.ts";

test("recordedRole: a record written now names its role in role", () => {
  assert.equal(recordedRole({ role: "code-writer" }), "code-writer");
});

test("recordedRole: a record written before roles names it in scenario", () => {
  assert.equal(recordedRole({ scenario: "debugger" }), "debugger");
});

test("recordedRole: a record with both uses role", () => {
  assert.equal(recordedRole({ role: "code-writer", scenario: "debugger" }), "code-writer");
});

test("recordedRole: a record with neither is a general subagent", () => {
  assert.equal(recordedRole({}), undefined);
});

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

test("parseSubtreeReport: JSON of v 1 with non-negative integer counts", () => {
  assert.deepEqual(parseSubtreeReport('{"v":1,"running":2,"below":5}'), { v: 1, running: 2, below: 5 });
  assert.deepEqual(parseSubtreeReport('{"v":1,"running":0,"below":0}'), { v: 1, running: 0, below: 0 });
});

test("parseSubtreeReport: anything else is not a report", () => {
  const bad = [
    undefined,
    "",
    "not json",
    "null",
    "[1]",
    '"x"',
    '{"v":2,"running":1,"below":1}',
    '{"running":1,"below":1}',
    '{"v":1,"running":-1,"below":1}',
    '{"v":1,"running":1.5,"below":2}',
    '{"v":1,"running":"1","below":1}',
    '{"v":1,"running":1}',
  ];
  for (const text of bad) assert.equal(parseSubtreeReport(text), undefined, String(text));
});

test("subtreeReportOf: only a setStatus with the subtree key carries a report", () => {
  const text = '{"v":1,"running":1,"below":3}';
  assert.deepEqual(subtreeReportOf({ type: "extension_ui_request", method: "setStatus", statusKey: SUBTREE_STATUS_KEY, statusText: text }), { v: 1, running: 1, below: 3 });
  assert.equal(subtreeReportOf({ type: "extension_ui_request", method: "setStatus", statusKey: "other", statusText: text }), undefined);
  assert.equal(subtreeReportOf({ type: "extension_ui_request", method: "notify", statusKey: SUBTREE_STATUS_KEY, statusText: text }), undefined);
  assert.equal(subtreeReportOf({ type: "extension_ui_request", method: "setStatus", statusKey: SUBTREE_STATUS_KEY }), undefined);
});

test("subtreeReport: own running tasks plus each child's below; children without a report count 0", () => {
  assert.deepEqual(subtreeReport(2, [{ v: 1, running: 1, below: 3 }, undefined, { v: 1, running: 0, below: 0 }]), { v: 1, running: 2, below: 5 });
  assert.deepEqual(subtreeReport(0, []), { v: 1, running: 0, below: 0 });
});
