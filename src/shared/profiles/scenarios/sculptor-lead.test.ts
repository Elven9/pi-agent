import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveSkills } from "../../../scenario-profile/skill-layout.ts";
import { getScenario, profileNames, roleNames, scenarioNames } from "../index.ts";
import { sculptorLead } from "./sculptor-lead.ts";

test("sculptor-lead is registered with ask_user, depth 2 and roles the-sculptor, debugger", () => {
  assert.ok(scenarioNames().includes("sculptor-lead"));
  assert.equal(getScenario("sculptor-lead"), sculptorLead);
  assert.deepEqual(sculptorLead.tools, ["codemode", "read", "bash", "write", "ask_user"]);
  assert.deepEqual(sculptorLead.roles, ["the-sculptor", "debugger"]);
  assert.equal(sculptorLead.depth, 2);
  assert.equal(sculptorLead.mcpServers, undefined);
});

test("sculptor-lead's prompt has its seven sections in order", () => {
  const p = sculptorLead.systemPrompt;
  assert.match(p, /^You are a design lead\..*Implementation goes to `code-lead`\./s);
  const headings = [...p.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(headings, ["How you work", "How to ask", "Delegating", "Goals", "Recording the design", "Skills"]);
  assert.ok(p.indexOf("You are a design lead") < p.indexOf("## How you work"));
  assert.match(p, /Follow the `project-folder` skill/);
});

test("sculptor-lead keeps one resident per repo of the project and designs in its plans/<repo>/", () => {
  const p = sculptorLead.systemPrompt;
  assert.match(p, /one resident per repo you are working on \(label: the repo name, `cwd`: its path in the\s+project folder, `project`: the project folder\)/);
  assert.match(p, /A repo not yet in the project: ask the\s+user to run `\/project add <url>`/);
  assert.match(p, /per-repo designs and their plans go in\s+the project's `plans\/<repo>\/<codename>\/`, one folder per repo/);
  assert.match(p, /`<repo>@<commit>`/);
});

test("sculptor-lead keeps a goal's project-wide design and milestones in the goal folder", () => {
  const p = sculptorLead.systemPrompt;
  assert.match(p, /A goal's project-wide design goes in\s+`goals\/<goal>\/design\.md` and its milestones in `GOAL\.md`/);
});

test("sculptor-lead's prompt has no subagent section", () => {
  assert.doesNotMatch(sculptorLead.systemPrompt, /As a subagent/);
});

test("sculptor-lead's rules are the-sculptor's four, allowing design records and goal files", () => {
  const rules = sculptorLead.rules ?? "";
  assert.equal(rules.split("\n").length, 4);
  assert.match(rules, /^- Never write, edit or generate source code/);
  assert.match(rules, /Exceptions: design records and goal files, committed in the repo that holds them, and issue comments that hold a design\./);
});

const SKILLS = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../skills");

test("sculptor-lead's skills are manual-only and listed in its prompt", async () => {
  const dir = join(SKILLS, "sculptor-lead");
  const skills = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  assert.ok(skills.includes("design-docs"));
  for (const name of skills) {
    const skill = await readFile(join(dir, name, "SKILL.md"), "utf8");
    assert.match(skill, /^disable-model-invocation: true$/m, `${name} must be manual-only`);
    assert.ok(sculptorLead.systemPrompt.includes(`- \`${name}\`:`), `${name} must be listed in the prompt`);
  }
});

test("sculptor-lead's skills include design-docs and the shared project-folder", async () => {
  const dirs = await resolveSkills(SKILLS, "sculptor-lead", profileNames(), undefined, { roles: roleNames() });
  assert.ok(dirs.includes(join(SKILLS, "sculptor-lead", "design-docs")));
  assert.ok(dirs.includes(join(SKILLS, "project-folder")));
});

const readDesignRepo = () => readFile(join(SKILLS, "sculptor-lead/design-docs/references/design-repo.md"), "utf8");

test("design-docs' design-repo layout keeps designs only in plans/<repo>/ of the project folder", async () => {
  const ref = await readDesignRepo();
  assert.match(ref, /^plans\/<repo>\/<codename>\/$/m);
  assert.ok(ref.includes("`fd -g design.md plans`"));
  assert.ok(ref.includes("`git add plans/<repo>/<codename>/`"));
  assert.doesNotMatch(ref, /<subfolder>/);
  assert.doesNotMatch(ref, /^<codename>\/$/m);
  assert.doesNotMatch(ref, /repo root|`git add <codename>\/`/);
});

test("design-docs' design-repo layout always requires the <repo> folder, named after a repos[] entry", async () => {
  const ref = await readDesignRepo();
  assert.match(ref, /`<repo>` is a `repos\[\]\.name`\s+of `project\.yaml`\)\. The `<repo>` folder is always required: no designs directly in `plans\/`,\s+no other grouping\./);
});

test("design-docs puts a goal's project-wide design in goals/<goal>/design.md, not plans/", async () => {
  const ref = await readDesignRepo();
  assert.match(ref, /^## Project-wide design$/m);
  assert.match(ref, /A goal that touches several repos gets its design in the goal folder, not in `plans\/`/);
  assert.match(ref, /^\s+design\.md\s+fixed name: architecture across repos/m);
  assert.ok(ref.includes("(Design column, `../../plans/<repo>/<codename>/`)"));
  const skill = await readFile(join(SKILLS, "sculptor-lead/design-docs/SKILL.md"), "utf8");
  assert.ok(skill.includes("project-wide design in `goals/<goal>/design.md`"));
});

test("design-docs plans name the role that executes them with a Role: header", async () => {
  const skill = await readFile(join(SKILLS, "sculptor-lead/design-docs/SKILL.md"), "utf8");
  assert.match(skill, /Every plan starts with the same codename, its own status, `Role: <role>` \(who executes it:\s+`code-writer` unless the plan names another role\)/);
  assert.match(skill, /^- Goal: <link to the goal it belongs to; omit when none>$/m);
  const ref = await readDesignRepo();
  assert.match(ref, /Each plan names who executes it with `Role: <role>` in its header/);
  const issue = await readFile(join(SKILLS, "sculptor-lead/design-docs/references/issue.md"), "utf8");
  assert.match(issue, /its\s+`Role:`/);
});
