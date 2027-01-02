import { test } from "node:test";
import assert from "node:assert/strict";
import { allProblems, loadProjectState } from "./load.ts";
import { formatProblem, parseBasedOn } from "./schemas.ts";
import { md, repo, tmpProject } from "./test-helpers.ts";

const DESIGN = md(
  "codename: 2027-01-a\nstatus: ready\nrepo: core\nbased_on:\n  - core@abcdef1\ngoal: 2027-01-g",
  "# core: the A plan\n\nBody.\n",
);
const GOAL = md(
  "status: active\nmilestones:\n  - { id: m1, title: One, status: done, repos: [core] }\nrepos:\n  - { name: core, need: stuff, plan: 2027-01-a }",
  "# The goal\n",
);

test("loadProjectState reads goals, goal designs, plan designs and modules with path, data and title", async () => {
  const dir = await tmpProject({
    "goals/2027-01-g/GOAL.md": GOAL,
    "goals/2027-01-g/design.md": md("status: ready\nbased_on: [core@abcdef1]", "# Goal design\n"),
    "plans/core/2027-01-a/design.md": DESIGN,
    "plans/core/2027-01-a/plan/b.md": md("role: code-writer\nstatus: draft", "# Plan: b\n"),
    "plans/core/2027-01-a/plan/a.md": md("role: code-writer\nstatus: implemented", "# Plan: a\n"),
    "plans/core/README.md": "# core\n",
  });
  const state = await loadProjectState(dir, [repo(dir, "core")]);
  assert.deepEqual(allProblems(state), []);
  assert.equal(state.goals.length, 1);
  const goal = state.goals[0]!;
  assert.equal(goal.slug, "2027-01-g");
  assert.equal(goal.path, "goals/2027-01-g/GOAL.md");
  assert.equal(goal.title, "The goal");
  assert.equal(goal.data!.milestones[0]!.id, "m1");
  assert.equal(goal.design!.data!.status, "ready");
  const plan = state.plans[0]!;
  assert.deepEqual([plan.repo, plan.codename, plan.path, plan.title], ["core", "2027-01-a", "plans/core/2027-01-a/design.md", "core: the A plan"]);
  assert.equal(plan.data!.goal, "2027-01-g");
  assert.deepEqual(plan.modules.map((m) => [m.name, m.path, m.data!.status]), [
    ["a", "plans/core/2027-01-a/plan/a.md", "implemented"],
    ["b", "plans/core/2027-01-a/plan/b.md", "draft"],
  ]);
  assert.deepEqual(state.planFolders, ["core"]);
});

test("missing or invalid front matter becomes a problem naming the file and the key, never an exception", async () => {
  const dir = await tmpProject({
    "goals/2027-01-g/GOAL.md": "# No front matter\n\n- Status: active\n",
    "goals/2027-01-h/GOAL.md": md("status: active\nmilestones:\n  - { id: m1, title: A, status: planned, repos: [] }\n  - { id: m1, title: B, status: later, repos: [] }\nrepos: []", "# H\n"),
    "plans/core/2027-01-a/design.md": md("codename: 2027-01-a\nstatus: finished\nrepo: core\nbased_on: []\ncolour: red", "# A\n"),
    "plans/core/2027-01-a/plan/m.md": md("status: draft", "# m\n"),
    "plans/core/2027-01-a/plan/bad.md": "---\nstatus: [oops\n---\n# bad\n",
  });
  const state = await loadProjectState(dir, []);
  const problems = allProblems(state).map(formatProblem);
  assert.deepEqual(problems.sort(), [
    "goals/2027-01-g/GOAL.md: has no front matter",
    'goals/2027-01-h/GOAL.md: milestones/1/status: must be one of planned, active, done, dropped, got "later"',
    "plans/core/2027-01-a/design.md: based_on: must not have fewer than 1 items",
    "plans/core/2027-01-a/design.md: colour: is not a known key",
    'plans/core/2027-01-a/design.md: status: must be one of draft, ready, implementing, implemented, blocked, dropped, got "finished"',
    "plans/core/2027-01-a/plan/m.md: role: is missing",
    "plans/core/2027-01-a/plan/bad.md: invalid front matter: Flow sequence in block collection must be sufficiently indented and end with a ] at line 2, column 1:",
  ].sort());
  assert.equal(state.plans[0]!.data, undefined);
  assert.equal(state.goals[0]!.data, undefined);
});

test("duplicate milestone ids are a problem", async () => {
  const dir = await tmpProject({
    "goals/2027-01-h/GOAL.md": md("status: active\nmilestones:\n  - { id: m1, title: A, status: planned, repos: [] }\n  - { id: m1, title: B, status: planned, repos: [] }\nrepos: []", "# H\n"),
  });
  assert.deepEqual(allProblems(await loadProjectState(dir, [])).map(formatProblem), ['goals/2027-01-h/GOAL.md: milestones/1/id: "m1" is already used by milestones/0']);
});

test("survey folders are skipped; a codename-looking folder without design.md is a problem, other folders are not", async () => {
  const dir = await tmpProject({
    "plans/core/survey/notes.md": "notes\n",
    "plans/core/2027-01-empty/plan/x.md": "x\n",
    "plans/core/assets/pic.md": "x\n",
    "goals/2027-01-nogoal/notes.md": "x\n",
  });
  const state = await loadProjectState(dir, []);
  assert.deepEqual(state.plans, []);
  assert.deepEqual(allProblems(state).map(formatProblem), ["goals/2027-01-nogoal/: has no GOAL.md", "plans/core/2027-01-empty/: has no design.md"]);
});

test("a project folder without goals/ or plans/ loads as empty", async () => {
  const state = await loadProjectState(await tmpProject(), []);
  assert.deepEqual([state.goals, state.plans, state.problems], [[], [], []]);
});

test("based_on entries: <repo>@<sha>[ note], design <codename>@<sha>[ note], else free text", () => {
  assert.deepEqual(parseBasedOn("pi-agent@a307307 (release 0.23.0)"), { kind: "repo", repo: "pi-agent", sha: "a307307", note: "(release 0.23.0)" });
  assert.deepEqual(parseBasedOn("design 2026-12-slate-wren@b283075"), { kind: "design", codename: "2026-12-slate-wren", sha: "b283075" });
  assert.deepEqual(parseBasedOn("Reader survey notes in [../survey/](../survey/)"), { kind: "text", text: "Reader survey notes in [../survey/](../survey/)" });
  assert.deepEqual(parseBasedOn("rustfs source @5350a1586"), { kind: "text", text: "rustfs source @5350a1586" });
});
