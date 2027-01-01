import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatDuration,
  formatGet,
  formatGrep,
  grepResults,
  compilePattern,
  progressLine,
  provenance,
  resultContent,
  resultHeader,
  roleLabel,
  userStartContent,
  statusText,
  taskPrompt,
  resultLines,
  resultPage,
  livePage,
  widgetLines,
  type LiveView,
  combinedWidgetLines,
  liveHeader,
  residentPage,
  residentWidgetLines,
  belowText,
} from "./format.ts";
import type { ResidentState, ResidentView } from "./resident.ts";
import type { ResidentRecorded } from "./resident-records.ts";
import { getRole } from "../shared/profiles/index.ts";
import type { ResultBody, ResultDetails } from "./protocol.ts";

const result = (id: number, body: Partial<ResultBody> = {}, extra: Partial<ResultDetails> = {}): ResultDetails => ({
  agentId: `a${id}`,
  resultId: `a${id}`,
  role: "review",
  kind: "task",
  task: "check the auth middleware\nfor token reuse",
  startedAt: Date.UTC(2026, 10, 13, 10, 0, 0),
  endedAt: Date.UTC(2026, 10, 13, 10, 2, 14),
  envelope: { v: 1, id: "m", from: `agent:a${id}`, to: "leader", kind: "result", ts: 0, body: { status: "ok", summary: "found one reuse bug", ...body } },
  ...extra,
});

test("formatDuration", () => {
  assert.equal(formatDuration(0), "0s");
  assert.equal(formatDuration(45_400), "45s");
  assert.equal(formatDuration(134_000), "2m14s");
  assert.equal(formatDuration(3_720_000), "1h02m");
});

test("resultContent: header and summary; abnormal results also carry the task and the restart hint", () => {
  assert.equal(resultContent(result(3)), "[subagent a3] review · ok · 2m14s\nfound one reuse bug");
  const withDetail = resultContent(result(3, { detail: { x: 1 } }));
  assert.match(withDetail, /\(structured detail: subagent_get a3\)$/);
  const aborted = resultContent(result(5, { status: "aborted", reason: "leader_exit", summary: "aborted: the leader session ended" }, { project: "/p" }));
  assert.match(aborted, /^\[subagent a5\] review · aborted · 2m14s\naborted: the leader session ended\n\nTask \(review, project \/p\):\ncheck the auth middleware\nfor token reuse\n\nRestart it with subagent_restart/);
  assert.match(resultContent(result(6, { status: "killed", reason: "user", summary: "killed by user" })), /review · killed by user ·/);
  assert.match(resultContent(result(7, { status: "aborted", reason: "reload" })), /review · aborted \(reload\) ·/);
});

test("cost: in the model's header, the lookup header and the page meta when recorded", () => {
  const d = { ...result(3), costUsd: 0.0641 };
  assert.equal(resultContent(d), "[subagent a3] review · ok · 2m14s · $0.06\nfound one reuse bug");
  assert.equal(resultHeader(d), "a3 · review · ok · 2m14s · $0.06");
  assert.match(resultLines(d)[0]!, / · cost \$0\.06$/);
  assert.equal(resultHeader(result(3)), "a3 · review · ok · 2m14s");
});

test("resultPage / livePage: section headings by index; resultLines is the same text", () => {
  const d = result(3, { detail: { x: 1 }, detailKind: "review/v1" });
  const p = resultPage(d);
  assert.deepEqual(p.headings.map((i) => p.lines[i]), ["task:", "summary:", "detail (review/v1):"]);
  assert.deepEqual(resultLines(d), p.lines);
  assert.match(resultLines(result(3, {}, { model: "anthropic/claude-x", thinking: "high" }))[0]!, / · model anthropic\/claude-x · thinking high$/);
  const live = livePage({ id: "a1", role: "code-writer", state: "busy", task: "summary:\nx", startedAt: 0, line: "thinking…", progress: [] }, 0);
  assert.deepEqual(live.headings.map((i) => live.lines[i]), ["task:", "progress:"]);
  assert.equal(live.lines.filter((l) => l === "summary:").length, 1, "task text is not a heading");
});

test("roleLabel: a role is its name; no role is general", () => {
  assert.equal(roleLabel("code-writer"), "code-writer");
  assert.equal(roleLabel(undefined), "general");
});

test("a subagent without a role shows as general", () => {
  const general = result(4, { status: "aborted", reason: "leader_exit", summary: "aborted" }, { role: undefined });
  assert.match(resultContent(general), /^\[subagent a4\] general · aborted · 2m14s\naborted\n\nTask \(general\):/);
  assert.match(userStartContent({ id: "a5", task: "t" }), /^\[subagent a5\] started by user \(general\)\n/);
});

test("provenance: restart and user starts in the model's result header", () => {
  assert.equal(provenance({}), "");
  assert.equal(provenance({ restartOf: "a2" }), " · restart of a2");
  assert.equal(provenance({ restartOf: "a2", startedBy: "user" }), " · restart of a2 · started by user");
  assert.match(resultContent(result(5, {}, { restartOf: "a2", startedBy: "user" })), /^\[subagent a5\] review · ok · 2m14s · restart of a2 · started by user\n/);
  assert.match(
    userStartContent({ id: "a5", role: "code-writer", task: "list files", restartOf: "a2" }),
    /^\[subagent a5\] started by user: restart of a2 \(code-writer\)\nTask: list files\n/,
  );
});

test("taskPrompt: the task, how to report, and the scenario's detail schema", () => {
  const scenario = getRole("code-writer");
  const p = taskPrompt("a3", "fix it", scenario);
  assert.match(p, /^Task from your leader \(you are subagent a3, scenario code-writer\):\n\nfix it\n\nWhen you are done, call the send_to_leader tool exactly once:/);
  assert.ok(p.includes(`(${scenario.detailKind})`));
  assert.ok(p.includes(JSON.stringify(scenario.detailSchema, null, 2)));
  assert.match(taskPrompt("a1", "x", undefined), /- detail: optional structured result \(an object\)/);
});

test("taskPrompt: the v1 text, byte for byte (general subagent)", () => {
  assert.equal(
    taskPrompt("a1", "do x", undefined),
    [
      "Task from your leader (you are subagent a1):",
      "",
      "do x",
      "",
      "When you are done, call the send_to_leader tool exactly once:",
      '- status: "ok" when the task is done, "error" when you could not do it',
      "- summary: the outcome in a few sentences; it is what the leader reads first",
      "- detail: optional structured result (an object)",
      "",
      "You cannot ask the leader questions: decide yourself and state your assumptions in the summary.",
    ].join("\n"),
  );
});

test("progressLine: codemode intent, else tool and input summary, one line", () => {
  assert.equal(progressLine("codemode", { code: '// @options: {}\n// intent: list the tests\nreturn 1' }), "list the tests");
  assert.equal(progressLine("codemode", { code: "const x = 1;\nreturn x" }), "codemode const x = 1;…");
  assert.equal(progressLine("bash", { command: "rg foo\nmore" }), "bash rg foo…");
  assert.equal(progressLine("read", { path: "src/a.ts" }), "read src/a.ts");
});

const live = (id: string, state: string, role = "review"): LiveView => ({ id, role, state, task: "t", startedAt: 0, line: `${id} line`, progress: [] });

test("widgetLines and statusText", () => {
  assert.deepEqual(widgetLines([], 0), []);
  assert.deepEqual(widgetLines([live("a3", "busy"), live("a5", "spawning", "review")], 80_000), [
    "● a3 review  busy      1m20s  a3 line",
    "◌ a5 review  spawning  1m20s  a5 line",
  ]);
  const many = widgetLines(Array.from({ length: 7 }, (_, i) => live(`a${i + 1}`, "busy")), 0);
  assert.equal(many.length, 5);
  assert.equal(many[4], "+3 more (/agent)");
  assert.equal(statusText([]), undefined);
  assert.equal(statusText([live("a1", "busy"), live("a2", "busy"), live("a3", "spawning")]), "🤖 2 busy · 1 starting");
  // A result waiting for a busy leader.
  assert.deepEqual(widgetLines([live("a4", "waiting")], 5_000), ["✓ a4 review  waiting      5s  a4 line"]);
  assert.equal(statusText([live("a1", "busy"), live("a4", "waiting")]), "🤖 1 busy · 1 waiting");
});

test("a task waiting for its own subagents shows the word waiting, not the done mark of an inbox result", () => {
  const waiting: LiveView = { ...live("a2", "waiting"), line: "waiting for 2 subagents", report: { v: 1, running: 2, below: 3 } };
  assert.deepEqual(widgetLines([waiting], 5_000), ["◌ a2 review  waiting      5s  waiting for 2 subagents  +3 below"]);
  assert.deepEqual(combinedWidgetLines([waiting], [], 5_000), ["◌ a2 review  waiting      5s  waiting for 2 subagents  +3 below"]);
  assert.match(liveHeader(waiting, 5_000), /^a2 · review · waiting · /);
  assert.equal(statusText([waiting]), "🤖 1 waiting · 3 below");
});

// --- Agents below a direct child (design 2026-12-ember-wren, plan ui) ---

const REPORT = { v: 1, running: 2, below: 5 } as const;

test("belowText: +N below for a report with agents below; empty without a report or at 0", () => {
  assert.equal(belowText(REPORT), "+5 below");
  assert.equal(belowText({ v: 1, running: 0, below: 0 }), "");
  assert.equal(belowText(undefined), "");
});

test("a task with report {running: 2, below: 5}: its widget row ends with +5 below", () => {
  const busy: LiveView = { ...live("a3", "busy"), report: REPORT };
  assert.deepEqual(combinedWidgetLines([busy], [], 80_000), ["● a3 review  busy      1m20s  a3 line  +5 below"]);
  assert.deepEqual(widgetLines([busy], 80_000), ["● a3 review  busy      1m20s  a3 line  +5 below"]);
});

test("a task with report {running: 2, below: 5}: its /agent page header ends with +5 below", () => {
  const busy: LiveView = { ...live("a3", "busy"), report: REPORT };
  assert.equal(liveHeader(busy, 80_000), "a3 · review · busy · running 1m20s · +5 below");
  assert.equal(livePage(busy, 80_000).lines[0], "a3 · review · busy · running 1m20s · +5 below");
});

test("a resident with report {running: 2, below: 5}: its widget row ends with +5 below", () => {
  const rows = residentWidgetLines([resident(4, "busy", { report: REPORT }), resident(9, "idle", { report: REPORT })], 120_000);
  assert.deepEqual(rows, ["● a4 (code-writer)  busy      2m00s  a4 line  +5 below", "○ a9 (code-writer)  idle         2m  idle · hibernates in 3m  +5 below"]);
});

test("the footer shows the agents below all direct children, tasks and residents: … · 5 below", () => {
  assert.equal(statusText([{ ...live("a3", "busy"), report: REPORT }]), "🤖 1 busy · 5 below");
  assert.equal(statusText([{ ...live("a3", "busy"), report: REPORT }], [resident(4, "busy", { report: { v: 1, running: 1, below: 2 } })]), "🤖 2 busy · 7 below");
});

test("a report with below 0, or none, adds no row suffix and no footer part", () => {
  const zero: LiveView = { ...live("a3", "busy"), report: { v: 1, running: 0, below: 0 } };
  for (const c of [zero, live("a3", "busy")]) {
    assert.deepEqual(combinedWidgetLines([c], [resident(4, "busy", c.report ? { report: c.report } : {})], 80_000), [
      "● a3 review         busy      1m20s  a3 line",
      "● a4 (code-writer)  busy      1m20s  a4 line",
    ]);
    assert.equal(liveHeader(c, 80_000), "a3 · review · busy · running 1m20s");
    assert.equal(statusText([c]), "🤖 1 busy");
  }
});

test("formatGet: numbered lines, ranges and the character cap", () => {
  const r = result(3, { detail: { bugs: 1 }, detailKind: "review/v1" });
  const all = formatGet(r);
  assert.match(all, /^──── a3 · review · ok · 2m14s \(\d+ lines\) ────\n 1  started 2026-11-13T10:00:00.000Z · ended 2026-11-13T10:02:14.000Z/);
  assert.match(all, /summary:\n\s*\d+  found one reuse bug/);
  assert.match(all, /detail \(review\/v1\):/);
  const part = formatGet(r, { lines: [3, 4] });
  assert.match(part, /\(lines 3-4 of \d+\) ────\n3  task:\n4  check the auth middleware$/);
  assert.match(formatGet(r, { maxChars: 100 }), /… cut at 100 chars/);
});

test("grep: newest first, case rule, context, caps", () => {
  const rs = [result(1, { summary: "Token reuse in login" }), result(2, { summary: "nothing found" })];
  const hits = grepResults(rs, compilePattern("token"));
  assert.deepEqual(hits.hits.map((h) => h.resultId), ["a2", "a1"], "the task mentions token in both");
  assert.equal(grepResults(rs, compilePattern("Token")).hits.length, 1, "uppercase: case-sensitive");
  const ctx = grepResults([rs[1]!], compilePattern("^nothing"), 1).hits[0]!.matches.map((m) => m.text);
  assert.deepEqual(ctx, ["summary:", "nothing found"]);
  assert.equal(formatGrep({ hits: [], omitted: 0 }), "No matches.");
  assert.match(formatGrep(hits), /^a2 · review · ok · 2m14s\n  5: for token reuse/);
});

// --- Residents: ui ---

const resident = (n: number, state: ResidentState, extra: Partial<ResidentView> = {}): ResidentView => ({
  id: `a${n}`,
  role: "code-writer",
  state,
  startedAt: 0,
  stateSince: 0,
  line: `a${n} line`,
  progress: [],
  ...extra,
});

test("resident widget rows: busy with its progress line, idle with the hibernation countdown", () => {
  assert.deepEqual(
    residentWidgetLines([resident(4, "busy", { label: "auth-reviewer" }), resident(9, "idle", { role: "debugger" })], 120_000).slice(0, 2),
    ["● a4 auth-reviewer  busy      2m00s  a4 line", "○ a9 (debugger)     idle         2m  idle · hibernates in 3m"],
  );
});

test("hibernated residents are one summary row; killed and failed ones are not shown", () => {
  const views = [resident(1, "hibernated"), resident(2, "hibernated"), resident(3, "killed"), resident(4, "failed")];
  assert.deepEqual(residentWidgetLines(views, 0), ["💤 2 hibernated residents"]);
  assert.deepEqual(residentWidgetLines([resident(1, "hibernated")], 0), ["💤 1 hibernated resident"]);
});

const fifteen = (): ResidentView[] => [
  resident(2, "busy"),
  resident(3, "busy"),
  resident(4, "idle"),
  ...Array.from({ length: 12 }, (_, i) => resident(10 + i, "hibernated")),
];

test("3 running and 12 hibernated residents with 1 task: 4 rows and the hibernated row", () => {
  const lines = combinedWidgetLines([live("a1", "busy")], fifteen(), 60_000);
  assert.equal(lines.length, 5);
  assert.deepEqual(lines.slice(0, 4).map((l) => l.split(" ")[1]), ["a1", "a2", "a3", "a4"]);
  assert.equal(lines[4], "💤 12 hibernated residents");
});

test("3 running and 12 hibernated residents with 1 task: the footer counts busy, idle and asleep", () => {
  assert.equal(statusText([live("a1", "busy")], fifteen()), "🤖 3 busy · 1 idle · 12 asleep");
});

test("the combined widget caps running rows at WIDGET_ROWS; the hibernated row is not cut", () => {
  const lines = combinedWidgetLines([live("a1", "busy"), live("a2", "busy")], [...Array.from({ length: 5 }, (_, i) => resident(3 + i, "busy")), resident(9, "hibernated")], 0);
  assert.deepEqual(lines.slice(4), ["+3 more (/agent)", "💤 1 hibernated resident"]);
});

test("without residents the combined widget is v1's widgetLines", () => {
  const tasks = [live("a3", "busy"), live("a5", "spawning", "code-writer"), live("a6", "waiting")];
  assert.deepEqual(combinedWidgetLines(tasks, [], 80_000), widgetLines(tasks, 80_000));
});

test("with no residents and no tasks the widget is empty and the footer cleared", () => {
  assert.deepEqual(combinedWidgetLines([], [], 0), []);
  assert.equal(statusText([], []), undefined);
  assert.equal(statusText([], [resident(1, "killed")]), undefined, "ended residents count for nothing");
});

test("footer: starting residents join the tasks' starting count; parts with 0 are left out", () => {
  assert.equal(statusText([live("a1", "spawning")], [resident(2, "waking"), resident(3, "spawning")]), "🤖 3 starting");
  assert.equal(statusText([], [resident(2, "hibernated")]), "🤖 1 asleep");
});

const ts = (h: number, m: number) => new Date(2026, 11, 30, h, m).getTime();

const recorded = (extra: Partial<ResidentRecorded> = {}): ResidentRecorded => ({
  start: { id: 4, kind: "resident", role: "code-writer", label: "auth-reviewer", model: "anthropic/claude-x", thinking: "high", startedAt: ts(12, 0), childSessionId: "c", leaderSessionId: "l", cwd: "/p" },
  sends: [
    { id: 4, seq: 1, text: "review auth", deliver: "prompt", woke: false, ts: ts(12, 0) },
    { id: 4, seq: 2, text: "also check logout", deliver: "steer", woke: false, ts: ts(12, 1) },
  ],
  messages: [
    { agentId: "a4", messageId: "a4.1", n: 1, kind: "question", text: "which branch?", ts: ts(12, 0) + 30_000, costUsd: 0.1 },
    { agentId: "a4", messageId: "a4.2", n: 2, kind: "reply", text: "one bug\nin login", detail: { bugs: 1 }, detailKind: "review/v1", ts: ts(12, 3), costUsd: 0.42 },
  ],
  pending: [],
  ...extra,
});

test("resident page header: ID, label, role, state and time in it, model and thinking, latest cost", () => {
  const view = resident(4, "idle", { stateSince: ts(12, 3), model: "anthropic/claude-x", thinking: "high" });
  assert.equal(residentPage(recorded(), view, ts(12, 5)).lines[0], "a4 · auth-reviewer · code-writer · idle 2m · anthropic/claude-x high · $0.42");
  assert.match(residentPage(recorded(), undefined, 0).lines[0]!, /^a4 · auth-reviewer · code-writer · hibernated ·/);
  const killed = recorded({ end: { id: 4, status: "killed", reason: "user", ts: 0 } });
  assert.match(residentPage(killed, undefined, 0).lines[0]!, / · killed by user · /);
});

test("resident page header of a resident with report {running: 2, below: 5} ends with +5 below; below 0 adds nothing", () => {
  const view = resident(4, "busy", { stateSince: ts(12, 3), model: "anthropic/claude-x", thinking: "high", report: { v: 1, running: 2, below: 5 } });
  assert.equal(residentPage(recorded(), view, ts(12, 5)).lines[0], "a4 · auth-reviewer · code-writer · busy 2m · anthropic/claude-x high · $0.42 · +5 below");
  const zero = { ...view, report: { v: 1 as const, running: 0, below: 0 } };
  assert.equal(residentPage(recorded(), zero, ts(12, 5)).lines[0], "a4 · auth-reviewer · code-writer · busy 2m · anthropic/claude-x high · $0.42");
});

test("resident page: the conversation oldest first, sends and messages as headings, detail JSON after the text", () => {
  const p = residentPage(recorded(), undefined, 0);
  assert.deepEqual(p.headings.map((i) => p.lines[i]), [
    "→ leader #1 (prompt) 12:00",
    "← a4.1 question 12:00",
    "→ leader #2 (steer) 12:01",
    "← a4.2 reply 12:03",
  ]);
  const at = p.messages["a4.2"]!;
  assert.deepEqual(p.lines.slice(at, at + 4), ["← a4.2 reply 12:03", "one bug", "in login", "detail (review/v1):"]);
  assert.deepEqual(JSON.parse(p.lines.slice(at + 4).join("\n")), { bugs: 1 });
});

test("resident page: while it runs its last progress lines come at the end; not when hibernated", () => {
  const busy = resident(4, "busy", { progress: ["read src/a.ts", "bash rg foo"] });
  assert.deepEqual(residentPage(recorded(), busy, 0).lines.slice(-3), ["progress:", "  read src/a.ts", "  bash rg foo"]);
  assert.ok(!residentPage(recorded(), resident(4, "hibernated"), 0).lines.includes("progress:"));
});
