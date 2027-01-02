import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { getScenario, scenarioNames } from "../index.ts";
import { codeLead } from "./code-lead.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

test("code-lead is registered without ask_user, with gopls, depth 1 and roles code-writer, debugger", () => {
  assert.ok(scenarioNames().includes("code-lead"));
  assert.equal(getScenario("code-lead"), codeLead);
  assert.deepEqual(codeLead.tools, ["codemode", "read", "bash", "edit", "write"]);
  assert.ok(!codeLead.tools.includes("ask_user"));
  assert.deepEqual(codeLead.mcpServers, ["gopls"]);
  assert.deepEqual(codeLead.roles, ["code-writer", "debugger"]);
  assert.equal(codeLead.depth, 1);
  assert.equal(codeLead.rules, undefined);
});

test("code-lead's prompt has no template placeholders or front matter", () => {
  const p = codeLead.systemPrompt;
  for (const placeholder of ["$1", "$2", "${@:3}", "$@", "$ARGUMENTS"]) assert.ok(!p.includes(placeholder), placeholder);
  assert.doesNotMatch(p, /^---/);
  assert.match(p, /^You lead a team of code-writer subagents\. Implement the design the user or the job names \(a plan folder `plans\/<repo>\/<codename>\/` or an issue URL\)/);
  assert.match(p, /If the user or the job asks for a pull request \(`pr`\), finish with one; otherwise merge into the main branch yourself\./);
  assert.match(p, /follow the `project-folder` skill: set the target repo's row status on its Repos table \(`implementing`, `done`, `blocked`\)/);
  assert.match(p, /The target repo is a `repos\[\]` entry of the project/);
  assert.match(p, /`worktree_add` with `repo` set to the target repo's name/);
  assert.match(p, /`cwd`: the worktree path `worktree_add` returned/);
  assert.match(p, /never commit code in the project repo/);
  assert.match(p, /Report to the user \(or the job\)/);
});

test("code-lead takes the target repo from the plan folder's <repo> name", () => {
  assert.match(codeLead.systemPrompt, /The target repo is the `<repo>` folder name \(and the repo\s+in `Based on`\)/);
});

test("code-lead routes each plan to the role its Role: names and reports unspawnable roles as blockers", () => {
  const p = codeLead.systemPrompt;
  assert.match(p, /subagent of the role its plan's `Role:` names \(`code-writer` when it names none\)/);
  assert.match(p, /A plan whose `Role:`\s+names a role you can't spawn is not run: report it as a blocker for that plan/);
});

test("the lead-code-writer prompt template is gone, so /lead-code-writer is no command", () => {
  assert.ok(!existsSync(resolve(REPO, "prompts/lead-code-writer.md")));
  assert.deepEqual(readdirSync(resolve(REPO, "prompts")).filter((n) => n.endsWith(".md") && n !== "README.md"), []);
});
