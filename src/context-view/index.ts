import { getCurrentSystemMessage, getSystemMessageText } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  PROJECT_CHANNEL,
  ROLE_CHANNEL,
  SCENARIO_CHANNEL,
  type ProjectAnnounced,
  type RoleSelected,
  type ScenarioSelected,
} from "../shared/protocol.ts";
import { isBuiltinTool } from "../scenario-profile/profile.ts";
import { formatContextView, type ContextView, type PromptSection } from "./format.ts";
import { ContextViewer, VIEWER_OVERLAY } from "./viewer.ts";

/** Session entries as far as this extension reads them. */
type BranchEntry = { type: string; message?: { role: string } };

/**
 * The system prompt the model has on the current branch, replayed from the session: pi
 * records the prompt as a system message when a run starts (sections, later patched by name).
 * `text` is the prompt as sent; `sections` are its non-empty parts in order (leading
 * `content` first, then pi's named sections), which joined by "\n\n" are `text`. Undefined
 * before the first prompt (nothing recorded yet).
 */
export function sessionSystemPrompt(branch: readonly BranchEntry[]): { text: string; sections: PromptSection[] } | undefined {
  const messages = branch.flatMap((e) => (e.type === "message" && e.message ? [e.message] : []));
  if (!messages.some((m) => m.role === "system")) return undefined;
  const current = getCurrentSystemMessage(messages);
  if (!current) return undefined;
  const content = typeof current.content === "string" ? current.content : current.content.map((c) => c.text).join("\n\n");
  const sections = [
    ...(content ? [{ name: "content", text: content }] : []),
    ...Object.entries(current.sections ?? {}).flatMap(([name, text]) => (text ? [{ name, text }] : [])),
  ];
  return { text: getSystemMessageText(current), sections };
}

/**
 * Context view extension: `/context` shows what the session runs with: scenario, project,
 * active tools and the full system prompt (split at block B when a project adds one). Works in
 * every session; without `--scenario` and `--project` it shows pi's default setup.
 *
 * In the interactive UI the command opens a scrollable panel (like /ref) with the prompt split
 * into its sections and syntax highlighted; other modes get the same as a plain notification.
 *
 * The scenario and project extensions announce themselves on SCENARIO_CHANNEL (a subagent's
 * role: ROLE_CHANNEL, shown as `role x`) and PROJECT_CHANNEL (pi's getFlag only reads an extension's own flags).
 *
 * The prompt comes from the session, where pi records what it sends (see sessionSystemPrompt),
 * so it is the model's prompt after any run and in resumed sessions. `ctx.getSystemPrompt()` is
 * not: extension changes (before_agent_start) only apply for the length of a run, after which
 * it returns pi's base prompt (default preamble, all loaded skills). Before the first prompt
 * nothing is recorded and pi exposes no way to build the effective prompt without a run, so the
 * command shows the base prompt and says so.
 */
export default function contextView(pi: ExtensionAPI) {
  let scenario: string | undefined;
  let role: string | undefined;
  let project: ProjectAnnounced = { block: "" };

  // Not reset at session_start: these extensions may announce before our session_start runs.
  pi.events.on(SCENARIO_CHANNEL, (data) => void (scenario = (data as ScenarioSelected).name));
  pi.events.on(ROLE_CHANNEL, (data) => void (role = (data as RoleSelected).name));
  pi.events.on(PROJECT_CHANNEL, (data) => void (project = data as ProjectAnnounced));

  pi.registerCommand("context", {
    description: "Show the context setup: scenario, project, tools and the full system prompt",
    handler: async (_args, ctx) => {
      const all = new Map(pi.getAllTools().map((t) => [t.name, t]));
      const sent = sessionSystemPrompt(ctx.sessionManager.getBranch() as readonly BranchEntry[]);
      const view: ContextView = {
        scenario,
        ...(role !== undefined && { role }),
        project: project.project,
        tools: pi.getActiveTools().map((name) => {
          const tool = all.get(name);
          return { name, builtin: tool ? isBuiltinTool(tool) : false };
        }),
        systemPrompt: sent?.text ?? ctx.getSystemPrompt(),
        built: sent !== undefined,
        blockB: project.block,
        sections: sent?.sections,
        blockBSections: project.sections,
      };
      // Only the interactive UI can float a panel; other modes keep the notification.
      if (ctx.mode !== "tui") {
        ctx.ui.notify(formatContextView(view), "info");
        return;
      }
      await ctx.ui.custom<void>((tui, theme, _keybindings, done) => new ContextViewer(tui, theme, view, () => done()), {
        overlay: true,
        overlayOptions: VIEWER_OVERLAY,
      });
    },
  });
}
