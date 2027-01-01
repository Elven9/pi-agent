import assert from "node:assert/strict";
import test from "node:test";
import { detailErrors } from "../detail.ts";
import { debuggerRole } from "./debugger.ts";
import { getRole, roleNames } from "../index.ts";

test("debugger is registered", () => {
  assert.ok(roleNames().includes("debugger"));
  assert.equal(getRole("debugger"), debuggerRole);
  assert.equal(debuggerRole.detailKind, "debugger/v2");
  assert.deepEqual(debuggerRole.tools, ["codemode", "read", "bash"]);
});

test("debugger validates detail: findings required, root cause optional", () => {
  assert.deepEqual(detailErrors(debuggerRole, { findings: ["src/a.ts:12 reads the port from env"] }), []);
  assert.deepEqual(detailErrors(debuggerRole, { findings: ["src/a.ts:4 uses >"], rootCause: "off-by-one" }), []);
  assert.notDeepEqual(detailErrors(debuggerRole, {}), []);
  assert.notDeepEqual(detailErrors(debuggerRole, { findings: [] }), []);
  assert.notDeepEqual(detailErrors(debuggerRole, { findings: ["x"], rootCause: "" }), []);
  assert.notDeepEqual(detailErrors(debuggerRole, { findings: ["x"], extra: 1 }), []);
});
