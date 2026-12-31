import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { makeSession as makeHarnessSession, type TestSessionOptions } from "../tool-ref/test-harness.ts";
import { SUBAGENT_SESSIONS_CHANNEL, type SubagentSession, type SubagentSessionsRequest } from "../shared/protocol.ts";
import subagent, { checkLabel, reportedUsage, residentChildArgs, residentChildEnv, type SubagentOptions } from "./index.ts";
import { type MessageDetails, RESIDENT_ENTRY, type ResidentStartRecord, type StartRecord, SUBTREE_STATUS_KEY, UI_KEY } from "./protocol.ts";
import { FakeChild } from "./test-child.ts";

const TOOLS = ["subagent_spawn", "subagent_kill", "subagent_restart", "subagent_get", "subagent_grep", "subagent_send", "subagent_abort", "subagent_list"];

/** A leader session whose residents and tasks are FakeChildren. */
async function makeSession(opts: Partial<TestSessionOptions> = {}, subagentOptions: SubagentOptions = {}) {
  const tasks = new Map<number, FakeChild>();
  /** Every child a resident got: the first, then one per wake. */
  const residents = new Map<number, FakeChild[]>();
  const residentStarts: Array<{ start: ResidentStartRecord; revive?: { file: string } }> = [];
  const taskStarts: StartRecord[] = [];
  const made = await makeHarnessSession({
    tools: TOOLS,
    extensions: [
      (pi) =>
        subagent(pi, {
          child: false,
          graceMs: 50,
          startChild: (start) => {
            taskStarts.push(start);
            const c = new FakeChild();
            tasks.set(start.id, c);
            return c;
          },
          startResident: (start, revive) => {
            residentStarts.push({ start, ...(revive && { revive }) });
            const c = new FakeChild();
            residents.set(start.id, [...(residents.get(start.id) ?? []), c]);
            return c;
          },
          ...subagentOptions,
        }),
    ],
    ...opts,
  });
  /** The resident's current (latest) child. */
  const child = (id: number) => residents.get(id)!.at(-1)!;
  return { ...made, tasks, residents, residentStarts, taskStarts, child };
}

const call = (name: string, args: object, id: string) =>
  fauxAssistantMessage([fauxToolCall(name, args as Parameters<typeof fauxToolCall>[1], { id })], { stopReason: "toolUse" });

const kinds = (sm: SessionManager) =>
  sm.getBranch().map((e: any) => (e.customType ? `${e.type}:${e.customType}` : e.type === "message" ? `message:${e.message.role}` : e.type));

const toolTexts = (session: { messages: unknown[] }): string[] =>
  (session.messages as any[]).filter((m) => m.role === "toolResult").map((m) => m.content[0].text);

const messages = (sm: SessionManager): any[] => sm.getBranch().filter((e: any) => e.customType === RESIDENT_ENTRY.message);
const custom = (sm: SessionManager, type: string): any[] => sm.getBranch().filter((e: any) => e.type === "custom" && e.customType === type).map((e: any) => e.data);

async function until(check: () => boolean, ms = 2000) {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

/** Waits until the faux model answered everything queued and the leader is idle. */
async function settle(s: { faux: { getPendingResponseCount(): number }; session: { agent: { waitForIdle?: () => Promise<void> } } }) {
  await until(() => s.faux.getPendingResponseCount() === 0);
  await s.session.agent.waitForIdle?.();
  await tick();
}

/** The resident ends its turn with a send_to_leader message. */
function turn(child: FakeChild, kind: "reply" | "question", text: string, extra: { detail?: unknown; detailKind?: string } = {}) {
  child.sendMessage(kind, text, extra);
  child.emit({ type: "agent_settled" });
}

/** The resident's child session file, as the child would write it. */
function writeChildFile(sm: SessionManager, start: ResidentStartRecord): string {
  const dir = join(dirname(sm.getSessionFile()!), "subagents");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `2026-12-30T00-00-00-000Z_${start.childSessionId}.jsonl`);
  writeFileSync(file, "{}\n");
  return file;
}

/** A UI context that records notifications and answers confirms with `answer`. */
function fakeUi(answer = true) {
  const notified: string[] = [];
  const confirms: string[] = [];
  const base: Record<string, unknown> = {
    notify: (m: string) => void notified.push(m),
    confirm: async (_title: string, m: string) => {
      confirms.push(m);
      return answer;
    },
    theme: { fg: (_c: string, s: string) => s, bold: (s: string) => s },
  };
  const ui = new Proxy(base, { get: (t, k) => (k in t ? t[k as string] : k === "then" ? undefined : () => undefined) });
  return { ui: ui as any, notified, confirms };
}

/** Spawns resident a1 (code-writer) and lets its first turn end with `reply`. */
async function spawnAndReply(s: Awaited<ReturnType<typeof makeSession>>, reply = "first reply", spawnArgs: object = {}) {
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", scenario: "code-writer", task: "review auth", ...spawnArgs }, "s1"), fauxAssistantMessage(fauxText("spawned"))]);
  await s.session.prompt("start a reviewer");
  s.faux.setResponses([fauxAssistantMessage(fauxText("got the reply"))]);
  turn(s.child(1), "reply", reply);
  await settle(s);
}

// ── child start ──

const RESIDENT: ResidentStartRecord = {
  id: 4,
  kind: "resident",
  scenario: "code-writer",
  label: "auth-reviewer",
  project: "/p",
  model: "anthropic/claude-x",
  thinking: "high",
  startedAt: 0,
  childSessionId: "c-4",
  leaderSessionId: "lead-1",
  cwd: "/work/tree",
};

test("a new resident child runs in RPC mode with its name, recorded model and thinking, in the subagents folder with its session ID", () => {
  assert.deepEqual(residentChildArgs(RESIDENT, { model: { provider: "openai", id: "gpt-x" }, thinking: "low" }, "/sessions/x/subagents"), [
    "--mode", "rpc", "--scenario", "code-writer", "--name", "subagent a4 (code-writer, auth-reviewer)",
    "--project", "/p", "--model", "anthropic/claude-x", "--thinking", "high",
    "--session-dir", "/sessions/x/subagents", "--session-id", "c-4",
  ]);
});

test("a revived resident child opens its session file instead of a session folder and ID", () => {
  assert.deepEqual(residentChildArgs(RESIDENT, {}, "/sessions/x/subagents", { file: "/sessions/x/subagents/t_c-4.jsonl" }).slice(-2), [
    "--session", "/sessions/x/subagents/t_c-4.jsonl",
  ]);
});

test("a general resident without label gets codemode tools, the general name and the leader's model", () => {
  const { scenario: _s, label: _l, project: _p, model: _m, thinking: _t, ...general } = RESIDENT;
  assert.deepEqual(residentChildArgs(general, { model: { provider: "openai", id: "gpt-x" }, thinking: "low" }, "/d"), [
    "--mode", "rpc", "--tools", "+codemode", "--name", "subagent a4 (general)", "--model", "openai/gpt-x", "--thinking", "low",
    "--session-dir", "/d", "--session-id", "c-4",
  ]);
});

test("a resident child's environment marks it a resident with its ID, label and the parent link", () => {
  const env = residentChildEnv(RESIDENT, { PATH: "/bin" });
  assert.deepEqual(env, {
    PATH: "/bin",
    PI_AGENT_SUBAGENT: "1",
    PI_AGENT_SUBAGENT_KIND: "resident",
    PI_AGENT_SUBAGENT_ID: "a4",
    PI_AGENT_SUBAGENT_LABEL: "auth-reviewer",
    PI_AGENT_DEPTH: "0",
    PI_AGENT_PARENT_SESSION: "lead-1",
    PI_AGENT_PARENT_AGENT: "a4",
  });
  const { label: _l, ...unlabelled } = RESIDENT;
  assert.equal("PI_AGENT_SUBAGENT_LABEL" in residentChildEnv(unlabelled, { PI_AGENT_SUBAGENT_LABEL: "stale" }), false);
});

test("checkLabel trims, treats blank as none and refuses long or multi-line labels", () => {
  assert.equal(checkLabel("  auth  "), "auth");
  assert.equal(checkLabel("   "), undefined);
  assert.equal(checkLabel(undefined), undefined);
  assert.equal(checkLabel("x".repeat(32)), "x".repeat(32));
  assert.throws(() => checkLabel("x".repeat(33)), /label must be at most 32 characters on one line/);
  assert.throws(() => checkLabel("a\nb"), /label must be at most 32 characters on one line/);
});

test("reportedUsage sums the leader's subagent usage entries of one agent per model", () => {
  const u = (total: number) => ({ input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total } });
  const entries = [
    { type: "usage", kind: "subagent", provider: "a", model: "m", usage: u(0.01), note: "a4" },
    { type: "usage", kind: "subagent", provider: "a", model: "m", usage: u(0.02), note: "a4" },
    { type: "usage", kind: "subagent", provider: "b", model: "n", usage: u(0.5), note: "a4" },
    { type: "usage", kind: "subagent", provider: "a", model: "m", usage: u(9), note: "a5" },
    { type: "usage", kind: "cache_warm", provider: "a", model: "m", usage: u(9), note: "a4" },
  ];
  assert.deepEqual(
    reportedUsage(entries, 4).map((m) => [m.provider, m.model, m.usage.totalTokens, Math.round(m.usage.cost.total * 100) / 100]),
    [["a", "m", 6, 0.03], ["b", "n", 3, 0.5]],
  );
});

// ── spawn ──

test("spawn resident: start and send #1 records, the task is the first prompt, the result names the resident", async () => {
  const s = await makeSession();
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", label: "auth-reviewer", scenario: "code-writer", task: "review auth" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  const [start] = custom(s.sessionManager, RESIDENT_ENTRY.start) as ResidentStartRecord[];
  assert.equal(start!.id, 1);
  assert.equal(start!.kind, "resident");
  assert.equal(start!.label, "auth-reviewer");
  assert.equal(start!.leaderSessionId, s.sessionManager.getHeader()!.id);
  assert.equal(start!.cwd, s.cwd);
  assert.match(start!.childSessionId, /^[0-9a-f]{8}-/);
  assert.deepEqual(
    custom(s.sessionManager, RESIDENT_ENTRY.send).map((r) => [r.id, r.seq, r.text, r.deliver, r.woke]),
    [[1, 1, "review auth", "prompt", false]],
  );
  assert.deepEqual(s.child(1).requests[0], { type: "prompt", fields: { message: "review auth" } });
  assert.equal(
    toolTexts(s.session)[0],
    "Started resident a1 (auth-reviewer, code-writer). It stays alive; its replies arrive as [subagent a1.N] messages. Message it with subagent_send; do not poll.",
  );
  s.session.dispose();
});

test("a resident's reply arrives as [subagent a1.1] … · reply and starts one leader turn", async () => {
  const s = await makeSession();
  await spawnAndReply(s, "auth looks fine");
  const k = kinds(s.sessionManager);
  const at = k.indexOf("custom_message:subagent-message");
  assert.ok(at > 0, k.join(","));
  assert.deepEqual(k.slice(at), ["custom_message:subagent-message", "message:assistant"], "exactly one turn after the reply");
  const msg = s.sessionManager.getBranch()[at] as any;
  assert.equal(msg.content, "[subagent a1.1] code-writer · reply\nauth looks fine");
  assert.equal((msg.details as MessageDetails).messageId, "a1.1");
  assert.equal((msg.details as MessageDetails).n, 1);
  s.session.dispose();
});

test("spawn resident without a leader session file (--no-session) fails; tasks still work", async () => {
  const root = mkdtempSync(join(tmpdir(), "resident-test-"));
  const s = await makeSession({ root, sessionManager: SessionManager.inMemory(join(root, "work")) });
  s.faux.setResponses([
    call("subagent_spawn", { kind: "resident", task: "stay" }, "s1"),
    call("subagent_spawn", { task: "one-off" }, "s2"),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("go");
  const [resident, task] = toolTexts(s.session);
  assert.match(resident!, /residents need a leader session file/);
  assert.match(task!, /^Started subagent a1 \(general\)/);
  assert.equal(s.residentStarts.length, 0);
  assert.equal(s.taskStarts.length, 1);
  s.session.dispose();
});

test("spawn checks the label: only for residents, at most 32 characters on one line", async () => {
  const s = await makeSession();
  s.faux.setResponses([
    call("subagent_spawn", { task: "t", label: "x" }, "s1"),
    call("subagent_spawn", { kind: "resident", task: "t", label: "x".repeat(33) }, "s2"),
    call("subagent_spawn", { kind: "resident", task: "t", label: "two\nlines" }, "s3"),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("go");
  const texts = toolTexts(s.session);
  assert.match(texts[0]!, /label is only for residents/);
  assert.match(texts[1]!, /label must be at most 32 characters on one line/);
  assert.match(texts[2]!, /label must be at most 32 characters on one line/);
  assert.equal(custom(s.sessionManager, RESIDENT_ENTRY.start).length, 0, "nothing recorded");
  s.session.dispose();
});

test("spawning a 31st resident fails with the cap error and records nothing", async () => {
  const s = await makeSession();
  s.faux.setResponses([
    ...Array.from({ length: 31 }, (_, i) => call("subagent_spawn", { kind: "resident", task: `r${i + 1}` }, `s${i}`)),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("go");
  const texts = toolTexts(s.session);
  assert.match(texts[29]!, /^Started resident a30/);
  assert.match(texts[30]!, /resident cap reached \(30\): kill a resident first/);
  assert.equal(custom(s.sessionManager, RESIDENT_ENTRY.start).length, 30);
  s.session.dispose();
});

// ── send, abort, kill, restart ──

test("a question names subagent_send a1; the answer reaches the idle resident as prompt", async () => {
  const s = await makeSession();
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", scenario: "code-writer", task: "review auth" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  s.faux.setResponses([call("subagent_send", { id: "a1", message: "yes, include tests" }, "q1"), fauxAssistantMessage(fauxText("answered"))]);
  turn(s.child(1), "question", "Should I include the tests?");
  await settle(s);
  const q = messages(s.sessionManager)[0];
  assert.equal(q.content, "[subagent a1.1] code-writer · question · answer with subagent_send a1\nShould I include the tests?");
  assert.deepEqual(s.child(1).requests.filter((r) => r.type === "prompt").at(-1), { type: "prompt", fields: { message: "yes, include tests" } });
  assert.equal(toolTexts(s.session).at(-1), "Sent to a1 (prompt).");
  assert.deepEqual(custom(s.sessionManager, RESIDENT_ENTRY.send).at(-1)!.seq, 2);
  s.session.dispose();
});

test("send to a busy resident: steer by default, followUp when asked; the records say so", async () => {
  const s = await makeSession();
  s.faux.setResponses([
    call("subagent_spawn", { kind: "resident", task: "long review" }, "s1"),
    call("subagent_send", { id: "a1", message: "also check logging" }, "m1"),
    call("subagent_send", { id: "a1", message: "then summarize", deliver: "followUp" }, "m2"),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("go");
  assert.deepEqual(toolTexts(s.session).slice(1), ["Sent to a1 (steered into its current turn).", "Sent to a1 (queued as follow-up)."]);
  assert.deepEqual(s.child(1).requests.filter((r) => r.type === "steer" || r.type === "follow_up").map((r) => r.type), ["steer", "follow_up"]);
  assert.deepEqual(
    custom(s.sessionManager, RESIDENT_ENTRY.send).map((r) => [r.seq, r.deliver, r.woke]),
    [[1, "prompt", false], [2, "steer", false], [3, "followUp", false]],
  );
  s.session.dispose();
});

test("subagent_send to a task or an unknown ID fails without a record", async () => {
  const s = await makeSession();
  s.faux.setResponses([
    call("subagent_spawn", { task: "one-off" }, "s1"),
    call("subagent_send", { id: "a1", message: "hi" }, "m1"),
    call("subagent_send", { id: "a9", message: "hi" }, "m2"),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("go");
  const texts = toolTexts(s.session);
  assert.match(texts[1]!, /a1 is a task; subagent_send is for residents/);
  assert.match(texts[2]!, /no resident a9/);
  assert.equal(custom(s.sessionManager, RESIDENT_ENTRY.send).length, 0);
  s.session.dispose();
});

test("subagent_abort stops a busy resident's turn and says when it is not busy", async () => {
  const s = await makeSession();
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), call("subagent_abort", { id: "a1" }, "a1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  assert.equal(toolTexts(s.session).at(-1), "Aborted a1's turn.");
  assert.ok(s.child(1).requests.some((r) => r.type === "abort"));
  // The aborted run settles without an implicit reply.
  s.child(1).emit({ type: "agent_settled" });
  await tick();
  s.faux.setResponses([call("subagent_abort", { id: "a1" }, "a2"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("again");
  assert.equal(toolTexts(s.session).at(-1), "a1 is not busy.");
  assert.equal(messages(s.sessionManager).length, 0);
  s.session.dispose();
});

test("subagent_kill ends a resident for good: an end record, no message; later sends fail", async () => {
  const s = await makeSession();
  await spawnAndReply(s);
  s.faux.setResponses([call("subagent_kill", { id: "a1" }, "k1"), call("subagent_send", { id: "a1", message: "hi" }, "m1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("kill it");
  const texts = toolTexts(s.session);
  assert.equal(texts.at(-2), "Killed resident a1.");
  assert.match(texts.at(-1)!, /a1 was killed/);
  assert.equal(s.child(1).stopped, 1);
  assert.deepEqual(custom(s.sessionManager, RESIDENT_ENTRY.end).map((e) => [e.id, e.status, e.reason]), [[1, "killed", "leader"]]);
  assert.equal(messages(s.sessionManager).length, 1, "only the first reply");
  s.session.dispose();
});

test("subagent_restart on a resident fails: residents cannot be restarted", async () => {
  const s = await makeSession();
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), call("subagent_restart", { id: "a1" }, "r1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  assert.match(toolTexts(s.session).at(-1)!, /residents cannot be restarted; send them a message/);
  assert.equal(s.residentStarts.length, 1);
  s.session.dispose();
});

// ── delivery ──

test("a user's kill (/agent kill) delivers 'killed by user' without a turn", async () => {
  const s = await makeSession();
  await spawnAndReply(s);
  await s.session.prompt("/agent kill a1");
  await tick();
  const k = kinds(s.sessionManager);
  assert.equal(k.at(-1), "custom_message:subagent-message", "no turn");
  assert.equal(messages(s.sessionManager).at(-1).content, "[subagent a1.2] code-writer · killed by user");
  s.session.dispose();
});

test("a resident that crashes mid-turn: an interrupted notice with the crash reason starts a turn", async () => {
  const s = await makeSession();
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", label: "rev", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  s.faux.setResponses([fauxAssistantMessage(fauxText("it crashed"))]);
  s.child(1).exitNow({ code: 1, signal: null });
  await settle(s);
  assert.equal(messages(s.sessionManager)[0].content, "[subagent a1.1] rev · interrupted (crashed: exited with code 1) · send it a message to continue\nboom on stderr");
  assert.equal(kinds(s.sessionManager).at(-1), "message:assistant");
  s.session.dispose();
});

test("a send to a hibernated resident whose session file is gone: the send fails and a failed notice starts a turn", async () => {
  const s = await makeSession();
  await spawnAndReply(s);
  // The idle process goes away (as at hibernation): no message.
  s.child(1).exitNow({ code: 0, signal: null });
  s.faux.setResponses([call("subagent_send", { id: "a1", message: "more" }, "m1"), fauxAssistantMessage(fauxText("hm")), fauxAssistantMessage(fauxText("noted the failure"))]);
  await s.session.prompt("go on");
  await settle(s);
  assert.match(toolTexts(s.session).at(-1)!, /a1 failed: its session file is gone/);
  const failed = messages(s.sessionManager).at(-1);
  assert.equal(failed.content, "[subagent a1.2] code-writer · failed: its session file is gone; spawn a new resident");
  assert.deepEqual(custom(s.sessionManager, RESIDENT_ENTRY.end).map((e) => [e.status, e.reason]), [["failed", "session_missing"]]);
  assert.equal(kinds(s.sessionManager).at(-1), "message:assistant", "the notice started a turn");
  s.session.dispose();
});

test("a reply with detail points at subagent_get aN.M; an implicit reply says so", async () => {
  const s = await makeSession();
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  s.faux.setResponses([fauxAssistantMessage(fauxText("ok"))]);
  s.child(1).sendMessage("reply", "found 2 issues", { detail: { issues: 2 } });
  s.child(1).emit({ type: "agent_settled" });
  await settle(s);
  s.faux.setResponses([call("subagent_send", { id: "a1", message: "next" }, "m1"), fauxAssistantMessage(fauxText("sent")), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("continue");
  s.child(1).emit({ type: "agent_settled" });
  await settle(s);
  assert.deepEqual(messages(s.sessionManager).map((m) => m.content), [
    "[subagent a1.1] general · reply\nfound 2 issues\n(detail: subagent_get a1.1)",
    "[subagent a1.2] general · reply (implicit)\nlast assistant words",
  ]);
  s.session.dispose();
});

// ── lookups ──

test("subagent_list: alive residents and running tasks in spawn order, then the resident count", async () => {
  const s = await makeSession();
  await spawnAndReply(s, "done", { label: "auth-reviewer" });
  s.faux.setResponses([
    call("subagent_spawn", { scenario: "debugger", task: "one-off" }, "s2"),
    call("subagent_spawn", { kind: "resident", task: "second" }, "s3"),
    call("subagent_list", {}, "l1"),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("list");
  const rows = toolTexts(s.session).at(-1)!.split("\n");
  assert.equal(rows.length, 4, rows.join("\n"));
  assert.match(rows[0]!, /^a1 resident auth-reviewer \(code-writer\) · idle \d+s · 1 message$/);
  assert.match(rows[1]!, /^a2 task \(debugger\) · (spawning|busy) \d+s$/);
  assert.match(rows[2]!, /^a3 resident \(general\) · (spawning|busy) \d+s · 0 messages$/);
  assert.equal(rows[3], "residents: 2/30");
  s.session.dispose();
});

/** A leader session file with resident a1 (reviewer, code-writer): 50 sends, each answered; message 3 has detail. */
function fiftyMessages() {
  const root = mkdtempSync(join(tmpdir(), "resident-test-"));
  const cwd = join(root, "work");
  mkdirSync(cwd, { recursive: true });
  const sm = SessionManager.create(cwd, join(root, "sessions"));
  const start: ResidentStartRecord = {
    id: 1,
    kind: "resident",
    scenario: "code-writer",
    label: "reviewer",
    startedAt: 1_000,
    childSessionId: "c-1",
    leaderSessionId: sm.getHeader()!.id,
    cwd,
  };
  sm.appendCustomEntry(RESIDENT_ENTRY.start, start);
  for (let i = 1; i <= 50; i++) {
    sm.appendCustomEntry(RESIDENT_ENTRY.send, { id: 1, seq: i, text: `question ${i}`, deliver: "prompt", woke: false, ts: 1_000 + i * 10 });
    const d: MessageDetails = {
      agentId: "a1",
      messageId: `a1.${i}`,
      n: i,
      kind: "reply",
      text: `answer ${i} with a few more words to fill the line`,
      scenario: "code-writer",
      label: "reviewer",
      ts: 1_005 + i * 10,
      ...(i === 3 && { detail: { files: ["auth.ts"] }, detailKind: "code-writer/v1" }),
    };
    sm.appendCustomMessageEntry(RESIDENT_ENTRY.message, `[subagent a1.${i}] reviewer · reply\n${d.text}`, true, d);
  }
  return { root, sm };
}

test("subagent_get on a resident with 50 messages: the conversation respects maxChars and lines", async () => {
  const { root, sm } = fiftyMessages();
  const s = await makeSession({ root, sessionManager: sm });
  s.faux.setResponses([
    call("subagent_get", { ids: ["a1"] }, "g1"),
    call("subagent_get", { ids: ["a1"], lines: [-2, -1] }, "g2"),
    call("subagent_get", { ids: ["a1"], maxChars: 100_000 }, "g3"),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("look");
  const [cut, range, all] = toolTexts(s.session);
  assert.match(cut!, /^──── a1 · reviewer · code-writer · hibernated \S+ \(106 lines\) ────\n  1  → #1 \(prompt\) question 1\n  2  ← a1\.1 reply answer 1/);
  assert.match(cut!, /… cut at 4000 chars; use lines or maxChars to see more$/);
  assert.ok(cut!.length < 4300);
  assert.match(range!, /\(lines 105-106 of 106\) ────\n105  → #50 \(prompt\) question 50\n106  ← a1\.50 reply answer 50/);
  assert.doesNotMatch(all!, /cut at/);
  assert.match(all!, /detail \(code-writer\/v1\):\n\s*\d+  \{/);
  s.session.dispose();
});

test("subagent_get a1.3: that message only, with its full detail", async () => {
  const { root, sm } = fiftyMessages();
  const s = await makeSession({ root, sessionManager: sm });
  s.faux.setResponses([call("subagent_get", { ids: ["a1.3", "a1.99", "x.y"] }, "g1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("look");
  const text = toolTexts(s.session)[0]!;
  assert.match(text, /^──── a1\.3 · reviewer · reply · \S+ \(7 lines\) ────\n1  answer 3 with/);
  assert.match(text, /2  detail \(code-writer\/v1\):\n3  \{\n4    "files": \[/);
  assert.doesNotMatch(text, /answer 4/);
  assert.match(text, /a1\.99: no such message/);
  assert.match(text, /x\.y: not an agent or message ID/);
  s.session.dispose();
});

test("subagent_grep searches resident messages (not sends), names hits aN.M and caps matches per agent", async () => {
  const { root, sm } = fiftyMessages();
  const s = await makeSession({ root, sessionManager: sm });
  s.faux.setResponses([
    call("subagent_grep", { pattern: "answer" }, "g1"),
    call("subagent_grep", { pattern: "question" }, "g2"),
    call("subagent_grep", { pattern: "auth\\.ts" }, "g3"),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("find");
  const [answers, questions, detail] = toolTexts(s.session);
  const headers = answers!.split("\n").filter((l) => !l.startsWith(" ") && !l.startsWith("("));
  assert.deepEqual(headers, ["a1.50 · reviewer · reply", "a1.49 · reviewer · reply", "a1.48 · reviewer · reply", "a1.47 · reviewer · reply", "a1.46 · reviewer · reply"]);
  assert.match(answers!, /\(45 more matches left out; narrow the pattern or pass ids\)$/);
  assert.equal(questions, "No matches.");
  assert.match(detail!, /^a1\.3 · reviewer · reply\n  5:\s+"auth\.ts"/);
  s.session.dispose();
});

test("a resident message waiting for a busy leader shows in subagent_get and subagent_grep as not delivered yet", async () => {
  const s = await makeSession();
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  s.faux.setResponses([
    () => {
      turn(s.child(1), "reply", "early bird");
      return call("subagent_get", { ids: ["a1"] }, "g1");
    },
    call("subagent_grep", { pattern: "early" }, "g2"),
    fauxAssistantMessage(fauxText("checked")),
    fauxAssistantMessage(fauxText("got it")),
  ]);
  await s.session.prompt("status?");
  await settle(s);
  const texts = toolTexts(s.session);
  assert.match(texts.at(-2)!, /← a1\.1 reply \(not delivered yet\) early bird/);
  assert.match(texts.at(-1)!, /^a1\.1 · general · reply \(not delivered yet\)/);
  assert.equal(messages(s.sessionManager).length, 1, "delivered once the run settled");
  s.session.dispose();
});

// ── session lifecycle ──

test("quit with a busy resident, restart: one interrupted (leader_exit) message without a turn; it lists hibernated; a send wakes it and its reply is the next number", async () => {
  const first = await makeSession();
  await spawnAndReply(first);
  first.faux.setResponses([call("subagent_send", { id: "a1", message: "now the session code" }, "m1"), fauxAssistantMessage(fauxText("sent"))]);
  await first.session.prompt("more work");
  await first.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as any);
  assert.equal(first.child(1).stopped, 1);
  const start = custom(first.sessionManager, RESIDENT_ENTRY.start)[0] as ResidentStartRecord;
  const childFile = writeChildFile(first.sessionManager, start);
  first.session.dispose();

  const { ui, notified } = fakeUi();
  const file = first.sessionManager.getSessionFile()!;
  const next = await makeSession({ root: first.root, sessionManager: SessionManager.open(file), bindings: { uiContext: ui, mode: "rpc" } });
  const k = kinds(next.sessionManager);
  assert.equal(k.at(-1), "custom_message:subagent-message", "no turn");
  const notices = messages(next.sessionManager).filter((m) => m.details.kind === "interrupted");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].content, "[subagent a1.2] code-writer · interrupted (leader_exit) · send it a message to continue");
  assert.ok(notified.includes("Residents interrupted at the last exit: a1"), notified.join("\n"));

  next.faux.setResponses([call("subagent_list", {}, "l1"), call("subagent_send", { id: "a1", message: "go on" }, "m2"), fauxAssistantMessage(fauxText("sent"))]);
  await next.session.prompt("where were we");
  const [list, sent] = toolTexts(next.session).slice(-2);
  assert.match(list!, /^a1 resident \(code-writer\) · hibernated \S+ · 2 messages\nresidents: 1\/30$/);
  assert.equal(sent, "Sent to a1 (prompt, woke it from hibernation).");
  assert.deepEqual(next.residentStarts[0]!.revive, { file: childFile });
  assert.deepEqual(custom(next.sessionManager, RESIDENT_ENTRY.send).at(-1)!.woke, true);

  next.faux.setResponses([fauxAssistantMessage(fauxText("thanks"))]);
  turn(next.child(1), "reply", "continued");
  await settle(next);
  assert.equal(messages(next.sessionManager).at(-1).content, "[subagent a1.3] code-writer · reply\ncontinued");
  next.session.dispose();
});

test("session end with reason reload: the busy resident's notice says interrupted (reload)", async () => {
  const first = await makeSession();
  first.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await first.session.prompt("go");
  await first.session.extensionRunner.emit({ type: "session_shutdown", reason: "reload" } as any);
  const pending = custom(first.sessionManager, RESIDENT_ENTRY.pending);
  assert.deepEqual(pending.map((p) => [p.message.messageId, p.message.kind, p.message.reason]), [["a1.1", "interrupted", "reload"]]);
  first.session.dispose();
  const next = await makeSession({ root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!) });
  assert.equal(messages(next.sessionManager)[0].content, "[subagent a1.1] general · interrupted (reload) · send it a message to continue");
  next.session.dispose();
});

test("a resident message that arrives while the session ends is stored as pending and becomes a message at the next start", async () => {
  const first = await makeSession();
  first.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await first.session.prompt("go");
  const child = first.child(1);
  child.exitOnStop = false;
  const closing = first.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as any);
  await tick(5);
  turn(child, "reply", "made it just in time");
  child.exitNow({ code: null, signal: "SIGTERM" });
  await closing;
  const pending = custom(first.sessionManager, RESIDENT_ENTRY.pending);
  assert.deepEqual(pending.map((p) => [p.message.messageId, p.message.kind]), [["a1.1", "reply"]], "settled during the stop: not interrupted");
  assert.equal(messages(first.sessionManager).length, 0);
  first.session.dispose();
  const next = await makeSession({ root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!) });
  assert.deepEqual(messages(next.sessionManager).map((m) => m.content), ["[subagent a1.1] general · reply\nmade it just in time"]);
  assert.equal(kinds(next.sessionManager).at(-1), "custom_message:subagent-message", "no turn");
  next.session.dispose();
});

test("a leader that dies with a busy resident (no session end): the next start writes one interrupted notice, once", async () => {
  const first = await makeSession();
  first.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await first.session.prompt("go");
  const file = first.sessionManager.getSessionFile()!;
  first.session.dispose();
  const next = await makeSession({ root: first.root, sessionManager: SessionManager.open(file) });
  assert.deepEqual(messages(next.sessionManager).map((m) => [m.details.messageId, m.details.reason]), [["a1.1", "leader_exit"]]);
  next.session.dispose();
  const again = await makeSession({ root: first.root, sessionManager: SessionManager.open(file) });
  assert.equal(messages(again.sessionManager).length, 1);
  again.session.dispose();
});

test("a fork has no residents; the original session still lists them", async () => {
  const first = await makeSession();
  await spawnAndReply(first);
  await first.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as any);
  const file = first.sessionManager.getSessionFile()!;
  first.session.dispose();
  // What /fork does: a new session file (new header id) with the branch's entries.
  const forked = SessionManager.forkFrom(file, first.cwd, dirname(file));
  const fork = await makeSession({ root: first.root, sessionManager: forked });
  fork.faux.setResponses([call("subagent_list", {}, "l1"), call("subagent_send", { id: "a1", message: "hi" }, "m1"), fauxAssistantMessage(fauxText("ok"))]);
  await fork.session.prompt("list");
  const [forkList, forkSend] = toolTexts(fork.session).slice(-2);
  assert.equal(forkList, "No residents or running tasks.\nresidents: 0/30");
  assert.match(forkSend!, /no resident a1/);
  fork.session.dispose();

  const original = await makeSession({ root: first.root, sessionManager: SessionManager.open(file) });
  original.faux.setResponses([call("subagent_list", {}, "l1"), fauxAssistantMessage(fauxText("ok"))]);
  await original.session.prompt("list");
  assert.match(toolTexts(original.session).at(-1)!, /^a1 resident \(code-writer\) · hibernated/);
  original.session.dispose();
});

test("/new with only idle and hibernated residents does not ask", async () => {
  const { ui, confirms } = fakeUi(false);
  const s = await makeSession({ bindings: { uiContext: ui, mode: "rpc" } });
  await spawnAndReply(s);
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "second" }, "s2"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("another");
  s.faux.setResponses([fauxAssistantMessage(fauxText("ok"))]);
  turn(s.child(2), "reply", "done");
  await settle(s);
  s.child(2).exitNow({ code: 0, signal: null }); // a2 hibernated, a1 idle
  const result = await s.session.extensionRunner.emit({ type: "session_before_switch", reason: "new" });
  assert.equal(result, undefined);
  assert.deepEqual(confirms, []);
  s.session.dispose();
});

test("/new with a busy resident asks; No cancels the switch", async () => {
  const { ui, confirms } = fakeUi(false);
  const s = await makeSession({ bindings: { uiContext: ui, mode: "rpc" } });
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), call("subagent_spawn", { task: "one-off" }, "s2"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  const result = await s.session.extensionRunner.emit({ type: "session_before_switch", reason: "new" });
  assert.deepEqual(result, { cancel: true });
  assert.deepEqual(confirms, ["2 agent(s) working (a1, a2). Interrupt them and start a new session?"]);
  s.session.dispose();
});

const usage = (total: number) => ({ input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total } });

test("after a restart a resident reports only usage beyond what the leader already recorded", async () => {
  let total = 0.03;
  const sessionUsage = () => ({ costUsd: total, byModel: [{ provider: "anthropic", model: "opus", usage: usage(total) }] });
  const first = await makeSession({}, { sessionUsage });
  await spawnAndReply(first);
  await first.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as any);
  writeChildFile(first.sessionManager, custom(first.sessionManager, RESIDENT_ENTRY.start)[0]);
  first.session.dispose();

  total = 0.05;
  const next = await makeSession({ root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!) }, { sessionUsage });
  next.faux.setResponses([call("subagent_send", { id: "a1", message: "again" }, "m1"), fauxAssistantMessage(fauxText("sent"))]);
  await next.session.prompt("go");
  next.faux.setResponses([fauxAssistantMessage(fauxText("ok"))]);
  turn(next.child(1), "reply", "second");
  await settle(next);
  const costs = next.sessionManager.getBranch().filter((e: any) => e.type === "usage" && e.note === "a1").map((e: any) => e.usage.cost.total);
  assert.equal(costs.length, 2);
  assert.equal(costs[0], 0.03);
  assert.ok(Math.abs(costs[1] - 0.02) < 1e-9, String(costs[1]));
  next.session.dispose();
});

test("subagent sessions channel lists resident session files for upload", async () => {
  let events: { emit(channel: string, data: unknown): void } | undefined;
  const s = await makeSession({
    extensions: [
      (pi) => subagent(pi, { child: false, graceMs: 50, startResident: () => new FakeChild() }),
      (pi) => void (events = pi.events),
    ],
  });
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  const file = writeChildFile(s.sessionManager, custom(s.sessionManager, RESIDENT_ENTRY.start)[0]);
  let reply: Promise<SubagentSession[]> | undefined;
  events!.emit(SUBAGENT_SESSIONS_CHANNEL, { reply: (p: Promise<SubagentSession[]>) => void (reply = p) } satisfies SubagentSessionsRequest);
  assert.deepEqual(await reply!, [{ agentId: "a1", file }]);
  s.session.dispose();
});

// ── ui ──

/**
 * A UI context that records the widget, the status (footer count outside the TUI), notifications
 * and the /agent panel (the component the extension builds, driven by the test).
 */
function recordingUi(opts: { theme?: { fg: (c: string, s: string) => string; bold: (s: string) => string } } = {}) {
  const widgets: Array<string[] | undefined> = [];
  const statuses: Array<string | undefined> = [];
  const notified: string[] = [];
  const panels: any[] = [];
  const theme = opts.theme ?? { fg: (_c: string, s: string) => s, bold: (s: string) => s };
  const tui = { terminal: { rows: 40 }, requestRender: () => {} };
  const base: Record<string, unknown> = {
    notify: (m: string) => void notified.push(m),
    confirm: async () => true,
    setWidget: (key: string, lines: string[] | undefined) => void (key === UI_KEY && widgets.push(lines)),
    setStatus: (key: string, text: string | undefined) => void (key === UI_KEY && statuses.push(text)),
    custom: async (factory: (tui: unknown, theme: unknown, kb: unknown, done: () => void) => unknown) => void panels.push(factory(tui, theme, {}, () => {})),
    theme,
  };
  const ui = new Proxy(base, { get: (t, k) => (k in t ? t[k as string] : k === "then" ? undefined : () => undefined) });
  const panel = () => panels.at(-1);
  return { ui: ui as any, widgets, statuses, notified, panel, shown: () => panel().render(100).join("\n") as string };
}

const spawns = (n: number, from = 1, extra: object = {}) =>
  Array.from({ length: n }, (_, i) => call("subagent_spawn", { kind: "resident", task: `job ${from + i}`, ...extra }, `s${from + i}`));

/** A leader session reopened after a quit with `n` busy residents: they are loaded hibernated. */
async function withSleepingResidents(n: number, bindings: object) {
  const first = await makeSession();
  first.faux.setResponses([fauxAssistantMessage(spawns(n).flatMap((m) => m.content), { stopReason: "toolUse" }), fauxAssistantMessage(fauxText("ok"))]);
  await first.session.prompt("start them");
  await first.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" } as any);
  first.session.dispose();
  return makeSession({ root: first.root, sessionManager: SessionManager.open(first.sessionManager.getSessionFile()!), bindings: bindings as any });
}

test("with 3 running and 12 hibernated residents and a task the widget shows 4 rows and the hibernated summary, the footer counts them asleep", async () => {
  const r = recordingUi();
  const s = await withSleepingResidents(12, { uiContext: r.ui, mode: "rpc" });
  assert.deepEqual(r.widgets.at(-1), ["💤 12 hibernated residents"]);
  s.faux.setResponses([
    fauxAssistantMessage([...spawns(3, 13).flatMap((m) => m.content), ...call("subagent_spawn", { task: "one-off" }, "t1").content], { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxText("ok")),
  ]);
  await s.session.prompt("more");
  await tick();
  const widget = r.widgets.at(-1)!;
  assert.equal(widget.length, 5, widget.join("\n"));
  assert.deepEqual(widget.slice(0, 4).map((l) => l.split(/\s+/)[1]), ["a16", "a13", "a14", "a15"]);
  assert.equal(widget[4], "💤 12 hibernated residents");
  assert.match(r.statuses.at(-1)!, /^🤖 .+ · 12 asleep$/);
  s.session.dispose();
});

/** The child reports its subtree, as a middle agent does on the RPC stream. */
const report = (child: FakeChild, running: number, below: number) =>
  child.emitUi({ method: "setStatus", statusKey: SUBTREE_STATUS_KEY, statusText: JSON.stringify({ v: 1, running, below }) });

test("a task's report {running: 2, below: 5} at once ends its widget row with +5 below and adds 5 below to the footer", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "rpc" } });
  s.faux.setResponses([call("subagent_spawn", { task: "one-off" }, "t1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  await tick();
  assert.doesNotMatch(r.widgets.at(-1)![0]!, /below/, "nothing before it reported");
  const before = r.widgets.length;
  report(s.tasks.get(1)!, 2, 5);
  // Redrawn by the report itself, not by the one-second ticker.
  assert.equal(r.widgets.length, before + 1);
  assert.match(r.widgets.at(-1)![0]!, /^● a1 general .* \+5 below$/);
  assert.match(r.statuses.at(-1)!, /^🤖 1 busy · 5 below$/);
  report(s.tasks.get(1)!, 0, 0);
  assert.doesNotMatch(r.widgets.at(-1)![0]!, /below/);
  assert.equal(r.statuses.at(-1), "🤖 1 busy");
  s.session.dispose();
});

test("subagent_list: a task row with report {running: 2, below: 5} ends with +5 below", async () => {
  const s = await makeSession();
  s.faux.setResponses([call("subagent_spawn", { task: "one-off" }, "t1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  report(s.tasks.get(1)!, 2, 5);
  s.faux.setResponses([call("subagent_list", {}, "l1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("list");
  assert.match(toolTexts(s.session).at(-1)!, /^a1 task \(general\) · busy \d+s · \+5 below$/m);
  s.session.dispose();
});

test("with no residents and no tasks the widget and the footer count are cleared", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "rpc" } });
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  assert.ok(r.widgets.at(-1)?.length, "a row while it runs");
  assert.ok(r.statuses.at(-1), "a count while it runs");
  await s.session.prompt("/agent kill a1");
  await tick();
  assert.equal(r.widgets.at(-1), undefined);
  assert.equal(r.statuses.at(-1), undefined);
  s.session.dispose();
});

test("the widget refreshes every second while a resident runs", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "rpc" } });
  await spawnAndReply(s);
  const before = r.widgets.length;
  await tick(1100);
  assert.ok(r.widgets.length > before, "ticked");
  s.session.dispose();
});

test("the widget does not refresh while residents only sleep", async () => {
  const r = recordingUi();
  const s = await withSleepingResidents(1, { uiContext: r.ui, mode: "rpc" });
  const before = r.widgets.length;
  await tick(1100);
  assert.equal(r.widgets.length, before);
  s.session.dispose();
});

const residentMessage = (kind: MessageDetails["kind"], text: string): MessageDetails => ({ agentId: "a4", messageId: "a4.3", n: 3, kind, text, scenario: "code-writer", ts: 0 });

const renderRow = (s: Awaited<ReturnType<typeof makeSession>>, d: MessageDetails) => {
  const th = { fg: (c: string, t: string) => `<${c}>${t}`, bold: (t: string) => t };
  const render = s.session.extensionRunner.getMessageRenderer(RESIDENT_ENTRY.message)!;
  return render({ role: "custom", customType: RESIDENT_ENTRY.message, content: "x", display: true, details: d, timestamp: 0 } as any, { expanded: false, outputPad: 0 } as any, th as any)!;
};

test("a resident's question row is amber", async () => {
  const s = await makeSession();
  assert.match(renderRow(s, residentMessage("question", "which token?")).render(100)[1]!, /<warning>question/);
  s.session.dispose();
});

test("a resident's failed notice row is red", async () => {
  const s = await makeSession();
  assert.match(renderRow(s, residentMessage("failed", "its session file is gone")).render(100)[1]!, /<error>failed/);
  s.session.dispose();
});

/** Resident a1 with a long first reply (a1.1) and a second one (a1.2) after another send. */
async function twoReplies(s: Awaited<ReturnType<typeof makeSession>>) {
  await spawnAndReply(s, Array.from({ length: 80 }, (_, i) => `finding ${i + 1}`).join("\n"));
  s.faux.setResponses([call("subagent_send", { id: "a1", message: "and the session code?" }, "m1"), fauxAssistantMessage(fauxText("sent"))]);
  await s.session.prompt("ask more");
  s.faux.setResponses([fauxAssistantMessage(fauxText("ok"))]);
  turn(s.child(1), "reply", "the session code is fine");
  await settle(s);
}

test("/agent a4.3 opens the resident's page with that message visible", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "tui" } });
  await twoReplies(s);
  await s.session.prompt("/agent a1.2");
  const shown = r.shown();
  assert.match(shown, /← a1\.2 reply/);
  assert.match(shown, /the session code is fine/);
  assert.doesNotMatch(shown, /→ leader #1/, "scrolled past the start");
  r.panel().dispose();
  s.session.dispose();
});

test("a click on a resident message row opens its agent's page at that message", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "tui" } });
  await twoReplies(s);
  const row = renderRow(s, messages(s.sessionManager).at(-1).details) as any;
  row.handleMouse({ type: "click", button: "left", width: 100, height: 4 });
  await tick();
  assert.match(r.shown(), /← a1\.2 reply/);
  assert.doesNotMatch(r.shown(), /→ leader #1/);
  r.panel().dispose();
  s.session.dispose();
});

test("/agent with a bad ID names it and shows the usage", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "rpc" } });
  await s.session.prompt("/agent x");
  assert.equal(r.notified.at(-1), "Not an agent or message ID: x. Usage: /agent [a3 a4.3 ...] · grep <regex> · kill <id> · abort <id> · restart <id>");
  s.session.dispose();
});

test("x on a resident page with confirm yes kills it and the leader gets one 'killed by user' message without a turn", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "tui" } });
  await spawnAndReply(s);
  await s.session.prompt("/agent a1");
  assert.match(r.shown(), /x kill/);
  r.panel().handleInput("x");
  assert.match(r.shown(), /kill a1\? y\/n/);
  r.panel().handleInput("y");
  await until(() => custom(s.sessionManager, RESIDENT_ENTRY.end).length === 1);
  await tick();
  assert.deepEqual(custom(s.sessionManager, RESIDENT_ENTRY.end).map((e) => [e.status, e.reason]), [["killed", "user"]]);
  assert.equal(messages(s.sessionManager).filter((m) => m.details.kind === "killed").length, 1);
  assert.equal(kinds(s.sessionManager).at(-1), "custom_message:subagent-message", "no turn");
  r.panel().dispose();
  s.session.dispose();
});

test("a on a busy resident's page aborts its turn", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "tui" } });
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  await tick();
  await s.session.prompt("/agent a1");
  assert.match(r.shown(), /a abort/);
  r.panel().handleInput("a");
  await tick();
  assert.ok(s.child(1).requests.some((q) => q.type === "abort"));
  assert.match(r.shown(), /Aborted a1's turn\./);
  r.panel().dispose();
  s.session.dispose();
});

test("an idle resident's page offers no abort key", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "tui" } });
  await spawnAndReply(s);
  await s.session.prompt("/agent a1");
  assert.doesNotMatch(r.shown(), /a abort/);
  r.panel().dispose();
  s.session.dispose();
});

test("/agent abort on a busy resident aborts its turn", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "rpc" } });
  s.faux.setResponses([call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  await tick();
  await s.session.prompt("/agent abort a1");
  assert.equal(r.notified.at(-1), "Aborted a1's turn.");
  assert.ok(s.child(1).requests.some((q) => q.type === "abort"));
  s.session.dispose();
});

test("/agent abort on an idle resident reports it is not busy", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "rpc" } });
  await spawnAndReply(s);
  await s.session.prompt("/agent abort a1");
  assert.equal(r.notified.at(-1), "a1 is not busy");
  assert.ok(!s.child(1).requests.some((q) => q.type === "abort"));
  s.session.dispose();
});

test("/agent kill on a resident reports it killed", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "rpc" } });
  await spawnAndReply(s);
  await s.session.prompt("/agent kill a1");
  assert.equal(r.notified.at(-1), "Killed resident a1.");
  s.session.dispose();
});

test("/agent restart on a resident says residents cannot be restarted", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "rpc" } });
  await spawnAndReply(s);
  await s.session.prompt("/agent restart a1");
  assert.equal(r.notified.at(-1), "residents cannot be restarted");
  assert.equal(s.residentStarts.length, 1);
  s.session.dispose();
});

test("/agent grep finds resident messages and shows their agent's page", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "rpc" } });
  await spawnAndReply(s, "the token is reused in login");
  await s.session.prompt("/agent grep reused");
  assert.match(r.notified.at(-1)!, /^depth 1\n\na1 · code-writer · idle .*\n[\s\S]*the token is reused in login/);
  s.session.dispose();
});

test("/agent lists residents with tasks in ID order", async () => {
  const r = recordingUi();
  const s = await makeSession({ bindings: { uiContext: r.ui, mode: "tui" } });
  s.faux.setResponses([call("subagent_spawn", { task: "one-off" }, "t1"), call("subagent_spawn", { kind: "resident", task: "t" }, "s1"), fauxAssistantMessage(fauxText("ok"))]);
  await s.session.prompt("go");
  await s.session.prompt("/agent");
  assert.match(r.shown(), /\/agent · depth 1 · ‹ 2\/2 › · a2 · code-writer|\/agent · depth 1 · ‹ 2\/2 › · a2 · general/);
  r.panel().dispose();
  s.session.dispose();
});
