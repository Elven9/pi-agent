import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { detailErrors } from "../detail.ts";
import { codeWriter } from "./code-writer.ts";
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

test("code-writer is registered", () => {
  assert.ok(roleNames().includes("code-writer"));
  assert.equal(getRole("code-writer"), codeWriter);
  assert.equal(codeWriter.detailKind, "code-writer/v2");
  assert.deepEqual(codeWriter.tools, ["codemode", "read", "bash", "edit", "write"]);
  assert.deepEqual(codeWriter.mcpServers, ["gopls"]);
  assert.equal(codeWriter.roles, undefined);
  assert.equal(codeWriter.maxDepth, undefined);
});

test("code-writer includes the external agent-browser skill", () => {
  assert.deepEqual(codeWriter.externalSkills, { include: ["agent-browser"] });
});

const valid = { filesChanged: ["src/a.ts"], commits: ["abc1234"], assumptions: ["kept the old flag name"] };

test("code-writer detail with filesChanged, commits [\"abc1234\"] and assumptions passes", () => {
  assert.deepEqual(detailErrors(codeWriter, valid), []);
  assert.deepEqual(detailErrors(codeWriter, { filesChanged: [], commits: [], assumptions: [] }), []);
});

test("code-writer detail without commits is rejected", () => {
  const { commits: _, ...missing } = valid;
  assert.notDeepEqual(detailErrors(codeWriter, missing), []);
});

test("code-writer detail is rejected without assumptions, with a commit that is not a sha, or with extra fields", () => {
  const { assumptions: _, ...missing } = valid;
  assert.notDeepEqual(detailErrors(codeWriter, missing), []);
  assert.notDeepEqual(detailErrors(codeWriter, {}), []);
  assert.notDeepEqual(detailErrors(codeWriter, { ...valid, commits: ["HEAD"] }), []);
  assert.notDeepEqual(detailErrors(codeWriter, { ...valid, commits: ["ABC1234"] }), []);
  assert.notDeepEqual(detailErrors(codeWriter, { ...valid, extra: 1 }), []);
});

test("code-writer prompt opens as a subagent with the decision rule and never addresses a user", () => {
  const p = codeWriter.systemPrompt;
  assert.ok(p.startsWith("You are a code-writer subagent. Your leader gives you a task; you do it and report back. No human reads along."));
  assert.ok(p.includes("Work only in the folder the task names (your cwd unless it says otherwise). Commit when the task says so, following the commit policy."));
  assert.doesNotMatch(p, /ask_user/);
  assert.doesNotMatch(p, /the user/i);
  assert.doesNotMatch(p, /^## Skills/m);
  assert.ok(p.includes(DECISION_RULE));
});

test("code-writer prompt keeps the 0.22.0 testing and commit policies except the decision line", async () => {
  const now = sections(codeWriter.systemPrompt);
  const old = sections(await original("code-writer"));
  assert.equal(
    now.get("Testing policy"),
    old.get("Testing policy")?.replace(
      "Ask, or note it in the result.",
      "Follow the common rule for decisions that are not yours, and list such behaviors in `assumptions`.",
    ),
  );
  assert.equal(now.get("Commit message policy"), old.get("Commit message policy"));
});

test("code-writer prompt ends with what its report holds", () => {
  const all = [...sections(codeWriter.systemPrompt)];
  const [heading, body] = all[all.length - 1];
  assert.equal(heading, "Report");
  for (const field of ["filesChanged", "commits", "assumptions"]) assert.ok(body.includes(`\`${field}\``), field);
});

test("code-writer leaves the project-folder and project-state rules to the global rules", () => {
  const p = codeWriter.systemPrompt;
  assert.doesNotMatch(p, /worktree or clone of a project repo/);
  assert.doesNotMatch(p, /project_state|project_check/);
});

test("code-writer runs in its cwd without cd-ing into it", () => {
  assert.match(codeWriter.systemPrompt, /You already run in your cwd: run commands there directly, without `cd` into it, and use paths relative to it\./);
});
