import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import type { ProjectRepo } from "../project.ts";
import { parseFrontMatter, setFrontMatter } from "./front-matter.ts";
import { CLOSE_MARKER, openMarker, renderIndexes } from "./generated.ts";
import { moduleBlockOrder, moduleTables, type ModuleRow } from "./module-table.ts";
import { CODENAME_PATTERN, loadProjectState, readIfExists, type FileReader } from "./load.ts";
import { GOAL_STATUSES, PLAN_STATUSES } from "./schemas.ts";

/**
 * `/project migrate [--dry-run]` (plan migrate.md): converts a project folder from bullet headers
 * (`- Codename:`, `- Status:`, … right after the `# ` title) to front matter.
 * 1. plans/<repo>/<codename>/design.md: codename, status, repo (the folder name), based_on (the
 *    Based on value split on `; ` outside parentheses, brackets and code; notes kept;
 *    `design [x](…)@sha` becomes `design x@sha`). Target is dropped. Other bullets stay.
 * 2. plan/<module>.md: { role: code-writer, status }; Codename, Status, Design, Main design dropped.
 * 3. A status that is not a plan status is reported and the file skipped.
 * 4. Per-plan READMEs (plans/<repo>/<codename>/README.md) are deleted; in plans/README.md and
 *    plans/<repo>/README.md a table directly under a `## Milestones` heading is dropped.
 * 5. GOAL.md without front matter: status from `- Status:`, repos from the `## Projects` /
 *    `## Repos` table (name, need, plan from a plans/… link; the section becomes `## Repos`),
 *    milestones [].
 * 6. Module tables, also in designs that already have front matter: the hand-made module tables
 *    of a design.md (module-table.ts) are replaced by its generated `modules` block (the one
 *    under "## Module plans" / "## Modules", else the first; the others are removed). Each row's
 *    descriptive cells (not the module name, plan link, status or role; of a "name: description"
 *    module cell the part after the first ": ") joined with " — " become the plan's `summary`
 *    unless it has one. A status or role that differs from the plan's front matter is reported;
 *    the front matter wins. Rows naming a missing plan file keep the tables (reported, skipped).
 * 7. Every generated block is regenerated.
 * Files that already have front matter are not converted again and found tables are gone, so a
 * second run changes nothing. Never commits.
 */

export type MigrateAction = "converted" | "updated" | "deleted" | "generated" | "skipped";

export interface MigrateEntry {
  /** Relative to the project folder. */
  path: string;
  action: MigrateAction;
  detail: string;
}

export interface MigrateResult {
  dir: string;
  dryRun: boolean;
  entries: MigrateEntry[];
}

interface Bullet {
  key?: string;
  value: string;
  /** Line range [start, end), continuation lines included. */
  start: number;
  end: number;
}

/** The bullets of the header block right after the `# ` title (continuation lines are indented). */
function headerBullets(lines: string[]): Bullet[] {
  const title = lines.findIndex((l) => /^# /.test(l));
  if (title === -1) return [];
  let i = title + 1;
  while (i < lines.length && lines[i]!.trim() === "") i++;
  const bullets: Bullet[] = [];
  while (i < lines.length && /^- /.test(lines[i]!)) {
    const start = i;
    const m = /^- ([A-Za-z][A-Za-z ]*?):\s*(.*)$/.exec(lines[i]!);
    const parts = [m ? m[2]! : lines[i]!.slice(2)];
    i++;
    while (i < lines.length && /^\s+\S/.test(lines[i]!)) parts.push(lines[i++]!.trim());
    bullets.push({ ...(m && { key: m[1]!.toLowerCase() }), value: parts.join(" ").trim(), start, end: i });
  }
  return bullets;
}

/** The lines without the removed bullets; when the whole header block goes, the blank lines after it go too. */
function withoutBullets(lines: string[], bullets: Bullet[], removed: Bullet[]): string[] {
  const drop = new Set<number>();
  for (const b of removed) for (let i = b.start; i < b.end; i++) drop.add(i);
  if (removed.length === bullets.length && bullets.length) {
    for (let i = bullets.at(-1)!.end; i < lines.length && lines[i]!.trim() === "" && i < lines.length - 1; i++) drop.add(i);
  }
  return lines.filter((_, i) => !drop.has(i));
}

/** Splits on `;` outside (), [] and `code`. */
export function splitBasedOn(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let code = false;
  let current = "";
  for (const ch of value) {
    if (ch === "`") code = !code;
    else if (!code && (ch === "(" || ch === "[")) depth++;
    else if (!code && (ch === ")" || ch === "]")) depth = Math.max(0, depth - 1);
    if (ch === ";" && depth === 0 && !code) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.replace(/^design\s+\[([^\]]+)\]\([^)]*\)(@[0-9a-f]+)/, "design $1$2"));
}

type Converted = { content: string; detail: string } | { skip: string } | undefined;

const statusWord = (value: string | undefined, allowed: readonly string[]): string | { skip: string } => {
  const word = (value ?? "").trim().toLowerCase();
  if (allowed.includes(word)) return word;
  return { skip: value === undefined ? "no Status bullet" : `status "${value.trim()}" is not one of ${allowed.join(", ")}` };
};

function convertDesign(text: string, repo: string, codename: string): Converted {
  const lines = text.split("\n");
  const bullets = headerBullets(lines);
  const known = bullets.filter((b) => b.key && ["codename", "status", "target", "based on"].includes(b.key));
  if (known.length === 0) return { skip: "no front matter and no header bullets (- Codename:, - Status:, …)" };
  const get = (key: string) => known.find((b) => b.key === key)?.value;
  const status = statusWord(get("status"), PLAN_STATUSES);
  if (typeof status !== "string") return status;
  const basedOn = splitBasedOn(get("based on") ?? "");
  const data = { codename: get("codename") ?? codename, status, repo, based_on: basedOn };
  const content = setFrontMatter(withoutBullets(lines, bullets, known).join("\n"), data);
  return { content, detail: `front matter from the header bullets (status ${status}, ${basedOn.length} based_on entr${basedOn.length === 1 ? "y" : "ies"})` };
}

function convertModule(text: string): Converted {
  const lines = text.split("\n");
  const bullets = headerBullets(lines);
  const known = bullets.filter((b) => b.key && ["codename", "status", "design", "main design"].includes(b.key));
  if (known.length === 0) return { skip: "no front matter and no header bullets (- Codename:, - Status:, …)" };
  const status = statusWord(known.find((b) => b.key === "status")?.value, PLAN_STATUSES);
  if (typeof status !== "string") return status;
  const content = setFrontMatter(withoutBullets(lines, bullets, known).join("\n"), { role: "code-writer", status });
  return { content, detail: `front matter (role code-writer, status ${status})` };
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());

const plainName = (cell: string) => {
  const text = cell.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/`/g, "").trim();
  return text.split("/").filter(Boolean).at(-1) ?? text;
};

function convertGoal(text: string): Converted {
  let lines = text.split("\n");
  const bullets = headerBullets(lines);
  const statusBullet = bullets.find((b) => b.key === "status");
  if (!statusBullet) return { skip: "no front matter and no - Status: bullet" };
  const status = statusWord(statusBullet.value, GOAL_STATUSES);
  if (typeof status !== "string") return status;
  lines = withoutBullets(lines, bullets, [statusBullet]);
  const repos: Array<{ name: string; need: string; plan?: string }> = [];
  const heading = lines.findIndex((l) => /^## +(Projects|Repos)\s*$/i.test(l));
  if (heading !== -1) {
    lines[heading] = "## Repos";
    let i = heading + 1;
    while (i < lines.length && lines[i]!.trim() === "") i++;
    const rows: string[] = [];
    while (i < lines.length && lines[i]!.trim().startsWith("|")) rows.push(lines[i++]!);
    for (const row of rows.slice(2)) {
      const c = cells(row);
      const name = plainName(c[0] ?? "");
      if (!name) continue;
      const plan = c
        .flatMap((cell) => [...cell.matchAll(/plans\/([^)\s#]+)/g)].flatMap((m) => m[1]!.split("/")))
        .find((segment) => CODENAME_PATTERN.test(segment));
      repos.push({ name, need: c[1] || "unknown", ...(plan && { plan }) });
    }
  }
  const content = setFrontMatter(lines.join("\n"), { status, milestones: [], repos });
  return { content, detail: `front matter (status ${status}, ${repos.length} repo(s), no milestones)` };
}

/** Drops a table directly under a `## Milestones` heading (the generated block replaces it). */
function dropMilestoneTable(text: string): string {
  const lines = text.split("\n");
  const heading = lines.findIndex((l) => /^## +Milestones\b/i.test(l));
  if (heading === -1) return text;
  let start = heading + 1;
  while (start < lines.length && lines[start]!.trim() === "") start++;
  let end = start;
  while (end < lines.length && lines[end]!.trim().startsWith("|")) end++;
  if (end === start) return text;
  const rest = lines.slice(end);
  while (rest.length && rest[0]!.trim() === "") rest.shift();
  return [...lines.slice(0, heading + 1), ...(rest.length ? ["", ...rest] : [""])].join("\n");
}

async function subdirs(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort();
}

async function mdFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile() && e.name.endsWith(".md")).map((e) => e.name).sort();
}

/** Migrates the project folder (see the top of this file). With `dryRun`, computes the same report and writes nothing. */
export async function migrateProject(projectDir: string, repos: ProjectRepo[], opts: { dryRun?: boolean } = {}): Promise<MigrateResult> {
  const writes = new Map<string, string>();
  const deletes = new Set<string>();
  const entries: MigrateEntry[] = [];
  const disk = (rel: string) => readIfExists(join(projectDir, rel));
  const current = async (rel: string) => (deletes.has(rel) ? undefined : (writes.get(rel) ?? (await disk(rel))));
  const record = (path: string, result: Converted) => {
    if (!result) return;
    if ("skip" in result) entries.push({ path, action: "skipped", detail: result.skip });
    else {
      writes.set(path, result.content);
      entries.push({ path, action: "converted", detail: result.detail });
    }
  };
  const unmigrated = async (rel: string) => {
    const text = await disk(rel);
    return text !== undefined && parseFrontMatter(text).raw === undefined ? text : undefined;
  };

  for (const repo of await subdirs(join(projectDir, "plans"))) {
    for (const codename of await subdirs(join(projectDir, "plans", repo))) {
      if (codename === "survey") continue;
      const folder = `plans/${repo}/${codename}`;
      const design = await unmigrated(`${folder}/design.md`);
      if (design !== undefined) record(`${folder}/design.md`, convertDesign(design, repo, codename));
      for (const file of await mdFiles(join(projectDir, folder, "plan"))) {
        const text = await unmigrated(`${folder}/plan/${file}`);
        if (text !== undefined) record(`${folder}/plan/${file}`, convertModule(text));
      }
      if ((await disk(`${folder}/README.md`)) !== undefined && (await disk(`${folder}/design.md`)) !== undefined) {
        deletes.add(`${folder}/README.md`);
        entries.push({ path: `${folder}/README.md`, action: "deleted", detail: "per-plan README (it repeats design.md)" });
      }
    }
  }
  const note = (path: string, action: MigrateAction, detail: string) => {
    const entry = entries.find((e) => e.path === path && e.action !== "skipped");
    if (entry && action !== "skipped") entry.detail += `; ${detail}`;
    else entries.push({ path, action, detail });
  };
  for (const repo of await subdirs(join(projectDir, "plans"))) {
    for (const codename of await subdirs(join(projectDir, "plans", repo))) {
      if (codename === "survey") continue;
      const folder = `plans/${repo}/${codename}`;
      const planNames = (await mdFiles(join(projectDir, folder, "plan"))).map((f) => f.slice(0, -3));
      await migrateModuleTable(folder, planNames, { current, write: (path, content) => writes.set(path, content), note });
    }
  }
  for (const rel of ["plans/README.md", ...(await subdirs(join(projectDir, "plans"))).map((r) => `plans/${r}/README.md`)]) {
    const text = await disk(rel);
    if (text === undefined) continue;
    const next = dropMilestoneTable(text);
    if (next !== text) {
      writes.set(rel, next);
      entries.push({ path: rel, action: "updated", detail: "dropped the hand-made milestone table" });
    }
  }
  for (const slug of await subdirs(join(projectDir, "goals"))) {
    const text = await unmigrated(`goals/${slug}/GOAL.md`);
    if (text !== undefined) record(`goals/${slug}/GOAL.md`, convertGoal(text));
  }

  const read: FileReader = (abs) => current(relative(projectDir, abs).split(sep).join("/"));
  const state = await loadProjectState(projectDir, repos, { read });
  for (const [path, content] of await renderIndexes(state, { read })) {
    if ((await current(path)) === content) continue;
    const entry = entries.find((e) => e.path === path && e.action !== "skipped");
    if (entry) entry.detail += "; generated blocks";
    else entries.push({ path, action: "generated", detail: (await current(path)) === undefined ? "new file with generated blocks" : "generated blocks" });
    writes.set(path, content);
  }

  if (!opts.dryRun) {
    for (const [path, content] of writes) {
      await mkdir(dirname(join(projectDir, path)), { recursive: true });
      await writeFile(join(projectDir, path), content);
    }
    for (const path of deletes) await rm(join(projectDir, path), { force: true });
  }
  return { dir: projectDir, dryRun: opts.dryRun === true, entries };
}

interface TableIO {
  current: (path: string) => Promise<string | undefined>;
  write: (path: string, content: string) => void;
  note: (path: string, action: MigrateAction, detail: string) => void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Step 6 for one design (see the top of this file). */
async function migrateModuleTable(folder: string, planNames: string[], io: TableIO): Promise<void> {
  const designPath = `${folder}/design.md`;
  const text = await io.current(designPath);
  if (text === undefined) return;
  const fm = parseFrontMatter(text);
  if (fm.raw === undefined || fm.error) return; // not converted: nothing is generated into it
  const tables = moduleTables(fm.body, planNames);
  if (tables.length === 0) return;
  const rows = tables.flatMap((t) => t.entries);
  const missing = [...new Set(rows.map((r) => r.module).filter((m) => !planNames.includes(m)))];
  if (missing.length) {
    io.note(designPath, "skipped", `module table kept: no plan file for ${missing.map((m) => `plan/${m}.md`).join(", ")}`);
    return;
  }

  // The body: the chosen table becomes the block (its links keep the row order until rendering), the others go.
  const lines = fm.body.split("\n");
  const hasBlock = moduleBlockOrder(fm.body) !== undefined;
  const target = hasBlock ? undefined : (tables.find((t) => t.inSection) ?? tables[0]!);
  const order = [...new Set(rows.map((r) => r.module))];
  for (const t of [...tables].sort((a, b) => b.start - a.start)) {
    if (t === target) {
      lines.splice(t.start, t.end - t.start, openMarker("modules"), ...order.map((m) => `- [${m}](plan/${m}.md)`), CLOSE_MARKER);
      continue;
    }
    let { start, end } = t;
    if ((lines[start - 1] ?? "").trim() === "" && ((lines[end] ?? "").trim() === "" || end === lines.length)) start = Math.max(0, start - 1);
    lines.splice(start, end - start);
  }
  io.write(designPath, text.slice(0, text.length - fm.body.length) + lines.join("\n"));

  // Summaries into the plans; status and role differences reported.
  const byModule = new Map<string, ModuleRow[]>();
  for (const r of rows) byModule.set(r.module, [...(byModule.get(r.module) ?? []), r]);
  const mismatches: string[] = [];
  let summaries = 0;
  for (const [module, moduleRows] of byModule) {
    const planPath = `${folder}/plan/${module}.md`;
    const planText = await io.current(planPath);
    const pfm = planText === undefined ? undefined : parseFrontMatter(planText);
    const data = pfm && pfm.raw !== undefined && !pfm.error && isRecord(pfm.data) ? pfm.data : undefined;
    for (const r of moduleRows) {
      if (r.status !== undefined && data && r.status !== data.status) mismatches.push(`${module} status (table ${r.status}, front matter ${String(data.status ?? "none")})`);
      if (r.role !== undefined && data && r.role !== data.role) mismatches.push(`${module} role (table ${r.role}, front matter ${String(data.role ?? "none")})`);
    }
    const parts = moduleRows.flatMap((r, i) => {
      const text = r.summary.join(" — ");
      if (!text) return [];
      return [i > 0 && r.label ? `${r.label}: ${text}` : text];
    });
    const summary = parts.join(" — ").replace(/\s*\n\s*/g, " ");
    if (!summary) continue;
    if (!data) {
      mismatches.push(`${module} summary not written (the plan has no valid front matter)`);
      continue;
    }
    if (typeof data.summary === "string" && data.summary.trim() !== "") continue;
    io.write(planPath, setFrontMatter(planText!, { ...data, summary }));
    io.note(planPath, "updated", "summary from the design's module table");
    summaries++;
  }
  const removed = tables.length - (target ? 1 : 0);
  const what = target
    ? `module table replaced by the generated modules block${removed ? ` (${removed} other module table${removed === 1 ? "" : "s"} removed)` : ""}`
    : `${tables.length} hand-made module table${tables.length === 1 ? "" : "s"} removed (the modules block exists)`;
  const details = [what, `${summaries} summar${summaries === 1 ? "y" : "ies"} written`];
  if (mismatches.length) details.push(`differs from the plans (front matter kept): ${mismatches.join(", ")}`);
  io.note(designPath, "updated", details.join("; "));
}

/** The per-file report of a migration. */
export function formatMigrateReport(result: MigrateResult): string {
  const changes = result.entries.filter((e) => e.action !== "skipped").length;
  const skipped = result.entries.length - changes;
  if (result.entries.length === 0) return `Project migrate (${result.dir}): nothing to migrate.`;
  const lines = [`Project migrate (${result.dir})${result.dryRun ? ", dry run (nothing written)" : ""}:`];
  for (const e of result.entries) lines.push(`  ${e.path}: ${e.action === "skipped" ? "SKIPPED" : e.action}: ${e.detail}`);
  const verb = result.dryRun ? "would change" : "changed";
  lines.push(`${changes} file(s) ${verb}${skipped ? `, ${skipped} skipped (fix them by hand)` : ""}.${!result.dryRun && changes ? " Review and commit them in the project repo." : ""}`);
  return lines.join("\n");
}
