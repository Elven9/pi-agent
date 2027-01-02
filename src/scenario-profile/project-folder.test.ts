import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { profileNames } from "../shared/profiles/index.ts";
import { resolveSkills } from "./skill-layout.ts";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const skillsDir = join(repo, "skills");
const skillDir = join(skillsDir, "project-folder");
const exampleGoals = join(repo, "examples/project/goals");
const exampleGoal = join(exampleGoals, "2027-01-leader-scenarios");

const readSkill = () => readFile(join(skillDir, "SKILL.md"), "utf8");

/** The YAML front matter of a SKILL.md as key → value (flat keys only, surrounding quotes removed). */
function frontMatter(text: string): Map<string, string> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, "SKILL.md has front matter");
  const fields = new Map<string, string>();
  for (const line of m[1]!.split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) fields.set(line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^"(.*)"$/, "$1"));
  }
  return fields;
}

test("project-folder is a shared skill loaded for every profile", async () => {
  const names = profileNames();
  for (const name of [...names, "no-such-profile"]) {
    const skills = await resolveSkills(skillsDir, name, names);
    assert.ok(skills.includes(skillDir), `project-folder missing for ${name}`);
  }
});

test("the goal-folder skill is gone", async () => {
  await assert.rejects(readFile(join(skillsDir, "goal-folder", "SKILL.md"), "utf8"));
});

test("project-folder is model-invoked with the planned name and description", async () => {
  const fields = frontMatter(await readSkill());
  assert.equal(fields.get("name"), "project-folder");
  assert.equal(
    fields.get("description"),
    "Layout and commit rules of a project folder: project.yaml, repos/, worktrees, goals/, plans/. Use when you create, read or update a goal, write results into one, or work on a repo of the project.",
  );
  assert.notEqual(fields.get("disable-model-invocation"), "true");
});

test("project-folder states the project folder layout with repos, ignore files, goals/ and plans/", async () => {
  const text = await readSkill();
  assert.match(text, /^\s*project\.yaml\s+repos: \(required list/m);
  assert.match(text, /worktrees\.dir/);
  assert.match(text, /^\s*\.gitignore\s+/m);
  assert.match(text, /^\s*\.ignore\s+one `!\/repos\/<name>\/` line per repo/m);
  assert.match(text, /^\s*goals\/\s+goals/m);
  assert.match(text, /^\s*plans\/\s+plans: how, for one repo: <repo>\/<codename>\/design\.md \+ plan\/<module>\.md/m);
  assert.match(text, /^\s*workflows\/\s+/m);
  assert.match(text, /^\s*repos\/<name>\/\s+git clones/m);
  assert.match(text, /create each folder on first use/);
});

test("project-folder sends a missing clone to /project sync and code commits to the repos", async () => {
  const text = await readSkill();
  assert.match(text, /`repos\[\]` entry of `project\.yaml`/);
  assert.match(text, /run `\/project sync`/);
  assert.ok(text.includes("`git clone <url> <path>`"));
  assert.match(text, /Never commit code in the project repo/);
  assert.match(text, /`worktree_add` \(`repo`: the repo name or `repos\/<name>`\)/);
  assert.match(text, /never hard-code worktree paths/);
});

test("project-folder sends a repo missing from project.yaml to /project add, run by the user", async () => {
  const text = await readSkill();
  assert.match(text, /A repo not in `project\.yaml`: the leader asks the user to run `\/project add <url>`/);
  assert.match(text, /don't edit `repos` by hand/);
});

test("project-folder states the goal layout", async () => {
  const text = await readSkill();
  for (const entry of ["README.md", "<YYYY-MM>-<slug>/", "GOAL.md", "results/", "<YYYY-MM-DD>-<who>-<slug>.md"]) {
    assert.ok(text.includes(entry), `goal layout lacks ${entry}`);
  }
});

test("project-folder keeps a goal's project-wide design in design.md of the goal folder", async () => {
  const text = await readSkill();
  assert.match(text, /^\s+design\.md\s+optional: the goal's project-wide design \(architecture across\n\s+repos, contracts between them, setup, rollout\); fixed name$/m);
  assert.match(text, /The project-wide design, when the goal needs one, is `design\.md` next to `GOAL\.md`/);
});

test("project-folder puts every plan folder under the repo it changes", async () => {
  const text = await readSkill();
  assert.match(text, /^\s+<repo>\/\s+a repos\[\]\.name of project\.yaml; always required$/m);
  assert.match(text, /^\s+<codename>\/\s+one change to that repo/m);
  assert.match(text, /^\s+plan\/<module>\.md\s+the detailed plan one role executes \(front matter: `role`, `status`, `summary`\)$/m);
  assert.match(text, /^\s+design\.md\s+repo-level design: .*Module plans \(generated\)$/m);
  assert.match(text, /one `plans\/<repo>\/<codename>\/` per\n\s*repo, each linked from the Design column/);
  assert.ok(text.includes("(`goal: <goal folder name>`)"));
  assert.ok(text.includes("(`../../plans/<repo>/<codename>/`)"));
  assert.doesNotMatch(text, /\.\.\/\.\.\/plans\/<codename>\/|\[<subfolder>\/\]/);
});

test("project-folder's GOAL.md template generates the Milestones section between markers", async () => {
  const text = await readSkill();
  assert.ok(
    text.includes(
      "## Milestones\n<!-- pi-agent:generated milestones -->\n- [ ] <milestone title> (repos: <names>)\n<!-- /pi-agent:generated -->\n",
    ),
  );
});

test("project-folder's GOAL.md template keeps status, milestones and repos in front matter and generates the Repos table", async () => {
  const text = await readSkill();
  const template = goalTemplate(text);
  assert.match(template, /^---\nstatus: active\nmilestones:\n[\s\S]*?\nrepos:\n[\s\S]*?\n---\n# <goal title>\n/);
  for (const key of ["id:", "title:", "status: planned", "repos: [<repos[].name>]", "name: <repos[].name>", "need:", "plan:"]) {
    assert.ok(template.includes(key), `front matter lacks ${key}`);
  }
  assert.doesNotMatch(template, /^- Status:/m);
  assert.ok(template.includes("## Repos\n<!-- pi-agent:generated repos -->\n| Repo | Need | Design | Status |\n"));
  assertSectionsInOrder(text);
});

test("project-folder makes front matter the only home of state, changed through the state tools", async () => {
  const text = await readSkill();
  assert.match(text, /State lives in YAML front matter, one home per fact/);
  for (const row of ["| `goals/<goal>/GOAL.md` | `status`, `milestones[]`, `repos[]` |", "| `plans/<repo>/<codename>/plan/<module>.md` | `role`, `status`, `summary?`"]) {
    assert.ok(text.includes(row), row);
  }
  assert.match(text, /`plans\/<repo>\/<codename>\/design\.md` \| `codename`, `status`, `repo`, `based_on\[\]`, `goal\?`, `branch\?`/);
  assert.match(text, /Never hand-edit a `status` \(or `blocked_from`\) or a generated block/);
  assert.ok(text.includes("`<!-- pi-agent:generated <name> -->`"));
  for (const tool of ["project_state", "project_check", "project_fix", "project_update", "goal_create", "plan_create", "project_repo_add", "project_sync"]) {
    assert.ok(text.includes(`\`${tool}\``), tool);
  }
  assert.match(text, /\*\*Create\*\*: `goal_create`/);
  assert.match(text, /\*\*Change state\*\* with `project_update`/);
  assert.match(text, /The tools commit their own changes/);
});

test("project-folder lets roles orient with project_state and project_check but never change state", async () => {
  const text = await readSkill();
  assert.match(text, /\*\*Roles\*\* \(subagents\) may call `project_state` and `project_check` to orient; they never change\s+project state/);
});

test("project-folder allows plans/<repo>/survey/ for research and no README inside a plan folder", async () => {
  const text = await readSkill();
  assert.match(text, /^\s+survey\/\s+optional: research notes for that repo/m);
  assert.match(text, /No README inside a plan folder/);
});

test("project-folder states the commit message of hand-written goal changes with the Agent: trailer", async () => {
  const text = await readSkill();
  assert.match(text, /goal\(<YYYY-MM>-<slug>\): <what changed>\n\n\s*Agent: <scenario> <session id>/);
});

test("project-folder goal commits stage only the goal's paths", async () => {
  const text = await readSkill();
  assert.ok(text.includes("git add goals/<goal>/ goals/README.md"));
  assert.match(text, /never other files of the project/);
  assert.match(text, /index\.lock/);
  assert.match(text, /up to 3 times/);
  assert.match(text, /Never push, rebase or rewrite history/);
});

test("project-folder's errors cover a repo missing from project.yaml and a missing clone", async () => {
  const text = await readSkill();
  assert.match(text, /^\| Repo not in `project\.yaml` \| the leader asks the user to run `\/project add <url>`/m);
  assert.match(text, /^\| Repo clone missing \| ask the user to run `\/project sync`/m);
});

/** The GOAL.md template: the skill's first markdown code block. */
function goalTemplate(text: string): string {
  const template = /```markdown\n([\s\S]*?)\n```/.exec(text);
  assert.ok(template, "the skill has a GOAL.md template block");
  return template[1]!;
}

/** Asserts the GOAL.md template's section headings appear once each, in order. */
function assertSectionsInOrder(text: string): void {
  const headings = [...goalTemplate(text).matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(headings, ["Goal", "Done when", "Milestones", "Repos", "Decisions", "Open questions"]);
}

test("the example GOAL.md follows the template", async () => {
  const text = await readFile(join(exampleGoal, "GOAL.md"), "utf8");
  assert.match(text, /^---\nstatus: (active|done|dropped)\nmilestones:\n[\s\S]*?\nrepos:\n[\s\S]*?\n---\n# \S/);
  assert.match(text, /^## Milestones\n<!-- pi-agent:generated milestones -->\n/m);
  assert.deepEqual(
    [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]),
    ["Goal", "Done when", "Milestones", "Repos", "Decisions", "Open questions"],
  );
  assert.ok(text.includes("<!-- pi-agent:generated repos -->\n| Repo | Need | Design | Status |\n|---|---|---|---|\n"));
});

test("the example goal is indexed and links a design under plans/<repo>/ by relative path", async () => {
  const index = await readFile(join(exampleGoals, "README.md"), "utf8");
  assert.ok(index.includes("| Goal | Title | Status | Milestones |"));
  assert.ok(index.includes("(2027-01-leader-scenarios/GOAL.md)"));
  const goal = await readFile(join(exampleGoal, "GOAL.md"), "utf8");
  const link = /\]\((\.\.\/\.\.\/plans\/pi-agent\/2027-01-north-kestrel\/design\.md)\)/.exec(goal);
  assert.ok(link, "GOAL.md links ../../plans/pi-agent/2027-01-north-kestrel/design.md");
  await readFile(resolve(exampleGoal, link[1]!), "utf8");
});

test("the example plan folder sits under its repo and names its goal in front matter", async () => {
  const dir = join(repo, "examples/project/plans/pi-agent/2027-01-north-kestrel");
  const design = await readFile(join(dir, "design.md"), "utf8");
  assert.match(design, /^---\ncodename: 2027-01-north-kestrel\nstatus: \w+\nrepo: pi-agent\n/);
  const goal = /^goal: (\S+)$/m.exec(design);
  assert.ok(goal, "design.md front matter has goal:");
  await readFile(join(exampleGoals, goal[1]!, "GOAL.md"), "utf8");
  for (const plan of ["registry", "leaders"]) {
    assert.match(await readFile(join(dir, "plan", `${plan}.md`), "utf8"), /^---\nrole: code-writer\nstatus: \w+\nsummary: .+\n---\n/);
  }
  await assert.rejects(readFile(join(repo, "examples/project/plans/2027-01-north-kestrel/design.md"), "utf8"));
});
