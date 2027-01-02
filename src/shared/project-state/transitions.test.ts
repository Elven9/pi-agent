import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTransition, transitionPlan, type StatusKind } from "./transitions.ts";

/** Every from → to pair of a kind that is allowed; all others must be refused. */
function assertTable(kind: StatusKind, statuses: string[], allowed: string[], blockedFrom?: string) {
  for (const from of statuses) {
    for (const to of statuses) {
      const error = checkTransition(kind, from, to, from === "blocked" ? blockedFrom : undefined);
      const ok = allowed.includes(`${from}>${to}`);
      assert.equal(error === undefined, ok, `${kind} ${from} → ${to}: ${error ?? "allowed"}`);
    }
  }
}

test("plan transitions: forward through draft → ready → implementing → implemented, blocked and dropped from non-final", () => {
  assertTable(
    "plan",
    ["draft", "ready", "implementing", "implemented", "blocked", "dropped"],
    [
      "draft>ready", "draft>implementing", "draft>implemented", "draft>blocked", "draft>dropped",
      "ready>implementing", "ready>implemented", "ready>blocked", "ready>dropped",
      "implementing>implemented", "implementing>blocked", "implementing>dropped",
      // blocked goes back only to the status it left (here ready), or is dropped
      "blocked>ready", "blocked>dropped",
    ],
    "ready",
  );
});

test("a blocked plan goes back only to blocked_from; without blocked_from only dropped is allowed", () => {
  assert.equal(checkTransition("plan", "blocked", "implementing", "implementing"), undefined);
  assert.match(checkTransition("plan", "blocked", "ready", "implementing")!, /goes back to implementing/);
  assert.match(checkTransition("plan", "blocked", "ready")!, /without blocked_from/);
  assert.equal(checkTransition("plan", "blocked", "dropped"), undefined);
});

test("implemented and dropped are final; the same status again and unknown statuses are errors", () => {
  assert.match(checkTransition("plan", "implemented", "blocked")!, /final.*new codename/);
  assert.match(checkTransition("plan", "dropped", "draft")!, /final/);
  assert.match(checkTransition("plan", "ready", "ready")!, /already ready/);
  assert.match(checkTransition("plan", "ready", "done")!, /not a plan status/);
});

test("milestone transitions: forward through planned → active → done; dropped from non-final", () => {
  assertTable(
    "milestone",
    ["planned", "active", "done", "dropped"],
    ["planned>active", "planned>done", "planned>dropped", "active>done", "active>dropped"],
  );
  assert.match(checkTransition("milestone", "active", "blocked")!, /not a milestone status/);
});

test("goal transitions: active → done | dropped, both final", () => {
  assertTable("goal", ["active", "done", "dropped"], ["active>done", "active>dropped"]);
});

test("transitionPlan records blocked_from when blocking and clears it when leaving blocked", () => {
  const blocked = transitionPlan({ role: "code-writer", status: "implementing" as const }, "blocked");
  assert.deepEqual(blocked, { data: { role: "code-writer", status: "blocked", blocked_from: "implementing" } });
  const back = transitionPlan((blocked as { data: { role: string; status: "blocked"; blocked_from: "implementing" } }).data, "implementing");
  assert.deepEqual(back, { data: { role: "code-writer", status: "implementing" } });
  const dropped = transitionPlan({ status: "blocked" as const, blocked_from: "ready" as const }, "dropped");
  assert.deepEqual(dropped, { data: { status: "dropped" } });
  assert.deepEqual(transitionPlan({ status: "implemented" as const }, "ready"), { error: "implemented is final: a plan that is implemented can't change (a change gets a new codename)" });
});
