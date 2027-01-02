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
  // edit and gopls: it fixes small things itself and reviews Go diffs. The project state tools
  // (opt-in, src/project-state) mark its design's progress and repair mechanical drift.
  tools: ["codemode", "read", "bash", "edit", "write", "project_fix", "project_update", "project_sync"],
  mcpServers: ["gopls"],
  externalSkills: { include: ["agent-browser"] },
  roles: ["code-writer", "debugger"],
  // lead -> code-writer tasks, which never spawn: a flat tree is easier to review.
  depth: 1,
});
