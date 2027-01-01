import { DynamicBorder, type MessageRenderer, type Theme } from "@earendil-works/pi-coding-agent";
import { Container, Text, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { formatDuration, isAbnormal, kindLabel, roleLabel, statusLabel } from "./format.ts";
import { formatCost } from "./cost.ts";
import { type AgentMessageKind, type MessageDetails, recordedRole, type ResultDetails } from "./protocol.ts";

type Styler = Pick<Theme, "fg" | "bold">;

/** Header row: `[subagent] a3 · review · ok · 2m14s · $0.06`, the label like codemode's (accent), the status coloured. */
export function headerLine(d: ResultDetails, th: Styler): string {
  const status = statusLabel(d);
  const color = isAbnormal(d) || d.envelope.body.status === "error" ? "error" : "success";
  return [
    th.fg("accent", th.bold("[subagent]")),
    th.bold(d.resultId),
    th.fg("muted", "·"),
    roleLabel(recordedRole(d)),
    th.fg("muted", "·"),
    th.fg(color, status),
    th.fg("muted", "·"),
    th.fg("dim", formatDuration(d.endedAt - d.startedAt)),
    ...(d.costUsd !== undefined ? [th.fg("muted", "·"), th.fg("dim", formatCost(d.costUsd))] : []),
    ...(d.restartOf ? [th.fg("muted", "·"), th.fg("dim", `↻ ${d.restartOf}`)] : []),
  ].join(" ");
}

/**
 * Lines of a result row: the header, the task (one line, at most TASK_CHARS, `...` when cut), then
 * on its own line where to see the result (`/agent a3`, or a click on the row). Rows do not expand;
 * the panel shows the whole result. The model's copy (`content`) is unchanged.
 */
export function resultRowLines(d: ResultDetails, th: Styler): string[] {
  return [headerLine(d, th), capText(d.task, TASK_CHARS), "", th.fg("dim", `/agent ${d.resultId} for details`)];
}

/** Characters of the task shown in a result row. */
export const TASK_CHARS = 120;

/** `text` on one line (whitespace collapsed), cut to `max` characters with `...` when longer. */
export function capText(text: string, max: number): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= max ? one : `${one.slice(0, max - 3).trimEnd()}...`;
}

/**
 * A row between two full-width rules in the theme's warning colour (amber) that opens the result's
 * panel on a left click (fullscreen mode routes mouse events).
 */
class ResultRow extends Container {
  private readonly onClick: () => void;

  constructor(text: string, paddingX: number, rule: (text: string) => string, onClick: () => void) {
    super();
    // An explicit colour function: the bundled extension must not rely on pi's global theme.
    this.addChild(new DynamicBorder(rule));
    this.addChild(new Text(text, paddingX, 0));
    this.addChild(new DynamicBorder(rule));
    this.onClick = onClick;
  }

  override handleMouse(event: TuiMouseEvent): ReturnType<Container["handleMouse"]> {
    if (event.type !== "click" || event.button !== "left") return undefined;
    this.onClick();
    return { handled: true, render: false, target: { component: this, originX: 0, originY: 0, width: event.width, height: event.height } };
  }
}

/** The user-start notice: one grey line (`[subagent] a5 started by user · ↻ a2 · code-writer`); the model gets the full text. */
export const userStartRenderer: MessageRenderer = (message, options, theme) => {
  const d = message.details as { agentId?: string; start?: { role?: string; scenario?: string; restartOf?: number } } | undefined;
  if (!d?.agentId || !d.start) return new Text(theme.fg("dim", String(message.content)), options.outputPad, 0);
  const restart = d.start.restartOf !== undefined ? ` · ↻ a${d.start.restartOf}` : "";
  return new Text(`${theme.fg("accent", theme.bold("[subagent]"))} ${theme.fg("dim", `${d.agentId} started by user${restart} · ${roleLabel(recordedRole(d.start))}`)}`, options.outputPad, 0);
};

/**
 * Theme colour of a message kind: answers green, a question amber (the leader owes a reply), a
 * notice that the agent stopped (interrupted, failed, killed) red.
 */
export function messageKindColor(kind: AgentMessageKind): "success" | "warning" | "error" {
  if (kind === "reply" || kind === "implicit") return "success";
  if (kind === "question") return "warning";
  return "error";
}

/** Header of a resident message row: `[subagent] a4.3 · auth-reviewer · reply` (the label, else the role). */
export function messageHeaderLine(d: MessageDetails, th: Styler): string {
  return [
    th.fg("accent", th.bold("[subagent]")),
    th.bold(d.messageId),
    th.fg("muted", "·"),
    d.label ?? roleLabel(recordedRole(d)),
    th.fg("muted", "·"),
    th.fg(messageKindColor(d.kind), kindLabel(d.kind)),
  ].join(" ");
}

/**
 * Lines of a resident message row, framed like a result row: the header, the text's first line
 * (at most TASK_CHARS), then where the whole conversation is. Rows do not expand.
 */
export function messageRowLines(d: MessageDetails, th: Styler): string[] {
  return [messageHeaderLine(d, th), firstLine(d.text, TASK_CHARS), "", th.fg("dim", `/agent ${d.agentId} for the conversation`)];
}

/** The first non-blank line of `text`, at most `max` characters; `...` when cut or when more lines follow. */
export function firstLine(text: string, max: number): string {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  const first = capText(lines[0] ?? "", max);
  if (lines.length <= 1 || first.endsWith("...")) return first;
  return first.length + 3 <= max ? `${first}...` : capText(`${first} ${lines[1]}`, max);
}

/** `pi.registerMessageRenderer` renderer for `subagent-message`; `open` shows the message (`a4.3`) in its agent's page. */
export function messageRenderer(open: (ref: string) => void): MessageRenderer {
  return (message, options, theme) => {
    const d = message.details as MessageDetails | undefined;
    if (!d?.messageId || !d.kind) return new Text(typeof message.content === "string" ? message.content : "[subagent]", options.outputPad, 0);
    const rule = (t: string) => theme.fg("warning", t);
    return new ResultRow(messageRowLines(d, theme).join("\n"), options.outputPad, rule, () => open(d.messageId));
  };
}

/** `pi.registerMessageRenderer` renderer for `subagent-result` messages; `open` shows a result's panel. */
export function resultRenderer(open: (resultId: string) => void): MessageRenderer {
  return (message, options, theme) => {
    const d = message.details as ResultDetails | undefined;
    if (!d?.envelope) return new Text(typeof message.content === "string" ? message.content : "[subagent]", options.outputPad, 0);
    const rule = (t: string) => theme.fg("warning", t);
    return new ResultRow(resultRowLines(d, theme).join("\n"), options.outputPad, rule, () => open(d.resultId));
  };
}
