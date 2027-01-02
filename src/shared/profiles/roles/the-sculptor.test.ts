import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { detailErrors } from "../detail.ts";
import { getRole, roleNames } from "../index.ts";
import { theSculptor } from "./the-sculptor.ts";

/** Sections of a Markdown prompt by `## ` heading, each body trimmed. */
const sections = (md: string) =>
  new Map(md.split(/^(?=## )/m).slice(1).map((s) => {
    const [heading, ...body] = s.split("\n");
    return [heading.slice(3), body.join("\n").trim()] as const;
  }));

/** The 0.22.0 prompt (pinned from commit 0022e66, src/shared/scenarios/prompts/). */
const original = (name: string) => readFile(new URL(`./testdata/0.22.0/${name}.md`, import.meta.url), "utf8");

const DECISION_RULE =
  "As a task, make the most reasonable assumption, state it and list it in your result. As a resident, ask your leader with a `question` when the answer changes your work; otherwise assume and state it.";

const valid = {
  problem: "Cache invalidation across services",
  constraints: ["reads under 50 ms"],
  options: [{ title: "TTL cache", summary: "Expire entries after 60s.", pros: ["simple"], cons: ["stale reads"], risks: [], effort: "1 day" }],
  recommended: "TTL cache",
  decisions: [{ decision: "Accept 60s staleness", reason: "Prices change hourly" }],
  assumptions: [],
  openQuestions: [],
  documentsWritten: [],
};

test("the-sculptor is registered as a role without edit or ask_user", () => {
  assert.ok(roleNames().includes("the-sculptor"));
  assert.equal(getRole("the-sculptor"), theSculptor);
  assert.equal(theSculptor.detailKind, "the-sculptor/v3");
  assert.deepEqual(theSculptor.tools, ["codemode", "read", "bash", "write"]);
  assert.equal(theSculptor.externalSkills, undefined);
  assert.equal(theSculptor.roles, undefined);
  assert.equal(theSculptor.maxDepth, undefined);
  assert.match(theSculptor.rules ?? "", /^- Never write, edit or generate source code/);
  assert.equal(theSculptor.rules?.split("\n").length, 4);
  assert.match(theSculptor.rules ?? "", /committing design records/);
  assert.doesNotMatch(theSculptor.systemPrompt, /## Rules/);
});

test("the-sculptor validates detail", () => {
  assert.deepEqual(detailErrors(theSculptor, valid), []);
  // Framing only: no options yet.
  assert.deepEqual(detailErrors(theSculptor, { ...valid, options: [], recommended: undefined }), []);
  assert.notDeepEqual(detailErrors(theSculptor, { ...valid, decisions: [{ decision: "x" }] }), []);
  const { constraints: _, ...missing } = valid;
  assert.notDeepEqual(detailErrors(theSculptor, missing), []);
  assert.notDeepEqual(detailErrors(theSculptor, { ...valid, extra: 1 }), []);
});

test("the-sculptor detail with suggestedSkills is rejected", () => {
  assert.notDeepEqual(detailErrors(theSculptor, { ...valid, suggestedSkills: ["design-docs"] }), []);
});

test("the-sculptor prompt opens as a design subagent with the decision rule and never addresses a user", () => {
  const p = theSculptor.systemPrompt;
  assert.ok(p.startsWith("You are a design subagent. Your leader gives you a design problem; you frame it, ground it in\nfacts, weigh options and recommend one. You design; you do not implement. No human reads along."));
  assert.doesNotMatch(p, /ask_user/);
  assert.doesNotMatch(p, /the user/i);
  assert.doesNotMatch(p, /^## Skills/m);
  assert.ok(p.includes(DECISION_RULE));
  assert.doesNotMatch(p, /## How to ask|## As a subagent/);
  assert.match(p, /When your cwd is a worktree or clone of a project repo \(`repos\/<name>`\), read it but change\s+nothing there; write design records only where the task says, never in the project repo or\s+other repos unless the task names them\./);
});

test("the-sculptor prompt keeps 0.22.0 steps 1-4 and 6, with step 5 challenging the task's assumptions", async () => {
  const expected = sections(await original("the-sculptor"))
    .get("How you work")
    ?.replace(" Ask when something important is unclear instead of guessing.", "")
    .replace("numbers the\n   user gives", "numbers the\n   task gives")
    .replace(/5\. Refine with the user:[^]*?holds up\./, "5. Challenge assumptions (the task's and yours) and cut what is not needed.");
  assert.equal(sections(theSculptor.systemPrompt).get("How you work"), expected);
});

test("the-sculptor prompt writes design records only where the task says", () => {
  assert.equal(
    sections(theSculptor.systemPrompt).get("Recording the design"),
    "Write design records only where the task says; otherwise put the design in your result.",
  );
});

test("the-sculptor prompt ends with what its report holds, documentsWritten listing every file written", () => {
  const all = [...sections(theSculptor.systemPrompt)];
  const [heading, body] = all[all.length - 1];
  assert.equal(heading, "Report");
  for (const field of ["problem", "constraints", "options", "recommended", "decisions", "assumptions", "openQuestions", "documentsWritten"]) {
    assert.ok(body.includes(`\`${field}\``), field);
  }
  assert.match(body, /`documentsWritten`, which lists every file you wrote/);
});

const STATE_RULE =
  "When you have the `project_state` and `project_check` tools, you may call them to orient; never change project state (statuses, milestones, generated blocks, index files): your leader does.";

test("the-sculptor may orient with project_state and project_check but never changes project state", () => {
  assert.ok(theSculptor.systemPrompt.replace(/\s+/g, " ").includes(STATE_RULE));
});
