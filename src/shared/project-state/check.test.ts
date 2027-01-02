import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { checkProject, fixProject, gatherFacts, markdownLinks, type Finding } from "./check.ts";
import { writeIndexes } from "./generated.ts";
import { loadProjectState } from "./load.ts";
import { commit, git, initRepo, md, read, repo, tmpProject, writeFiles } from "./test-helpers.ts";

/** A project without findings: repo core (a real clone, branch main), goal 2027-01-g, plan core/2027-01-a with module m. */
async function cleanProject() {
  const dir = await tmpProject();
  const core = join(dir, "repos", "core");
  const first = await initRepo(core);
  await writeFiles(dir, {
    "goals/2027-01-g/GOAL.md": md(
      "status: active\nmilestones:\n  - { id: m1, title: One, status: active, repos: [core] }\nrepos:\n  - { name: core, need: stuff, plan: 2027-01-a }",
      "# Goal\n\n## Milestones\n\n## Repos\n",
    ),
    "plans/core/2027-01-a/design.md": md(
      `codename: 2027-01-a\nstatus: ready\nrepo: core\nbased_on:\n  - core@${first} (first commit)\ngoal: 2027-01-g`,
      "# core: A\n\nSee [the module](plan/m.md) and [the goal](../../../goals/2027-01-g/GOAL.md).\n",
    ),
    "plans/core/2027-01-a/plan/m.md": md("role: code-writer\nstatus: ready", "# Plan: m\n"),
  });
  const repos = [repo(dir, "core", { branch: "main" })];
  await writeIndexes(await loadProjectState(dir, repos));
  return { dir, core, repos, first };
}

async function check(dir: string, repos: ReturnType<typeof repo>[], regenerate = false): Promise<Finding[]> {
  if (regenerate) await writeIndexes(await loadProjectState(dir, repos));
  const state = await loadProjectState(dir, repos);
  return checkProject(state, await gatherFacts(state));
}

async function edit(dir: string, path: string, from: string | RegExp, to: string) {
  const text = await read(dir, path);
  const next = text.replace(from, to);
  assert.notEqual(next, text, `edit of ${path} changed nothing`);
  await writeFile(join(dir, path), next);
}

const DESIGN = "plans/core/2027-01-a/design.md";
const MODULE = "plans/core/2027-01-a/plan/m.md";
const GOAL = "goals/2027-01-g/GOAL.md";

test("a consistent project has no findings", async () => {
  const { dir, repos } = await cleanProject();
  assert.deepEqual(await check(dir, repos), []);
});

test("front-matter: invalid front matter is reported once, not fixable", async () => {
  const { dir, repos } = await cleanProject();
  await edit(dir, MODULE, "status: ready", "status: soon");
  assert.deepEqual(await check(dir, repos), [
    { kind: "front-matter", path: MODULE, message: `${MODULE}: status: must be one of draft, ready, implementing, implemented, blocked, dropped, got "soon"`, fixable: false },
  ]);
});

test("folder-mismatch: a codename that differs from its folder", async () => {
  const { dir, repos } = await cleanProject();
  await edit(dir, DESIGN, "codename: 2027-01-a", "codename: 2027-01-b");
  assert.deepEqual(await check(dir, repos, true), [
    { kind: "folder-mismatch", path: DESIGN, message: "codename 2027-01-b differs from the folder name 2027-01-a", fixable: false },
  ]);
});

test("folder-mismatch: a plans/<repo>/ folder that is not a project.yaml repo", async () => {
  const { dir, repos } = await cleanProject();
  await writeFiles(dir, { "plans/ghost/README.md": "# ghost\n" });
  assert.deepEqual(await check(dir, repos, true), [
    { kind: "folder-mismatch", path: "plans/ghost/", message: "plans/ghost/ is not a repo of project.yaml (repos[].name)", fixable: false },
  ]);
});

test("missing-role: a module plan without role", async () => {
  const { dir, repos } = await cleanProject();
  await edit(dir, MODULE, "role: code-writer\n", "");
  assert.deepEqual(await check(dir, repos), [{ kind: "missing-role", path: MODULE, message: "the module plan has no role", fixable: false }]);
});

test("generated-stale: a hand-edited generated block is reported, fixable", async () => {
  const { dir, repos } = await cleanProject();
  await edit(dir, "plans/README.md", "| 1 |", "| 7 |");
  assert.deepEqual(await check(dir, repos), [
    { kind: "generated-stale", path: "plans/README.md", message: "plans/README.md differs from the generated content", fixable: true },
  ]);
});

test("generated-stale: a design whose modules block differs from its module plans is reported; fixProject regenerates it", async () => {
  const { dir, repos } = await cleanProject();
  assert.match(await read(dir, DESIGN), /## Module plans\n\n<!-- pi-agent:generated modules -->\n\| Module \| Summary \| Role \| Status \|\n\|---\|---\|---\|---\|\n\| \[m\]\(plan\/m\.md\) \| – \| code-writer \| ready \|\n/);
  await edit(dir, MODULE, "status: ready", "status: ready\nsummary: What m does");
  const state = await loadProjectState(dir, repos);
  const findings = checkProject(state, await gatherFacts(state));
  assert.deepEqual(findings, [{ kind: "generated-stale", path: DESIGN, message: `${DESIGN} differs from the generated content`, fixable: true }]);
  assert.deepEqual((await fixProject(dir, state, findings)).changed, [DESIGN]);
  assert.match(await read(dir, DESIGN), /\| \[m\]\(plan\/m\.md\) \| What m does \| code-writer \| ready \|/);
  assert.deepEqual(await check(dir, repos), []);
});

test("status-merged: a ready design whose feat/<codename> branch is merged into the default branch, fixable", async () => {
  const { dir, core, repos } = await cleanProject();
  git(core, "checkout", "-q", "-b", "feat/2027-01-a");
  await commit(core, "impl.txt");
  git(core, "checkout", "-q", "main");
  assert.deepEqual(await check(dir, repos), [], "not merged yet");
  git(core, "merge", "-q", "--no-ff", "-m", "merge", "feat/2027-01-a");
  assert.deepEqual(await check(dir, repos), [
    { kind: "status-merged", path: DESIGN, message: "the design is ready but its branch feat/2027-01-a is merged into core's main (branch merged)", fixable: true },
  ]);
});

test("status-merged: a plan branch merged and then deleted is found by its merge commit", async () => {
  const { dir, core, repos } = await cleanProject();
  git(core, "checkout", "-q", "-b", "feat/2027-01-a");
  await commit(core, "impl.txt");
  git(core, "checkout", "-q", "main");
  git(core, "merge", "-q", "--no-ff", "feat/2027-01-a");
  git(core, "branch", "-q", "-D", "feat/2027-01-a");
  const sha = git(core, "rev-parse", "--short", "HEAD").trim();
  assert.deepEqual((await check(dir, repos)).map((f) => f.message), [
    `the design is ready but its branch feat/2027-01-a is merged into core's main (merge commit ${sha})`,
  ]);
});

test("status-merged: a just-created plan branch without own commits is not merged after main moves on", async () => {
  const { dir, core, repos } = await cleanProject();
  git(core, "branch", "feat/2027-01-a");
  await commit(core, "other.txt");
  assert.deepEqual(await check(dir, repos), []);
});

test("status-merged uses the design's branch when set", async () => {
  const { dir, core, repos } = await cleanProject();
  await edit(dir, DESIGN, "goal: 2027-01-g", "goal: 2027-01-g\nbranch: work/a");
  git(core, "branch", "feat/2027-01-a", "HEAD~0");
  git(core, "checkout", "-q", "-b", "work/a");
  await commit(core, "impl.txt");
  git(core, "checkout", "-q", "main");
  git(core, "merge", "-q", "--no-ff", "-m", "merge", "work/a");
  assert.deepEqual((await check(dir, repos)).map((f) => f.message), ["the design is ready but its branch work/a is merged into core's main (branch merged)"]);
});

test("status-mismatch: an implemented design with an open module, and all modules implemented under an open design", async () => {
  const { dir, repos } = await cleanProject();
  await edit(dir, DESIGN, "status: ready", "status: implemented");
  assert.deepEqual(await check(dir, repos, true), [
    { kind: "status-mismatch", path: DESIGN, message: "the design is implemented but modules are not: m (ready)", fixable: false },
  ]);
  await edit(dir, DESIGN, "status: implemented", "status: implementing");
  await edit(dir, MODULE, "status: ready", "status: implemented");
  assert.deepEqual(await check(dir, repos, true), [
    { kind: "status-mismatch", path: DESIGN, message: "all modules are implemented (or dropped) but the design is implementing", fixable: false },
  ]);
});

test("goal-repo: a goal repo not in project.yaml, a missing plan, and a plan whose goal does not list it back", async () => {
  const { dir, repos } = await cleanProject();
  await edit(dir, GOAL, "repos:\n  - { name: core", "repos:\n  - { name: ghost, need: x }\n  - { name: core");
  assert.deepEqual(await check(dir, repos, true), [{ kind: "goal-repo", path: GOAL, message: "repo ghost is not in project.yaml", fixable: false }]);
  await edit(dir, GOAL, "  - { name: ghost, need: x }\n", "");
  await edit(dir, GOAL, "plan: 2027-01-a", "plan: 2027-01-zz");
  assert.deepEqual(await check(dir, repos, true), [
    { kind: "goal-repo", path: GOAL, message: "plan plans/core/2027-01-zz/ does not exist", fixable: false },
    { kind: "goal-repo", path: DESIGN, message: "goal 2027-01-g does not list this plan in its repos", fixable: false },
  ]);
  await edit(dir, GOAL, "plan: 2027-01-zz", "plan: 2027-01-a");
  await edit(dir, DESIGN, "goal: 2027-01-g\n", "");
  assert.deepEqual(await check(dir, repos, true), [
    { kind: "goal-repo", path: GOAL, message: "plan 2027-01-a does not name this goal back (its goal is not set)", fixable: false },
  ]);
});

test("based-on: a <repo>@<sha> that the clone does not have; skipped when the repo is not cloned", async () => {
  const { dir, repos, first } = await cleanProject();
  await edit(dir, DESIGN, `core@${first}`, "core@deadbeef1");
  assert.deepEqual(await check(dir, repos), [{ kind: "based-on", path: DESIGN, message: "based_on core@deadbeef1: no such commit in the core clone", fixable: false }]);
  const notCloned = [repo(dir, "core", { path: join(dir, "repos", "absent"), relPath: "repos/absent" })];
  assert.deepEqual(await check(dir, notCloned), []);
});

test("link: a relative link to a missing file; links in code, URLs and anchors are not checked", async () => {
  const { dir, repos } = await cleanProject();
  await edit(dir, DESIGN, "# core: A\n", "# core: A\n\n[gone](plan/gone.md#x) `[no](code.md)` [web](https://x.y/z) [top](#goal)\n\n```\n[fenced](fence.md)\n```\n");
  assert.deepEqual(await check(dir, repos), [{ kind: "link", path: DESIGN, message: "link to plan/gone.md: no such file", fixable: false }]);
});

test("goal-done: a done goal with a milestone that is not done or dropped", async () => {
  const { dir, repos } = await cleanProject();
  await edit(dir, GOAL, "status: active\nmilestones", "status: done\nmilestones");
  assert.deepEqual(await check(dir, repos, true), [{ kind: "goal-done", path: GOAL, message: "the goal is done but milestones are not: m1 (active)", fixable: false }]);
});

test("markdownLinks: inline links and images, without code, URLs and anchors", () => {
  assert.deepEqual(markdownLinks("[a](a.md) ![i](img/p.png \"t\") `[x](x.md)` [u](mailto:x@y) [h](#h) [q](q.md?x#y)\n<!-- pi-agent:generated repos -->\n[g](g.md)\n<!-- /pi-agent:generated -->"), ["a.md", "img/p.png", "q.md"]);
});

async function snapshot(dir: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const path = relative(dir, join(entry.parentPath, entry.name));
    if (!entry.isFile() || path.startsWith("repos/")) continue;
    files.set(path, await readFile(join(dir, path), "utf8"));
  }
  return files;
}

test("fixProject fixes only the fixable findings; non-fixable ones stay; files outside the changed list stay byte-identical", async () => {
  const { dir, core, repos } = await cleanProject();
  await writeFiles(dir, {
    "plans/core/2027-01-a/plan/n.md": md("role: code-writer\nstatus: blocked\nblocked_from: ready", "# Plan: n\n"),
    "plans/core/2027-01-a/plan/o.md": md("role: code-writer\nstatus: dropped", "# Plan: o\n"),
    "plans/core/2026-12-b/design.md": md("codename: 2026-12-b\nstatus: draft\nrepo: core\nbased_on: [x]", "# B\n\n[gone](gone.md)\n"),
  });
  await edit(dir, "goals/README.md", "| active |", "| ACTIVE |");
  git(core, "checkout", "-q", "-b", "feat/2027-01-a");
  await commit(core, "impl.txt");
  git(core, "checkout", "-q", "main");
  git(core, "merge", "-q", "--no-ff", "-m", "merge", "feat/2027-01-a");

  const state = await loadProjectState(dir, repos);
  const findings = checkProject(state, await gatherFacts(state));
  assert.deepEqual(findings.map((f) => `${f.kind} ${f.path}`).sort(), [
    "generated-stale goals/README.md",
    "generated-stale plans/README.md",
    "generated-stale plans/core/2026-12-b/design.md",
    "generated-stale plans/core/2027-01-a/design.md",
    "generated-stale plans/core/README.md",
    "link plans/core/2026-12-b/design.md",
    "status-merged plans/core/2027-01-a/design.md",
  ]);
  const before = await snapshot(dir);
  const { changed } = await fixProject(dir, state, findings);
  assert.deepEqual([...changed].sort(), [
    "goals/2027-01-g/GOAL.md",
    "goals/README.md",
    "plans/README.md",
    "plans/core/2026-12-b/design.md",
    "plans/core/2027-01-a/design.md",
    "plans/core/2027-01-a/plan/m.md",
    "plans/core/2027-01-a/plan/n.md",
    "plans/core/README.md",
  ]);
  const after = await snapshot(dir);
  for (const [path, content] of before) if (!changed.includes(path)) assert.equal(after.get(path), content, path);
  assert.match(await read(dir, MODULE), /status: implemented/);
  assert.doesNotMatch(await read(dir, "plans/core/2027-01-a/plan/n.md"), /blocked_from/);
  assert.match(await read(dir, "plans/core/2027-01-a/plan/o.md"), /status: dropped/);
  assert.match(await read(dir, DESIGN), /^See \[the module\]/m);

  const again = checkProject(await loadProjectState(dir, repos), await gatherFacts(await loadProjectState(dir, repos)));
  assert.deepEqual(again.filter((f) => f.fixable), []);
  assert.deepEqual(again, findings.filter((f) => !f.fixable));
});
