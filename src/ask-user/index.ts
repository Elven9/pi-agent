import type { ExtensionAPI, Theme, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { answerItems, ASK_USER, AskParamsSchema, AskState, type AskDetails, type AskParams, resultText, validateParams } from "./model.ts";
import { AskView } from "./view.ts";

const DESCRIPTION =
  "Ask the user one or more questions in a dialog. Each question has up to 3 options (mark the one you recommend); " +
  "the user picks with the arrow keys, can add a note to an option, or types their own answer. With multiSelect they may pick several. " +
  "Returns each question with its answer; the user may close the dialog without answering some or all.";

const GUIDELINES = [
  "Ask the user with ask_user instead of in prose when you need a decision or facts you cannot find by reading: put related questions in one call, each with your recommended option first, up to 3 real options and the trade-off in each description.",
  "Never add an \"other\" option to ask_user: the user can always type their own answer.",
];

/**
 * ask_user extension: a dialog for the model's questions (AskView), for the user to answer
 * with the arrow keys instead of typing.
 *
 * Opt-in per scenario: registered inactive, so only a scenario that lists `ask_user` in its
 * `tools` gets it (the scenario profile activates the scenario's tools). Exposure `model-only`:
 * declared to the model also with `codemode.mode: "only"`, and never called from a script,
 * which would hold a codemode worker (and its deadline) while the user thinks. The dialog needs
 * the terminal UI: without it (subagents run in RPC mode, print mode) the tool is withdrawn
 * (`hidden`) at session start, whatever the scenario says.
 */
export default function askUser(pi: ExtensionAPI): void {
  const tool: ToolDefinition<typeof AskParamsSchema, AskDetails> = {
    name: ASK_USER,
    label: "Ask user",
    description: DESCRIPTION,
    promptGuidelines: GUIDELINES,
    parameters: AskParamsSchema,
    exposure: "model-only",
    defaultActive: false,
    executionMode: "sequential",
    async execute(_id, params: AskParams, signal, _onUpdate, ctx) {
      const errors = validateParams(params);
      if (errors.length > 0) throw new Error(`Invalid questions:\n${errors.map((e) => `- ${e}`).join("\n")}`);
      let details: AskDetails;
      if (ctx.mode !== "tui") {
        details = { questions: params.questions, answers: params.questions.map(() => null), cancelled: true, error: "No terminal UI to ask the user in: make the most reasonable assumption, state it and go on." };
      } else if (signal?.aborted) {
        details = { questions: params.questions, answers: params.questions.map(() => null), cancelled: true };
      } else {
        details = await ctx.ui.custom<AskDetails>((tui, theme, _kb, done) => {
          const view = new AskView(tui, theme, new AskState(params.questions), done);
          signal?.addEventListener("abort", () => view.cancel(), { once: true });
          return view;
        });
      }
      return { content: [{ type: "text", text: resultText(details) }], details };
    },
    renderCall: (args, theme) => new Text(callLine(args, theme), 0, 0),
    renderResult: (result, _options, theme) => {
      const d = result.details as AskDetails | undefined;
      if (!d?.questions) {
        const first = result.content[0];
        return new Text(first?.type === "text" ? first.text : "", 0, 0);
      }
      return new Text(transcriptLines(d, theme).join("\n"), 0, 0);
    },
  };
  pi.registerTool(tool);

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") pi.registerTool({ ...tool, exposure: "hidden" });
  });
}

function callLine(args: Partial<AskParams>, theme: Theme): string {
  const qs = Array.isArray(args.questions) ? args.questions : [];
  const headers = qs.map((q) => q?.header).filter(Boolean);
  let text = theme.fg("toolTitle", theme.bold("ask_user "));
  text += theme.fg("muted", `${qs.length} question${qs.length === 1 ? "" : "s"}`);
  if (headers.length) text += theme.fg("dim", ` (${headers.join(", ")})`);
  return text;
}

/** The answers as the transcript shows them: one line per question, notes below. */
export function transcriptLines(d: AskDetails, theme: Theme): string[] {
  if (d.error) return [theme.fg("warning", d.error)];
  const lines: string[] = [];
  if (d.cancelled) lines.push(theme.fg("warning", "Closed without submitting"));
  d.questions.forEach((q, i) => {
    const a = d.answers[i] ?? null;
    const items = answerItems(q, a);
    const mark = a ? theme.fg("success", "✓ ") : theme.fg("warning", "– ");
    lines.push(`${mark}${theme.fg("accent", q.header)}: ${theme.fg(a ? "text" : "muted", items.map((it) => it.text + (it.recommended ? " ★" : "")).join("; "))}`);
    for (const it of items) if (it.note) lines.push(theme.fg("muted", `    ✎ ${it.text}: ${it.note}`));
  });
  return lines;
}
