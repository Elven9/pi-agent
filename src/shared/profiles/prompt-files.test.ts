import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileNames } from "./index.ts";
import { promptFileErrors } from "./prompt-files.ts";

/** A profiles folder with these files (path -> content). */
async function fixture(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-profiles-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

const def = (...texts: string[]) => texts.map((t, i) => `import text${i} from "../${t}";\n`).join("") + "export const p = {};\n";

/** sculptor-lead (scenario) and the-sculptor (role), each with its own prompt; the role has rules. */
const VALID = {
  "scenarios/sculptor-lead.ts": def("prompts/sculptor-lead.md"),
  "roles/the-sculptor.ts": def("prompts/the-sculptor.md", "rules/the-sculptor.md"),
  "roles/the-sculptor.test.ts": def("prompts/sculptor-lead.md"),
  "prompts/sculptor-lead.md": "lead",
  "prompts/the-sculptor.md": "role",
  "rules/the-sculptor.md": "- rule",
};
const NAMES = ["sculptor-lead", "the-sculptor"];

test("every registered profile has its own prompt file, and every prompt and rules file one owner", async () => {
  assert.deepEqual(await promptFileErrors(dirname(fileURLToPath(import.meta.url)), profileNames()), []);
});

test("prompt files: a valid folder has no errors (tests importing a prompt do not count)", async () => {
  assert.deepEqual(await promptFileErrors(await fixture(VALID), NAMES), []);
});

test("prompt files: a role whose definition imports prompts/sculptor-lead.md fails", async () => {
  const dir = await fixture({ ...VALID, "roles/the-sculptor.ts": def("prompts/sculptor-lead.md", "rules/the-sculptor.md") });
  assert.deepEqual(await promptFileErrors(dir, NAMES), [
    "prompts/sculptor-lead.md is imported by sculptor-lead, the-sculptor",
    "prompts/the-sculptor.md is imported by no profile",
  ]);
});

test("prompt files: a file imported only by another profile fails", async () => {
  const dir = await fixture({ ...VALID, "scenarios/sculptor-lead.ts": def("prompts/sculptor-lead.md", "rules/the-sculptor.md"), "roles/the-sculptor.ts": def("prompts/the-sculptor.md") });
  assert.deepEqual(await promptFileErrors(dir, NAMES), ["rules/the-sculptor.md is imported by sculptor-lead"]);
});

test("prompt files: a stray prompts/old.md fails", async () => {
  const dir = await fixture({ ...VALID, "prompts/old.md": "old" });
  assert.deepEqual(await promptFileErrors(dir, NAMES), ["prompts/old.md is imported by no profile"]);
});

test("prompt files: a profile without prompts/<name>.md fails", async () => {
  const { ["prompts/sculptor-lead.md"]: _, ...files } = VALID;
  const dir = await fixture({ ...files, "scenarios/sculptor-lead.ts": def() });
  assert.deepEqual(await promptFileErrors(dir, NAMES), ["profile sculptor-lead has no prompts/sculptor-lead.md"]);
});
