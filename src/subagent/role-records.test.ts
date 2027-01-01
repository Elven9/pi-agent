import { test } from "node:test";
import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSession, type TestSessionOptions } from "../tool-ref/test-harness.ts";
import subagent, { childArgs, residentChildArgs, type SubagentOptions } from "./index.ts";
import { ENTRY, RESIDENT_ENTRY, type ResidentStartRecord, type StartRecord } from "./protocol.ts";
import { FakeChild } from "./test-child.ts";

/**
 * Role records (design 2027-01-north-kestrel, plan records): new records say `role`; records
 * written by pi-agent 0.22.0 say `scenario` and are read as the role, without being rewritten.
 */

const TOOLS = ["subagent_spawn", "subagent_kill", "subagent_restart", "subagent_get", "subagent_grep", "subagent_send", "subagent_abort", "subagent_list"];

const call = (name: string, args: object, id: string) =>
  fauxAssistantMessage([fauxToolCall(name, args as Parameters<typeof fauxToolCall>[1], { id })], { stopReason: "toolUse" });

async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A top-level session (no scenario) with fake children; notices are collected. */
async function leader(opts: Partial<TestSessionOptions> = {}, subagentOptions: SubagentOptions = {}) {
  const starts: StartRecord[] = [];
  const residentStarts: Array<{ start: ResidentStartRecord; revive?: { file: string } }> = [];
  const children = new Map<number, FakeChild>();
  const notified: string[] = [];
  const base: Record<string, unknown> = { notify: (m: string) => void notified.push(m), confirm: async () => true, theme: { fg: (_c: string, s: string) => s, bold: (s: string) => s } };
  const ui = new Proxy(base, { get: (t, k) => (k in t ? t[k as string] : k === "then" ? undefined : () => undefined) });
  const made = await makeSession({
    tools: TOOLS,
    bindings: { uiContext: ui as any, mode: "rpc" },
    extensions: [
      (pi) =>
        subagent(pi, {
          child: false,
          graceMs: 50,
          startChild: (start) => {
            starts.push(start);
            const c = new FakeChild();
            children.set(start.id, c);
            return c;
          },
          startResident: (start, revive) => {
            residentStarts.push({ start, ...(revive && { revive }) });
            const c = new FakeChild();
            children.set(start.id, c);
            return c;
          },
          ...subagentOptions,
        }),
    ],
    ...opts,
  });
  return { ...made, starts, residentStarts, children, notified };
}

const custom = (sm: SessionManager, type: string): any[] => sm.getEntries().filter((e: any) => e.type === "custom" && e.customType === type).map((e: any) => e.data);
const customMessages = (sm: SessionManager, type: string): any[] =>
  sm.getEntries().filter((e: any) => e.type === "custom_message" && e.customType === type).map((e: any) => e.details);

test("a new task spawn writes role and no scenario in its start record and result details", async () => {
  const s = await leader();
  s.faux.setResponses([call("subagent_spawn", { role: "code-writer", task: "implement it" }, "s1"), fauxAssistantMessage(fauxText("waiting"))]);
  await s.session.prompt("go");
  s.faux.setResponses([fauxAssistantMessage(fauxText("thanks"))]);
  s.children.get(1)!.sendResult("ok", "done");
  await until(() => customMessages(s.sessionManager, ENTRY.result).length === 1 && s.faux.getPendingResponseCount() === 0);
  const [start] = custom(s.sessionManager, ENTRY.start);
  assert.equal(start.role, "code-writer");
  assert.equal("scenario" in start, false);
  const [result] = customMessages(s.sessionManager, ENTRY.result);
  assert.equal(result.role, "code-writer");
  assert.equal("scenario" in result, false);
  s.session.dispose();
});

test("a new resident spawn writes role and no scenario in its start record and its messages", async () => {
  const s = await leader();
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", role: "the-sculptor", task: "stay" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  const [start] = custom(s.sessionManager, RESIDENT_ENTRY.start);
  assert.equal(start.role, "the-sculptor");
  assert.equal("scenario" in start, false);
  s.faux.setResponses([fauxAssistantMessage(fauxText("noted"))]);
  await new Promise((r) => setTimeout(r, 20));
  s.children.get(1)!.sendMessage("reply", "here");
  await until(() => customMessages(s.sessionManager, RESIDENT_ENTRY.message).length === 1);
  const [message] = customMessages(s.sessionManager, RESIDENT_ENTRY.message);
  assert.equal(message.role, "the-sculptor");
  assert.equal("scenario" in message, false);
  s.session.dispose();
});

/**
 * A leader session file as pi-agent 0.22.0 wrote it: finished tasks a1 (code-writer) and a2
 * (debugger) and resident a3 (the-sculptor), each naming its role in `scenario`.
 */
function oldSession(): { root: string; file: string } {
  const root = mkdtempSync(join(tmpdir(), "role-records-"));
  const sm = SessionManager.create(join(root, "work"), join(root, "sessions"));
  const task = (id: number, scenario: string) => {
    sm.appendCustomEntry(ENTRY.start, { id, scenario, kind: "task", task: `task ${id}`, startedAt: 1_000, taskMessageId: `m${id}` });
    const details = {
      agentId: `a${id}`,
      resultId: `a${id}`,
      scenario,
      kind: "task",
      task: `task ${id}`,
      startedAt: 1_000,
      endedAt: 61_000,
      envelope: { v: 1, id: `r${id}`, from: `agent:a${id}`, to: "leader", kind: "result", reply_to: `m${id}`, ts: 61, body: { status: "ok", summary: `done ${id}` } },
    };
    sm.appendCustomMessageEntry(ENTRY.result, `[subagent a${id}] ${scenario} · ok · 1m00s\ndone ${id}`, true, details);
  };
  task(1, "code-writer");
  task(2, "debugger");
  sm.appendCustomEntry(RESIDENT_ENTRY.start, {
    id: 3,
    kind: "resident",
    scenario: "the-sculptor",
    startedAt: 2_000,
    childSessionId: "c-3",
    leaderSessionId: sm.getHeader()!.id,
    cwd: join(root, "work"),
  });
  sm.appendCustomEntry(RESIDENT_ENTRY.send, { id: 3, seq: 1, text: "stay", deliver: "prompt", woke: false, ts: 2_000 });
  sm.appendCustomMessageEntry(RESIDENT_ENTRY.message, "[subagent a3.1] the-sculptor · reply\nhello", true, {
    agentId: "a3",
    messageId: "a3.1",
    n: 1,
    kind: "reply",
    text: "hello",
    scenario: "the-sculptor",
    ts: 3_000,
  });
  // pi writes the file once an assistant message exists.
  sm.appendMessage({ role: "assistant", content: [{ type: "text", text: "ok" }], api: "x", provider: "x", model: "x", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 3_000 } as any);
  return { root, file: sm.getSessionFile()! };
}

const reopen = (old: { root: string; file: string }, subagentOptions: SubagentOptions = {}) =>
  leader({ root: old.root, sessionManager: SessionManager.open(old.file) }, subagentOptions);

test("a 0.22.0 session whose records say scenario code-writer shows code-writer in /agent", async () => {
  const s = await reopen(oldSession());
  await s.session.prompt("/agent a1");
  assert.match(s.notified.at(-1)!, /^depth 1\n\na1 · code-writer · ok · 1m00s/);
  await s.session.prompt("/agent a3");
  assert.match(s.notified.at(-1)!, /\n\na3 · the-sculptor · /);
  s.session.dispose();
});

test("a 0.22.0 task whose record says scenario code-writer restarts with --role code-writer", async () => {
  const s = await reopen(oldSession());
  await s.session.prompt("/agent restart a1");
  assert.equal(s.notified.at(-1), "Restarted a1 as a4 (code-writer).");
  assert.equal(s.starts[0]!.role, "code-writer");
  assert.ok(childArgs(s.starts[0]!, {}, undefined).join(" ").includes("--role code-writer"));
  // The new record says role; the old one is left as it was.
  const starts = custom(s.sessionManager, ENTRY.start);
  assert.equal("scenario" in starts.at(-1), false);
  assert.equal(starts[0].scenario, "code-writer");
  s.session.dispose();
});

test("restarting an old task whose record says scenario debugger starts --role debugger", async () => {
  const s = await reopen(oldSession());
  s.faux.setResponses([call("subagent_restart", { id: "a2" }, "r1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("again");
  assert.equal(s.starts[0]!.role, "debugger");
  assert.deepEqual(childArgs(s.starts[0]!, {}, undefined).slice(0, 6), ["--mode", "rpc", "--role", "debugger", "--name", "subagent a4 (debugger)"]);
  s.session.dispose();
});

test("a 0.22.0 resident whose record says scenario the-sculptor revives as role the-sculptor", async () => {
  const s = await reopen(oldSession(), { residentSessionFile: () => "/sessions/child.jsonl" });
  s.faux.setResponses([call("subagent_send", { id: "a3", message: "go on" }, "m1"), fauxAssistantMessage(fauxText("sent"))]);
  await s.session.prompt("continue");
  const revived = s.residentStarts.at(-1)!;
  assert.deepEqual(revived.revive, { file: "/sessions/child.jsonl" });
  assert.deepEqual(residentChildArgs(revived.start, {}, "/d", revived.revive).slice(0, 6), ["--mode", "rpc", "--role", "the-sculptor", "--name", "subagent a3 (the-sculptor)"]);
  assert.equal(custom(s.sessionManager, RESIDENT_ENTRY.start).length, 1, "revived, not spawned again");
  s.session.dispose();
});

test("subagent_get and subagent_grep name the role of 0.22.0 records", async () => {
  const s = await reopen(oldSession());
  s.faux.setResponses([
    call("subagent_get", { ids: ["a1"] }, "g1"),
    call("subagent_grep", { pattern: "hello" }, "g2"),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("look");
  const texts = (s.session.messages as any[]).filter((m) => m.role === "toolResult").map((m) => m.content[0].text as string);
  assert.match(texts[0]!, /a1 · code-writer · ok/);
  assert.match(texts[1]!, /a3\.1 · the-sculptor · reply/);
  s.session.dispose();
});
