import { Type } from "typebox";
import systemPrompt from "./prompts/the-sculptor.md";
import rules from "./rules/the-sculptor.md";
import { defineScenario } from "./types.ts";

const Option = Type.Object(
  {
    title: Type.String({ minLength: 1, maxLength: 120, description: "Short name of the option" }),
    summary: Type.String({ minLength: 1, description: "How it works, self-contained" }),
    pros: Type.Array(Type.String({ minLength: 1 })),
    cons: Type.Array(Type.String({ minLength: 1 })),
    risks: Type.Array(Type.String({ minLength: 1 })),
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

/** Designs and refines solutions with the user in any area; reads and inspects, never writes code. */
export const theSculptor = defineScenario({
  name: "the-sculptor",
  detailKind: "the-sculptor/v2",
  systemPrompt,
  // write is for design records only; no edit, the scenario does not change code.
  // ask_user: the user answers design questions in a dialog (opt-in extension tool).
  tools: ["codemode", "read", "bash", "write", "ask_user"],
  rules,
  // Work machines only: posts design comments to Synology WorkPlus issues (design-docs issue layout).
  externalSkills: { include: ["synotool"] },
  detailSchema: Type.Object(
    {
      problem: Type.String({ minLength: 1, description: "The problem as understood: goal and what done means" }),
      constraints: Type.Array(Type.String({ minLength: 1 }), { description: "Constraints the design must meet" }),
      options: Type.Array(Option, { description: "Options weighed; empty while the problem is still being framed" }),
      recommended: Type.Optional(Type.String({ minLength: 1, description: "Title of the recommended option, if any" })),
      decisions: Type.Array(Decision, { description: "What is settled" }),
      assumptions: Type.Array(Type.String({ minLength: 1 }), { description: "Assumptions made instead of asking, to confirm" }),
      openQuestions: Type.Array(Type.String({ minLength: 1 }), { description: "Questions still to answer" }),
      documentsWritten: Type.Array(Type.String({ minLength: 1 }), { description: "Paths or comment URLs of design records you wrote or updated" }),
      suggestedSkills: Type.Optional(
        Type.Array(Type.String({ minLength: 1 }), { description: "Skills (from your prompt) the user should start for the next step" }),
      ),
    },
    { additionalProperties: false },
  ),
});
