import { Type, type Static } from "typebox";

/** Tool name. */
export const ASK_USER = "ask_user";

/** At most this many options per question; the "type your own answer" row is added on top. */
export const MAX_OPTIONS = 3;

const OptionSchema = Type.Object(
  {
    label: Type.String({ minLength: 1, description: "The option, short: what the user picks" }),
    description: Type.Optional(Type.String({ minLength: 1, description: "Its trade-off or consequence, in one or two lines" })),
    recommended: Type.Optional(Type.Boolean({ description: "Your recommendation. At most one per single-choice question" })),
  },
  { additionalProperties: false },
);

const QuestionSchema = Type.Object(
  {
    header: Type.String({ minLength: 1, description: "Short label for the question tab and the answer, e.g. \"Storage\"" }),
    question: Type.String({ minLength: 1, description: "The full question" }),
    context: Type.Optional(Type.String({ minLength: 1, description: "Why it matters or what it decides, in a line or two" })),
    multiSelect: Type.Optional(Type.Boolean({ description: "The user may pick several options (default: one)" })),
    options: Type.Array(OptionSchema, {
      maxItems: MAX_OPTIONS,
      description: `Up to ${MAX_OPTIONS} real options, recommended first; empty for an open question. Never add an "other" option: the user can always type their own answer`,
    }),
  },
  { additionalProperties: false },
);

export const AskParamsSchema = Type.Object(
  { questions: Type.Array(QuestionSchema, { minItems: 1, description: "Questions to ask, related ones together in one call" }) },
  { additionalProperties: false },
);

export type AskOption = Static<typeof OptionSchema>;
export type AskQuestion = Static<typeof QuestionSchema>;
export type AskParams = Static<typeof AskParamsSchema>;

/** An option the user picked, by index into the question's options. */
export interface Choice {
  index: number;
  note?: string;
}

/** A question's answer: the picked options (one at most for single choice) and the user's own text. */
export interface Answer {
  choices: Choice[];
  text?: string;
}

/** The tool result's `details`. `answers` lines up with `questions`; null: not answered. */
export interface AskDetails {
  questions: AskQuestion[];
  answers: (Answer | null)[];
  /** The user closed the questions (Esc) or the run was aborted, instead of submitting. */
  cancelled: boolean;
  /** Why there was no dialog at all, e.g. no terminal UI. */
  error?: string;
}

/** Problems the schema can't express; empty when the call is fine. */
export function validateParams(params: AskParams): string[] {
  const errors: string[] = [];
  params.questions.forEach((q, i) => {
    const name = `questions[${i}] (${q.header})`;
    if (q.options.length > MAX_OPTIONS) errors.push(`${name}: at most ${MAX_OPTIONS} options`);
    const recommended = q.options.filter((o) => o.recommended).length;
    if (!q.multiSelect && recommended > 1) errors.push(`${name}: a single-choice question has at most one recommended option`);
    const labels = q.options.map((o) => o.label.trim());
    if (new Set(labels).size !== labels.length) errors.push(`${name}: option labels must differ`);
  });
  return errors;
}

/** Per-question dialog state. */
export interface QuestionState {
  /** Highlighted row: an option index, or `options.length` for the "type your own answer" row. */
  cursor: number;
  /** Picked options (multi-select: checked; single choice: the last pick). */
  picked: Set<number>;
  /** Notes by option index. Only notes of picked options end up in the answer. */
  notes: Map<number, string>;
  /** The user's own answer (a draft until the question is answered). */
  text: string;
  answer: Answer | null;
}

/**
 * The dialog's state, without the terminal: what the user picked, typed and confirmed, and
 * which question is shown. The view maps keys to these methods.
 */
export class AskState {
  readonly states: QuestionState[];
  /** Shown question; `questions.length` is the Submit tab (only with several questions). */
  tab = 0;
  /** Set once the dialog is over. */
  result?: AskDetails;
  readonly questions: AskQuestion[];

  constructor(questions: AskQuestion[]) {
    this.questions = questions;
    this.states = questions.map((q) => {
      const recommended = q.options.flatMap((o, i) => (o.recommended ? [i] : []));
      return {
        cursor: recommended[0] ?? (q.options.length > 0 ? 0 : q.options.length),
        // Multi-select starts with the recommended options checked, so Enter accepts them.
        picked: new Set(q.multiSelect ? recommended : []),
        notes: new Map(),
        text: "",
        answer: null,
      };
    });
  }

  get multi(): boolean {
    return this.questions.length > 1;
  }

  /** Number of tabs: the questions, plus Submit with several. */
  get tabs(): number {
    return this.multi ? this.questions.length + 1 : 1;
  }

  get onSubmitTab(): boolean {
    return this.multi && this.tab === this.questions.length;
  }

  get current(): { question: AskQuestion; state: QuestionState } | undefined {
    const question = this.questions[this.tab];
    return question && { question, state: this.states[this.tab]! };
  }

  /** Whether the cursor is on the "type your own answer" row. */
  get onTextRow(): boolean {
    const c = this.current;
    return !!c && c.state.cursor === c.question.options.length;
  }

  get answeredCount(): number {
    return this.states.filter((s) => s.answer).length;
  }

  move(delta: number): void {
    const c = this.current;
    if (!c) return;
    c.state.cursor = Math.max(0, Math.min(c.question.options.length, c.state.cursor + delta));
  }

  switchTab(delta: number): void {
    this.tab = (this.tab + delta + this.tabs) % this.tabs;
  }

  /** Picks an option: single choice answers with it; multi-select toggles it. */
  pick(index: number): void {
    const c = this.current;
    if (!c || index < 0 || index >= c.question.options.length) return;
    c.state.cursor = index;
    if (c.question.multiSelect) {
      if (!c.state.picked.delete(index)) c.state.picked.add(index);
      return;
    }
    c.state.picked = new Set([index]);
    this.answerCurrent({ choices: [choice(c.state, index)] });
  }

  /**
   * Enter in the list: single choice picks the highlighted option; multi-select answers with
   * what is checked (and the typed text). On the text row it does nothing (the view edits).
   */
  confirm(): void {
    if (this.onSubmitTab) return this.submit();
    const c = this.current;
    if (!c) return;
    if (!c.question.multiSelect) {
      if (!this.onTextRow) this.pick(c.state.cursor);
      return;
    }
    const text = c.state.text.trim();
    const choices = [...c.state.picked].sort((a, b) => a - b).map((i) => choice(c.state, i));
    this.answerCurrent({ choices, ...(text && { text }) });
  }

  /** The user's own answer was entered. Single choice answers with it (when not empty). */
  setText(text: string): void {
    const c = this.current;
    if (!c) return;
    c.state.text = text;
    if (c.question.multiSelect) return this.confirm();
    const t = text.trim();
    if (t) {
      c.state.picked.clear();
      this.answerCurrent({ choices: [], text: t });
    }
  }

  /** Keeps a draft of the own answer without answering (leaving the text field). */
  keepDraft(text: string): void {
    const c = this.current;
    if (c) c.state.text = text;
  }

  /** A note on an option; it also picks it (single choice: answers; multi-select: checks it). */
  setNote(index: number, note: string): void {
    const c = this.current;
    if (!c || index < 0 || index >= c.question.options.length) return;
    const n = note.trim();
    if (n) c.state.notes.set(index, n);
    else c.state.notes.delete(index);
    if (c.question.multiSelect) {
      c.state.picked.add(index);
      c.state.cursor = index;
      return;
    }
    this.pick(index);
  }

  submit(): void {
    this.finish(false);
  }

  cancel(): void {
    this.finish(true);
  }

  private finish(cancelled: boolean): void {
    if (this.result) return;
    this.result = { questions: this.questions, answers: this.states.map((s) => s.answer), cancelled };
  }

  private answerCurrent(answer: Answer): void {
    this.states[this.tab]!.answer = answer;
    if (!this.multi) return this.submit();
    // Next unanswered question after this one, else Submit.
    const n = this.questions.length;
    for (let step = 1; step < n; step++) {
      const i = (this.tab + step) % n;
      if (!this.states[i]!.answer) {
        this.tab = i;
        return;
      }
    }
    this.tab = n;
  }
}

function choice(state: QuestionState, index: number): Choice {
  const note = state.notes.get(index);
  return { index, ...(note && { note }) };
}

/** One item of an answer: a picked option (with its note) or the user's own text. */
export interface AnswerItem {
  text: string;
  /** A picked option that was the recommended one. */
  recommended?: boolean;
  note?: string;
}

/** An answer as items, for the model and the transcript. */
export function answerItems(q: AskQuestion, a: Answer | null): AnswerItem[] {
  if (!a) return [{ text: "(not answered)" }];
  const items: AnswerItem[] = a.choices.map((c) => {
    const o = q.options[c.index]!;
    return { text: o.label, ...(o.recommended && { recommended: true }), ...(c.note && { note: c.note }) };
  });
  if (a.text) items.push({ text: `own answer: ${a.text}` });
  if (items.length === 0) items.push({ text: "(none of the options)" });
  return items;
}

/** The tool result's text: each question with its answer, so it reads on its own. */
export function resultText(d: AskDetails): string {
  if (d.error) return d.error;
  const answered = d.answers.filter((a) => a).length;
  const head = d.cancelled
    ? answered === 0
      ? "The user closed the questions without answering."
      : `The user closed the questions after answering ${answered} of ${d.questions.length}:`
    : `The user's answers:`;
  if (d.cancelled && answered === 0) return head;
  const blocks = d.questions.map((q, i) => {
    const kind = q.multiSelect ? " (several allowed)" : "";
    const lines = answerItems(q, d.answers[i] ?? null).flatMap((it) => [`   - ${it.text}${it.recommended ? " (recommended)" : ""}`, ...(it.note ? [`     note: ${it.note}`] : [])]);
    return [`${i + 1}. ${q.header}: ${q.question}${kind}`, ...lines].join("\n");
  });
  return [head, "", ...blocks].join("\n");
}
