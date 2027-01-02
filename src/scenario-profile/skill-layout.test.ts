import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { profileNames, roleNames } from "../shared/profiles/index.ts";
import { isManualOnly, resolveSkills } from "./skill-layout.ts";

/** Creates `files` (paths relative to a new temp dir) and returns the dir. */
async function tree(files: string[], contents: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-skills-"));
  for (const f of [...files, ...Object.keys(contents)]) {
    await mkdir(dirname(join(root, f)), { recursive: true });
    await writeFile(join(root, f), contents[f] ?? "x");
  }
  return root;
}

test("resolveSkills: shared skills first, then the profile's, each sorted", async () => {
  const dir = await tree([
    "README.md",
    "zeta/SKILL.md",
    "alpha/SKILL.md",
    "alpha/references/a.md",
    "review/b-skill/SKILL.md",
    "review/a-skill/SKILL.md",
    "review/README.md",
    "other/c-skill/SKILL.md",
    ".hidden/whatever.md",
  ]);
  assert.deepEqual(await resolveSkills(dir, "review", ["review", "other"]), [
    join(dir, "alpha"),
    join(dir, "zeta"),
    join(dir, "review/a-skill"),
    join(dir, "review/b-skill"),
  ]);
  // Another profile gets the shared skills and its own only.
  assert.deepEqual(await resolveSkills(dir, "other", ["review", "other"]), [
    join(dir, "alpha"),
    join(dir, "zeta"),
    join(dir, "other/c-skill"),
  ]);
});

test("resolveSkills: a profile without a folder gets the shared skills", async () => {
  const dir = await tree(["alpha/SKILL.md"]);
  assert.deepEqual(await resolveSkills(dir, "code-writer", ["code-writer"]), [join(dir, "alpha")]);
});

test("resolveSkills: a missing skills folder means no skills", async () => {
  assert.deepEqual(await resolveSkills(join(tmpdir(), "pi-agent-no-such-dir"), "code-writer", ["code-writer"]), []);
});

test("resolveSkills follows symlinked skill directories", async () => {
  const dir = await tree(["alpha/SKILL.md"]);
  const target = await tree(["SKILL.md"]);
  await symlink(target, join(dir, "linked"));
  assert.deepEqual(await resolveSkills(dir, "code-writer", ["code-writer"]), [join(dir, "alpha"), join(dir, "linked")]);
});

test("resolveSkills rejects an unknown top-level folder", async () => {
  const dir = await tree(["typo/x-skill/SKILL.md"]);
  await assert.rejects(resolveSkills(dir, "code-writer", ["code-writer"], ["grp"]), /typo: neither a shared skill .*grp.* \(known profiles: code-writer\)/);
});

test("resolveSkills: group skills are shared, sorted in the group's place", async () => {
  const dir = await tree([
    "zeta/SKILL.md",
    "alpha/SKILL.md",
    "grp/README.md",
    "grp/grp-b/SKILL.md",
    "grp/grp-a/SKILL.md",
    "code-writer/own/SKILL.md",
  ]);
  assert.deepEqual(await resolveSkills(dir, "code-writer", ["code-writer"], ["grp"]), [
    join(dir, "alpha"),
    join(dir, "grp/grp-a"),
    join(dir, "grp/grp-b"),
    join(dir, "zeta"),
    join(dir, "code-writer/own"),
  ]);
});

test("resolveSkills: an empty or missing group folder is fine", async () => {
  const dir = await tree(["alpha/SKILL.md", "grp/README.md"]);
  assert.deepEqual(await resolveSkills(dir, "code-writer", ["code-writer"], ["grp", "missing"]), [join(dir, "alpha")]);
});

test("resolveSkills rejects a group subfolder without SKILL.md", async () => {
  const dir = await tree(["grp/notes/readme.md"]);
  await assert.rejects(resolveSkills(dir, "code-writer", ["code-writer"], ["grp"]), /grp\/notes: grouped skill without SKILL\.md/);
});

test("resolveSkills rejects a group folder that is also a skill", async () => {
  const dir = await tree(["grp/SKILL.md"]);
  await assert.rejects(resolveSkills(dir, "code-writer", ["code-writer"], ["grp"]), /grp: has SKILL\.md but is also a skill group/);
});

test("resolveSkills rejects a group named like a profile", async () => {
  const dir = await tree(["alpha/SKILL.md"]);
  await assert.rejects(resolveSkills(dir, "code-writer", ["code-writer"], ["code-writer"]), /"code-writer" is both a skill group and a profile name/);
});

test("resolveSkills rejects a grouped skill named like a shared one", async () => {
  const dir = await tree(["alpha/SKILL.md", "grp/alpha/SKILL.md"]);
  await assert.rejects(resolveSkills(dir, "code-writer", ["code-writer"], ["grp"]), /skill "alpha" is defined twice/);
});

test("resolveSkills rejects a folder that is both a skill and a profile", async () => {
  const dir = await tree(["code-writer/SKILL.md"]);
  await assert.rejects(resolveSkills(dir, "code-writer", ["code-writer"]), /code-writer: has SKILL\.md but is also a profile name/);
});

test("resolveSkills rejects a profile subfolder without SKILL.md", async () => {
  const dir = await tree(["code-writer/notes/readme.md"]);
  await assert.rejects(resolveSkills(dir, "code-writer", ["code-writer"]), /code-writer\/notes: profile skill without SKILL\.md/);
});

test("resolveSkills rejects a profile skill named like a shared one", async () => {
  const dir = await tree(["alpha/SKILL.md", "code-writer/alpha/SKILL.md"]);
  await assert.rejects(resolveSkills(dir, "code-writer", ["code-writer"]), /skill "alpha" is defined twice/);
});

test("resolveSkills: a role and a scenario both get their own profile folder", async () => {
  const dir = await tree(["sculptor-lead/lead-skill/SKILL.md", "the-sculptor/role-skill/SKILL.md"]);
  const known = ["sculptor-lead", "the-sculptor"];
  assert.deepEqual(await resolveSkills(dir, "sculptor-lead", known), [join(dir, "sculptor-lead/lead-skill")]);
  assert.deepEqual(await resolveSkills(dir, "the-sculptor", known), [join(dir, "the-sculptor/role-skill")]);
});

const MANUAL_ONLY = "---\nname: design-docs\ndescription: d\ndisable-model-invocation: true\n---\nbody\n";

test("isManualOnly reads disable-model-invocation from the frontmatter only", () => {
  assert.equal(isManualOnly(MANUAL_ONLY), true);
  assert.equal(isManualOnly("---\nname: x\ndisable-model-invocation: false\n---\n"), false);
  assert.equal(isManualOnly("---\nname: x\n---\ndisable-model-invocation: true\n"), false);
  assert.equal(isManualOnly("no frontmatter"), false);
});

test("resolveSkills with roles: a manual-only skill in a role folder fails, in a scenario folder it passes", async () => {
  const known = ["sculptor-lead", "the-sculptor"];
  const options = { roles: ["the-sculptor"] };
  const inRole = await tree([], { "the-sculptor/design-docs/SKILL.md": MANUAL_ONLY });
  for (const profile of known) {
    await assert.rejects(resolveSkills(inRole, profile, known, [], options), { message: "skills/the-sculptor/design-docs: manual-only skill in a role folder" });
  }
  const inScenario = await tree([], { "sculptor-lead/design-docs/SKILL.md": MANUAL_ONLY, "the-sculptor/model-skill/SKILL.md": "---\nname: model-skill\n---\n" });
  assert.deepEqual(await resolveSkills(inScenario, "sculptor-lead", known, [], options), [join(inScenario, "sculptor-lead/design-docs")]);
  assert.deepEqual(await resolveSkills(inScenario, "the-sculptor", known, [], options), [join(inScenario, "the-sculptor/model-skill")]);
});

test("resolveSkills without roles does not check for manual-only skills", async () => {
  const dir = await tree([], { "the-sculptor/design-docs/SKILL.md": MANUAL_ONLY });
  assert.deepEqual(await resolveSkills(dir, "the-sculptor", ["the-sculptor"], []), [join(dir, "the-sculptor/design-docs")]);
});

test("the repo's skills folder is valid for every profile", async () => {
  const skillsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../skills");
  // With the manual-only check for role folders: no role folder holds a manual-only skill.
  for (const name of profileNames()) await resolveSkills(skillsDir, name, profileNames(), undefined, { roles: roleNames() });
});

test("golang is a shared skill: every profile gets it", async () => {
  const skillsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../skills");
  for (const name of profileNames()) {
    assert.ok((await resolveSkills(skillsDir, name, profileNames())).includes(join(skillsDir, "golang")), name);
  }
});
