import { Type } from "typebox";
import systemPrompt from "../prompts/code-writer.md";
import { defineRole } from "../types.ts";

/** Implements a code change in the folder or worktree its leader names, tests it and commits. */
export const codeWriter = defineRole({
  name: "code-writer",
  description: "Implements a code change in the given folder or worktree, tests it and commits; reports files and commits.",
  detailKind: "code-writer/v2",
  systemPrompt,
  tools: ["codemode", "read", "bash", "edit", "write"],
  mcpServers: ["gopls"],
  externalSkills: { include: ["agent-browser"] },
  detailSchema: Type.Object(
    {
      filesChanged: Type.Array(Type.String({ minLength: 1 }), { description: "Paths of the files you created or changed" }),
      commits: Type.Array(Type.String({ pattern: "^[0-9a-f]{7,40}$" }), {
        description: "Shas of the commits you made, oldest first; [] if you made none",
      }),
      assumptions: Type.Array(Type.String({ minLength: 1 }), {
        description: "Behaviors or decisions that were not yours and that you settled by assumption; [] if none",
      }),
    },
    { additionalProperties: false },
  ),
});
