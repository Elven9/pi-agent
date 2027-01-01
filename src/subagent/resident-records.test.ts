import { test } from "node:test";
import assert from "node:assert/strict";
import { indexBranch, type EntryLike } from "./records.ts";
import {
  INTERRUPTED_LEADER_EXIT,
  indexResidents,
  isAlive,
  nextMessageN,
  nextSendSeq,
  residentReconcile,
  residentSessionFile,
  type ResidentRecorded,
} from "./resident-records.ts";
import {
  ENTRY,
  type MessageDetails,
  RESIDENT_ENTRY,
  type ResidentEndRecord,
  type ResidentSendRecord,
  type ResidentStartRecord,
  type StartRecord,
} from "./protocol.ts";

const LEADER = "leader-1";

const startData = (id: number, extra: Partial<ResidentStartRecord> = {}): ResidentStartRecord => ({
  id,
  kind: "resident",
  role: "code-writer",
  label: `label ${id}`,
  startedAt: 1000,
  childSessionId: `c${id}`,
  leaderSessionId: LEADER,
  cwd: "/w",
  ...extra,
});
const start = (id: number, extra: Partial<ResidentStartRecord> = {}): EntryLike => ({ type: "custom", customType: RESIDENT_ENTRY.start, data: startData(id, extra) });

const send = (id: number, seq: number, extra: Partial<ResidentSendRecord> = {}): EntryLike => ({
  type: "custom",
  customType: RESIDENT_ENTRY.send,
  data: { id, seq, text: `do ${seq}`, deliver: "prompt", woke: false, ts: 2000 + seq, ...extra } satisfies ResidentSendRecord,
});

const details = (id: number, n: number, extra: Partial<MessageDetails> = {}): MessageDetails => ({
  agentId: `a${id}`,
  messageId: `a${id}.${n}`,
  n,
  kind: "reply",
  text: `reply ${n}`,
  ts: 3000 + n,
  ...extra,
});
const message = (id: number, n: number, extra: Partial<MessageDetails> = {}): EntryLike => ({ type: "custom_message", customType: RESIDENT_ENTRY.message, details: details(id, n, extra) });
const pending = (id: number, n: number, extra: Partial<MessageDetails> = {}): EntryLike => ({ type: "custom", customType: RESIDENT_ENTRY.pending, data: { message: details(id, n, extra) } });
const end = (id: number, status: ResidentEndRecord["status"] = "killed"): EntryLike => ({
  type: "custom",
  customType: RESIDENT_ENTRY.end,
  data: { id, status, reason: "user", ts: 4000 } satisfies ResidentEndRecord,
});

const taskStart = (id: number): EntryLike => ({
  type: "custom",
  customType: ENTRY.start,
  data: { id, kind: "task", task: `task ${id}`, startedAt: 1000, taskMessageId: `m${id}` } satisfies StartRecord,
});
const taskResult = (id: number): EntryLike => ({
  type: "custom_message",
  customType: ENTRY.result,
  details: {
    agentId: `a${id}`,
    resultId: `a${id}`,
    kind: "task",
    task: `task ${id}`,
    startedAt: 1000,
    endedAt: 5000,
    envelope: { v: 1, id: "x", from: `agent:a${id}`, to: "leader", kind: "result", ts: 5, body: { status: "ok", summary: "s" } },
  },
});

/** The messages reconcile returns, written to the branch as pi would (custom messages at the leaf). */
const written = (messages: MessageDetails[]): EntryLike[] => messages.map((d) => ({ type: "custom_message", customType: RESIDENT_ENTRY.message, details: d }));

test("index: only residents, with their sends, messages, pending messages and end, in spawn order", () => {
  const idx = indexResidents(
    [start(1), taskStart(2), start(3), send(1, 1), message(1, 1), send(3, 1), pending(3, 1), end(3), taskResult(2), { type: "message" }],
    LEADER,
  );
  assert.deepEqual([...idx.keys()], [1, 3]);
  const a1 = idx.get(1)!;
  assert.equal(a1.start.label, "label 1");
  assert.deepEqual(a1.sends.map((s) => s.seq), [1]);
  assert.deepEqual(a1.messages.map((m) => m.messageId), ["a1.1"]);
  assert.deepEqual(a1.pending, []);
  assert.equal(a1.end, undefined);
  const a3 = idx.get(3)!;
  assert.deepEqual(a3.pending.map((m) => m.messageId), ["a3.1"]);
  assert.equal(a3.end?.status, "killed");
});

test("index: v1 indexBranch output is unchanged by resident entries in the same session", () => {
  const tasks = [taskStart(2), taskResult(2), taskStart(4)];
  const mixed = [start(1), taskStart(2), send(1, 1), message(1, 1), taskResult(2), pending(1, 2), end(1), taskStart(4)];
  assert.deepEqual(indexBranch(mixed), indexBranch(tasks));
});

test("index: a resident started by another leader session (a fork or clone) is not in the index", () => {
  const entries = [start(1), send(1, 1), message(1, 1), start(2), send(2, 1)];
  assert.equal(indexResidents(entries, "fork-header-id").size, 0);
  assert.deepEqual([...indexResidents([start(1), start(2, { leaderSessionId: "other" }), send(2, 1)], LEADER).keys()], [1]);
});

test("index: a resident started on an abandoned branch is not in the index", () => {
  // Tree: h ─ s1 ─ s2 (abandoned) ; s1 ─ m1 (leaf)
  const file: Array<EntryLike & { id: string; parentId: string | null }> = [
    { ...start(1), id: "s1", parentId: null },
    { ...start(2), id: "s2", parentId: "s1" },
    { ...send(2, 1), id: "x2", parentId: "s2" },
    { ...message(1, 1), id: "m1", parentId: "s1" },
  ];
  const byId = new Map(file.map((e) => [e.id, e]));
  const branch: EntryLike[] = [];
  for (let e = byId.get("m1"); e; e = e.parentId ? byId.get(e.parentId) : undefined) branch.unshift(e);
  assert.deepEqual([...indexResidents(branch, LEADER).keys()], [1]);
});

test("index: a duplicate subagent-message (same messageId) counts once, the first one wins", () => {
  const idx = indexResidents([start(1), message(1, 1, { text: "first" }), message(1, 1, { text: "second" })], LEADER);
  assert.deepEqual(idx.get(1)!.messages.map((m) => m.text), ["first"]);
});

test("index: a pending entry whose message is on the branch is no longer pending", () => {
  const idx = indexResidents([start(1), pending(1, 1), pending(1, 2), message(1, 1)], LEADER);
  assert.deepEqual(idx.get(1)!.pending.map((m) => m.messageId), ["a1.2"]);
});

test("index: malformed entries are skipped without throwing", () => {
  const bad: EntryLike[] = [
    { type: "custom", customType: RESIDENT_ENTRY.start },
    { type: "custom", customType: RESIDENT_ENTRY.start, data: { id: 5, kind: "resident", startedAt: 1, leaderSessionId: LEADER, cwd: "/w" } }, // no childSessionId
    { type: "custom", customType: RESIDENT_ENTRY.start, data: { ...startData(6), kind: "task" } },
    { type: "custom", customType: RESIDENT_ENTRY.start, data: { ...startData(7), id: "7" } },
    { type: "custom", customType: RESIDENT_ENTRY.send, data: null },
    { type: "custom", customType: RESIDENT_ENTRY.send, data: { id: 1, seq: 2, text: "x", deliver: "shout", woke: false, ts: 1 } },
    { type: "custom", customType: RESIDENT_ENTRY.end, data: { id: 1, status: "gone", reason: "x", ts: 1 } },
    { type: "custom", customType: RESIDENT_ENTRY.pending, data: { message: { agentId: "a1" } } },
    { type: "custom", customType: RESIDENT_ENTRY.pending, data: "x" },
    { type: "custom_message", customType: RESIDENT_ENTRY.message },
    { type: "custom_message", customType: RESIDENT_ENTRY.message, details: { ...details(1, 3), agentId: "b1" } },
    { type: "custom_message", customType: RESIDENT_ENTRY.message, details: { ...details(1, 4), kind: "shout" } },
  ];
  const idx = indexResidents([start(1), ...bad, send(1, 1)], LEADER);
  assert.deepEqual([...idx.keys()], [1]);
  const a1 = idx.get(1)!;
  assert.deepEqual(a1.sends.map((s) => s.seq), [1]);
  assert.deepEqual(a1.messages, []);
  assert.deepEqual(a1.pending, []);
  assert.equal(a1.end, undefined);
});

test("isAlive: a resident without an end record is alive; killed or failed is not", () => {
  const idx = indexResidents([start(1), start(2), end(2, "killed"), start(3), end(3, "failed")], LEADER);
  assert.deepEqual([...idx.values()].map(isAlive), [true, false, false]);
});

test("nextMessageN: one past the highest n over messages and pending; 1 for none", () => {
  const idx = indexResidents([start(1), start(2), message(2, 1), message(2, 3), pending(2, 4), start(3), message(3, 2), pending(3, 1)], LEADER);
  assert.deepEqual([...idx.values()].map(nextMessageN), [1, 5, 3]);
});

test("nextSendSeq: one past the highest seq; 1 for none", () => {
  const idx = indexResidents([start(1), start(2), send(2, 1), send(2, 2)], LEADER);
  assert.deepEqual([...idx.values()].map(nextSendSeq), [1, 3]);
});

test("reconcile: writes each pending message once; again on the updated entries it returns []", () => {
  const entries = [start(1), send(1, 1), pending(1, 1), start(2), send(2, 1), message(2, 1), send(2, 2), pending(2, 2, { kind: "question" })];
  const first = residentReconcile(indexResidents(entries, LEADER), 9000);
  assert.deepEqual(first.map((m) => m.messageId), ["a1.1", "a2.2"]);
  assert.equal(first[1]!.kind, "question");
  assert.deepEqual(residentReconcile(indexResidents([...entries, ...written(first)], LEADER), 9500), []);
});

test("reconcile: a pending message of a killed resident is still written", () => {
  const messages = residentReconcile(indexResidents([start(1), send(1, 1), pending(1, 1), end(1)], LEADER), 9000);
  assert.deepEqual(messages.map((m) => m.messageId), ["a1.1"]);
});

test("reconcile: a resident whose last record is a send gets exactly one interrupted (leader_exit); one whose last record is a reply gets none", () => {
  const entries = [start(1), send(1, 1), message(1, 1), send(1, 2), start(2), send(2, 1), message(2, 1)];
  const messages = residentReconcile(indexResidents(entries, LEADER), 9000);
  assert.deepEqual(messages, [
    {
      agentId: "a1",
      messageId: "a1.2",
      n: 2,
      kind: "interrupted",
      text: INTERRUPTED_LEADER_EXIT,
      role: "code-writer",
      label: "label 1",
      reason: "leader_exit",
      ts: 9000,
    },
  ]);
  assert.deepEqual(residentReconcile(indexResidents([...entries, ...written(messages)], LEADER), 9500), []);
});

test("reconcile: busy-at-death is decided by branch position, not timestamps", () => {
  // The reply carries an older ts than the send, but it is later on the branch.
  const idx = indexResidents([start(1), send(1, 1, { ts: 5000 }), message(1, 1, { ts: 100 })], LEADER);
  assert.deepEqual(residentReconcile(idx, 9000), []);
});

test("reconcile: a resident without any send, or killed after a send, gets no interrupted notice", () => {
  const idx = indexResidents([start(1), start(2), send(2, 1), end(2)], LEADER);
  assert.deepEqual(residentReconcile(idx, 9000), []);
});

test("reconcile: an interrupted notice numbers after the pending messages written in the same call", () => {
  // Pending a1.1 was recorded at session end, then a send the leader never saw the end of.
  const messages = residentReconcile(indexResidents([start(1, { label: undefined, role: undefined }), send(1, 1), pending(1, 1), send(1, 2)], LEADER), 9000);
  assert.deepEqual(messages.map((m) => [m.messageId, m.kind]), [
    ["a1.1", "reply"],
    ["a1.2", "interrupted"],
  ]);
  assert.equal("role" in messages[1]!, false);
  assert.equal("scenario" in messages[1]!, false);
  assert.equal("label" in messages[1]!, false);
});

test("reconcile: a hand-built index falls back to timestamps for the busy test", () => {
  const r: ResidentRecorded = {
    start: startData(1),
    sends: [{ id: 1, seq: 1, text: "x", deliver: "prompt", woke: false, ts: 10 }],
    messages: [details(1, 1, { ts: 5 })],
    pending: [],
  };
  assert.deepEqual(residentReconcile(new Map([[1, r]]), 9000).map((m) => m.kind), ["interrupted"]);
});

test("residentSessionFile: the file named after the childSessionId in the subagents folder, if it exists", () => {
  const fs = (existing: string[]) => ({
    exists: (p: string) => existing.includes(p),
    list: () => ["t1_c1.jsonl", "t2_c2.jsonl", "notes.txt"],
  });
  assert.equal(residentSessionFile(startData(1), "/s/subagents", fs(["/s/subagents/t1_c1.jsonl"])), "/s/subagents/t1_c1.jsonl");
  assert.equal(residentSessionFile(startData(2), "/s/subagents", fs([])), undefined);
  assert.equal(residentSessionFile(startData(3), "/s/subagents", fs(["/s/subagents/t3_c3.jsonl"])), undefined);
});
