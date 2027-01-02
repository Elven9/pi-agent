import systemPrompt from "../prompts/sculptor-lead.md";
import rules from "../rules/sculptor-lead.md";
import { defineScenario } from "../types.ts";

/**
 * Design lead: designs with the user and owns goals across several projects; hands
 * implementation to code-lead through the user and GOAL.md (scenarios are top-level only).
 */
export const sculptorLead = defineScenario({
  name: "sculptor-lead",
  systemPrompt,
  rules,
  // write is for design records and goal files only; no edit, it does not change code. The
  // project state tools (opt-in, src/project-state) create goals and plans and change state.
  tools: ["codemode", "read", "bash", "write", "ask_user", "project_fix", "project_update", "goal_create", "plan_create", "project_repo_add", "project_sync"],
  // Residents per project (the-sculptor), one-off investigations (debugger).
  roles: ["the-sculptor", "debugger"],
  // lead -> residents -> their tasks.
  depth: 2,
});
