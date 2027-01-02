import { test } from "node:test";
import assert from "node:assert/strict";
import { applyBlocks, renderBlocks, renderIndexes, writeIndexes } from "./generated.ts";
import { loadProjectState } from "./load.ts";
import { md, read, repo, tmpProject } from "./test-helpers.ts";

const FILES = {
  "goals/2027-01-g/GOAL.md": md(
    `status: active
milestones:
  - { id: m1, title: First, status: done, repos: [core] }
  - { id: m2, title: Second, status: active, repos: [core, web] }
  - { id: m3, title: Third, status: dropped, repos: [] }
repos:
  - { name: core, need: The library, plan: 2027-01-a }
  - { name: web, need: A page }`,
    `# The goal

## Goal
Why.

## Milestones
Generated from the front matter.

## Repos
Generated from the front matter.

## Decisions
- keep it
`,
  ),
  "plans/core/2027-01-a/design.md": md("codename: 2027-01-a\nstatus: implementing\nrepo: core\nbased_on: [core@abcdef1]\ngoal: 2027-01-g", "# core: A | B\n"),
  "plans/core/2027-01-a/plan/x.md": md("role: code-writer\nstatus: implemented", "# x\n"),
  "plans/core/2027-01-a/plan/y.md": md("role: code-writer\nstatus: ready", "# y\n"),
  "plans/core/2027-01-a/plan/z.md": md("role: code-writer\nstatus: dropped", "# z\n"),
  "plans/core/2026-12-old/design.md": md("codename: 2026-12-old\nstatus: implemented\nrepo: core\nbased_on: [x]", "# core: old\n"),
  "plans/core/README.md": "# core\nThe core library, by hand.\n",
  "plans/web/README.md": "# web\n\nNo plans yet.\n",
  "plans/README.md": "# plans\nHand-written intro.\n\n## Conventions\n- one\n",
};

async function project() {
  const dir = await tmpProject(FILES);
  return { dir, state: await loadProjectState(dir, [repo(dir, "web"), repo(dir, "core")]) };
}

test("renderIndexes renders the index tables and the GOAL.md milestones checklist and repos table", async () => {
  const { state } = await project();
  const blocks = renderBlocks(state);
  assert.deepEqual([...blocks.keys()], [
    "goals/README.md",
    "plans/README.md",
    "plans/web/README.md",
    "plans/core/README.md",
    "goals/2027-01-g/GOAL.md",
    "plans/core/2026-12-old/design.md",
    "plans/core/2027-01-a/design.md",
  ]);
  assert.equal(blocks.get("goals/README.md")!.blocks.goals, "| Goal | Title | Status | Milestones |\n|---|---|---|---|\n| [2027-01-g](2027-01-g/GOAL.md) | The goal | active | 1/2 |");
  assert.equal(
    blocks.get("plans/README.md")!.blocks.repos,
    "| Repo | Plans | Latest |\n|---|---|---|\n| [web](web/README.md) | 0 | none |\n| [core](core/README.md) | 2 | [2027-01-a](core/2027-01-a/design.md) (implementing) |",
  );
  assert.equal(
    blocks.get("plans/core/README.md")!.blocks.plans,
    [
      "| Codename | Title | Status | Goal | Modules |",
      "|---|---|---|---|---|",
      "| [2026-12-old](2026-12-old/design.md) | core: old | implemented | – | 0/0 |",
      "| [2027-01-a](2027-01-a/design.md) | core: A \\| B | implementing | [2027-01-g](../../goals/2027-01-g/GOAL.md) | 1/2 |",
    ].join("\n"),
  );
  const goal = blocks.get("goals/2027-01-g/GOAL.md")!.blocks;
  assert.equal(goal.milestones, "- [x] First (repos: core)\n- [ ] Second (repos: core, web)\n- [ ] ~~Third~~");
  assert.equal(
    goal.repos,
    "| Repo | Need | Design | Status |\n|---|---|---|---|\n| core | The library | [2027-01-a](../../plans/core/2027-01-a/design.md) | implementing |\n| web | A page | – | todo |",
  );
});

test("applyBlocks keeps hand-written text: README blocks go after it, GOAL.md blocks replace the section bodies", async () => {
  const { dir, state } = await project();
  const out = await renderIndexes(state);
  assert.equal(
    out.get("plans/README.md"),
    "# plans\nHand-written intro.\n\n## Conventions\n- one\n\n<!-- pi-agent:generated repos -->\n" +
      renderBlocks(state).get("plans/README.md")!.blocks.repos +
      "\n<!-- /pi-agent:generated -->\n",
  );
  const goal = out.get("goals/2027-01-g/GOAL.md")!;
  assert.ok(goal.startsWith(FILES["goals/2027-01-g/GOAL.md"].split("## Milestones")[0]!));
  assert.match(goal, /## Milestones\n\n<!-- pi-agent:generated milestones -->\n- \[x\] First[^]*<!-- \/pi-agent:generated -->\n\n## Repos\n\n<!-- pi-agent:generated repos -->\n\| Repo[^]*<!-- \/pi-agent:generated -->\n\n## Decisions\n- keep it\n$/);
  assert.doesNotMatch(goal, /Generated from the front matter/);
  assert.equal(out.get("goals/README.md")!.split("\n")[0], "# goals");
  // new README files start with their title
  assert.equal(await read(dir, "plans/web/README.md"), FILES["plans/web/README.md"]);
});

test("renderIndexes + applyBlocks are idempotent: a second run changes nothing", async () => {
  const { dir, state } = await project();
  const written = await writeIndexes(state);
  assert.equal(written.length, 7);
  const again = await loadProjectState(dir, state.repos);
  assert.deepEqual(await writeIndexes(again), []);
  for (const [path, content] of await renderIndexes(again)) assert.equal(await read(dir, path), content, path);
});

test("a design's modules block: Module link, Summary, Role, Status per plan file, by file name without a known order", async () => {
  const { state } = await project();
  const blocks = renderBlocks(state);
  assert.equal(
    blocks.get("plans/core/2027-01-a/design.md")!.blocks.modules,
    [
      "| Module | Summary | Role | Status |",
      "|---|---|---|---|",
      "| [x](plan/x.md) | – | code-writer | implemented |",
      "| [y](plan/y.md) | – | code-writer | ready |",
      "| [z](plan/z.md) | – | code-writer | dropped |",
    ].join("\n"),
  );
  assert.equal(blocks.get("plans/core/2026-12-old/design.md")!.blocks.modules, "None yet.");
});

test("the modules block keeps the order of the existing block (or of a hand-made module table), new plans after it by name", async () => {
  const design = (body: string) => md("codename: 2027-01-a\nstatus: ready\nrepo: core\nbased_on: [x]", body);
  const plans = {
    "plans/core/2027-01-a/plan/a.md": md("role: code-writer\nstatus: ready\nsummary: Does A | more", "# a\n"),
    "plans/core/2027-01-a/plan/b.md": md("role: debugger\nstatus: draft", "# b\n"),
    "plans/core/2027-01-a/plan/c.md": md("role: code-writer\nstatus: draft", "# c\n"),
  };
  const modules = async (body: string) => {
    const dir = await tmpProject({ ...plans, "plans/core/2027-01-a/design.md": design(body) });
    return renderBlocks(await loadProjectState(dir, [repo(dir, "core")])).get("plans/core/2027-01-a/design.md")!.blocks.modules!;
  };
  const rows = (text: string) => text.split("\n").slice(2).map((r) => /\[(\w+)\]/.exec(r)![1]);
  const block = "# A\n\n## Module plans\n\n<!-- pi-agent:generated modules -->\n- [c](plan/c.md)\n- [gone](plan/gone.md)\n- [a](plan/a.md)\n<!-- /pi-agent:generated -->\n";
  assert.deepEqual(rows(await modules(block)), ["c", "a", "b"]);
  assert.deepEqual(rows(await modules("# A\n\n| Module | Plan |\n|---|---|\n| b | [plan/b.md](plan/b.md) |\n| a | [plan/a.md](plan/a.md) |\n")), ["b", "a", "c"]);
  assert.match(await modules("# A\n"), /\n\| \[a\]\(plan\/a\.md\) \| Does A \\\| more \| code-writer \| ready \|\n\| \[b\]\(plan\/b\.md\) \| – \| debugger \| draft \|/);
});

test("the modules block is not rendered while a module plan of the design has invalid front matter", async () => {
  const dir = await tmpProject({
    "plans/core/2027-01-a/design.md": md("codename: 2027-01-a\nstatus: ready\nrepo: core\nbased_on: [x]", "# A\n"),
    "plans/core/2027-01-a/plan/a.md": md("status: ready", "# a\n"),
  });
  assert.equal(renderBlocks(await loadProjectState(dir, [repo(dir, "core")])).has("plans/core/2027-01-a/design.md"), false);
});

test("applyBlocks puts a design's missing modules block at the top of its Module plans (or Modules) section, or appends the section", () => {
  const block = "<!-- pi-agent:generated modules -->\nt\n<!-- /pi-agent:generated -->";
  assert.equal(
    applyBlocks("# A\n\n## Module plans\nOrder: a → b.\n\n## Decisions\n- d\n", { modules: "t" }, { kind: "design" }),
    `# A\n\n## Module plans\n\n${block}\n\nOrder: a → b.\n\n## Decisions\n- d\n`,
  );
  assert.equal(applyBlocks("# A\n\n## Modules\n", { modules: "t" }, { kind: "design" }), `# A\n\n## Modules\n\n${block}\n`);
  const appended = applyBlocks("---\nstatus: ready\n---\n# A\n\nText.\n", { modules: "t" }, { kind: "design" });
  assert.equal(appended, `---\nstatus: ready\n---\n# A\n\nText.\n\n## Module plans\n\n${block}\n`);
  assert.equal(applyBlocks(appended, { modules: "t" }, { kind: "design" }), appended);
});

test("applyBlocks replaces an existing block in place and leaves the text around it", () => {
  const text = "# r\nbefore\n<!-- pi-agent:generated plans -->\nold\n<!-- /pi-agent:generated -->\nafter\n";
  assert.equal(applyBlocks(text, { plans: "new" }), "# r\nbefore\n<!-- pi-agent:generated plans -->\nnew\n<!-- /pi-agent:generated -->\nafter\n");
});

test("applyBlocks on a new README starts it with the title; a GOAL.md without the sections gets them appended", () => {
  assert.equal(applyBlocks("", { goals: "t" }, { kind: "readme", title: "# goals" }), "# goals\n\n<!-- pi-agent:generated goals -->\nt\n<!-- /pi-agent:generated -->\n");
  const goal = applyBlocks("---\nstatus: active\n---\n# G\n\nText.\n", { milestones: "m", repos: "r" }, { kind: "goal" });
  assert.equal(
    goal,
    "---\nstatus: active\n---\n# G\n\nText.\n\n## Milestones\n\n<!-- pi-agent:generated milestones -->\nm\n<!-- /pi-agent:generated -->\n\n## Repos\n\n<!-- pi-agent:generated repos -->\nr\n<!-- /pi-agent:generated -->\n",
  );
  assert.equal(applyBlocks(goal, { milestones: "m", repos: "r" }, { kind: "goal" }), goal);
});

test("applyBlocks adds a missing Milestones section above an existing Repos section", () => {
  assert.equal(
    applyBlocks("# G\n\n## Repos\nold\n\n## Decisions\n- d\n", { milestones: "m", repos: "r" }, { kind: "goal" }),
    "# G\n\n## Milestones\n\n<!-- pi-agent:generated milestones -->\nm\n<!-- /pi-agent:generated -->\n\n## Repos\n\n<!-- pi-agent:generated repos -->\nr\n<!-- /pi-agent:generated -->\n\n## Decisions\n- d\n",
  );
});
