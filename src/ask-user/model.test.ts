import { test } from "node:test";
import assert from "node:assert/strict";
import { type AskQuestion, AskState, resultText, validateParams } from "./model.ts";

const storage: AskQuestion = {
  header: "Storage",
  question: "Where should job results be stored?",
  options: [{ label: "SQLite", description: "zero ops", recommended: true }, { label: "NATS KV" }],
};
const checks: AskQuestion = {
  header: "Checks",
  question: "Which checks run in CI?",
  multiSelect: true,
  options: [{ label: "lint", recommended: true }, { label: "test", recommended: true }, { label: "fuzz" }],
};
const open: AskQuestion = { header: "Deadline", question: "When is it due?", options: [] };

test("validateParams: one recommendation per single-choice question, distinct labels, at most 3 options", () => {
  assert.deepEqual(validateParams({ questions: [storage, checks, open] }), []);
  const two = { ...storage, options: storage.options.map((o) => ({ ...o, recommended: true })) };
  assert.match(validateParams({ questions: [two] })[0]!, /at most one recommended/);
  assert.match(validateParams({ questions: [{ ...storage, options: [{ label: "a" }, { label: "a " }] }] })[0]!, /must differ/);
  assert.match(validateParams({ questions: [{ ...open, options: ["a", "b", "c", "d"].map((label) => ({ label })) }] })[0]!, /at most 3/);
});

test("one single-choice question: the cursor starts on the recommendation; a pick submits", () => {
  const s = new AskState([{ ...storage, options: [{ label: "A" }, { label: "B", recommended: true }] }]);
  assert.equal(s.states[0]!.cursor, 1);
  assert.equal(s.tabs, 1);
  s.confirm();
  assert.deepEqual(s.result, { questions: s.questions, answers: [{ choices: [{ index: 1 }] }], cancelled: false });
});

test("several questions: answering moves to the next unanswered one, then to Submit", () => {
  const s = new AskState([storage, checks, open]);
  s.switchTab(1); // Checks first
  s.confirm(); // recommended lint + test are pre-checked
  assert.equal(s.tab, 2);
  s.setText("  Friday ");
  assert.equal(s.tab, 0, "wraps to the unanswered Storage");
  s.pick(1);
  assert.ok(s.onSubmitTab);
  assert.equal(s.answeredCount, 3, "answered, not yet submitted");
  s.confirm();
  assert.deepEqual(s.result?.answers, [{ choices: [{ index: 1 }] }, { choices: [{ index: 0 }, { index: 1 }] }, { choices: [], text: "Friday" }]);
  assert.equal(s.result?.cancelled, false);
});

test("multi-select: toggle, own text and notes go into one answer; none checked is an answer too", () => {
  const s = new AskState([checks, storage]);
  s.pick(0); // uncheck lint
  s.setNote(2, "nightly only"); // checks fuzz, does not confirm
  assert.equal(s.tab, 0);
  s.keepDraft("also vet");
  s.confirm();
  assert.deepEqual(s.states[0]!.answer, { choices: [{ index: 1 }, { index: 2, note: "nightly only" }], text: "also vet" });

  const none = new AskState([{ ...checks, options: [{ label: "x" }] }]);
  none.confirm();
  assert.deepEqual(none.result?.answers, [{ choices: [] }]);
});

test("single choice: a note picks the option; an empty own answer answers nothing; text replaces a pick", () => {
  const s = new AskState([storage, open]);
  s.setText("   ");
  assert.equal(s.states[0]!.answer, null);
  s.setNote(1, " if we need replication ");
  assert.deepEqual(s.states[0]!.answer, { choices: [{ index: 1, note: "if we need replication" }] });
  s.switchTab(-1);
  s.setText("Postgres");
  assert.deepEqual(s.states[0]!.answer, { choices: [], text: "Postgres" });
  assert.deepEqual([...s.states[0]!.picked], []);
});

test("cancel keeps the answers given so far", () => {
  const s = new AskState([storage, open]);
  s.confirm();
  s.cancel();
  s.submit(); // ignored: already over
  assert.deepEqual(s.result?.answers, [{ choices: [{ index: 0 }] }, null]);
  assert.equal(s.result?.cancelled, true);
});

test("resultText restates each question with its answer", () => {
  const answers = [{ choices: [{ index: 0, note: "WAL off" }] }, { choices: [{ index: 2 }], text: "vet" }, null];
  assert.equal(
    resultText({ questions: [storage, checks, open], answers, cancelled: false }),
    [
      "The user's answers:",
      "",
      "1. Storage: Where should job results be stored?",
      "   - SQLite (recommended)",
      "     note: WAL off",
      "2. Checks: Which checks run in CI? (several allowed)",
      "   - fuzz",
      "   - own answer: vet",
      "3. Deadline: When is it due?",
      "   - (not answered)",
    ].join("\n"),
  );
  assert.match(resultText({ questions: [storage, open], answers: [{ choices: [] }, null], cancelled: true }), /^The user closed the questions after answering 1 of 2:\n\n1\. Storage.*\n   - \(none of the options\)/);
  assert.equal(resultText({ questions: [storage], answers: [null], cancelled: true }), "The user closed the questions without answering.");
});
