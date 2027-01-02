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
  assert.deepEqual(codeLead.tools, ["codemode", "read", "bash", "edit", "write", "project_fix", "project_update", "project_sync"]);
  assert.ok(!codeLead.tools.includes("ask_user"));
  assert.deepEqual(codeLead.mcpServers, ["gopls"]);
  assert.deepEqual(codeLead.roles, ["code-writer", "debugger"]);
  assert.equal(codeLead.depth, 1);
  assert.equal(codeLead.rules, undefined);
});

test("code-lead includes the external agent-browser skill", () => {
  assert.deepEqual(codeLead.externalSkills, { include: ["agent-browser"] });
});

test("code-lead's prompt has no template placeholders or front matter", () => {
  const p = codeLead.systemPrompt;
  for (const placeholder of ["$1", "$2", "${@:3}", "$@", "$ARGUMENTS"]) assert.ok(!p.includes(placeholder), placeholder);
  assert.doesNotMatch(p, /^---/);
  assert.match(p, /^You lead a team of code-writer subagents\. Implement the design the user or the job names \(a plan folder `plans\/<repo>\/<codename>\/` or an issue URL\)/);
  assert.match(p, /If the user or the job asks for a pull request \(`pr`\), finish with one; otherwise merge into the main branch yourself\./);
  assert.match(p, /The target repo is a `repos\[\]` entry of the project/);
  assert.match(p, /`worktree_add` with `repo` set to the target repo's name/);
  assert.match(p, /`cwd`: the worktree path `worktree_add` returned/);
  assert.match(p, /Report to the user \(or the job\)/);
});

test("code-lead leaves the commit-location and hand-edit rules to the global rules", () => {
  const p = codeLead.systemPrompt;
  assert.doesNotMatch(p, /never commit code in the project repo/);
  assert.doesNotMatch(p, /by\s+hand/);
});

test("code-lead takes the target repo from the plan folder's <repo> name", () => {
  assert.match(codeLead.systemPrompt, /The target repo is the `<repo>` folder\s+name \(and the repo in `based_on`\)/);
});

test("code-lead checks drift at start and reports it without fixing unrelated drift", () => {
  const p = codeLead.systemPrompt;
  assert.match(p, /At the start, run `project_check` and put its findings in your report; don't fix drift\s+unrelated to your design\./);
  assert.match(p, /Run `project_fix` only for mechanical drift of your own design/);
});

test("code-lead marks modules and the design implementing and implemented with project_update as they merge", () => {
  const p = codeLead.systemPrompt;
  assert.match(p, /Mark progress with `project_update` as it happens: the design `implementing` when you create\s+the feature branch/);
  assert.match(p, /each module plan `implementing` when its task starts and `implemented`\s+when its task branch is merged into the feature branch/);
  assert.match(p, /the design `implemented` when the\s+feature branch is merged into the main branch \(modules first/);
  assert.match(p, /write your final report to the goal's `results\/`/);
});

test("code-lead puts state changes due together in one project_update call", () => {
  const p = codeLead.systemPrompt;
  assert.match(p, /Changes due together go in one call \(`updates\[\]`\)/);
  assert.match(p, /at the end every remaining module and then the design/);
});

test("code-lead routes each plan to the role its front matter names and reports unspawnable roles as blockers", () => {
  const p = codeLead.systemPrompt;
  assert.match(p, /subagent of the role its plan's `role` names \(`code-writer` when it names none\)/);
  assert.match(p, /A plan whose `role`\s+names a role you can't spawn is not run: report it as a blocker for that plan/);
});

test("the lead-code-writer prompt template is gone, so /lead-code-writer is no command", () => {
  assert.ok(!existsSync(resolve(REPO, "prompts/lead-code-writer.md")));
  assert.deepEqual(readdirSync(resolve(REPO, "prompts")).filter((n) => n.endsWith(".md") && n !== "README.md"), []);
});
