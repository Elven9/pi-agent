import { Type } from "typebox";
import systemPrompt from "../prompts/debugger.md";
import { defineRole } from "../types.ts";

/**
 * Forensic investigation of bugs and systems: gathers evidence (logs, system state, code, history)
 * and, when asked why something goes wrong, proposes the potential root cause. Never changes anything.
 */
export const debuggerRole = defineRole({
  name: "debugger",
  description: "Gathers evidence on a bug or system from logs, state, code and history; proposes a root cause if asked; changes nothing.",
  detailKind: "debugger/v3",
  systemPrompt,
  // No edit or write: the role does not change code. bash is for inspecting (logs, tests, git).
  tools: ["codemode", "read", "bash"],
  // It inspects worktrees (list, enter, exit) but never creates or removes them.
  disabledTools: ["worktree_add", "worktree_remove"],
  // gopls to navigate Go code while gathering evidence.
  mcpServers: ["gopls"],
  externalSkills: { include: ["agent-browser", "rex"] },
  // Long read-only scans run in background debugger tasks, when its depth allows spawning.
  roles: ["debugger"],
  detailSchema: Type.Object(
    {
      findings: Type.Array(Type.String({ minLength: 1 }), {
        minItems: 1,
        description: "Facts you gathered, each with its source: code locations, logs, command output",
      }),
      rootCause: Type.Optional(
        Type.String({ minLength: 1, description: "The potential root cause, only when the task asked why something goes wrong" }),
      ),
      followUps: Type.Array(Type.String({ minLength: 1 }), {
        description: "Odd findings off the current question, for the leader to route; [] if none",
      }),
    },
    { additionalProperties: false },
  ),
});
