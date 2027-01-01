import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scenarioNames } from "../shared/scenarios/index.ts";
import { resolveSkills } from "./skill-layout.ts";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const skillsDir = join(repo, "skills");
const skillDir = join(skillsDir, "goal-folder");
const exampleGoals = join(repo, "examples/project/goals");
const exampleGoal = join(exampleGoals, "2027-01-leader-scenarios");

const readSkill = () => readFile(join(skillDir, "SKILL.md"), "utf8");

/** The YAML front matter of a SKILL.md as key → raw value (flat keys only). */
function frontMatter(text: string): Map<string, string> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, "SKILL.md has front matter");
  const fields = new Map<string, string>();
  for (const line of m[1]!.split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) fields.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  return fields;
}

test("goal-folder is a shared skill loaded for every scenario", async () => {
  const names = scenarioNames();
  for (const name of [...names, "no-such-scenario"]) {
    const skills = await resolveSkills(skillsDir, name, names);
    assert.ok(skills.includes(skillDir), `goal-folder missing for ${name}`);
  }
});

test("goal-folder is model-invoked with the planned name and description", async () => {
  const fields = frontMatter(await readSkill());
  assert.equal(fields.get("name"), "goal-folder");
  assert.equal(
    fields.get("description"),
    "Layout and commit rules of goals (goals/<YYYY-MM>-<slug>/ in a project folder). Use when you create, read or update a goal or write results into one.",
  );
  assert.notEqual(fields.get("disable-model-invocation"), "true");
});

test("goal-folder states the project folder layout with goals/ and plans/", async () => {
  const text = await readSkill();
  assert.match(text, /^\s*goals\/\s+goals/m);
  assert.match(text, /^\s*plans\/\s+design docs/m);
  assert.match(text, /create each on first use/);
});

test("goal-folder states the goal layout", async () => {
  const text = await readSkill();
  for (const entry of ["README.md", "<YYYY-MM>-<slug>/", "GOAL.md", "results/", "<YYYY-MM-DD>-<who>-<slug>.md"]) {
    assert.ok(text.includes(entry), `goal layout lacks ${entry}`);
  }
});

test("goal-folder states the GOAL.md template", async () => {
  const text = await readSkill();
  assert.ok(text.includes("- Status: active | done | dropped"));
  assert.ok(text.includes("| Project | What this goal needs there | Design | Status |"));
  assertSectionsInOrder(text);
});

test("goal-folder states the commit message with the Agent: trailer", async () => {
  const text = await readSkill();
  assert.match(text, /goal\(<YYYY-MM>-<slug>\): <what changed>\n\n\s*Agent: <scenario> <session id>/);
});

test("goal-folder commits stage only the goal's paths", async () => {
  const text = await readSkill();
  assert.ok(text.includes("git add goals/<goal>/ goals/README.md"));
  assert.match(text, /never other files of the project/);
  assert.match(text, /index\.lock/);
  assert.match(text, /up to 3 times/);
  assert.match(text, /Never push, rebase or rewrite history/);
});

/** Asserts the GOAL.md section headings appear once each, in template order. */
function assertSectionsInOrder(text: string): void {
  const headings = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  const sections = ["Goal", "Done when", "Projects", "Decisions", "Open questions"];
  const found = headings.filter((h) => sections.includes(h!));
  assert.deepEqual(found, sections);
}

test("the example GOAL.md follows the template", async () => {
  const text = await readFile(join(exampleGoal, "GOAL.md"), "utf8");
  const lines = text.split("\n");
  assert.match(lines[0]!, /^# \S/);
  assert.equal(lines[1], "");
  assert.match(lines[2]!, /^- Status: (active|done|dropped)$/);
  assert.deepEqual(
    [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]),
    ["Goal", "Done when", "Projects", "Decisions", "Open questions"],
  );
  assert.ok(text.includes("| Project | What this goal needs there | Design | Status |\n|---|---|---|---|\n"));
});

test("the example goal is indexed and links a design under plans/ by relative path", async () => {
  const index = await readFile(join(exampleGoals, "README.md"), "utf8");
  assert.ok(index.includes("| Goal | What | Status |"));
  assert.ok(index.includes("(2027-01-leader-scenarios/GOAL.md)"));
  const goal = await readFile(join(exampleGoal, "GOAL.md"), "utf8");
  const link = /\]\((\.\.\/\.\.\/plans\/[^)]+)\)/.exec(goal);
  assert.ok(link, "GOAL.md links ../../plans/…");
  await readFile(resolve(exampleGoal, link[1]!), "utf8");
});
