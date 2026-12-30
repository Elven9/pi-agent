import { test } from "node:test";
import assert from "node:assert/strict";
import type { TUI } from "@earendil-works/pi-tui";
import { type AgentPage, AgentViewer, headingRow } from "./viewer.ts";

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };

function viewer(ids: number[], pages: Map<number, AgentPage>, start = 0) {
  let renders = 0;
  const tui = { terminal: { rows: 30 }, requestRender: () => void renders++ } as unknown as TUI;
  const killed: number[] = [];
  let closed = false;
  const v = new AgentViewer(
    tui,
    theme,
    "/agent",
    ids,
    (id) => pages.get(id)!,
    async (id) => {
      killed.push(id);
      pages.set(id, { title: `a${id} · killed by user`, lines: ["killed by user"], live: false });
      return `a${id}: killed by user.`;
    },
    () => void (closed = true),
    { start },
  );
  return { v, killed, closed: () => closed, title: () => v.render(70)[1]!, footer: () => v.render(70).at(-2)!, renders: () => renders };
}

test("pages: opens at start, ←/→ between agents, title shows the page", () => {
  const pages = new Map<number, AgentPage>([
    [1, { title: "a1 · review · ok", lines: ["one"], live: false }],
    [2, { title: "a2 · review · busy", lines: ["two"], live: true }],
  ]);
  const { v, title, closed } = viewer([1, 2], pages, 1);
  assert.match(title(), /\/agent · ‹ 2\/2 › · a2 · review · busy/);
  v.handleInput("h");
  assert.match(title(), /‹ 1\/2 › · a1/);
  v.handleInput("q");
  assert.equal(closed(), true);
  v.dispose();
});

test("x on a live page asks, y kills; n or a finished page does nothing", async () => {
  const pages = new Map<number, AgentPage>([
    [1, { title: "a1 · done", lines: ["x"], live: false }],
    [2, { title: "a2 · busy", lines: ["progress"], live: true }],
  ]);
  const { v, killed, footer, title } = viewer([1, 2], pages, 0);
  v.handleInput("x");
  assert.doesNotMatch(footer(), /kill a1\?/, "finished: no kill");
  v.handleInput("l");
  assert.match(footer(), /x kill/);
  v.handleInput("x");
  assert.match(footer(), /kill a2\? y\/n/);
  v.handleInput("n");
  assert.deepEqual(killed, []);
  v.handleInput("x");
  v.handleInput("y");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(killed, [2]);
  assert.match(footer(), /a2: killed by user\./);
  assert.match(title(), /a2 · killed by user/, "the page is rebuilt as finished");
  v.dispose();
});

test("section headings: a bold accent label and a dim rule; other lines as written", () => {
  const styled = { fg: (color: string, text: string) => `<${color}>${text}</>`, bold: (text: string) => `*${text}*` };
  assert.equal(headingRow("summary:", 12, theme), "Summary ────");
  // The fake markup counts toward the width, so only the label is checked here.
  assert.match(headingRow("detail (x/v1):", 30, styled), /^\*<accent>Detail \(x\/v1\)<\/>\* /);
  const pages = new Map<number, AgentPage>([[1, { title: "a1", lines: ["meta", "", "task:", "summary:"], headings: [2], live: false }]]);
  const rows = viewer([1], pages).v.render(40);
  assert.ok(rows.some((r) => r.includes("Task ──")), rows.join("\n"));
  assert.ok(rows.some((r) => r.includes("summary:")), "a non-heading line that looks like one stays as written");
});

test("opened at a line, the page is scrolled so that line is visible", () => {
  const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`);
  const pages = new Map<number, AgentPage>([
    [1, { title: "a1", lines: ["x"], live: false }],
    [4, { title: "a4", lines, headings: [60], live: true }],
  ]);
  const tui = { terminal: { rows: 30 }, requestRender: () => {} } as unknown as TUI;
  const v = new AgentViewer(tui, theme, "/agent", [1, 4], (id) => pages.get(id)!, async () => "", () => {}, { start: 1, line: 60 });
  const rows = v.render(70);
  assert.ok(rows.some((r) => r.includes("Line 60")), rows.join("\n"));
  assert.ok(!rows.some((r) => /\bline 0\b/.test(r)), "not at the top");
  v.dispose();
});

test("page actions: a key with confirm asks first, y runs it; a key without confirm runs at once", async () => {
  const ran: string[] = [];
  const pages = new Map<number, AgentPage>([
    [
      4,
      {
        title: "a4 · busy",
        lines: ["x"],
        live: true,
        actions: [
          { key: "x", label: "kill", confirm: "kill a4?", run: async () => (ran.push("kill"), "a4: killed by user.") },
          { key: "a", label: "abort", run: async () => (ran.push("abort"), "a4: aborted.") },
        ],
      },
    ],
  ]);
  const { v, killed, footer } = viewer([4], pages);
  assert.match(footer(), /^│ x kill · a abort ·/);
  v.handleInput("x");
  assert.match(footer(), /kill a4\? y\/n/);
  v.handleInput("n");
  assert.deepEqual(ran, []);
  v.handleInput("a");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(ran, ["abort"]);
  assert.match(footer(), /a4: aborted\./);
  v.handleInput("x");
  v.handleInput("y");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(ran, ["abort", "kill"]);
  assert.deepEqual(killed, [], "the page's actions replace the v1 kill");
  v.dispose();
});

test("page actions: a key the page does not offer does nothing; a failed action shows its error", async () => {
  const pages = new Map<number, AgentPage>([
    [4, { title: "a4 · idle", lines: ["x"], live: true, actions: [{ key: "x", label: "kill", run: async () => { throw new Error("a4 was killed"); } }] }],
  ]);
  const { v, footer } = viewer([4], pages);
  v.handleInput("a");
  assert.doesNotMatch(footer(), /abort/);
  v.handleInput("x");
  await new Promise((r) => setImmediate(r));
  assert.match(footer(), /a4 was killed/);
  v.dispose();
});
