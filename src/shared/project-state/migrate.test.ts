import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { formatMigrateReport, migrateProject, splitBasedOn } from "./migrate.ts";
import { read, repo, tmpProject, writeFiles } from "./test-helpers.ts";

// Copies of real headers from agents-infra (plans/*/*/design.md and plan/*.md, cut after the
// first section, or to the sections with their tables), the READMEs they had, and an old-format
// GOAL.md; after/ is the reviewed result. Module table variants: cedar-marten and slate-heron
// (Module | Question it answers | Plan | Status), quartz-lynx (Module "name: description" | Plan |
// Status), cobalt-kestrel (Module | Covers | Plan "(implemented)", two rows for one plan),
// copper-lantern (Plan link | Covers | Status), tidal-badger (Module | Question it answers without
// links, and a second Module | Plan | Status table), steady-ledger (Module | Role | Plan, already
// with front matter); slate-heron's decisions table links a plan once and stays.
const FIXTURES = fileURLToPath(new URL("../../../testdata/project-state/migrate/", import.meta.url));
const REPOS = ["pi-agent", "jarvis-core", "agent-core", "event-core", "rustfs-deploy", "fetching-engine", "jarvis-core-dashboard"];

async function tree(dir: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[relative(dir, path)] = await readFile(path, "utf8");
  }
  return files;
}

async function fixture() {
  const dir = await tmpProject();
  await cp(join(FIXTURES, "before"), dir, { recursive: true });
  return { dir, repos: REPOS.map((name) => repo(dir, name)) };
}

test("migrate converts the real header variants to front matter; bodies are otherwise identical", async () => {
  const { dir, repos } = await fixture();
  const result = await migrateProject(dir, repos);
  assert.deepEqual(await tree(dir), await tree(join(FIXTURES, "after")));
  const actions = Object.fromEntries(result.entries.map((e) => [e.path, e.action]));
  assert.equal(actions["plans/pi-agent/2026-12-ember-wren/README.md"], "deleted");
  assert.equal(actions["plans/pi-agent/2026-12-ember-wren/plan/depth.md"], "converted");
  assert.equal(actions["plans/event-core/README.md"], "updated");
  assert.equal(actions["goals/README.md"], "generated");
  assert.equal(actions["plans/pi-agent/2027-01-steady-ledger/design.md"], "updated", "already has front matter: only its module table goes");
  assert.equal(actions["plans/fetching-engine/2026-12-cobalt-kestrel/plan/executor.md"], "converted");
  assert.equal(actions["plans/rustfs-deploy/survey/notes.md"], undefined, "survey is skipped");
  assert.match(formatMigrateReport(result), /^Project migrate \(.*\):\n  plans\/agent-core\/2026-12-cedar-marten\/design\.md: converted: front matter from the header bullets \(status ready, 5 based_on entries\); module table replaced by the generated modules block; 8 summaries written; generated blocks\n/);
  assert.match(formatMigrateReport(result), /\n  plans\/pi-agent\/2026-12-tidal-badger\/design\.md: converted: [^\n]*; module table replaced by the generated modules block \(1 other module table removed\); 5 summaries written;/);
  assert.match(formatMigrateReport(result), /\n58 file\(s\) changed\. Review and commit them in the project repo\.$/);
});

test("a second migrate run changes nothing", async () => {
  const { dir, repos } = await fixture();
  await migrateProject(dir, repos);
  const once = await tree(dir);
  const again = await migrateProject(dir, repos);
  assert.deepEqual(again.entries, []);
  assert.equal(formatMigrateReport(again), `Project migrate (${dir}): nothing to migrate.`);
  assert.deepEqual(await tree(dir), once);
});

test("--dry-run writes nothing and reports what a real run would change", async () => {
  const { dir, repos } = await fixture();
  const before = await tree(dir);
  const dry = await migrateProject(dir, repos, { dryRun: true });
  assert.deepEqual(await tree(dir), before);
  const { dir: other, repos: otherRepos } = await fixture();
  const real = await migrateProject(other, otherRepos);
  assert.deepEqual(dry.entries, real.entries);
  assert.match(formatMigrateReport(dry), /, dry run \(nothing written\):\n[^]*\n58 file\(s\) would change\.$/);
});

test("a status word that is not a plan status is reported and the file skipped", async () => {
  const dir = await tmpProject();
  const text = "# core: x\n\n- Codename: 2027-01-x\n- Status: in review\n- Target: core\n- Based on: core@abcdef1\n\nBody.\n";
  await writeFiles(dir, { "plans/core/2027-01-x/design.md": text });
  const result = await migrateProject(dir, [repo(dir, "core")]);
  assert.deepEqual(result.entries.find((e) => e.path === "plans/core/2027-01-x/design.md"), {
    path: "plans/core/2027-01-x/design.md",
    action: "skipped",
    detail: 'status "in review" is not one of draft, ready, implementing, implemented, blocked, dropped',
  });
  assert.equal(await read(dir, "plans/core/2027-01-x/design.md"), text);
  assert.match(formatMigrateReport(result), /plans\/core\/2027-01-x\/design\.md: SKIPPED: status "in review"[^]*1 skipped \(fix them by hand\)/);
});

test("header bullets other than the known ones stay in the body", async () => {
  const dir = await tmpProject();
  await writeFiles(dir, { "plans/core/2027-01-x/design.md": "# core: x\n\n- Codename: 2027-01-x\n- Status: draft\n- Owner: me\n- Based on: core@abcdef1\n\nBody.\n" });
  await migrateProject(dir, [repo(dir, "core")]);
  assert.equal(
    await read(dir, "plans/core/2027-01-x/design.md"),
    "---\ncodename: 2027-01-x\nstatus: draft\nrepo: core\nbased_on:\n  - core@abcdef1\n---\n# core: x\n\n- Owner: me\n\nBody.\n" +
      "\n## Module plans\n\n<!-- pi-agent:generated modules -->\nNone yet.\n<!-- /pi-agent:generated -->\n",
  );
});

test("the module table's descriptive cells become the plans' summaries: name: description after the colon, several cells and rows joined with —", async () => {
  const { dir, repos } = await fixture();
  await migrateProject(dir, repos);
  const summary = async (path: string) => /^summary: (.*)$/m.exec(await read(dir, path))?.[1];
  assert.equal(await summary("plans/event-core/2026-12-quartz-lynx/plan/testkit.md"), "\"`WithPools`\"");
  assert.equal(await summary("plans/agent-core/2026-12-cedar-marten/plan/intake.md"), "How do jobs get from event-core into agent-core?");
  assert.equal(await summary("plans/fetching-engine/2026-12-copper-lantern/plan/logging.md"), "Level policy, standard fields, event catalog, request summary line, redaction");
  assert.equal(
    await summary("plans/fetching-engine/2026-12-cobalt-kestrel/plan/executor.md"),
    "\"One attempt → `AttemptResult`; backends: Reader, HTTP — Identity / secrets: Static; key-value secrets file read at startup (part of the executor plan)\"",
  );
  assert.equal(await summary("plans/agent-core/2026-12-cedar-marten/plan/tui.md"), undefined, "not in the table");
  assert.equal(await summary("plans/pi-agent/2027-01-steady-ledger/plan/state.md"), undefined, "Module | Role | Plan has no descriptive cell");
});

async function oneDesign(design: string, plans: Record<string, string>) {
  const dir = await tmpProject();
  const files: Record<string, string> = { "plans/core/2027-01-x/design.md": design };
  for (const [name, text] of Object.entries(plans)) files[`plans/core/2027-01-x/plan/${name}.md`] = text;
  await writeFiles(dir, files);
  return { dir, repos: [repo(dir, "core")] };
}
const FM = "---\ncodename: 2027-01-x\nstatus: ready\nrepo: core\nbased_on: [core@abcdef1]\n---\n";

test("a table status or role that differs from the plan's front matter is reported; the front matter is kept; an existing summary is kept", async () => {
  const { dir, repos } = await oneDesign(
    `${FM}# x\n\n## Module plans\n| Module | Role | Question | Plan | Status |\n|---|---|---|---|---|\n| a | debugger | What is a? | [a](plan/a.md) | ready |\n| b | code-writer | What is b? | [b](plan/b.md) | ready |\n\nAfter.\n`,
    { a: "---\nrole: code-writer\nstatus: implemented\n---\n# a\n", b: "---\nrole: code-writer\nstatus: ready\nsummary: Own words\n---\n# b\n" },
  );
  const result = await migrateProject(dir, repos);
  const entry = result.entries.find((e) => e.path === "plans/core/2027-01-x/design.md")!;
  assert.equal(entry.action, "updated");
  assert.equal(
    entry.detail,
    "module table replaced by the generated modules block; 1 summary written; differs from the plans (front matter kept): a status (table ready, front matter implemented), a role (table debugger, front matter code-writer); generated blocks",
  );
  assert.equal(await read(dir, "plans/core/2027-01-x/plan/a.md"), "---\nrole: code-writer\nstatus: implemented\nsummary: What is a?\n---\n# a\n");
  assert.match(await read(dir, "plans/core/2027-01-x/plan/b.md"), /summary: Own words\n/);
  assert.equal(
    await read(dir, "plans/core/2027-01-x/design.md"),
    `${FM}# x\n\n## Module plans\n<!-- pi-agent:generated modules -->\n| Module | Summary | Role | Status |\n|---|---|---|---|\n| [a](plan/a.md) | What is a? | code-writer | implemented |\n| [b](plan/b.md) | Own words | code-writer | ready |\n<!-- /pi-agent:generated -->\n\nAfter.\n`,
  );
});

test("a module table naming a plan file that does not exist is kept and reported", async () => {
  const design = `${FM}# x\n\n## Modules\n| Module | Plan |\n|---|---|\n| a | [a](plan/a.md) |\n| gone | [gone](plan/gone.md) |\n`;
  const { dir, repos } = await oneDesign(design, { a: "---\nrole: code-writer\nstatus: ready\n---\n# a\n" });
  const result = await migrateProject(dir, repos);
  assert.deepEqual(result.entries.find((e) => e.path === "plans/core/2027-01-x/design.md" && e.action === "skipped"), {
    path: "plans/core/2027-01-x/design.md",
    action: "skipped",
    detail: "module table kept: no plan file for plan/gone.md",
  });
  assert.match(await read(dir, "plans/core/2027-01-x/design.md"), /\| gone \| \[gone\]\(plan\/gone\.md\) \|/);
});

test("tables in code fences, tables where not every row names a plan, and the generated block itself are not module tables", async () => {
  const body = `# x\n\n\`\`\`\n| Module | Plan |\n|---|---|\n| a | [a](plan/a.md) |\n\`\`\`\n\n| Decision | Reason |\n|---|---|\n| Use a | see [a](plan/a.md) |\n| Keep b | simple |\n`;
  const { dir, repos } = await oneDesign(FM + body, { a: "---\nrole: code-writer\nstatus: ready\n---\n# a\n" });
  await migrateProject(dir, repos);
  const text = await read(dir, "plans/core/2027-01-x/design.md");
  assert.ok(text.startsWith(FM + body), "the body is kept; the block is appended in a new section");
  assert.deepEqual((await migrateProject(dir, repos)).entries, []);
});

test("Based on is split on ; outside parentheses and code, notes kept, design links made plain", () => {
  assert.deepEqual(splitBasedOn("a (x; y) ; `b;c`; design [2026-12-t](../2026-12-t/design.md)@e957b34 (note)"), [
    "a (x; y)",
    "`b;c`",
    "design 2026-12-t@e957b34 (note)",
  ]);
});
