import { test } from "node:test";
import assert from "node:assert/strict";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import agentDocs, { DOCS_FLAG, docsRequest, renderDocs, TOPIC_NAMES } from "./index.ts";
import scenarioDoc from "./docs/scenario.md";
import overviewDoc from "./docs/overview.md";
import { getRole, roleNames, scenarioNames } from "../shared/profiles/index.ts";
import subagentDoc from "./docs/subagent.md";

function run(argv: string[]) {
  const flags: Array<{ name: string; description?: string }> = [];
  const out: string[] = [];
  const err: string[] = [];
  const codes: number[] = [];
  const pi = { registerFlag: (name: string, o: { description?: string }) => void flags.push({ name, ...o }) } as unknown as ExtensionAPI;
  agentDocs(pi, argv, { out: (t) => void out.push(t), err: (t) => void err.push(t), exit: (c) => void codes.push(c) });
  return { flags, out: out.join(""), err: err.join(""), codes };
}

test("docsRequest parses the flag like pi parses extension flags", () => {
  assert.equal(docsRequest([]), undefined);
  assert.equal(docsRequest([`--${DOCS_FLAG}`]), true);
  assert.equal(docsRequest([`--${DOCS_FLAG}`, "project"]), "project");
  assert.equal(docsRequest([`--${DOCS_FLAG}=scenario`]), "scenario");
  assert.equal(docsRequest([`--${DOCS_FLAG}`, "-p"]), true);
  assert.equal(docsRequest(["--", `--${DOCS_FLAG}`]), undefined);
});

test("without the flag: registers it (shown in pi --help) and does nothing else", () => {
  const r = run(["--scenario", "code-lead"]);
  assert.equal(r.flags.length, 1);
  assert.equal(r.flags[0]!.name, DOCS_FLAG);
  for (const topic of TOPIC_NAMES.filter((t) => t !== "overview")) assert.match(r.flags[0]!.description!, new RegExp(topic));
  assert.deepEqual(r.codes, []);
  assert.equal(r.out, "");
});

test("bare flag prints the overview and exits 0", () => {
  const r = run([`--${DOCS_FLAG}`]);
  assert.deepEqual(r.codes, [0]);
  assert.equal(r.out, `${overviewDoc.trimEnd()}\n`);
});

test("unknown topic: error on stderr, exit 2", () => {
  const r = run([`--${DOCS_FLAG}`, "nope"]);
  assert.deepEqual(r.codes, [2]);
  assert.equal(r.out, "");
  assert.match(r.err, /Unknown docs topic "nope" \(known: overview, project, project-state, scenario, subagent, worktree\)/);
});

test("scenario docs: every registered scenario is described and listed in the generated table", () => {
  const docs = renderDocs("scenario");
  assert.ok("text" in docs);
  assert.deepEqual(scenarioNames(), ["sculptor-lead", "code-lead"]);
  for (const name of scenarioNames()) {
    assert.match(scenarioDoc, new RegExp(`^- \`${name}\`:`, "m"), `describe ${name} in docs/scenario.md`);
    assert.match(docs.text, new RegExp(`^\\| \`${name}\` \\|`, "m"));
  }
});

test("scenario docs: the table has no detailKind column and no role rows; roles run only as subagents", () => {
  const docs = renderDocs("scenario");
  assert.ok("text" in docs);
  assert.match(docs.text, /^\| Name \| Tools \| Roles it may spawn \|$/m);
  assert.doesNotMatch(docs.text, /detailKind \|/);
  for (const name of roleNames()) assert.doesNotMatch(docs.text, new RegExp(`^\\| \`${name}\` \\|`, "m"));
  assert.match(scenarioDoc, /Roles .* run only as subagents/s);
  assert.match(scenarioDoc, /pi --pi-agent-docs subagent/);
});

test("subagent docs: a generated table lists every role with its description and detailKind", () => {
  const docs = renderDocs("subagent");
  assert.ok("text" in docs);
  assert.ok(docs.text.startsWith(subagentDoc.trimEnd()));
  assert.match(docs.text, /^## Registered roles\n\n\| Name \| Description \| detailKind \|$/m);
  for (const name of roleNames()) {
    const r = getRole(name);
    assert.ok(docs.text.includes(`| \`${name}\` | ${r.description} | \`${r.detailKind}\` |`), name);
  }
});

test("the overview lists every other topic", () => {
  for (const topic of TOPIC_NAMES.filter((t) => t !== "overview")) assert.match(overviewDoc, new RegExp(`^- \`${topic}\`:`, "m"));
});
