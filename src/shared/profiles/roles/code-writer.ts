import { Type } from "typebox";
import systemPrompt from "../prompts/code-writer.md";
import { defineRole } from "../types.ts";

/** Implements a requested code change in the workdir. */
export const codeWriter = defineRole({
  name: "code-writer",
  description: "Implements a code change in the given folder or worktree, tests it and commits; reports files and commits.",
  detailKind: "code-writer/v1",
  systemPrompt,
  tools: ["codemode", "read", "bash", "edit", "write"],
  mcpServers: ["gopls"],
  detailSchema: Type.Object(
    {
      filesChanged: Type.Array(Type.String({ minLength: 1 }), { description: "Paths of the files you created or changed" }),
    },
    { additionalProperties: false },
  ),
});
