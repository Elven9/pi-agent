import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { detailErrors } from "../detail.ts";
import { debuggerRole } from "./debugger.ts";
import { getRole, roleNames } from "../index.ts";

/** Sections of a Markdown prompt by `## ` heading, each body trimmed. */
const sections = (md: string) =>
  new Map(md.split(/^(?=## )/m).slice(1).map((s) => {
    const [heading, ...body] = s.split("\n");
    return [heading.slice(3), body.join("\n").trim()] as const;
  }));

/** The 0.22.0 prompt (pinned from commit 0022e66, src/shared/scenarios/prompts/). */
const original = (name: string) => readFile(new URL(`./testdata/0.22.0/${name}.md`, import.meta.url), "utf8");

const DECISION_RULE =
  "As a task, make the most reasonable assumption, state it and list it in your result. As a resident, ask your leader with a `question` when the answer changes your work; otherwise assume and state it.";

test("debugger is registered", () => {
  assert.ok(roleNames().includes("debugger"));
  assert.equal(getRole("debugger"), debuggerRole);
  assert.equal(debuggerRole.detailKind, "debugger/v3");
  assert.deepEqual(debuggerRole.tools, ["codemode", "read", "bash"]);
  assert.equal(debuggerRole.maxDepth, undefined);
});

test("debugger turns off worktree_add and worktree_remove; the other worktree tools stay", () => {
  assert.deepEqual(debuggerRole.disabledTools, ["worktree_add", "worktree_remove"]);
});

test("debugger has the gopls MCP server", () => {
  assert.deepEqual(debuggerRole.mcpServers, ["gopls"]);
});

test("debugger includes the external agent-browser and rex skills", () => {
  assert.deepEqual(debuggerRole.externalSkills, { include: ["agent-browser", "rex"] });
});

test("debugger may spawn only debugger roles", () => {
  assert.deepEqual(debuggerRole.roles, ["debugger"]);
});

test("debugger detail: findings and followUps required, root cause optional", () => {
  assert.deepEqual(detailErrors(debuggerRole, { findings: ["src/a.ts:12 reads the port from env"], followUps: [] }), []);
  assert.deepEqual(
    detailErrors(debuggerRole, { findings: ["src/a.ts:4 uses >"], rootCause: "off-by-one", followUps: ["cron runs twice at 02:00"] }),
    [],
  );
  assert.notDeepEqual(detailErrors(debuggerRole, { findings: ["x"] }), []);
  assert.notDeepEqual(detailErrors(debuggerRole, { findings: ["x"], followUps: [""] }), []);
  assert.notDeepEqual(detailErrors(debuggerRole, { findings: ["x"], followUps: [], rootCause: "" }), []);
  assert.notDeepEqual(detailErrors(debuggerRole, { findings: ["x"], followUps: [], extra: 1 }), []);
});

test("debugger detail without findings or with empty findings is rejected", () => {
  assert.notDeepEqual(detailErrors(debuggerRole, { followUps: [] }), []);
  assert.notDeepEqual(detailErrors(debuggerRole, { findings: [], followUps: [] }), []);
});

test("debugger prompt opens as a subagent with the decision rule and never addresses a user", () => {
  const p = debuggerRole.systemPrompt;
  assert.ok(p.startsWith("You are a debugger subagent. Your leader gives you a task; you do it and report back. No human reads along."));
  assert.ok(p.includes("If the task asks for information or facts, gather and report them without looking for a root cause; if it asks why something goes wrong, also propose its potential root cause."));
  assert.ok(p.includes("If a project is enabled, read its workflows and docs that apply to the task before you start."));
  assert.doesNotMatch(p, /ask_user/);
  assert.doesNotMatch(p, /the user/i);
  assert.doesNotMatch(p, /^## Skills/m);
  assert.ok(p.includes(DECISION_RULE));
});

test("debugger prompt keeps the 0.22.0 forensics, gathering, recording and weighing sections verbatim", async () => {
  const now = sections(debuggerRole.systemPrompt);
  const old = sections(await original("debugger"));
  for (const heading of ["Forensics first, not reproduction", "Gathering evidence", "Recording evidence", "Weighing evidence"]) {
    assert.ok(old.has(heading), heading);
    assert.equal(now.get(heading), old.get(heading), heading);
  }
});

test("debugger prompt runs long jobs in background debugger tasks, else in foreground chunks, and lists follow-ups in followUps", async () => {
  const heading = "Long investigations and reporting";
  const expected = sections(await original("debugger"))
    .get(heading)
    ?.replace(
      "in the background with a debugger subagent, saving checkpoints (for example per day) so they can resume after an interruption.",
      "in a background `debugger` task when you can spawn (you have `subagent_spawn`); otherwise run them in the foreground in checkpointed chunks. Either way, save checkpoints (for example per day) so they can resume after an interruption.",
    )
    .replace("include the list in your report", "put the list in `followUps`");
  assert.equal(sections(debuggerRole.systemPrompt).get(heading), expected);
});

test("debugger prompt ends with what its report holds", () => {
  const all = [...sections(debuggerRole.systemPrompt)];
  const [heading, body] = all[all.length - 1];
  assert.equal(heading, "Report");
  for (const field of ["findings", "rootCause", "followUps"]) assert.ok(body.includes(`\`${field}\``), field);
});

test("debugger leaves the project-folder and project-state rules to the global rules", () => {
  const p = debuggerRole.systemPrompt;
  assert.doesNotMatch(p, /worktree or clone of a project repo/);
  assert.doesNotMatch(p, /project_state|project_check/);
});

test("debugger runs in its cwd without cd-ing into it", () => {
  assert.match(debuggerRole.systemPrompt, /You already run in your cwd: run commands there directly, without `cd` into it, and use paths relative to it\./);
});
