import { join } from "node:path";
import {
  type AgentMessageKind,
  type Deliver,
  type MessageDetails,
  RESIDENT_ENTRY,
  type ResidentEndRecord,
  type ResidentPendingRecord,
  type ResidentSendRecord,
  type ResidentStartRecord,
  agentId,
  residentMessageId,
} from "./protocol.ts";
import type { EntryLike } from "./records.ts";

/** One resident as recorded on the active branch. */
export interface ResidentRecorded {
  start: ResidentStartRecord;
  sends: ResidentSendRecord[];
  /** subagent-message entries, branch order. */
  messages: MessageDetails[];
  /** Pending entries not yet a message. */
  pending: MessageDetails[];
  end?: ResidentEndRecord;
}

/** Residents on the active branch, by agent number, in spawn order. */
export type ResidentIndex = Map<number, ResidentRecorded>;

const DELIVER: readonly Deliver[] = ["prompt", "steer", "followUp"];
const MESSAGE_KINDS: readonly AgentMessageKind[] = ["reply", "question", "implicit", "interrupted", "failed", "killed"];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isAgentNumber = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const isCustom = (e: EntryLike, customType: string): boolean => e.type === "custom" && e.customType === customType;

/** A resident start with every required field; anything else is corrupt or foreign. */
function asStart(e: EntryLike): ResidentStartRecord | undefined {
  if (!isCustom(e, RESIDENT_ENTRY.start)) return undefined;
  const d = e.data;
  if (!isObject(d) || !isAgentNumber(d.id) || d.kind !== "resident" || typeof d.startedAt !== "number") return undefined;
  if (typeof d.childSessionId !== "string" || d.childSessionId === "") return undefined;
  if (typeof d.leaderSessionId !== "string" || typeof d.cwd !== "string") return undefined;
  return d as unknown as ResidentStartRecord;
}

/**
 * Agent number of a resident start, even one missing other fields: for the ID counter, a number
 * that was written once stays used.
 */
export function residentStartId(e: EntryLike): number | undefined {
  if (!isCustom(e, RESIDENT_ENTRY.start) || !isObject(e.data)) return undefined;
  return isAgentNumber(e.data.id) ? e.data.id : undefined;
}

/** A resident start that can be used to find its child session file (any leader session id). */
export function residentStartOf(e: EntryLike): ResidentStartRecord | undefined {
  return asStart(e);
}

function asSend(e: EntryLike): ResidentSendRecord | undefined {
  if (!isCustom(e, RESIDENT_ENTRY.send)) return undefined;
  const d = e.data;
  if (!isObject(d) || !isAgentNumber(d.id) || !isAgentNumber(d.seq) || typeof d.text !== "string") return undefined;
  if (!DELIVER.includes(d.deliver as Deliver) || typeof d.woke !== "boolean" || typeof d.ts !== "number") return undefined;
  return d as unknown as ResidentSendRecord;
}

function asEnd(e: EntryLike): ResidentEndRecord | undefined {
  if (!isCustom(e, RESIDENT_ENTRY.end)) return undefined;
  const d = e.data;
  if (!isObject(d) || !isAgentNumber(d.id) || (d.status !== "killed" && d.status !== "failed")) return undefined;
  if (typeof d.reason !== "string" || typeof d.ts !== "number") return undefined;
  return d as unknown as ResidentEndRecord;
}

/** Agent number of a well-formed message (a subagent-message's details or a pending entry's message). */
function messageOwner(m: unknown): number | undefined {
  if (!isObject(m) || typeof m.agentId !== "string" || typeof m.messageId !== "string" || !isAgentNumber(m.n)) return undefined;
  if (!MESSAGE_KINDS.includes(m.kind as AgentMessageKind) || typeof m.text !== "string" || typeof m.ts !== "number") return undefined;
  const match = /^a([1-9]\d*)$/.exec(m.agentId);
  return match ? Number(match[1]) : undefined;
}

function asMessage(e: EntryLike): [number, MessageDetails] | undefined {
  if (e.type !== "custom_message" || e.customType !== RESIDENT_ENTRY.message) return undefined;
  const id = messageOwner(e.details);
  return id === undefined ? undefined : [id, e.details as MessageDetails];
}

function asPending(e: EntryLike): [number, MessageDetails] | undefined {
  if (!isCustom(e, RESIDENT_ENTRY.pending) || !isObject(e.data)) return undefined;
  const m = (e.data as Partial<ResidentPendingRecord>).message;
  const id = messageOwner(m);
  return id === undefined ? undefined : [id, m as MessageDetails];
}

/**
 * Branch positions of each resident's last send and last agent record (message or pending), for
 * the busy-at-death test. Kept beside the index so ResidentRecorded stays plain record data;
 * indexes built some other way fall back to timestamps.
 */
const lastPositions = new WeakMap<ResidentRecorded, { send: number; agent: number }>();

/**
 * Residents on the branch (root → leaf, e.g. `sessionManager.getBranch()`) started by this leader
 * session (`start.leaderSessionId === leaderSessionId`): a fork has a new header id, so the records
 * it copied are not its residents. A start on an abandoned branch is not in `entries`. Duplicate
 * messages (same messageId): the first wins. Malformed entries are skipped, never thrown on.
 */
export function indexResidents(entries: readonly EntryLike[], leaderSessionId: string): ResidentIndex {
  const index: ResidentIndex = new Map();
  const pendingAll: Array<[ResidentRecorded, MessageDetails]> = [];
  const seenMessages = new Set<string>();
  const seenPending = new Set<string>();
  entries.forEach((e, pos) => {
    const start = asStart(e);
    if (start) {
      if (start.leaderSessionId === leaderSessionId && !index.has(start.id)) {
        const r: ResidentRecorded = { start, sends: [], messages: [], pending: [] };
        index.set(start.id, r);
        lastPositions.set(r, { send: -1, agent: -1 });
      }
      return;
    }
    const send = asSend(e);
    if (send) {
      const r = index.get(send.id);
      if (r) {
        r.sends.push(send);
        lastPositions.get(r)!.send = pos;
      }
      return;
    }
    const end = asEnd(e);
    if (end) {
      const r = index.get(end.id);
      if (r && !r.end) r.end = end;
      return;
    }
    const message = asMessage(e);
    if (message) {
      const [id, m] = message;
      const r = index.get(id);
      if (r && !seenMessages.has(m.messageId)) {
        seenMessages.add(m.messageId);
        r.messages.push(m);
        lastPositions.get(r)!.agent = pos;
      }
      return;
    }
    const pending = asPending(e);
    if (pending) {
      const [id, m] = pending;
      const r = index.get(id);
      if (r && !seenPending.has(m.messageId)) {
        seenPending.add(m.messageId);
        pendingAll.push([r, m]);
        lastPositions.get(r)!.agent = pos;
      }
    }
  });
  // A pending entry stops being pending once its message is on the branch.
  for (const [r, m] of pendingAll) if (!seenMessages.has(m.messageId)) r.pending.push(m);
  return index;
}

/** Not killed or failed. */
export const isAlive = (r: ResidentRecorded): boolean => !r.end;

/** Next message number: 1 + highest n over messages and pending. */
export function nextMessageN(r: ResidentRecorded): number {
  let max = 0;
  for (const m of r.messages) max = Math.max(max, m.n);
  for (const m of r.pending) max = Math.max(max, m.n);
  return max + 1;
}

/** Next send seq: 1 + highest seq. */
export function nextSendSeq(r: ResidentRecorded): number {
  let max = 0;
  for (const s of r.sends) max = Math.max(max, s.seq);
  return max + 1;
}

/** The resident's last record on the branch is a send: it was busy when the leader went away. */
function busyAtEnd(r: ResidentRecorded): boolean {
  const pos = lastPositions.get(r);
  if (pos) return pos.send > pos.agent;
  const lastSend = r.sends.at(-1);
  if (!lastSend) return false;
  return [...r.messages, ...r.pending].every((m) => m.ts < lastSend.ts);
}

/** Text of the notice for a turn the leader's exit cut off. */
export const INTERRUPTED_LEADER_EXIT = "interrupted at leader exit";

/**
 * Messages to write at session start, without a turn: every pending entry whose messageId has no
 * subagent-message, then an "interrupted" (reason leader_exit) notice for each alive resident
 * whose last record on the branch is a send (it was busy when the leader died without recording).
 * Once they are written, the same call on the updated branch returns [].
 */
export function residentReconcile(index: ResidentIndex, now: number): MessageDetails[] {
  const out: MessageDetails[] = [];
  for (const r of index.values()) out.push(...r.pending);
  for (const [id, r] of index) {
    if (!isAlive(r) || !busyAtEnd(r)) continue;
    // nextMessageN counts the pending messages written above: they keep their numbers.
    const n = nextMessageN(r);
    out.push({
      agentId: agentId(id),
      messageId: residentMessageId(id, n),
      n,
      kind: "interrupted",
      text: INTERRUPTED_LEADER_EXIT,
      ...(r.start.scenario !== undefined && { scenario: r.start.scenario }),
      ...(r.start.label !== undefined && { label: r.start.label }),
      reason: "leader_exit",
      ts: now,
    });
  }
  return out;
}

/** The file system calls the child session lookup needs (tests inject them). */
export interface DirFs {
  exists(path: string): boolean;
  list(dir: string): string[];
}

/** `<dir>/<timestamp>_<childSessionId>.jsonl` from a listing of `dir`, if it exists. */
export function findChildSessionFile(childSessionId: string, dir: string, listed: readonly string[], fs: Pick<DirFs, "exists">): string | undefined {
  const name = listed.find((n) => n.endsWith(`_${childSessionId}.jsonl`));
  return name && fs.exists(join(dir, name)) ? join(dir, name) : undefined;
}

/**
 * <subagentsDir>/<ts>_<childSessionId>.jsonl if it exists, else undefined. Looked up, not recorded:
 * the child writes its file only after its first assistant message.
 */
export function residentSessionFile(start: ResidentStartRecord, subagentsDir: string, fs: DirFs): string | undefined {
  return findChildSessionFile(start.childSessionId, subagentsDir, fs.list(subagentsDir), fs);
}
