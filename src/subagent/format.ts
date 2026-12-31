import { inputSummary, oneLine, scriptIntent } from "../tool-ref/format.ts";
import type { Scenario } from "../shared/scenarios/index.ts";
import { type Deliver, type MessageDetails, RESIDENT_IDLE_MS, type ResidentSendRecord, type ResultDetails, SEND_TO_LEADER, type SubtreeReport, TOOL } from "./protocol.ts";
import { formatCost } from "./cost.ts";
import type { ResidentState, ResidentView } from "./resident.ts";
import type { ResidentRecorded } from "./resident-records.ts";

/** Default and limits of the lookup tools (as tool-ref's). */
export const DEFAULT_MAX_CHARS = 4000;
export const MAX_IDS = 10;
export const GREP_PER_AGENT = 5;
export const GREP_TOTAL = 50;
export const GREP_LINE_CHARS = 200;
/** Progress lines kept per live child (memory only). */
export const PROGRESS_KEEP = 20;
/** Widget rows before `+k more`. */
export const WIDGET_ROWS = 5;
const LINE_CHARS = 160;

/** `45s`, `2m14s`, `1h02m`. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`;
}

/** Status shown for a result: `killed by user`, `aborted (reload)`, else the status. */
export function statusLabel(d: ResultDetails): string {
  const { status, reason } = d.envelope.body;
  if (status === "killed" && reason) return `killed by ${reason}`;
  if (status === "aborted" && reason && reason !== "leader_exit") return `aborted (${reason})`;
  return status;
}

export const isAbnormal = (d: ResultDetails): boolean => !["ok", "error"].includes(d.envelope.body.status);

/** Label of a subagent without a scenario (pi's own prompt and tools). */
export const GENERAL = "general";

/** The scenario's name, or GENERAL for a subagent without one. */
export const scenarioLabel = (scenario: string | undefined): string => scenario ?? GENERAL;

/** ` · $0.06` when the result records its cost, else empty. */
export const costPart = (d: Pick<ResultDetails, "costUsd">): string => (d.costUsd !== undefined ? ` · ${formatCost(d.costUsd)}` : "");

/** `a3 · review · ok · 2m14s · $0.06` */
export function resultHeader(d: ResultDetails): string {
  return `${d.resultId} · ${scenarioLabel(d.scenario)} · ${statusLabel(d)} · ${formatDuration(d.endedAt - d.startedAt)}${costPart(d)}`;
}

/**
 * The text the leader's model sees for a result: header and summary; for a task that did not
 * finish by itself also the task, so the model can decide on a restart.
 */
export function resultContent(d: ResultDetails): string {
  const body = d.envelope.body;
  const lines = [`[subagent ${d.resultId}] ${scenarioLabel(d.scenario)} · ${statusLabel(d)} · ${formatDuration(d.endedAt - d.startedAt)}${costPart(d)}${provenance(d)}`, body.summary];
  if (body.detail !== undefined) lines.push(`(structured detail: ${TOOL.get} ${d.resultId})`);
  if (isAbnormal(d)) {
    lines.push("", `Task (${scenarioLabel(d.scenario)}${d.project ? `, project ${d.project}` : ""}):`, d.task, "", `Restart it with ${TOOL.restart} if it is still needed.`);
  }
  return lines.join("\n");
}

/** ` · restart of a2 · started by user`: where a subagent came from, when it is not a plain model spawn. */
export function provenance(d: Pick<ResultDetails, "restartOf" | "startedBy">): string {
  return (d.restartOf ? ` · restart of ${d.restartOf}` : "") + (d.startedBy === "user" ? " · started by user" : "");
}

/**
 * The in-context notice for a subagent the user started (the model saw no tool call for it), so a
 * later result, or the agent in subagent_get, is not a surprise.
 */
export function userStartContent(start: { id: string; scenario?: string; task: string; restartOf?: string }): string {
  return [
    `[subagent ${start.id}] started by user${start.restartOf ? `: restart of ${start.restartOf}` : ""} (${scenarioLabel(start.scenario)})`,
    `Task: ${start.task}`,
    "Its result arrives later as a message like the subagents you start.",
  ].join("\n");
}

/**
 * How to fill `send_to_leader`'s `detail`: with a scenario its JSON Schema, else any object. Shared
 * by the task prompt and the resident system prompt section, so both show the schema the same way.
 */
export function detailLines(scenario: Scenario | undefined): string[] {
  if (!scenario) return ["- detail: optional structured result (an object)"];
  return [
    `- detail: optional structured result; when given it must match this JSON Schema (${scenario.detailKind}):`,
    "",
    "```json",
    JSON.stringify(scenario.detailSchema, null, 2),
    "```",
  ];
}

/** The prompt a child gets: the task, then how to report back. */
export function taskPrompt(agent: string, task: string, scenario: Scenario | undefined): string {
  const lines = [
    `Task from your leader (you are subagent ${agent}${scenario ? `, scenario ${scenario.name}` : ""}):`,
    "",
    task,
    "",
    `When you are done, call the ${SEND_TO_LEADER} tool exactly once:`,
    '- status: "ok" when the task is done, "error" when you could not do it',
    "- summary: the outcome in a few sentences; it is what the leader reads first",
    ...detailLines(scenario),
  ];
  lines.push("", "You cannot ask the leader questions: decide yourself and state your assumptions in the summary.");
  return lines.join("\n");
}

/** One progress line for a child's tool call: a codemode script's `// intent:`, else `<tool> <input>`. */
export function progressLine(toolName: string, args: unknown): string {
  const input = args && typeof args === "object" ? (args as Record<string, unknown>) : undefined;
  if (toolName === "codemode" && typeof input?.code === "string") {
    const intent = scriptIntent(input.code);
    if (intent) return oneLine(intent, LINE_CHARS);
  }
  return oneLine(`${toolName} ${inputSummary({ toolName, input })}`, LINE_CHARS);
}

/**
 * Page text with its section headings (`task:`, `summary:`, …): `headings` are line indices, so
 * the /agent panel can style them without guessing from the text (a task may contain `summary:`).
 */
export interface SectionedText {
  lines: string[];
  headings: number[];
}

/** Appends `heading` (recorded as a heading) and its body lines, after a blank line unless first. */
function addSection(t: SectionedText, heading: string, body: readonly string[]): void {
  if (t.lines.length) t.lines.push("");
  t.headings.push(t.lines.length);
  t.lines.push(heading, ...body);
}

/** `model anthropic/x`, `thinking high`: what a child ran on, when recorded. */
export function modelParts(d: { model?: string; thinking?: string }): string[] {
  return [...(d.model ? [`model ${d.model}`] : []), ...(d.thinking ? [`thinking ${d.thinking}`] : [])];
}

/** The full text of a result (lookup tools). */
export function resultLines(d: ResultDetails): string[] {
  return resultPage(d).lines;
}

/** The full text of a result with its headings (the /agent panel); same lines as resultLines. */
export function resultPage(d: ResultDetails): SectionedText {
  const body = d.envelope.body;
  const meta = [
    `started ${new Date(d.startedAt).toISOString()}`,
    `ended ${new Date(d.endedAt).toISOString()}`,
    ...(d.restartOf ? [`restart of ${d.restartOf}`] : []),
    ...(d.startedBy === "user" ? ["started by user"] : []),
    ...(d.project ? [`project ${d.project}`] : []),
    ...modelParts(d),
    ...(d.costUsd !== undefined ? [`cost ${formatCost(d.costUsd)}`] : []),
  ].join(" · ");
  const t: SectionedText = { lines: [meta], headings: [] };
  addSection(t, "task:", d.task.split("\n"));
  addSection(t, "summary:", body.summary.split("\n"));
  if (body.detail !== undefined) {
    addSection(t, `detail${body.detailKind ? ` (${body.detailKind})` : ""}:`, JSON.stringify(body.detail, null, 2).split("\n"));
  }
  return t;
}

/** The /agent page of a recorded task without a result. */
export function noResultPage(task: string): SectionedText {
  const t: SectionedText = { lines: ["no result recorded"], headings: [] };
  addSection(t, "task:", task.split("\n"));
  return t;
}

/** A child that is still running, as the lookup tools and the panel show it. */
export interface LiveView {
  id: string;
  /** The scenario's name, or GENERAL. */
  scenario: string;
  state: string;
  task: string;
  startedAt: number;
  line: string;
  progress: readonly string[];
  restartOf?: string;
  model?: string;
  thinking?: string;
  /** The child's last subtree report (none: it never reported). */
  report?: SubtreeReport;
}

/**
 * Row mark of a task: busy `●`, a result waiting for delivery `✓`, anything else `◌`. Both an
 * inbox result and a live middle agent waiting for its own tasks have state `waiting`; only the
 * live one has a subtree report, and it is not done.
 */
function taskMark(c: LiveView): string {
  if (c.state === "busy") return "●";
  return c.state === "waiting" && !c.report ? "✓" : "◌";
}

/**
 * `+5 below`: how many agents run below a direct child (design 2026-12-ember-wren, plan ui), so
 * the user sees the tree's size without a tree view. Empty when the child never reported (depth
 * 0, an older pi-agent) or nothing runs below it: a child without a subtree looks as before.
 */
export function belowText(report?: SubtreeReport): string {
  return report && report.below > 0 ? `+${report.below} below` : "";
}

/** belowText after `sep`, or nothing: the end of a row or header. */
const belowPart = (report: SubtreeReport | undefined, sep: string): string => {
  const text = belowText(report);
  return text ? sep + text : "";
};

/** `a3 · review · waiting · running 2m14s · +5 below` */
export function liveHeader(c: LiveView, now: number): string {
  return `${c.id} · ${c.scenario} · ${c.state} · running ${formatDuration(now - c.startedAt)}${belowPart(c.report, " · ")}`;
}

/** Widget rows, one per live child (and per result waiting for delivery, state `waiting`), capped at WIDGET_ROWS with a `+k more` row. */
export function widgetLines(children: readonly LiveView[], now: number): string[] {
  const rows = alignRows(children.map((c) => taskRow(c, now)));
  if (rows.length <= WIDGET_ROWS) return rows;
  return [...rows.slice(0, WIDGET_ROWS - 1), `+${rows.length - WIDGET_ROWS + 1} more (/agent)`];
}

/**
 * Footer status (right end of the cwd line): `🤖 2 busy · 1 starting`, with residents
 * `🤖 2 busy · 1 idle · 12 asleep`, then `· 5 below`: the agents running below all direct
 * children (left out at 0); undefined (cleared) when nothing runs or sleeps.
 */
export function statusText(children: readonly LiveView[], residents: readonly ResidentView[] = []): string | undefined {
  const counts = new Map<string, number>();
  for (const c of children) {
    const word = c.state === "spawning" ? "starting" : c.state;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  addResidentCounts(counts, residents);
  if (counts.size === 0) return undefined;
  const below = [...children, ...residents].reduce((n, c) => n + (c.report?.below ?? 0), 0);
  return `🤖 ${[...counts].map(([w, n]) => `${n} ${w}`).join(" · ")}${below > 0 ? ` · ${below} below` : ""}`;
}

/** The `/agent` panel page of a live child. */
export function livePage(c: LiveView, now: number): SectionedText {
  const meta = [...(c.restartOf ? [`restart of ${c.restartOf}`] : []), ...modelParts(c)].join(" · ");
  const t: SectionedText = { lines: [liveHeader(c, now), ...(meta ? [meta] : [])], headings: [] };
  addSection(t, "task:", c.task.split("\n"));
  addSection(t, "progress:", c.progress.length === 0 ? [`  ${c.line}`] : c.progress.map((p) => `  ${p}`));
  t.lines.push("", "x: kill");
  return t;
}

export interface GetOptions {
  lines?: [number, number];
  maxChars?: number;
}

/** Numbered lines `[from, to]` (1-based, inclusive; negative counts from the end). */
function selectLines(all: readonly string[], range: [number, number] | undefined): { from: number; to: number; lines: string[] } {
  const n = all.length;
  if (!range) return { from: 1, to: n, lines: [...all] };
  const at = (v: number) => (v < 0 ? n + v + 1 : v);
  const from = Math.max(1, Math.min(n, at(range[0])));
  const to = Math.max(from, Math.min(n, at(range[1])));
  return { from, to, lines: all.slice(from - 1, to) };
}

/** `subagent_get` text for one finished result. */
export function formatGet(d: ResultDetails, opts: GetOptions = {}): string {
  const all = resultLines(d);
  const { from, to, lines } = selectLines(all, opts.lines);
  const width = String(to).length;
  let text = lines.map((l, i) => `${String(from + i).padStart(width)}  ${l}`).join("\n");
  const max = opts.maxChars ?? DEFAULT_MAX_CHARS;
  let note = "";
  if (text.length > max) {
    text = text.slice(0, max);
    note = `\n… cut at ${max} chars; use lines or maxChars to see more`;
  }
  const range = from === 1 && to === all.length ? `${all.length} lines` : `lines ${from}-${to} of ${all.length}`;
  return `──── ${resultHeader(d)} (${range}) ────\n${text}${note}`;
}

/** Case-insensitive unless the pattern has an uppercase letter (as tool_ref_grep). */
export function compilePattern(pattern: string): RegExp {
  return new RegExp(pattern, /[A-Z]/.test(pattern) ? "" : "i");
}

export interface GrepHit {
  resultId: string;
  header: string;
  matches: Array<{ line: number; text: string }>;
}

/** Matches of `re` in each result's text, newest first, with `context` lines around each match. */
export function grepResults(results: readonly ResultDetails[], re: RegExp, context = 0): { hits: GrepHit[]; omitted: number } {
  const hits: GrepHit[] = [];
  let total = 0;
  let omitted = 0;
  for (const d of [...results].reverse()) {
    const lines = resultLines(d);
    const matched = lines.flatMap((l, i) => (re.test(l) ? [i] : []));
    if (matched.length === 0) continue;
    const keep = new Set<number>();
    let shown = 0;
    for (const i of matched) {
      if (shown >= GREP_PER_AGENT || total >= GREP_TOTAL) {
        omitted++;
        continue;
      }
      shown++;
      total++;
      for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) keep.add(j);
    }
    if (keep.size === 0) continue;
    hits.push({
      resultId: d.resultId,
      header: resultHeader(d),
      matches: [...keep].sort((a, b) => a - b).map((i) => ({ line: i + 1, text: oneLine(lines[i]!, GREP_LINE_CHARS) })),
    });
  }
  return { hits, omitted };
}

export function formatGrep(r: { hits: GrepHit[]; omitted: number }): string {
  if (r.hits.length === 0) return "No matches.";
  const out = r.hits.flatMap((h) => [h.header, ...h.matches.map((m) => `  ${m.line}: ${m.text}`)]);
  if (r.omitted) out.push(`(${r.omitted} more matches left out; narrow the pattern or pass ids)`);
  return out.join("\n");
}

// --- Residents: ui ---
// Widget rows, footer counts and the /agent page of residents (design 2026-12-tidal-badger, plan ui).

/** Resident states with a process that get a widget row; hibernated ones share one summary row. */
const RESIDENT_ROW_STATES: ReadonlySet<ResidentState> = new Set(["spawning", "waking", "busy", "idle", "stopping"]);

/** Footer word of a resident state; killed and failed residents are not counted. */
function residentWord(state: ResidentState): string | undefined {
  if (state === "spawning" || state === "waking") return "starting";
  if (state === "hibernated") return "asleep";
  if (state === "killed" || state === "failed") return undefined;
  return state;
}

/** Order of resident words new to the footer: running first, sleeping last. */
const RESIDENT_WORDS = ["busy", "starting", "idle", "stopping", "asleep"];

/** Adds residents to the footer counts; words the tasks already have keep their place. */
function addResidentCounts(counts: Map<string, number>, residents: readonly ResidentView[]): void {
  const by = new Map<string, number>();
  for (const r of residents) {
    const word = residentWord(r.state);
    if (word) by.set(word, (by.get(word) ?? 0) + 1);
  }
  for (const word of RESIDENT_WORDS) {
    const n = by.get(word);
    if (n) counts.set(word, (counts.get(word) ?? 0) + n);
  }
}

/** A resident's name in rows: its label, else `(scenario)` so the two cannot be confused. */
export const residentRowName = (r: Pick<ResidentView, "label" | "scenario">): string => r.label ?? `(${r.scenario})`;

/** `5m`, `2m`: whole minutes for coarse countdowns, seconds below one minute. */
function roughDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : formatDuration(Math.round(s / 60) * 60_000).replace(/m00s$/, "m");
}

interface WidgetRow {
  mark: string;
  id: string;
  name: string;
  state: string;
  time: string;
  line: string;
  /** belowText of the agent's report, at the row's end. */
  below: string;
}

function taskRow(c: LiveView, now: number): WidgetRow {
  const mark = taskMark(c);
  return { mark, id: c.id, name: c.scenario, state: c.state, time: formatDuration(now - c.startedAt), line: c.line, below: belowText(c.report) };
}

/**
 * Row of a running resident: busy `●`, idle `○` with its hibernation countdown, starting or
 * stopping `◌`; the time is how long it has been in that state.
 */
function residentRow(r: ResidentView, now: number): WidgetRow {
  const since = now - r.stateSince;
  const below = belowText(r.report);
  if (r.state === "idle") {
    return { mark: "○", id: r.id, name: residentRowName(r), state: "idle", time: roughDuration(since), line: `idle · hibernates in ${roughDuration(RESIDENT_IDLE_MS - since)}`, below };
  }
  const mark = r.state === "busy" ? "●" : "◌";
  return { mark, id: r.id, name: residentRowName(r), state: r.state, time: formatDuration(since), line: r.line, below };
}

/** Rows aligned as v1's widgetLines: name padded to the widest, state to 8, time to 6; the below count last. */
function alignRows(rows: readonly WidgetRow[]): string[] {
  if (rows.length === 0) return [];
  const width = Math.max(...rows.map((r) => r.name.length));
  return rows.map((r) => `${r.mark} ${r.id} ${r.name.padEnd(width)}  ${r.state.padEnd(8)} ${r.time.padStart(6)}  ${r.line}${r.below ? `  ${r.below}` : ""}`);
}

/** `💤 12 hibernated residents`, or nothing when none sleeps. */
function hibernatedRow(residents: readonly ResidentView[]): string[] {
  const n = residents.filter((r) => r.state === "hibernated").length;
  return n ? [`💤 ${n} hibernated resident${n === 1 ? "" : "s"}`] : [];
}

/**
 * Widget rows of residents alone: one per running resident (spawning, waking, busy, idle,
 * stopping), then one summary row for the hibernated ones. Not capped; see combinedWidgetLines.
 */
export function residentWidgetLines(views: readonly ResidentView[], now: number): string[] {
  return [...alignRows(views.filter((r) => RESIDENT_ROW_STATES.has(r.state)).map((r) => residentRow(r, now))), ...hibernatedRow(views)];
}

/**
 * The whole widget: running tasks, then running residents, capped at WIDGET_ROWS with a
 * `+k more` row as v1, then the hibernated summary row. The summary sits outside the cap: up to
 * 30 sleeping agents must neither bury the running ones nor be cut themselves. With no
 * residents this is v1's widgetLines.
 */
export function combinedWidgetLines(tasks: readonly LiveView[], residents: readonly ResidentView[], now: number): string[] {
  const running = residents.filter((r) => RESIDENT_ROW_STATES.has(r.state));
  const rows = alignRows([...tasks.map((c) => taskRow(c, now)), ...running.map((r) => residentRow(r, now))]);
  const capped = rows.length <= WIDGET_ROWS ? rows : [...rows.slice(0, WIDGET_ROWS - 1), `+${rows.length - WIDGET_ROWS + 1} more (/agent)`];
  return [...capped, ...hibernatedRow(residents)];
}

/** `12:03`: local wall-clock time of a conversation entry. */
export function clockTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** A resident message kind as shown: `implicit` is a reply the agent did not send itself. */
export const kindLabel = (kind: MessageDetails["kind"]): string => (kind === "implicit" ? "reply (implicit)" : kind);

/** A resident's /agent page; `messages` maps a message ID (`a4.3`) to its heading's line index. */
export interface ResidentPage extends SectionedText {
  messages: Record<string, number>;
}

/** The state part of a resident page header: `idle 2m`, `hibernated`, `killed by user`. */
function residentStatePart(r: ResidentRecorded, live: ResidentView | undefined, now: number): string {
  if (r.end) return r.end.status === "killed" ? `killed by ${r.end.reason}` : "failed";
  if (!live) return "hibernated";
  if (live.state === "killed" || live.state === "failed" || live.state === "hibernated") return live.state;
  return `${live.state} ${roughDuration(now - live.stateSince)}`;
}

/** `a4 · auth-reviewer · code-writer · idle 2m · anthropic/claude-x high · $0.42 · +5 below` */
export function residentHeader(r: ResidentRecorded, live: ResidentView | undefined, now: number): string {
  const model = [live?.model ?? r.start.model, live?.thinking ?? r.start.thinking].filter(Boolean).join(" ");
  const cost = r.messages.findLast((m) => m.costUsd !== undefined)?.costUsd;
  return [
    `a${r.start.id}`,
    ...(r.start.label ? [r.start.label] : []),
    scenarioLabel(r.start.scenario),
    residentStatePart(r, live, now),
    ...(model ? [model] : []),
    ...(cost !== undefined ? [formatCost(cost)] : []),
    // An ended resident runs nothing below it, whatever it reported last.
    ...(!r.end && belowText(live?.report) ? [belowText(live?.report)] : []),
  ].join(" · ");
}

/**
 * The /agent page of a resident: the header, the conversation oldest first (leader sends
 * `→ leader #2 (steer) 12:01`, agent messages `← a4.3 reply 12:03` with their detail JSON), and
 * while it runs its last progress lines. Each entry's first line is a heading, so the panel
 * can style it and open scrolled to a message (`messages`).
 */
export function residentPage(r: ResidentRecorded, live: ResidentView | undefined, now: number): ResidentPage {
  const t: ResidentPage = { lines: [residentHeader(r, live, now)], headings: [], messages: {} };
  type Entry = { ts: number; send?: ResidentSendRecord; message?: MessageDetails };
  // Stable sort: on equal times a send stays before the message that answers it.
  const entries: Entry[] = [...r.sends.map((send) => ({ ts: send.ts, send })), ...r.messages.map((message) => ({ ts: message.ts, message }))];
  entries.sort((a, b) => a.ts - b.ts);
  for (const e of entries) {
    if (e.send) {
      addSection(t, `→ leader #${e.send.seq} (${e.send.deliver}) ${clockTime(e.ts)}`, e.send.text.split("\n"));
      continue;
    }
    const m = e.message!;
    addSection(t, `← ${m.messageId} ${kindLabel(m.kind)} ${clockTime(m.ts)}`, m.text.split("\n"));
    t.messages[m.messageId] = t.headings.at(-1)!;
    if (m.detail !== undefined) t.lines.push(`detail${m.detailKind ? ` (${m.detailKind})` : ""}:`, ...JSON.stringify(m.detail, null, 2).split("\n"));
  }
  if (entries.length === 0) t.lines.push("", "no messages yet");
  if (live && !r.end && RESIDENT_ROW_STATES.has(live.state)) {
    addSection(t, "progress:", live.progress.length === 0 ? [`  ${live.line}`] : live.progress.map((p) => `  ${p}`));
  }
  return t;
}

// --- Residents: leader tools ---

/** Who a resident message is from: its label, else its scenario label. */
export const residentName = (d: { label?: string; scenario?: string }): string => d.label ?? scenarioLabel(d.scenario);

/** First line of a reason: a crash reason carries the child's stderr tail after it. */
const firstLine = (s: string): string => s.split("\n")[0]!;

/**
 * What a resident message is, without the instructions of the in-context text: `reply`,
 * `reply (implicit)`, `question`, `interrupted (leader_exit)`, `failed: <text>`, `killed by user`.
 */
export function messageKindLabel(d: Pick<MessageDetails, "kind" | "text" | "reason">): string {
  switch (d.kind) {
    case "implicit":
      return "reply (implicit)";
    case "interrupted":
      return `interrupted (${firstLine(d.reason ?? "unknown")})`;
    case "failed":
      return `failed: ${d.text}`;
    case "killed":
      return `killed by ${d.reason ?? "user"}`;
    default:
      return d.kind;
  }
}

/**
 * The text the leader's model sees for a resident message (`subagent-message`): a header naming
 * the message and what to do about it, then the agent's text. Notices carry no body, except a
 * crash, whose stderr tail (the reason's later lines) follows so the model can judge a retry.
 */
export function residentMessageContent(d: MessageDetails): string {
  const head = `[subagent ${d.messageId}] ${residentName(d)} · `;
  switch (d.kind) {
    case "reply":
    case "implicit": {
      const lines = [head + messageKindLabel(d), d.text];
      if (d.detail !== undefined) lines.push(`(detail: ${TOOL.get} ${d.messageId})`);
      return lines.join("\n");
    }
    case "question":
      return [`${head}question · answer with ${TOOL.send} ${d.agentId}`, d.text].join("\n");
    case "interrupted": {
      const tail = (d.reason ?? "").split("\n").slice(1).join("\n");
      return [`${head}${messageKindLabel(d)} · send it a message to continue`, ...(tail ? [tail] : [])].join("\n");
    }
    case "failed":
      return `${head}${messageKindLabel(d)}; spawn a new resident`;
    case "killed":
      return head + messageKindLabel(d);
  }
}

/** `subagent_spawn` result for a resident. */
export function residentStartedText(id: string, label: string | undefined, scenario: string | undefined): string {
  return (
    `Started resident ${id} (${label ? `${label}, ` : ""}${scenarioLabel(scenario)}). It stays alive; its replies arrive as [subagent ${id}.N] messages. ` +
    `Message it with ${TOOL.send}; do not poll.`
  );
}

const DELIVERED: Record<Deliver, string> = {
  prompt: "prompt",
  steer: "steered into its current turn",
  followUp: "queued as follow-up",
};

/** `subagent_send` result: how the message reached the resident. */
export function sentText(id: string, outcome: { deliver: Deliver; woke: boolean }): string {
  return `Sent to ${id} (${DELIVERED[outcome.deliver]}${outcome.woke ? ", woke it from hibernation" : ""}).`;
}

/** `2m`, `3h`, `1m20s`: formatDuration without a zero last part, for list rows. */
export function shortDuration(ms: number): string {
  return formatDuration(ms).replace(/([mh])00[sm]$/, "$1");
}

/** One `subagent_list` row; `report`: the agent's last subtree report (its row ends with belowText). */
export type ListItem =
  | { kind: "resident"; id: string; label?: string; scenario: string; state: string; since: number; messages: number; costUsd?: number; report?: SubtreeReport }
  | { kind: "task"; id: string; scenario: string; state: string; since: number; report?: SubtreeReport };

/**
 * `subagent_list` text: one row per alive resident and running task (in the given order), then
 * the resident count against the cap, so the model can find its agents again after compaction.
 */
export function listText(items: readonly ListItem[], residents: number, cap: number, now: number): string {
  const rows = items.map((i) => {
    const below = belowPart(i.report, " · ");
    if (i.kind === "task") return `${i.id} task (${i.scenario}) · ${i.state} ${shortDuration(now - i.since)}${below}`;
    const cost = i.costUsd !== undefined ? ` · ${formatCost(i.costUsd)}` : "";
    const plural = i.messages === 1 ? "message" : "messages";
    return `${i.id} resident ${i.label ? `${i.label} ` : ""}(${i.scenario}) · ${i.state} ${shortDuration(now - i.since)} · ${i.messages} ${plural}${cost}${below}`;
  });
  return [...(rows.length ? rows : ["No residents or running tasks."]), `residents: ${residents}/${cap}`].join("\n");
}

/** Numbered lines with a header, cut at `maxChars` (as formatGet). */
function numbered(header: string, all: readonly string[], opts: GetOptions): string {
  const { from, to, lines } = selectLines(all, opts.lines);
  const width = String(to).length;
  let text = lines.map((l, i) => `${String(from + i).padStart(width)}  ${l}`).join("\n");
  const max = opts.maxChars ?? DEFAULT_MAX_CHARS;
  let note = "";
  if (text.length > max) {
    text = text.slice(0, max);
    note = `\n… cut at ${max} chars; use lines or maxChars to see more`;
  }
  const range = from === 1 && to === all.length ? `${all.length} lines` : `lines ${from}-${to} of ${all.length}`;
  return `──── ${header} (${range}) ────\n${text}${note}`;
}

/** A resident message as the lookup tools show it (`undelivered`: still in the leader's inbox). */
export interface ShownMessage {
  message: MessageDetails;
  undelivered?: boolean;
}

const NOT_DELIVERED = " (not delivered yet)";

/** Text and detail lines of a message (grep and lookups). */
export function messageLines(d: MessageDetails): string[] {
  const lines = d.text.split("\n");
  if (d.detail !== undefined) lines.push(`detail${d.detailKind ? ` (${d.detailKind})` : ""}:`, ...JSON.stringify(d.detail, null, 2).split("\n"));
  return lines;
}

/** `a4.3 · auth-reviewer · reply`: a message's grep header. */
export const messageHeader = (d: MessageDetails): string => `${d.messageId} · ${residentName(d)} · ${messageKindLabel(d)}`;

/** What `subagent_get a4` shows about the resident itself. */
export interface ResidentSummary {
  id: string;
  label?: string;
  scenario?: string;
  /** e.g. `idle 2m`, `hibernated`, `killed`. */
  state: string;
  model?: string;
  thinking?: string;
  costUsd?: number;
}

/**
 * `subagent_get a4`: a header (ID, label, scenario, state, model, thinking, cost), then the
 * conversation oldest first: leader sends (`→ #2 (steer) …`) and agent messages (`← a4.3 reply …`
 * with their detail), numbered, with `lines`/`maxChars` as for task results.
 */
export function formatResidentGet(
  r: ResidentSummary,
  sends: readonly ResidentSendRecord[],
  messages: readonly ShownMessage[],
  opts: GetOptions = {},
): string {
  const items: Array<{ ts: number; lines: string[] }> = [
    ...sends.map((s) => {
      const [first = "", ...rest] = s.text.split("\n");
      return { ts: s.ts, lines: [`→ #${s.seq} (${s.deliver}) ${first}`, ...rest] };
    }),
    ...messages.map(({ message: m, undelivered }) => {
      const [first = "", ...rest] = messageLines(m);
      return { ts: m.ts, lines: [`← ${m.messageId} ${messageKindLabel(m)}${undelivered ? NOT_DELIVERED : ""} ${first}`, ...rest] };
    }),
  ];
  // Stable: a send and the reply recorded in the same millisecond keep send-then-reply order.
  items.sort((a, b) => a.ts - b.ts);
  const all = items.flatMap((i) => i.lines);
  const header = [
    r.id,
    ...(r.label ? [r.label] : []),
    scenarioLabel(r.scenario),
    r.state,
    ...modelParts(r),
    ...(r.costUsd !== undefined ? [formatCost(r.costUsd)] : []),
  ].join(" · ");
  return numbered(header, all.length ? all : ["(no messages yet)"], opts);
}

/** `subagent_get a4.3`: that message only, with its full detail. */
export function formatMessageGet(shown: ShownMessage, opts: GetOptions = {}): string {
  const m = shown.message;
  const header = [messageHeader(m) + (shown.undelivered ? NOT_DELIVERED : ""), new Date(m.ts).toISOString(), ...(m.costUsd !== undefined ? [formatCost(m.costUsd)] : [])].join(" · ");
  return numbered(header, messageLines(m), opts);
}

/** One searchable text for subagent_grep: a task result or a resident message. */
export interface GrepDoc {
  /** Hit name: `a3` or `a4.3`. */
  id: string;
  /** Agent the per-agent cap counts against. */
  agent: string;
  header: string;
  lines: readonly string[];
}

/**
 * Matches of `re` in each doc, newest (last) first, with `context` lines around each match; at
 * most GREP_PER_AGENT matches per agent and GREP_TOTAL in all (as grepResults).
 */
export function grepDocs(docs: readonly GrepDoc[], re: RegExp, context = 0): { hits: GrepHit[]; omitted: number } {
  const hits: GrepHit[] = [];
  const perAgent = new Map<string, number>();
  let total = 0;
  let omitted = 0;
  for (const d of [...docs].reverse()) {
    const matched = d.lines.flatMap((l, i) => (re.test(l) ? [i] : []));
    if (matched.length === 0) continue;
    const keep = new Set<number>();
    for (const i of matched) {
      const shown = perAgent.get(d.agent) ?? 0;
      if (shown >= GREP_PER_AGENT || total >= GREP_TOTAL) {
        omitted++;
        continue;
      }
      perAgent.set(d.agent, shown + 1);
      total++;
      for (let j = Math.max(0, i - context); j <= Math.min(d.lines.length - 1, i + context); j++) keep.add(j);
    }
    if (keep.size === 0) continue;
    hits.push({
      resultId: d.id,
      header: d.header,
      matches: [...keep].sort((a, b) => a - b).map((i) => ({ line: i + 1, text: oneLine(d.lines[i]!, GREP_LINE_CHARS) })),
    });
  }
  return { hits, omitted };
}
