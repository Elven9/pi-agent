import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseFrontMatter } from "./front-matter.ts";
import { readIfExists, type FileReader, type GoalItem, type PlanItem, type ProjectState } from "./load.ts";
import { knownModuleOrder, MODULE_SECTION } from "./module-table.ts";

/**
 * Generated blocks: text between `<!-- pi-agent:generated <name> -->` and
 * `<!-- /pi-agent:generated -->`, rendered from the front matter. Text outside the markers is
 * hand-written and kept.
 *
 * Files and blocks (goal design, "Generated"):
 * - goals/README.md, block `goals`: Goal | Title | Status | Milestones (done/total).
 * - plans/README.md, block `repos`: Repo | Plans | Latest (codename, status), one row per plans/<repo>/ folder.
 * - plans/<repo>/README.md, block `plans`: Codename | Title | Status | Goal | Modules (implemented/total).
 * - goals/<goal>/GOAL.md, blocks `milestones` (checklist) and `repos` (Repo | Need | Design | Status).
 * - plans/<repo>/<codename>/design.md, block `modules`: Module | Summary | Role | Status, one row
 *   per plan/<module>.md, in the order of the existing block (or of the hand-made module table
 *   it replaces), then the other plan files by name. Not rendered while the design or one of its
 *   module plans has invalid front matter.
 * Counts leave dropped items out of the total. Rows are sorted by folder name (codenames start
 * with YYYY-MM, so oldest first); "latest" is the greatest codename.
 */

export const OPEN_PREFIX = "<!-- pi-agent:generated ";
export const CLOSE_MARKER = "<!-- /pi-agent:generated -->";
export const openMarker = (name: string) => `${OPEN_PREFIX}${name} -->`;

/** Block name → content (without markers). */
export type Blocks = Record<string, string>;

export type GeneratedKind = "readme" | "goal" | "design";

/** Where a file's missing blocks go: README at the end, GOAL.md into its sections, design.md into its Module plans section. */
export interface GeneratedFile {
  kind: GeneratedKind;
  /** First line of a new README file (`# goals`, `# plans`, `# <repo>`). */
  title: string;
  blocks: Blocks;
}

const wrap = (name: string, content: string) => `${openMarker(name)}\n${content.replace(/\n+$/, "")}\n${CLOSE_MARKER}`;

function replaceBlock(text: string, name: string, content: string): string | undefined {
  const open = openMarker(name);
  const start = text.indexOf(open);
  if (start === -1) return undefined;
  const end = text.indexOf(CLOSE_MARKER, start + open.length);
  if (end === -1) return undefined;
  return text.slice(0, start) + wrap(name, content) + text.slice(end + CLOSE_MARKER.length);
}

const SECTION_TITLE: Record<string, string> = { milestones: "Milestones", repos: "Repos" };

/** Puts a block into the body of the `## <Title>` section of a GOAL.md body, or appends the section. */
function intoSection(body: string, name: string, content: string): string {
  const heading = SECTION_TITLE[name] ?? name;
  const lines = body.split("\n");
  const at = lines.findIndex((l) => new RegExp(`^## +${heading}\\s*$`, "i").test(l));
  if (at === -1) {
    // Before a later generated section when there is one (Milestones goes above Repos), else at the end.
    const later = Object.keys(SECTION_TITLE).slice(Object.keys(SECTION_TITLE).indexOf(name) + 1);
    const before = lines.findIndex((l) => later.some((n) => new RegExp(`^## +${SECTION_TITLE[n]}\\s*$`, "i").test(l)));
    if (before === -1 || !(name in SECTION_TITLE)) return `${body.replace(/\s+$/, "")}\n\n## ${heading}\n\n${wrap(name, content)}\n`;
    return [...lines.slice(0, before), `## ${heading}`, "", wrap(name, content), "", ...lines.slice(before)].join("\n");
  }
  let end = lines.findIndex((l, i) => i > at && /^#{1,2} /.test(l));
  const next = end === -1 ? [] : lines.slice(end);
  if (end === -1) end = lines.length;
  return [...lines.slice(0, at + 1), "", wrap(name, content), ...(next.length ? ["", ...next] : [""])].join("\n");
}

/**
 * Puts a block at the top of a design's `## Module plans` (or `## Modules`) section, keeping what
 * the section already has below it; the section is appended when missing.
 */
function intoModuleSection(body: string, name: string, content: string): string {
  const lines = body.split("\n");
  const at = lines.findIndex((l) => MODULE_SECTION.test(l));
  if (at === -1) return `${body.replace(/\s+$/, "")}\n\n## Module plans\n\n${wrap(name, content)}\n`;
  const rest = lines.slice(at + 1);
  while (rest.length && rest[0]!.trim() === "") rest.shift();
  return [...lines.slice(0, at + 1), "", wrap(name, content), ...(rest.length ? ["", ...rest] : [""])].join("\n");
}

/**
 * Replaces the blocks in `text`. A block without its marker is added: in a README after the
 * hand-written text (a new, empty file starts with `title`), in a GOAL.md as the body of its
 * `## Milestones` / `## Repos` section (the section is appended when missing), in a design.md at
 * the top of its `## Module plans` section (appended when missing). Idempotent.
 */
export function applyBlocks(text: string, blocks: Blocks, opts: { kind: GeneratedKind; title?: string } = { kind: "readme" }): string {
  const fm = parseFrontMatter(text);
  const head = text.slice(0, text.length - fm.body.length);
  let body = fm.body;
  for (const [name, content] of Object.entries(blocks)) {
    const replaced = replaceBlock(body, name, content);
    if (replaced !== undefined) body = replaced;
    else if (opts.kind === "goal") body = intoSection(body, name, content);
    else if (opts.kind === "design") body = intoModuleSection(body, name, content);
    else if (body.trim() === "") body = `${opts.title ?? "# index"}\n\n${wrap(name, content)}\n`;
    else body = `${body.replace(/\s+$/, "")}\n\n${wrap(name, content)}\n`;
  }
  return head + body;
}

const cell = (s: string) => (s === "" ? "–" : s.replace(/\|/g, "\\|").replace(/\n/g, " "));
const table = (header: string[], rows: string[][]) =>
  [`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");

const statusOf = (item: { data?: { status: string } }) => item.data?.status ?? "invalid";

/** done/total, dropped ones left out. */
const count = (statuses: string[], done: string) => {
  const kept = statuses.filter((s) => s !== "dropped");
  return `${kept.filter((s) => s === done).length}/${kept.length}`;
};

function goalsIndex(goals: GoalItem[]): string {
  if (goals.length === 0) return "None yet.";
  return table(
    ["Goal", "Title", "Status", "Milestones"],
    goals.map((g) => [`[${g.slug}](${g.slug}/GOAL.md)`, g.title, statusOf(g), g.data ? count(g.data.milestones.map((m) => m.status), "done") : "–"]),
  );
}

/** The plans/<repo>/ folders in index order: project.yaml order first, then the others by name. */
export function planRepos(state: ProjectState): string[] {
  const folders = new Set([...state.planFolders]);
  const known = state.repos.map((r) => r.name).filter((n) => folders.has(n));
  return [...known, ...[...folders].filter((f) => !known.includes(f)).sort()];
}

function plansIndex(state: ProjectState): string {
  const repos = planRepos(state);
  if (repos.length === 0) return "None yet.";
  return table(
    ["Repo", "Plans", "Latest"],
    repos.map((repo) => {
      const plans = state.plans.filter((p) => p.repo === repo);
      const latest = plans.at(-1);
      return [
        `[${repo}](${repo}/README.md)`,
        String(plans.length),
        latest ? `[${latest.codename}](${repo}/${latest.codename}/design.md) (${statusOf(latest)})` : "none",
      ];
    }),
  );
}

function repoIndex(plans: PlanItem[]): string {
  if (plans.length === 0) return "None yet.";
  return table(
    ["Codename", "Title", "Status", "Goal", "Modules"],
    plans.map((p) => [
      `[${p.codename}](${p.codename}/design.md)`,
      p.title,
      statusOf(p),
      p.data?.goal ? `[${p.data.goal}](../../goals/${p.data.goal}/GOAL.md)` : "",
      count(p.modules.map(statusOf), "implemented"),
    ]),
  );
}

function milestonesBlock(goal: GoalItem): string {
  const milestones = goal.data!.milestones;
  if (milestones.length === 0) return "None yet.";
  return milestones
    .map((m) => {
      const title = m.status === "dropped" ? `~~${m.title}~~` : m.title;
      return `- [${m.status === "done" ? "x" : " "}] ${title}${m.repos.length ? ` (repos: ${m.repos.join(", ")})` : ""}`;
    })
    .join("\n");
}

function goalReposBlock(state: ProjectState, goal: GoalItem): string {
  const repos = goal.data!.repos;
  if (repos.length === 0) return "None yet.";
  return table(
    ["Repo", "Need", "Design", "Status"],
    repos.map((r) => {
      const plan = r.plan === undefined ? undefined : state.plans.find((p) => p.repo === r.name && p.codename === r.plan);
      const status = r.plan === undefined ? "todo" : plan ? statusOf(plan) : "missing";
      return [r.name, r.need, r.plan ? `[${r.plan}](../../plans/${r.name}/${r.plan}/design.md)` : "", status];
    }),
  );
}

/** A design's modules table: known order first (see the top of this file), then the rest by file name. */
function modulesBlock(plan: PlanItem): string {
  if (plan.modules.length === 0) return "None yet.";
  const byName = new Map(plan.modules.map((m) => [m.name, m]));
  const order = knownModuleOrder(plan.body, byName.keys()).filter((n) => byName.has(n));
  const rest = plan.modules.map((m) => m.name).filter((n) => !order.includes(n));
  return table(
    ["Module", "Summary", "Role", "Status"],
    [...order, ...rest].map((name) => {
      const m = byName.get(name)!;
      return [`[${name}](plan/${name}.md)`, m.data!.summary?.trim() ?? "", m.data!.role, m.data!.status];
    }),
  );
}

/** Every generated file with its blocks, keyed by path relative to the project folder. */
export function renderBlocks(state: ProjectState): Map<string, GeneratedFile> {
  const files = new Map<string, GeneratedFile>();
  files.set("goals/README.md", { kind: "readme", title: "# goals", blocks: { goals: goalsIndex(state.goals) } });
  files.set("plans/README.md", { kind: "readme", title: "# plans", blocks: { repos: plansIndex(state) } });
  for (const repo of planRepos(state)) {
    files.set(`plans/${repo}/README.md`, { kind: "readme", title: `# ${repo}`, blocks: { plans: repoIndex(state.plans.filter((p) => p.repo === repo)) } });
  }
  for (const goal of state.goals) {
    if (!goal.data) continue; // invalid front matter: nothing to render from
    files.set(goal.path, { kind: "goal", title: `# ${goal.slug}`, blocks: { milestones: milestonesBlock(goal), repos: goalReposBlock(state, goal) } });
  }
  for (const plan of state.plans) {
    // Invalid front matter (the design's, or a module's): nothing to render from.
    if (!plan.data || plan.modules.some((m) => !m.data)) continue;
    files.set(plan.path, { kind: "design", title: `# ${plan.codename}`, blocks: { modules: modulesBlock(plan) } });
  }
  return files;
}

/** Each generated file's full content after its blocks are applied to the current text (path → content). */
export async function renderIndexes(state: ProjectState, opts: { read?: FileReader } = {}): Promise<Map<string, string>> {
  const read = opts.read ?? readIfExists;
  const out = new Map<string, string>();
  for (const [path, file] of renderBlocks(state)) {
    const current = (await read(join(state.dir, path))) ?? "";
    out.set(path, applyBlocks(current, file.blocks, { kind: file.kind, title: file.title }));
  }
  return out;
}

/** The generated files whose content differs from the current text (path → wanted content). */
export async function staleIndexes(state: ProjectState, opts: { read?: FileReader } = {}): Promise<Map<string, string>> {
  const read = opts.read ?? readIfExists;
  const stale = new Map<string, string>();
  for (const [path, content] of await renderIndexes(state, { read })) {
    if ((await read(join(state.dir, path))) !== content) stale.set(path, content);
  }
  return stale;
}

/** Writes the stale generated files; returns their paths. */
export async function writeIndexes(state: ProjectState): Promise<string[]> {
  const stale = await staleIndexes(state);
  for (const [path, content] of stale) {
    const abs = join(state.dir, path);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
  return [...stale.keys()];
}
