import { Type } from "typebox";
import systemPrompt from "../prompts/the-sculptor.md";
import rules from "../rules/the-sculptor.md";
import { defineRole } from "../types.ts";

const Option = Type.Object(
  {
    title: Type.String({ minLength: 1, maxLength: 120, description: "Short name of the option" }),
    summary: Type.String({ minLength: 1, description: "How it works, self-contained" }),
    pros: Type.Array(Type.String({ minLength: 1 }), { description: "What speaks for it, against the constraints" }),
    cons: Type.Array(Type.String({ minLength: 1 }), { description: "What speaks against it" }),
    risks: Type.Array(Type.String({ minLength: 1 }), { description: "What could go wrong if it is chosen" }),
    effort: Type.Optional(Type.String({ minLength: 1, description: "Rough effort, e.g. \"2 days\" or \"one component\"" })),
  },
  { additionalProperties: false },
);

const Decision = Type.Object(
  {
    decision: Type.String({ minLength: 1, description: "What was settled" }),
    reason: Type.String({ minLength: 1, description: "Why, in one line" }),
  },
  { additionalProperties: false },
);

/** Designs solutions in any area for its leader; reads and inspects, never writes code. */
export const theSculptor = defineRole({
  name: "the-sculptor",
  description: "Frames a design problem, weighs options against the facts and recommends one; writes design records only where told.",
  detailKind: "the-sculptor/v3",
  systemPrompt,
  // write is for design records only; no edit, the role does not change code. No ask_user and
  // no suggestedSkills: a role has no user to answer dialogs or start skills.
  tools: ["codemode", "read", "bash", "write"],
  // gopls to read Go code it designs against.
  mcpServers: ["gopls"],
  rules,
  detailSchema: Type.Object(
    {
      problem: Type.String({ minLength: 1, description: "The problem as understood: goal and what done means" }),
      constraints: Type.Array(Type.String({ minLength: 1 }), { description: "Constraints the design must meet" }),
      options: Type.Array(Option, { description: "Options weighed; empty while the problem is still being framed" }),
      recommended: Type.Optional(Type.String({ minLength: 1, description: "Title of the recommended option, if any" })),
      decisions: Type.Array(Decision, { description: "What is settled" }),
      assumptions: Type.Array(Type.String({ minLength: 1 }), { description: "Assumptions made instead of asking, for the leader to confirm" }),
      openQuestions: Type.Array(Type.String({ minLength: 1 }), { description: "Questions still to answer" }),
      documentsWritten: Type.Array(Type.String({ minLength: 1 }), {
        description: "Paths or comment URLs of every design record you wrote or updated; [] if none",
      }),
    },
    { additionalProperties: false },
  ),
});
