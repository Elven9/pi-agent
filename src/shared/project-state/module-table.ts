import { CLOSE_MARKER, OPEN_PREFIX, openMarker } from "./generated.ts";

/**
 * The module tables of a plan design (plans/<repo>/<codename>/design.md): the generated
 * `modules` block, and the hand-made tables it replaces (found by /project migrate).
 *
 * A hand-made module table is a markdown table outside code fences and generated blocks whose
 * every row names a module plan: a link to plan/<module>.md (an #anchor allowed) in any cell,
 * or a first column equal to one of the design's plan file names.
 */

/** A markdown table: line range [start, end) in the text it came from. */
export interface MdTable {
  start: number;
  end: number;
  header: string[];
  rows: string[][];
}

/** One row of a hand-made module table, read into the module's facts. */
export interface ModuleRow {
  module: string;
  /** The descriptive cells (not the module name, plan link, status or role), in column order. */
  summary: string[];
  /** The first column when it is neither the module name nor "name: description" (e.g. "API server"). */
  label?: string;
  /** The Status column, or "(status)" after the plan link. */
  status?: string;
  role?: string;
}

export interface ModuleTable extends MdTable {
  entries: ModuleRow[];
  /** Under a "## Module plans" / "## Modules" heading. */
  inSection: boolean;
}

export const MODULE_SECTION = /^## +(Module plans|Modules)\s*$/i;

const PLAN_LINK = /\]\(\s*<?(?:\.\/)?plan\/([^)#?\s>]+)\.md(?:#[^)\s>]*)?>?\s*\)/;
const PLACEHOLDER = /^[-–—]?$/;

export const splitRow = (row: string) =>
  row
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());

const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const isRowLine = (line: string) => /^ {0,3}\|/.test(line);

/** The markdown tables of a text, outside code fences and generated blocks. */
export function markdownTables(text: string): MdTable[] {
  const lines = text.split("\n");
  const tables: MdTable[] = [];
  let fence: string | undefined;
  let generated = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence !== undefined) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = undefined;
      continue;
    }
    if (f) {
      fence = f[1]!;
      continue;
    }
    if (generated) {
      if (line.includes(CLOSE_MARKER)) generated = false;
      continue;
    }
    if (line.includes(OPEN_PREFIX)) {
      generated = !line.includes(CLOSE_MARKER);
      continue;
    }
    if (!isRowLine(line) || !SEPARATOR.test(lines[i + 1] ?? "") || !(lines[i + 1] ?? "").includes("-")) continue;
    const start = i;
    let end = i + 2;
    while (end < lines.length && isRowLine(lines[end]!)) end++;
    tables.push({ start, end, header: splitRow(line), rows: lines.slice(i + 2, end).map(splitRow) });
    i = end - 1;
  }
  return tables;
}

const unescape = (s: string) => s.replace(/\\\|/g, "|").trim();
const plain = (cell: string) => cell.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/`/g, "").trim();

/** The plan file a row names: a plan/<x>.md link in any cell, else a first column equal to a plan name. */
function rowModule(row: string[], planNames: ReadonlySet<string>): string | undefined {
  for (const cell of row) {
    const m = PLAN_LINK.exec(cell);
    if (m) return decodeURIComponentSafe(m[1]!.split("/").at(-1)!);
  }
  const first = plain(row[0] ?? "");
  return planNames.has(first) ? first : undefined;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function readRow(header: string[], row: string[], module: string): ModuleRow {
  const h = header.map((c) => plain(c).toLowerCase());
  const moduleCol = Math.max(0, h.findIndex((c) => c === "module" || c === "modules"));
  const out: ModuleRow = { module, summary: [] };
  row.forEach((raw, i) => {
    const cell = unescape(raw);
    const kind = h[i] ?? "";
    const link = PLAN_LINK.test(cell);
    if (link) {
      const after = /\]\([^)]*\)\s*\(([A-Za-z]+)\)/.exec(cell);
      if (after && out.status === undefined) out.status = after[1]!.toLowerCase();
    }
    if (PLACEHOLDER.test(cell)) return;
    if (kind === "status") {
      out.status = cell.split(/\s/)[0]!.toLowerCase();
      return;
    }
    if (kind === "role") {
      out.role = cell;
      return;
    }
    if (kind === "plan" || kind === "plans" || link) return;
    if (i === moduleCol) {
      const colon = cell.indexOf(": ");
      if (colon !== -1) {
        const rest = cell.slice(colon + 2).trim();
        if (rest) out.summary.push(rest);
      } else if (plain(cell) !== module) out.label = cell;
      return;
    }
    out.summary.push(cell);
  });
  return out;
}

/** The hand-made module tables of a design body (see the top of this file). */
export function moduleTables(body: string, planNames: Iterable<string>): ModuleTable[] {
  const names = new Set(planNames);
  const lines = body.split("\n");
  const out: ModuleTable[] = [];
  for (const t of markdownTables(body)) {
    if (t.rows.length === 0) continue;
    const modules = t.rows.map((r) => rowModule(r, names));
    if (modules.some((m) => m === undefined)) continue;
    let heading = "";
    for (let i = t.start - 1; i >= 0; i--) {
      if (/^#{1,2} /.test(lines[i]!)) {
        heading = lines[i]!;
        break;
      }
    }
    out.push({ ...t, inSection: MODULE_SECTION.test(heading), entries: t.rows.map((r, i) => readRow(t.header, r, modules[i]!)) });
  }
  return out;
}

/** The module names in the order of the body's `modules` block (its plan/<x>.md links); undefined without a block. */
export function moduleBlockOrder(body: string): string[] | undefined {
  const open = body.indexOf(openMarker("modules"));
  if (open === -1) return undefined;
  const end = body.indexOf(CLOSE_MARKER, open);
  const block = body.slice(open, end === -1 ? body.length : end);
  const names: string[] = [];
  for (const m of block.matchAll(new RegExp(PLAN_LINK.source, "g"))) {
    const name = decodeURIComponentSafe(m[1]!.split("/").at(-1)!);
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/** The module order known from the design: its `modules` block, else its hand-made tables, else none. */
export function knownModuleOrder(body: string, planNames: Iterable<string>): string[] {
  const fromBlock = moduleBlockOrder(body);
  if (fromBlock) return fromBlock;
  const names: string[] = [];
  for (const t of moduleTables(body, planNames)) for (const e of t.entries) if (!names.includes(e.module)) names.push(e.module);
  return names;
}
