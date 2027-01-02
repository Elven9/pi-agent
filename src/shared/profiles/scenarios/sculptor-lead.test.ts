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

test("sculptor-lead keeps one resident per repo of the project and designs in its plans/", () => {
  const p = sculptorLead.systemPrompt;
  assert.match(p, /one resident per repo you are working on \(label: the repo name, `cwd`: its path in the\s+project folder, `project`: the project folder\)/);
  assert.match(p, /propose\s+its `repos` entry \(name, url\) and ask the user to add it and run `\/project sync`/);
  assert.match(p, /Designs go in the project's `plans\/`/);
  assert.match(p, /`<repo>@<commit>`/);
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

test("design-docs' design-repo layout keeps designs only in plans/ of the project folder", async () => {
  const ref = await readFile(join(SKILLS, "sculptor-lead/design-docs/references/design-repo.md"), "utf8");
  assert.match(ref, /^plans\/\[<subfolder>\/\]<codename>\/$/m);
  assert.ok(ref.includes("`fd -g design.md plans`"));
  assert.ok(ref.includes("`git add plans/[<subfolder>/]<codename>/`"));
  assert.doesNotMatch(ref, /^\[<subfolder>\/\]<codename>\/$/m);
  assert.doesNotMatch(ref, /repo root|`git add <codename>\/`/);
});
