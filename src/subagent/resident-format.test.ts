import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatResidentGet,
  grepDocs,
  GREP_PER_AGENT,
  listText,
  messageKindLabel,
  residentMessageContent,
  residentStartedText,
  sentText,
  shortDuration,
} from "./format.ts";
import type { MessageDetails } from "./protocol.ts";

/** Formatting of the leader-tools texts for residents (plan leader-tools). */

const msg = (over: Partial<MessageDetails>): MessageDetails => ({
  agentId: "a4",
  messageId: "a4.3",
  n: 3,
  kind: "reply",
  text: "all good",
  scenario: "code-writer",
  label: "auth-reviewer",
  ts: 0,
  ...over,
});

test("a reply names the message, the label and the kind; detail adds the lookup hint", () => {
  assert.equal(residentMessageContent(msg({})), "[subagent a4.3] auth-reviewer · reply\nall good");
  assert.equal(residentMessageContent(msg({ detail: { a: 1 } })), "[subagent a4.3] auth-reviewer · reply\nall good\n(detail: subagent_get a4.3)");
});

test("without a label a message names the scenario, or general", () => {
  const { label: _l, ...noLabel } = msg({});
  assert.match(residentMessageContent(noLabel), /^\[subagent a4\.3\] code-writer · reply/);
  const { scenario: _s, ...general } = noLabel;
  assert.match(residentMessageContent(general), /^\[subagent a4\.3\] general · reply/);
});

test("an implicit reply renders as reply (implicit)", () => {
  assert.equal(residentMessageContent(msg({ kind: "implicit", text: "last words" })), "[subagent a4.3] auth-reviewer · reply (implicit)\nlast words");
});

test("a question tells the model to answer with subagent_send aN", () => {
  assert.equal(
    residentMessageContent(msg({ messageId: "a4.4", kind: "question", text: "Which branch?" })),
    "[subagent a4.4] auth-reviewer · question · answer with subagent_send a4\nWhich branch?",
  );
});

test("an interrupted notice names the reason and how to continue", () => {
  assert.equal(
    residentMessageContent(msg({ messageId: "a4.5", kind: "interrupted", text: "interrupted at leader exit", reason: "leader_exit" })),
    "[subagent a4.5] auth-reviewer · interrupted (leader_exit) · send it a message to continue",
  );
});

test("a crash notice keeps the exit in the header and the stderr tail as body", () => {
  assert.equal(
    residentMessageContent(msg({ kind: "interrupted", text: "the process exited with code 1 during the turn", reason: "crashed: exited with code 1\nboom\nbang" })),
    "[subagent a4.3] auth-reviewer · interrupted (crashed: exited with code 1) · send it a message to continue\nboom\nbang",
  );
});

test("failed and killed notices", () => {
  assert.equal(
    residentMessageContent(msg({ messageId: "a4.6", kind: "failed", text: "its session file is gone", reason: "session_missing" })),
    "[subagent a4.6] auth-reviewer · failed: its session file is gone; spawn a new resident",
  );
  assert.equal(residentMessageContent(msg({ messageId: "a4.7", kind: "killed", text: "killed by user", reason: "user" })), "[subagent a4.7] auth-reviewer · killed by user");
  assert.equal(messageKindLabel(msg({ kind: "killed", reason: "leader" })), "killed by leader");
});

test("spawn and send results", () => {
  assert.equal(
    residentStartedText("a4", undefined, undefined),
    "Started resident a4 (general). It stays alive; its replies arrive as [subagent a4.N] messages. Message it with subagent_send; do not poll.",
  );
  assert.equal(sentText("a4", { deliver: "prompt", woke: true }), "Sent to a4 (prompt, woke it from hibernation).");
  assert.equal(sentText("a4", { deliver: "steer", woke: false }), "Sent to a4 (steered into its current turn).");
  assert.equal(sentText("a4", { deliver: "followUp", woke: false }), "Sent to a4 (queued as follow-up).");
});

test("shortDuration drops a zero last part", () => {
  assert.equal(shortDuration(120_000), "2m");
  assert.equal(shortDuration(3 * 3_600_000), "3h");
  assert.equal(shortDuration(80_000), "1m20s");
  assert.equal(shortDuration(3_720_000), "1h02m");
  assert.equal(shortDuration(5_000), "5s");
});

test("listText: resident and task rows, then the resident count", () => {
  const now = 10 * 3_600_000;
  assert.equal(
    listText(
      [
        { kind: "resident", id: "a4", label: "auth-reviewer", scenario: "code-writer", state: "idle", since: now - 120_000, messages: 6, costUsd: 0.42 },
        { kind: "resident", id: "a5", scenario: "general", state: "hibernated", since: now - 3 * 3_600_000, messages: 2 },
        { kind: "task", id: "a7", scenario: "debugger", state: "busy", since: now - 80_000 },
      ],
      12,
      30,
      now,
    ),
    [
      "a4 resident auth-reviewer (code-writer) · idle 2m · 6 messages · $0.42",
      "a5 resident (general) · hibernated 3h · 2 messages",
      "a7 task (debugger) · busy 1m20s",
      "residents: 12/30",
    ].join("\n"),
  );
});

test("listText: a task or resident row with report {running: 2, below: 5} ends with +5 below; below 0 or no report adds nothing", () => {
  const now = 10 * 3_600_000;
  const report = { v: 1, running: 2, below: 5 } as const;
  const zero = { v: 1, running: 0, below: 0 } as const;
  assert.equal(
    listText(
      [
        { kind: "resident", id: "a4", scenario: "code-writer", state: "busy", since: now - 120_000, messages: 1, report },
        { kind: "task", id: "a7", scenario: "debugger", state: "waiting", since: now - 80_000, report },
        { kind: "task", id: "a8", scenario: "debugger", state: "busy", since: now - 80_000, report: zero },
        { kind: "task", id: "a9", scenario: "debugger", state: "busy", since: now - 80_000 },
      ],
      1,
      30,
      now,
    ),
    [
      "a4 resident (code-writer) · busy 2m · 1 message · +5 below",
      "a7 task (debugger) · waiting 1m20s · +5 below",
      "a8 task (debugger) · busy 1m20s",
      "a9 task (debugger) · busy 1m20s",
      "residents: 1/30",
    ].join("\n"),
  );
});

test("formatResidentGet interleaves sends and messages by time, oldest first", () => {
  const text = formatResidentGet(
    { id: "a4", label: "auth-reviewer", scenario: "code-writer", state: "idle 2m", model: "a/m", thinking: "high", costUsd: 0.42 },
    [
      { id: 4, seq: 1, text: "review auth", deliver: "prompt", woke: false, ts: 1 },
      { id: 4, seq: 2, text: "and logging", deliver: "steer", woke: false, ts: 3 },
    ],
    [{ message: msg({ messageId: "a4.1", n: 1, text: "on it", ts: 2 }) }, { message: msg({ messageId: "a4.2", n: 2, text: "done", ts: 4, detail: { ok: true } }), undelivered: true }],
  );
  assert.equal(
    text,
    [
      "──── a4 · auth-reviewer · code-writer · idle 2m · model a/m · thinking high · $0.42 (8 lines) ────",
      "1  → #1 (prompt) review auth",
      "2  ← a4.1 reply on it",
      "3  → #2 (steer) and logging",
      "4  ← a4.2 reply (not delivered yet) done",
      "5  detail:",
      "6  {",
      '7    "ok": true',
      "8  }",
    ].join("\n"),
  );
});

test("grepDocs caps matches per agent, not per message", () => {
  const docs = Array.from({ length: 8 }, (_, i) => ({ id: `a4.${i + 1}`, agent: "a4", header: `a4.${i + 1}`, lines: ["needle"] }));
  const r = grepDocs([...docs, { id: "a2", agent: "a2", header: "a2", lines: ["needle"] }], /needle/);
  assert.deepEqual(r.hits.map((h) => h.resultId), ["a2", "a4.8", "a4.7", "a4.6", "a4.5", "a4.4"]);
  assert.equal(r.hits.filter((h) => h.resultId.startsWith("a4")).length, GREP_PER_AGENT);
  assert.equal(r.omitted, 3);
});
