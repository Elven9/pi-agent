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
  assert.deepEqual(sculptorLead.tools, [
    "codemode",
    "read",
    "bash",
    "write",
    "ask_user",
    "project_fix",
    "project_update",
    "goal_create",
    "plan_create",
    "project_repo_add",
    "project_sync",
  ]);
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
});

test("sculptor-lead keeps one resident per repo of the project", () => {
  const p = sculptorLead.systemPrompt;
  assert.match(p, /one resident per repo you are working on \(label: the repo name, `cwd`: its path in the\s+project folder, `project`: the project folder\)/);
  assert.match(p, /A repo not yet in the project: ask the\s+user to run `\/project add <url>`/);
});

test("sculptor-lead creates goals and plans and changes state only through the state tools", () => {
  const p = sculptorLead.systemPrompt;
  assert.match(p, /Orient with `project_state`/);
  assert.match(p, /Start a goal with `goal_create` and each per-repo design with `plan_create`/);
  assert.match(p, /Change milestones, statuses, decisions and a goal's repo rows with `project_update`; put\s+several changes in one call \(`updates\[\]`, one commit\)\./);
  assert.match(p, /check drift\s+with `project_check` and repair the mechanical part with `project_fix`/);
  assert.match(p, /commit your hand-written text \(Decisions prose, design bodies\) yourself/);
  assert.match(p, /when a design is `ready` \(set when the user says so\), tell\s+the user to run `code-lead` on it/);
});

test("sculptor-lead leaves the project-folder layout and hand-edit rule to the global rules", () => {
  const p = sculptorLead.systemPrompt;
  assert.doesNotMatch(p, /Follow the `project-folder` skill/);
  assert.doesNotMatch(p, /goals\/<goal>\/design\.md|plans\/<repo>\/<codename>\/|<repo>@<commit>/);
  assert.doesNotMatch(p, /by hand/);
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

test("design-docs plans name the role that executes them in front matter", async () => {
  const skill = await readFile(join(SKILLS, "sculptor-lead/design-docs/SKILL.md"), "utf8");
  assert.match(skill, /Every plan starts with front matter holding `role` \(who executes it: `code-writer` unless\s+the plan names another role\) and its own `status`/);
  assert.match(skill, /^\s*role: code-writer$/m);
  const ref = await readDesignRepo();
  assert.match(ref, /Each plan names who executes it with `role: <role>` in its front matter/);
  const issue = await readFile(join(SKILLS, "sculptor-lead/design-docs/references/issue.md"), "utf8");
  assert.match(issue, /its\s+`role` and `status`/);
});

test("design-docs opens a design with front matter and changes status only through the state tools", async () => {
  const skill = await readFile(join(SKILLS, "sculptor-lead/design-docs/SKILL.md"), "utf8");
  assert.match(skill, /^---\ncodename: 2026-12-amber-falcon\nstatus: draft\nrepo: .+\ngoal: .+\nbased_on:\n  - <repo>@<commit sha>\n/m);
  assert.doesNotMatch(skill, /^- (Codename|Status|Target|Based on|Goal):/m);
  assert.match(skill, /start a design with `plan_create`/);
  assert.match(skill, /change every status with `project_update`; never edit `status` by\s+hand/);
  const ref = await readDesignRepo();
  assert.match(ref, /Start a design with `plan_create`/);
  assert.match(ref, /Statuses change only with `project_update`/);
  assert.match(ref, /The state tools \(`plan_create`, `project_update`, `project_fix`\) commit their own changes\./);
  assert.match(ref, /^plans\/<repo>\/survey\/\s+optional research notes/m);
});
