import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Editor, type EditorTheme, Key, matchesKey, type TUI, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { answerItems, type AskDetails, AskState } from "./model.ts";

/** What the editor is for: the own answer of the shown question, or a note on one of its options. */
type Editing = { kind: "text" } | { kind: "note"; option: number };

/** Printable input (typed or pasted text), as opposed to keys and escape sequences. */
function printable(data: string): boolean {
  return data.length > 0 && !/[\x00-\x1f\x7f]/.test(data);
}

/**
 * The ask_user dialog: one question at a time (tabs with several, plus a Submit tab), options
 * picked with the arrow keys, numbers or Space, a note on an option with `n`, and a text field
 * for the user's own answer. Calls `done` once with the details (submitted or cancelled).
 */
export class AskView implements Component {
  private readonly editor: Editor;
  private editing?: Editing;
  private cached?: { width: number; lines: string[] };
  private readonly tui: TUI;
  private readonly theme: Theme;
  readonly state: AskState;
  private readonly done: (result: AskDetails) => void;

  constructor(tui: TUI, theme: Theme, state: AskState, done: (result: AskDetails) => void) {
    this.tui = tui;
    this.theme = theme;
    this.state = state;
    this.done = done;
    const editorTheme: EditorTheme = {
      borderColor: (s) => theme.fg("accent", s),
      selectList: {
        selectedPrefix: (t) => theme.fg("accent", t),
        selectedText: (t) => theme.fg("accent", t),
        description: (t) => theme.fg("muted", t),
        scrollInfo: (t) => theme.fg("dim", t),
        noMatch: (t) => theme.fg("warning", t),
      },
    };
    this.editor = new Editor(tui, editorTheme);
    this.editor.onSubmit = (text) => this.submitEditor(text);
    this.arrive();
  }

  /** Closes the dialog as cancelled (e.g. the run was aborted). */
  cancel(): void {
    this.state.cancel();
    this.after();
  }

  invalidate(): void {
    this.cached = undefined;
  }

  handleInput(data: string): void {
    if (this.state.result) return;
    if (this.editing) this.editInput(data);
    else this.listInput(data);
    this.after();
  }

  private listInput(data: string): void {
    const s = this.state;
    if (matchesKey(data, Key.escape)) return s.cancel();
    if (s.multi && (matchesKey(data, Key.tab) || matchesKey(data, Key.right))) return this.switchTab(1);
    if (s.multi && (matchesKey(data, Key.shift("tab")) || matchesKey(data, Key.left))) return this.switchTab(-1);
    if (s.onSubmitTab) {
      if (matchesKey(data, Key.enter)) s.submit();
      return;
    }
    const c = s.current!;
    const n = c.question.options.length;
    if (matchesKey(data, Key.up)) return s.move(-1);
    if (matchesKey(data, Key.down)) return s.move(1);
    if (matchesKey(data, Key.enter)) return s.onTextRow ? this.edit({ kind: "text" }) : this.answered(() => s.confirm());
    if (s.onTextRow && printable(data)) return this.edit({ kind: "text" }, data);
    if (/^[1-9]$/.test(data)) {
      const i = Number(data) - 1;
      if (i < n) return this.answered(() => s.pick(i));
      if (i === n) {
        c.state.cursor = n;
        return this.edit({ kind: "text" });
      }
      return;
    }
    if (matchesKey(data, Key.space)) return this.answered(() => s.pick(c.state.cursor));
    if (data === "n" && !s.onTextRow) return this.edit({ kind: "note", option: c.state.cursor });
  }

  private editInput(data: string): void {
    const s = this.state;
    const editing = this.editing!;
    if (matchesKey(data, Key.escape)) return this.leaveEditor();
    if (s.multi && (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab")))) {
      this.leaveEditor();
      return this.switchTab(matchesKey(data, Key.tab) ? 1 : -1);
    }
    // Up from a one-line own answer goes back to the options.
    if (editing.kind === "text" && matchesKey(data, Key.up) && !this.editor.getText().includes("\n")) {
      this.leaveEditor();
      return s.move(-1);
    }
    this.editor.handleInput(data);
  }

  private edit(editing: Editing, typed?: string): void {
    const c = this.state.current;
    if (!c) return;
    this.editing = editing;
    this.editor.setText(editing.kind === "text" ? c.state.text : (c.state.notes.get(editing.option) ?? ""));
    this.editor.focused = true;
    if (typed) this.editor.handleInput(typed);
  }

  /** Leaves the editor; an own answer is kept as a draft, an unsaved note is dropped. */
  private leaveEditor(): void {
    if (this.editing?.kind === "text") this.state.keepDraft(this.editor.getText());
    this.closeEditor();
  }

  private closeEditor(): void {
    this.editing = undefined;
    this.editor.focused = false;
    this.editor.setText("");
  }

  private submitEditor(text: string): void {
    const editing = this.editing;
    if (!editing) return;
    this.closeEditor();
    this.answered(() => (editing.kind === "text" ? this.state.setText(text) : this.state.setNote(editing.option, text)));
    this.after();
  }

  /** Runs an action that may answer the question and move on; opens the text field of an open question it lands on. */
  private answered(action: () => void): void {
    const tab = this.state.tab;
    action();
    if (this.state.tab !== tab) this.arrive();
  }

  private switchTab(delta: number): void {
    this.state.switchTab(delta);
    this.arrive();
  }

  /** A question without options is only the text field: start typing at once. */
  private arrive(): void {
    const c = this.state.current;
    if (c && !this.state.onSubmitTab && c.question.options.length === 0 && !c.state.answer) this.edit({ kind: "text" });
  }

  private after(): void {
    if (this.state.result) return this.done(this.state.result);
    this.cached = undefined;
    this.tui.requestRender();
  }

  render(width: number): string[] {
    if (this.cached?.width === width) return this.cached.lines;
    const t = this.theme;
    const w = Math.max(1, width);
    const lines: string[] = [];
    const add = (prefix: string, text: string) => {
      const pw = visibleWidth(prefix);
      if (pw >= w) return void lines.push(...wrapTextWithAnsi(prefix + text, w));
      const wrapped = wrapTextWithAnsi(text, w - pw);
      wrapped.forEach((l, i) => lines.push((i === 0 ? prefix : " ".repeat(pw)) + l));
    };
    const s = this.state;

    lines.push(t.fg("accent", "─".repeat(w)));
    if (s.multi) {
      const tabs = s.questions.map((q, i) => {
        const done = !!s.states[i]!.answer;
        const label = ` ${done ? "■" : "□"} ${q.header} `;
        return i === s.tab ? t.bg("selectedBg", t.fg("text", label)) : t.fg(done ? "success" : "muted", label);
      });
      const submit = " ✓ Submit ";
      const all = s.answeredCount === s.questions.length;
      tabs.push(s.onSubmitTab ? t.bg("selectedBg", t.fg("text", submit)) : t.fg(all ? "success" : "dim", submit));
      add(" ", tabs.join(" "));
      lines.push("");
    }

    if (s.onSubmitTab) this.renderSubmit(add);
    else this.renderQuestion(add, lines, w);

    lines.push("");
    add(" ", t.fg("dim", this.help()));
    lines.push(t.fg("accent", "─".repeat(w)));
    this.cached = { width, lines };
    return lines;
  }

  private renderSubmit(add: (prefix: string, text: string) => void): void {
    const t = this.theme;
    const s = this.state;
    add(" ", t.fg("accent", t.bold("Review and submit")));
    add(" ", "");
    s.questions.forEach((q, i) => {
      const a = s.states[i]!.answer;
      const items = answerItems(q, a).map((it) => it.text + (it.note ? ` (note: ${it.note})` : ""));
      add(" ", `${t.fg("muted", `${q.header}: `)}${t.fg(a ? "text" : "warning", items.join("; "))}`);
    });
  }

  private renderQuestion(add: (prefix: string, text: string) => void, lines: string[], w: number): void {
    const t = this.theme;
    const { question: q, state: qs } = this.state.current!;
    add(" ", t.bold(t.fg("text", q.question)));
    if (q.context) add(" ", t.fg("muted", q.context));
    if (q.multiSelect) add(" ", t.fg("dim", "Pick any number."));
    lines.push("");

    q.options.forEach((o, i) => {
      const at = qs.cursor === i && !this.editing;
      const picked = qs.picked.has(i);
      const box = q.multiSelect ? (picked ? "[x] " : "[ ] ") : "";
      const mark = !q.multiSelect && picked && qs.answer ? " ✓" : "";
      const rec = o.recommended ? t.fg("warning", "  ★ recommended") : "";
      const label = t.fg(at ? "accent" : "text", `${i + 1}. ${box}${o.label}${mark}`);
      add(at ? t.fg("accent", " > ") : "   ", label + rec);
      if (o.description) add("      ", t.fg("muted", o.description));
      const editingNote = this.editing?.kind === "note" && this.editing.option === i;
      const note = qs.notes.get(i);
      if (note && !editingNote) add("      ", t.fg("accent", `✎ ${note}`));
      if (editingNote) this.renderEditor(add, lines, w, `Note on "${o.label}":`);
    });

    const n = q.options.length;
    const atText = qs.cursor === n && !this.editing;
    const draft = qs.text.trim();
    const textLabel = draft ? `✎ ${draft}` : n === 0 ? "Type your answer…" : "Type your own answer…";
    add(atText ? t.fg("accent", " > ") : "   ", t.fg(atText ? "accent" : draft ? "text" : "muted", `${n + 1}. ${textLabel}`));
    if (this.editing?.kind === "text") this.renderEditor(add, lines, w, "Your answer:");
  }

  private renderEditor(add: (prefix: string, text: string) => void, lines: string[], w: number, title: string): void {
    add("      ", this.theme.fg("muted", title));
    for (const l of this.editor.render(Math.max(1, w - 6))) lines.push(`      ${l}`);
  }

  private help(): string {
    const s = this.state;
    const tabs = s.multi ? " • Tab/←→ question" : "";
    if (this.editing) return `Enter save • Esc back${s.multi ? " • Tab question" : ""}`;
    if (s.onSubmitTab) return `Enter submit${s.answeredCount < s.questions.length ? " (some unanswered)" : ""}${tabs} • Esc cancel`;
    const q = s.current!.question;
    const pick = q.multiSelect ? "Space/1-9 toggle • Enter confirm" : "Enter/1-9 select";
    const note = q.options.length > 0 ? " • n note" : "";
    return `↑↓ move • ${pick}${note}${tabs} • Esc cancel`;
  }
}
