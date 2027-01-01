import systemPrompt from "../prompts/code-lead.md";
import { defineScenario } from "../types.ts";

/**
 * Code lead: implements a finalized design by leading code-writer tasks on a feature branch,
 * then reviews, tests and merges (or opens a pull request). No ask_user: it also runs unattended
 * (agent-core jobs) and reports obstacles instead.
 */
export const codeLead = defineScenario({
  name: "code-lead",
  systemPrompt,
  // edit and gopls: it fixes small things itself and reviews Go diffs.
  tools: ["codemode", "read", "bash", "edit", "write"],
  mcpServers: ["gopls"],
  roles: ["code-writer", "debugger"],
  // lead -> code-writer tasks, which never spawn: a flat tree is easier to review.
  depth: 1,
});
