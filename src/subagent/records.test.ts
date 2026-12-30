import { test } from "node:test";
import assert from "node:assert/strict";
import { childSessionFiles, enteredWorktree, indexBranch, maxAgentId, pendingResults, type EntryLike } from "./records.ts";
import { ENTRY, RESIDENT_ENTRY, type ResidentStartRecord, type ResultDetails, type StartRecord } from "./protocol.ts";

const residentStart = (id: number, extra: Partial<ResidentStartRecord> = {}): EntryLike => ({
  type: "custom",
  customType: RESIDENT_ENTRY.start,
  data: { id, kind: "resident", startedAt: 1000, childSessionId: `c${id}`, leaderSessionId: "leader-1", cwd: "/w", ...extra } satisfies ResidentStartRecord,
});

const start = (id: number, extra: Partial<StartRecord> = {}): EntryLike => ({
  type: "custom",
  customType: ENTRY.start,
  data: { id, scenario: "review", kind: "task", task: `task ${id}`, startedAt: 1000, taskMessageId: `m${id}`, ...extra } satisfies StartRecord,
});

const details = (id: number, status: ResultDetails["envelope"]["body"]["status"], reason?: string): ResultDetails => ({
  agentId: `a${id}`,
  resultId: `a${id}`,
  scenario: "review",
  kind: "task",
  task: `task ${id}`,
  startedAt: 1000,
  endedAt: 5000,
  envelope: { v: 1, id: "x", from: `agent:a${id}`, to: "leader", kind: "result", ts: 5, body: { status, summary: `s${id}`, ...(reason && { reason }) } },
});

const result = (id: number, status: ResultDetails["envelope"]["body"]["status"] = "ok"): EntryLike => ({
  type: "custom_message",
  customType: ENTRY.result,
  details: details(id, status),
});

const end = (id: number, status: ResultDetails["envelope"]["body"]["status"], reason?: string): EntryLike => ({
  type: "custom",
  customType: ENTRY.end,
  data: { result: details(id, status, reason) },
});

test("index: starts with their result or end record; other entries ignored", () => {
  const idx = indexBranch([start(1), { type: "message" }, start(2), result(1), end(2, "aborted", "reload"), { type: "custom", customType: "other", data: {} }]);
  assert.deepEqual([...idx.keys()], [1, 2]);
  assert.equal(idx.get(1)!.result?.envelope.body.summary, "s1");
  assert.equal(idx.get(2)!.result, undefined);
  assert.equal(idx.get(2)!.end?.envelope.body.reason, "reload");
});

test("maxAgentId: over every entry, so IDs from other branches are not reused", () => {
  assert.equal(maxAgentId([]), 0);
  assert.equal(maxAgentId([start(2), start(7), result(7)]), 7);
});

test("pendingResults: end records become results; tasks with no record at all are aborted (leader_exit); finished and live ones are skipped", () => {
  const idx = indexBranch([start(1), result(1), start(2), end(2, "ok"), start(3), start(4)]);
  const pending = pendingResults(idx, 9000, new Set([4]));
  assert.deepEqual(pending.map((r) => [r.agentId, r.envelope.body.status, r.envelope.body.reason]), [
    ["a2", "ok", undefined],
    ["a3", "aborted", "leader_exit"],
  ]);
  const a3 = pending[1]!;
  assert.equal(a3.task, "task 3");
  assert.equal(a3.endedAt, 9000);
  assert.equal(a3.envelope.reply_to, "m3");
  assert.match(a3.envelope.body.summary, /leader session ended/);
});

test("pendingResults: idempotent once the messages are written", () => {
  const entries = [start(1), start(2)];
  const first = pendingResults(indexBranch(entries), 1);
  const written = first.map((d): EntryLike => ({ type: "custom_message", customType: ENTRY.result, details: d }));
  assert.equal(pendingResults(indexBranch([...entries, ...written]), 2).length, 0);
});

test("enteredWorktree: the last pi-agent.worktree entry on the branch; leaving clears it", () => {
  const wt = (path?: string): EntryLike => ({ type: "custom", customType: "pi-agent.worktree", data: { version: 1, ...(path && { worktree: { path, repo: "/r", branch: "b" } }) } });
  assert.equal(enteredWorktree([]), undefined);
  assert.equal(enteredWorktree([wt("/w/a"), start(1)]), "/w/a");
  assert.equal(enteredWorktree([wt("/w/a"), wt()]), undefined);
  assert.equal(enteredWorktree([wt(), wt("/w/b")]), "/w/b");
});

test("a restart keeps the link to the task it restarts", () => {
  const [r] = pendingResults(indexBranch([start(3, { restartOf: 1, project: "/p" })]), 1);
  assert.equal(r!.restartOf, "a1");
  assert.equal(r!.project, "/p");
});

test("childSessionFiles: from result and end records of every branch, else by childSessionId in the subagents folder", () => {
  const withFile = (e: EntryLike, file: string): EntryLike =>
    e.type === "custom" ? { ...e, data: { result: { ...(e.data as { result: ResultDetails }).result, childSessionFile: file } } } : { ...e, details: { ...(e.details as ResultDetails), childSessionFile: file } };
  const entries = [
    start(1),
    withFile(result(1), "/s/subagents/t1_c1.jsonl"),
    start(2, { childSessionId: "c2" }), // ended before the leader learnt its path
    start(3, { childSessionId: "c3" }), // no file at all
    start(4),
    withFile(end(4, "aborted", "leader_exit"), "/s/subagents/t4_c4.jsonl"),
    start(5), // no session (leader without a file)
    start(6, { childSessionId: "c6" }),
    withFile(result(6), "/gone/child.jsonl"), // recorded, but not there: found by its ID
  ];
  const existing = new Set(["/s/subagents/t1_c1.jsonl", "/s/subagents/t2_c2.jsonl", "/s/subagents/t4_c4.jsonl", "/s/subagents/t6_c6.jsonl"]);
  const listed: string[] = [];
  const fs = {
    exists: (p: string) => existing.has(p),
    list: (dir: string) => (listed.push(dir), ["t1_c1.jsonl", "t2_c2.jsonl", "t4_c4.jsonl", "t6_c6.jsonl", "other.txt"]),
  };
  assert.deepEqual(childSessionFiles(entries, "/s/subagents", fs), [
    { agentId: "a1", file: "/s/subagents/t1_c1.jsonl" },
    { agentId: "a2", file: "/s/subagents/t2_c2.jsonl" },
    { agentId: "a4", file: "/s/subagents/t4_c4.jsonl" },
    { agentId: "a6", file: "/s/subagents/t6_c6.jsonl" },
  ]);
  assert.deepEqual(listed, ["/s/subagents"], "the folder is listed once");
  assert.deepEqual(childSessionFiles(entries, undefined, fs).map((s) => s.agentId), ["a1", "a4"]);
});

test("maxAgentId: resident starts share the counter, on any branch and from any leader session", () => {
  // task a1, resident a2 on another branch (the whole file is read), task a3
  assert.equal(maxAgentId([start(1), residentStart(2), start(3)]), 3);
  assert.equal(maxAgentId([start(1), residentStart(4, { leaderSessionId: "the-original" })]), 4);
  assert.equal(maxAgentId([start(1), { type: "custom", customType: RESIDENT_ENTRY.start, data: { id: 6 } }]), 6, "an incomplete start still used its number");
});

test("childSessionFiles: resident files are found by childSessionId and listed in agent order with the tasks", () => {
  const entries = [
    start(1, { childSessionId: "c1" }),
    residentStart(2),
    residentStart(3), // no file yet: no assistant message so far
    start(4, { childSessionId: "c4" }),
    residentStart(5, { leaderSessionId: "the-original" }),
  ];
  const existing = new Set(["/s/subagents/t1_c1.jsonl", "/s/subagents/t2_c2.jsonl", "/s/subagents/t4_c4.jsonl", "/s/subagents/t5_c5.jsonl"]);
  const fs = { exists: (p: string) => existing.has(p), list: () => [...existing].map((p) => p.slice("/s/subagents/".length)) };
  assert.deepEqual(childSessionFiles(entries, "/s/subagents", fs), [
    { agentId: "a1", file: "/s/subagents/t1_c1.jsonl" },
    { agentId: "a2", file: "/s/subagents/t2_c2.jsonl" },
    { agentId: "a4", file: "/s/subagents/t4_c4.jsonl" },
    { agentId: "a5", file: "/s/subagents/t5_c5.jsonl" },
  ]);
  assert.deepEqual(childSessionFiles(entries, undefined, fs), []);
});
