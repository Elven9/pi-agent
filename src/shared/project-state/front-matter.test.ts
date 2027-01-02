import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFrontMatter, setFrontMatter } from "./front-matter.ts";

const FIXTURES: Record<string, string> = {
  design: `---
# the plan of the state tools
codename: 2027-01-steady-ledger
status: ready # changed by project_update
repo: pi-agent
goal: 2027-01-project-state-tools
based_on:
  - pi-agent@a307307e3961834c64ebda178407a437d0650560 # release 0.23.0
---
# pi-agent: project state in front matter

## Goal
Text with --- inside
---
and a trailing line without newline`,
  module: "---\nrole: code-writer\nstatus: draft\n---\n# Plan: state\n\nBody.\n",
  goal: `---
status: active
milestones:
  - id: m1
    title: "State and check"
    status: planned
    repos: [pi-agent]
repos:
  - name: pi-agent
    need: Project state library
    plan: 2027-01-steady-ledger
---
# Project state tools

## Milestones
Generated.
`,
  crlf: "---\r\nstatus: draft\r\nbased_on: []\r\n---\r\n# Goal design\r\n\r\nText.\r\n",
};

test("parseFrontMatter splits the leading block off; the body is the text after the closing line", () => {
  const fm = parseFrontMatter(FIXTURES.module!);
  assert.deepEqual(fm.data, { role: "code-writer", status: "draft" });
  assert.equal(fm.raw, "role: code-writer\nstatus: draft\n");
  assert.equal(fm.body, "# Plan: state\n\nBody.\n");
});

test("parseFrontMatter without a block: data undefined, body is the whole text", () => {
  for (const text of ["# Title\n\n- Status: ready\n", "", "text\n---\nnot front matter\n---\n", "---\nno closing line\n"]) {
    const fm = parseFrontMatter(text);
    assert.equal(fm.data, undefined);
    assert.equal(fm.raw, undefined);
    assert.equal(fm.body, text);
  }
});

test("parseFrontMatter with invalid YAML reports the error instead of throwing", () => {
  const fm = parseFrontMatter("---\nstatus: [unclosed\n---\nbody\n");
  assert.equal(fm.data, undefined);
  assert.equal(fm.body, "body\n");
  assert.match(fm.error!, /./);
});

test("round trip: setFrontMatter keeps each fixture's body byte for byte and the comments in its front matter", () => {
  for (const [name, text] of Object.entries(FIXTURES)) {
    const before = parseFrontMatter(text);
    const data = before.data as Record<string, unknown>;
    const changed = setFrontMatter(text, { ...data, status: "implementing" });
    const after = parseFrontMatter(changed);
    assert.equal(after.body, before.body, `${name}: body`);
    assert.equal((after.data as Record<string, unknown>).status, "implementing", name);
    for (const comment of (before.raw ?? "").match(/#.*$/gm) ?? []) assert.ok(after.raw!.includes(comment), `${name}: keeps ${comment}`);
  }
});

test("setFrontMatter with unchanged data leaves an LF text identical", () => {
  for (const name of ["design", "module", "goal"]) {
    const text = FIXTURES[name]!;
    assert.equal(setFrontMatter(text, parseFrontMatter(text).data as Record<string, unknown>), text, name);
  }
});

test("setFrontMatter keeps the order of existing keys, appends new ones and removes keys left out", () => {
  const text = "---\nstatus: ready\nrole: code-writer # who\nblocked_from: ready\n---\nbody";
  const out = setFrontMatter(text, { status: "blocked", role: "code-writer", extra: ["a"] });
  assert.equal(out, "---\nstatus: blocked\nrole: code-writer # who\nextra:\n  - a\n---\nbody");
});

test("setFrontMatter creates the block when the text has none", () => {
  assert.equal(setFrontMatter("# T\n\nbody\n", { role: "code-writer", status: "draft" }), "---\nrole: code-writer\nstatus: draft\n---\n# T\n\nbody\n");
});
