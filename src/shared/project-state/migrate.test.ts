import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { formatMigrateReport, migrateProject, splitBasedOn } from "./migrate.ts";
import { read, repo, tmpProject, writeFiles } from "./test-helpers.ts";

// Copies of real headers from agents-infra (plans/*/*/design.md and plan/*.md, cut after the
// first section), the READMEs they had, and an old-format GOAL.md; after/ is the reviewed result.
const FIXTURES = fileURLToPath(new URL("../../../testdata/project-state/migrate/", import.meta.url));
const REPOS = ["pi-agent", "jarvis-core", "agent-core", "event-core", "rustfs-deploy"];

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
  assert.equal(actions["plans/pi-agent/2027-01-steady-ledger/design.md"], undefined, "already has front matter");
  assert.equal(actions["plans/rustfs-deploy/survey/notes.md"], undefined, "survey is skipped");
  assert.match(formatMigrateReport(result), /^Project migrate \(.*\):\n  plans\/agent-core\/2026-12-cedar-marten\/design\.md: converted: front matter from the header bullets \(status ready, 5 based_on entries\)\n/);
  assert.match(formatMigrateReport(result), /\n20 file\(s\) changed\. Review and commit them in the project repo\.$/);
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
  assert.match(formatMigrateReport(dry), /, dry run \(nothing written\):\n[^]*\n20 file\(s\) would change\.$/);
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
    "---\ncodename: 2027-01-x\nstatus: draft\nrepo: core\nbased_on:\n  - core@abcdef1\n---\n# core: x\n\n- Owner: me\n\nBody.\n",
  );
});

test("Based on is split on ; outside parentheses and code, notes kept, design links made plain", () => {
  assert.deepEqual(splitBasedOn("a (x; y) ; `b;c`; design [2026-12-t](../2026-12-t/design.md)@e957b34 (note)"), [
    "a (x; y)",
    "`b;c`",
    "design 2026-12-t@e957b34 (note)",
  ]);
});
