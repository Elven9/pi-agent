import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { roleNames } from "../shared/profiles/index.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** Docs and examples: README files at the root, plus these folders (recursively). */
const DOC_DIRS = ["docs", "examples", "skills", "prompts", "src/agent-docs/docs"];

function docFiles(): string[] {
  const files = readdirSync(REPO).filter((n) => n.startsWith("README")).map((n) => join(REPO, n));
  for (const dir of DOC_DIRS) {
    const abs = join(REPO, dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs, { recursive: true }) as string[]) {
      const path = join(abs, name);
      if (statSync(path).isFile()) files.push(path);
    }
  }
  return files;
}

/** `--scenario code-writer`, `--scenario=debugger`, … for any registered role. */
export function roleScenarioRuns(text: string, roles: readonly string[]): string[] {
  const re = new RegExp(`--scenario[= ]+["']?(${roles.join("|")})(?![\\w-])`, "g");
  return [...text.matchAll(re)].map((m) => m[0]);
}

test("roleScenarioRuns finds --scenario with a role name, not with a scenario name", () => {
  assert.deepEqual(roleScenarioRuns("pi --scenario code-writer -p x; pi --scenario=debugger", ["code-writer", "debugger"]), [
    "--scenario code-writer",
    "--scenario=debugger",
  ]);
  assert.deepEqual(roleScenarioRuns("pi --scenario code-lead; pi --scenario code-writer-x", ["code-writer"]), []);
});

test("no doc or example in the repo runs --scenario with a role name", () => {
  const found: string[] = [];
  for (const file of docFiles()) {
    for (const run of roleScenarioRuns(readFileSync(file, "utf8"), roleNames())) found.push(`${relative(REPO, file)}: ${run}`);
  }
  assert.deepEqual(found, []);
});
