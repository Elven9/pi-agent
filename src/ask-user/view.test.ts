import { test } from "node:test";
import assert from "node:assert/strict";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { type TUI, visibleWidth } from "@earendil-works/pi-tui";
import { type AskDetails, type AskQuestion, AskState } from "./model.ts";
import { AskView } from "./view.ts";

const KEY = { up: "\x1b[A", down: "\x1b[B", left: "\x1b[D", enter: "\r", tab: "\t", esc: "\x1b", space: " " };
const theme = { fg: (_c: string, t: string) => t, bg: (_c: string, t: string) => t, bold: (t: string) => t } as unknown as Theme;
const tui = { requestRender() {}, terminal: { rows: 40, columns: 100 } } as unknown as TUI;

function open(questions: AskQuestion[]) {
  let result: AskDetails | undefined;
  const view = new AskView(tui, theme, new AskState(questions), (r) => (result = r));
  const press = (...keys: string[]) => keys.forEach((k) => view.handleInput(k));
  return { view, press, result: () => result };
}

const storage: AskQuestion = {
  header: "Storage",
  question: "Where should job results be stored?",
  context: "Decides whether results survive a restart.",
  options: [{ label: "SQLite", description: "zero ops", recommended: true }, { label: "NATS KV" }],
};
const checks: AskQuestion = { header: "Checks", question: "Which checks?", multiSelect: true, options: [{ label: "lint" }, { label: "test" }] };

test("arrow keys and Enter pick an option", () => {
  const v = open([storage]);
  v.press(KEY.down, KEY.enter);
  assert.deepEqual(v.result()?.answers, [{ choices: [{ index: 1 }] }]);
});

test("typing on the own-answer row starts the text field; Enter answers", () => {
  const v = open([storage]);
  v.press(KEY.down, KEY.down, "P", "g", KEY.enter);
  assert.deepEqual(v.result()?.answers, [{ choices: [], text: "Pg" }]);
});

test("the number after the options opens the text field; Esc keeps the draft, Esc again cancels", () => {
  const v = open([storage]);
  v.press("3", "x", KEY.esc);
  assert.equal(v.result(), undefined);
  assert.ok(v.view.render(80).some((l) => l.includes("3. ✎ x")));
  v.press(KEY.esc);
  assert.deepEqual(v.result(), { questions: [storage], answers: [null], cancelled: true });
});

test("n adds a note to the highlighted option and picks it", () => {
  const v = open([storage]);
  v.press("n", "o", "k", KEY.enter);
  assert.deepEqual(v.result()?.answers, [{ choices: [{ index: 0, note: "ok" }] }]);
});

test("multi-select: Space toggles, Enter confirms; tabs lead to Submit", () => {
  const v = open([checks, storage]);
  v.press(KEY.space, KEY.down, KEY.space, KEY.up, KEY.space, KEY.enter);
  assert.equal(v.view.state.tab, 1);
  v.press(KEY.tab);
  assert.ok(v.view.state.onSubmitTab);
  assert.ok(v.view.render(80).some((l) => l.includes("Storage: (not answered)")));
  v.press(KEY.enter);
  assert.deepEqual(v.result()?.answers, [{ choices: [{ index: 1 }] }, null]);
  assert.equal(v.result()?.cancelled, false);
});

test("a question without options opens its text field at once, also when tabbed to", () => {
  const deadline: AskQuestion = { header: "Deadline", question: "When?", options: [] };
  const v = open([storage, deadline]);
  v.press(KEY.tab, "F", "r", "i", KEY.enter);
  assert.deepEqual(v.view.state.states[1]!.answer, { choices: [], text: "Fri" });
  assert.equal(v.view.state.tab, 0);
});

test("render: question, context, recommendation and help, within the width", () => {
  const v = open([storage, checks]);
  for (const width of [100, 30]) {
    const lines = v.view.render(width);
    assert.ok(lines.every((l) => visibleWidth(l) <= width), `fits ${width}`);
  }
  const text = v.view.render(100).join("\n");
  assert.match(text, /□ Storage .*□ Checks .*✓ Submit/);
  assert.match(text, /Decides whether results survive a restart\./);
  assert.match(text, / > 1\. SQLite {2}★ recommended\n {6}zero ops/);
  assert.match(text, /3\. Type your own answer…/);
  assert.match(text, /↑↓ move • Enter\/1-9 select • n note • Tab\/←→ question • Esc cancel/);
});

test("cancel (abort) closes the dialog with the answers so far", () => {
  const v = open([storage, checks]);
  v.press(KEY.enter);
  v.view.cancel();
  assert.deepEqual(v.result()?.answers, [{ choices: [{ index: 0 }] }, null]);
  assert.equal(v.result()?.cancelled, true);
});
