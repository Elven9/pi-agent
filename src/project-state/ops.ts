import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ProjectRepo } from "../shared/project.ts";
import { execSyncCommand, type SyncRunner } from "../shared/project-sync.ts";
import {
  checkProject,
  checkTransition,
  CLOSE_MARKER,
  CODENAME_PATTERN,
  findPlan,
  formatProblem,
  gatherFacts,
  loadProjectState,
  openMarker,
  parseFrontMatter,
  planBranch,
  repoFacts,
  setFrontMatter,
  transitionPlan,
  writeIndexes,
  type DesignData,
  type Finding,
  type GoalData,
  type GoalItem,
  type ModuleData,
  type PlanItem,
  type PlanStatus,
  type ProjectState,
  type RepoFacts,
  type StateFile,
} from "../shared/project-state/index.ts";
import { pickCodename, yearMonth } from "./codename.ts";

/**
 * What the state tools do, without pi: read the state, check it, and the writing operations
 * (update, create goal, create plan). Each writing operation returns the paths it wrote
 * (relative to the project folder) and the commit subject; the extension commits them.
 */

export interface Project {
  dir: string;
  repos: ProjectRepo[];
}

/** A write: the paths it touched and the commit subject. */
export interface WriteResult {
  paths: string[];
  message: string;
  /** What was done, one line each. */
  summary: string[];
  /** Commit body lines (before the Agent trailer); none for a subject-only commit. */
  body?: string[];
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MODULE_NAME = /^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/;

const done = (s: string) => s === "implemented" || s === "dropped";

// ---------------------------------------------------------------------------------------------
// project_state

export interface StateSummary {
  goals: Array<{
    slug: string;
    title: string;
    status: string;
    milestones: Array<{ id: string; title: string; status: string; repos: string[] }>;
    repos: Array<{ name: string; need: string; plan?: string; status: string }>;
  }>;
  plans: Array<{
    repo: string;
    codename: string;
    title: string;
    status: string;
    goal?: string;
    branch: string;
    modules: Array<{ name: string; role: string; status: string }>;
  }>;
  repos: Array<{ name: string; path: string } & RepoFacts>;
  /** Files with invalid or missing front matter (project_check has the details). */
  problems: number;
}

const status = (item: { data?: { status: string } }) => item.data?.status ?? "invalid";

/** The project state, optionally narrowed to one goal (and its plans) or one repo (its plans and clone). */
export async function stateSummary(project: Project, filter: { goal?: string; repo?: string }, run: SyncRunner = execSyncCommand): Promise<StateSummary> {
  const state = await loadProjectState(project.dir, project.repos);
  if (filter.goal !== undefined && !state.goals.some((g) => g.slug === filter.goal)) {
    throw new Error(`No goal ${filter.goal} (goals: ${state.goals.map((g) => g.slug).join(", ") || "none"})`);
  }
  if (filter.repo !== undefined && !project.repos.some((r) => r.name === filter.repo) && !state.planFolders.includes(filter.repo)) {
    throw new Error(`No repo ${filter.repo} (repos: ${project.repos.map((r) => r.name).join(", ") || "none"})`);
  }
  const goals = state.goals.filter((g) => filter.goal === undefined || g.slug === filter.goal);
  const plans = state.plans.filter(
    (p) => (filter.repo === undefined || p.repo === filter.repo) && (filter.goal === undefined || p.data?.goal === filter.goal),
  );
  const repos: StateSummary["repos"] = [];
  for (const r of project.repos) {
    if (filter.repo !== undefined && r.name !== filter.repo) continue;
    if (filter.goal !== undefined && !goals.some((g) => g.data?.repos.some((e) => e.name === r.name))) continue;
    repos.push({ name: r.name, path: r.relPath, ...(await repoFacts(r.path, r.branch, run)) });
  }
  const problems = new Set(
    [...state.problems, ...state.goals.flatMap((g) => [...g.problems, ...(g.design?.problems ?? [])]), ...state.plans.flatMap((p) => [...p.problems, ...p.modules.flatMap((m) => m.problems)])].map(
      (p) => p.path,
    ),
  ).size;
  return {
    goals: goals.map((g) => ({
      slug: g.slug,
      title: g.title,
      status: status(g),
      milestones: (g.data?.milestones ?? []).map((m) => ({ id: m.id, title: m.title, status: m.status, repos: m.repos })),
      repos: (g.data?.repos ?? []).map((e) => {
        const plan = e.plan === undefined ? undefined : findPlan(state, e.name, e.plan);
        return { ...e, status: e.plan === undefined ? "todo" : plan ? status(plan) : "missing" };
      }),
    })),
    plans: plans.map((p) => ({
      repo: p.repo,
      codename: p.codename,
      title: p.title,
      status: status(p),
      ...(p.data?.goal !== undefined && { goal: p.data.goal }),
      branch: planBranch(p),
      modules: p.modules.map((m) => ({ name: m.name, role: m.data?.role ?? "?", status: status(m) })),
    })),
    repos,
    problems,
  };
}

function repoLine(r: StateSummary["repos"][number]): string {
  if (!r.cloned) return `- ${r.name} (${r.path}): not cloned`;
  const parts = [`branch ${r.branch ?? "detached"}`];
  if (r.defaultBranch) parts.push(`default ${r.defaultBranch}`);
  if (r.upstream) parts.push(`ahead ${r.ahead}, behind ${r.behind} ${r.upstream}`);
  else parts.push("no upstream");
  parts.push(r.dirty ? "dirty" : "clean");
  return `- ${r.name} (${r.path}): ${parts.join(", ")}`;
}

export function formatState(dir: string, s: StateSummary): string {
  const lines = [`Project ${dir}`, "", "Goals:"];
  if (s.goals.length === 0) lines.push("  none");
  for (const g of s.goals) {
    lines.push(`- ${g.slug} (${g.status}): ${g.title || "untitled"}`);
    for (const m of g.milestones) lines.push(`    milestone ${m.id} (${m.status}): ${m.title}${m.repos.length ? ` [${m.repos.join(", ")}]` : ""}`);
    for (const r of g.repos) lines.push(`    repo ${r.name}: ${r.need} -> ${r.plan ?? "no plan"} (${r.status})`);
  }
  lines.push("", "Plans:");
  if (s.plans.length === 0) lines.push("  none");
  for (const p of s.plans) {
    lines.push(`- ${p.repo}/${p.codename} (${p.status}): ${p.title || "untitled"}${p.goal ? ` [goal ${p.goal}]` : ""} [branch ${p.branch}]`);
    for (const m of p.modules) lines.push(`    module ${m.name} (${m.role}, ${m.status})`);
  }
  lines.push("", "Repos:");
  if (s.repos.length === 0) lines.push("  none");
  for (const r of s.repos) lines.push(repoLine(r));
  if (s.problems) lines.push("", `${s.problems} file${s.problems === 1 ? " has" : "s have"} invalid front matter: run project_check.`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// project_check / project_fix

export async function checkFindings(project: Project, run: SyncRunner = execSyncCommand): Promise<{ state: ProjectState; findings: Finding[] }> {
  const state = await loadProjectState(project.dir, project.repos);
  return { state, findings: checkProject(state, await gatherFacts(state, { run })) };
}

export function formatFindings(findings: readonly Finding[]): string {
  if (findings.length === 0) return "No drift: the project state is consistent.";
  const fixable = findings.filter((f) => f.fixable).length;
  const lines = [`${findings.length} finding${findings.length === 1 ? "" : "s"}, ${fixable} fixable with project_fix:`];
  const kinds = [...new Set(findings.map((f) => f.kind))];
  for (const kind of kinds) {
    const group = findings.filter((f) => f.kind === kind);
    lines.push("", `${kind}${group[0]!.fixable ? " (fixable)" : ""}:`);
    for (const f of group) lines.push(`- ${f.path}: ${f.message}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// project_update

export interface UpdateTarget {
  goal?: string;
  milestone?: string;
  plan?: string;
  module?: string;
}

export interface UpdateRequest {
  target: UpdateTarget;
  status?: string;
  decision?: string;
  repo?: { name: string; need?: string; plan?: string };
}

/** The file's data, or an error naming its front matter problems. */
function dataOf<T>(file: StateFile<T>): T {
  if (file.data) return file.data;
  throw new Error(`${file.path} has invalid front matter; fix it first:\n${file.problems.map((p) => `- ${formatProblem(p)}`).join("\n")}`);
}

/** Puts `- <decision>` at the end of the body's `## Decisions` section (added before `## Open questions`, or at the end, when missing). */
export function appendDecision(body: string, decision: string): string {
  const bullet = `- ${decision.trim().replace(/\s*\n\s*/g, " ")}`;
  const lines = body.split("\n");
  const at = lines.findIndex((l) => /^## +Decisions\s*$/i.test(l));
  if (at === -1) {
    const open = lines.findIndex((l) => /^## +Open questions\s*$/i.test(l));
    if (open !== -1) return [...lines.slice(0, open), "## Decisions", "", bullet, "", ...lines.slice(open)].join("\n");
    return `${body.replace(/\s*$/, "")}\n\n## Decisions\n\n${bullet}\n`;
  }
  let end = lines.findIndex((l, i) => i > at && /^#{1,2} /.test(l));
  if (end === -1) end = lines.length;
  let last = end - 1;
  while (last > at && lines[last]!.trim() === "") last--;
  // Drop the template's placeholder bullet.
  const kept = lines.slice(at + 1, last + 1).filter((l) => l.trim() !== "- <decision>: <reason>");
  const section = kept.some((l) => l.trim() !== "") ? [...kept, bullet] : ["", bullet];
  const rest = lines.slice(end);
  return [...lines.slice(0, at + 1), ...section, ...(rest.length ? ["", ...rest] : [""])].join("\n");
}

async function writeFrontMatter(dir: string, file: { path: string }, data: object, body?: (b: string) => string): Promise<void> {
  const abs = join(dir, file.path);
  let text = setFrontMatter(await readFile(abs, "utf8"), data as Record<string, unknown>);
  if (body) {
    const rest = parseFrontMatter(text).body;
    text = text.slice(0, text.length - rest.length) + body(rest);
  }
  await writeFile(abs, text);
}

function parsePlanRef(ref: string): { repo: string; codename: string } {
  const m = /^([^/\s]+)\/([^/\s]+)$/.exec(ref.trim());
  if (!m) throw new Error(`plan must be "<repo>/<codename>", got ${JSON.stringify(ref)}`);
  return { repo: m[1]!, codename: m[2]! };
}

function findGoal(state: ProjectState, slug: string): GoalItem {
  const goal = state.goals.find((g) => g.slug === slug);
  if (!goal) throw new Error(`No goal ${slug} (goals: ${state.goals.map((g) => g.slug).join(", ") || "none"})`);
  return goal;
}

function planOf(state: ProjectState, ref: string): PlanItem {
  const { repo, codename } = parsePlanRef(ref);
  const plan = findPlan(state, repo, codename);
  if (!plan) throw new Error(`No plan plans/${repo}/${codename}/ (plans of ${repo}: ${state.plans.filter((p) => p.repo === repo).map((p) => p.codename).join(", ") || "none"})`);
  return plan;
}

/** At most this many items in one project_update call. */
export const MAX_UPDATES = 50;

/** The tool's parameters: one change (target, status?, decision?, repo?) or a batch (updates). */
export interface UpdateParams extends Partial<UpdateRequest> {
  updates?: UpdateRequest[];
}

/** One applied item of a batch. */
export interface UpdateItem {
  /** Its index in updates (0 for the single form). */
  index: number;
  target: UpdateTarget;
  /** The commit scope: goal(<slug>) or docs(<codename>). */
  scope: { kind: "goal" | "docs"; name: string };
  /** What changed, e.g. "module m: ready → implementing". */
  line: string;
  /** The single-item commit subject's part, e.g. "module m implementing". */
  subject: string;
}

export interface UpdateResult extends WriteResult {
  items: UpdateItem[];
}

/** A file the batch changes: its final front matter is the item's data; bodies edit the body in order. */
interface Pending {
  file: StateFile<unknown>;
  bodies: Array<(body: string) => string>;
}

const touch = (pending: Map<string, Pending>, file: StateFile<unknown>, body?: (b: string) => string) => {
  const entry = pending.get(file.path) ?? { file, bodies: [] };
  pending.set(file.path, entry);
  if (body) entry.bodies.push(body);
};

/** The request's shape, before looking at the state. */
function checkRequest(req: UpdateRequest): void {
  const { target } = req;
  if (target === undefined || target === null || typeof target !== "object") throw new Error("target is missing");
  if ((target.goal === undefined) === (target.plan === undefined)) throw new Error("target needs exactly one of goal or plan");
  if (target.milestone !== undefined && target.goal === undefined) throw new Error("target.milestone goes with target.goal");
  if (target.module !== undefined && target.plan === undefined) throw new Error("target.module goes with target.plan");
  if (req.status === undefined && req.decision === undefined && req.repo === undefined) throw new Error("nothing to change: give status, decision or repo");
  if (target.plan !== undefined && (req.decision !== undefined || req.repo !== undefined)) {
    throw new Error("decision and repo change a goal: use target {goal}");
  }
  if (target.plan !== undefined && req.status === undefined) throw new Error("a plan target needs status");
  if (req.decision !== undefined && req.decision.trim() === "") throw new Error("decision is empty");
}

/** The batch of the params: the single form is a batch of one; both forms, or neither, is an error. */
function batchOf(params: UpdateParams): { reqs: UpdateRequest[]; indexed: boolean } {
  const single = params.target !== undefined || params.status !== undefined || params.decision !== undefined || params.repo !== undefined;
  if (params.updates !== undefined) {
    if (single) throw new Error("give either updates or the single form (target, status, decision, repo), not both");
    if (!Array.isArray(params.updates) || params.updates.length === 0) throw new Error("updates needs at least one item");
    if (params.updates.length > MAX_UPDATES) throw new Error(`updates takes at most ${MAX_UPDATES} items, got ${params.updates.length}`);
    return { reqs: params.updates, indexed: true };
  }
  if (params.target === undefined) throw new Error("give target (one change) or updates (several changes)");
  const { target, status, decision, repo } = params;
  return { reqs: [{ target, ...(status !== undefined && { status }), ...(decision !== undefined && { decision }), ...(repo !== undefined && { repo }) }], indexed: false };
}

/**
 * Applies one request to the in-memory state (the items before it already applied): validates it,
 * changes the items' data and records the files to write. Throws the reason when it is invalid.
 */
function applyUpdate(project: Project, state: ProjectState, req: UpdateRequest, pending: Map<string, Pending>): Omit<UpdateItem, "index" | "target"> {
  const { target } = req;
  const parts: Array<{ subject: string; line: string }> = [];
  if (target.goal !== undefined) {
    const goal = findGoal(state, target.goal);
    const data: GoalData = structuredClone(dataOf(goal));
    if (req.status !== undefined) {
      if (target.milestone !== undefined) {
        const m = data.milestones.find((x) => x.id === target.milestone);
        if (!m) throw new Error(`Goal ${goal.slug} has no milestone ${target.milestone} (milestones: ${data.milestones.map((x) => x.id).join(", ") || "none"})`);
        const error = checkTransition("milestone", m.status, req.status);
        if (error) throw new Error(`milestone ${m.id}: ${error}`);
        parts.push({ subject: `milestone ${m.id} ${req.status}`, line: `milestone ${m.id}: ${m.status} → ${req.status}` });
        m.status = req.status as typeof m.status;
      } else {
        const error = checkTransition("goal", data.status, req.status);
        if (error) throw new Error(`goal ${goal.slug}: ${error}`);
        if (req.status === "done") {
          const open = data.milestones.filter((m) => !["done", "dropped"].includes(m.status));
          if (open.length) throw new Error(`goal ${goal.slug} can't be done: milestones are not done or dropped: ${open.map((m) => `${m.id} (${m.status})`).join(", ")} (set them first)`);
        }
        parts.push({ subject: `goal ${req.status}`, line: `goal: ${data.status} → ${req.status}` });
        data.status = req.status as GoalData["status"];
      }
    }
    if (req.repo !== undefined) {
      const { name, need, plan } = req.repo;
      if (!project.repos.some((r) => r.name === name)) {
        throw new Error(`repo ${name} is not in project.yaml (repos: ${project.repos.map((r) => r.name).join(", ") || "none"}); add it with project_repo_add`);
      }
      if (plan !== undefined) {
        const p = findPlan(state, name, plan);
        if (!p) throw new Error(`No plan plans/${name}/${plan}/: create it with plan_create`);
        const pd = dataOf(p);
        if (pd.goal !== undefined && pd.goal !== goal.slug) throw new Error(`plan ${name}/${plan} belongs to goal ${pd.goal}, not ${goal.slug}`);
        if (pd.goal === undefined) {
          p.data = { ...pd, goal: goal.slug };
          touch(pending, p);
        }
      }
      const entry = data.repos.find((e) => e.name === name && (plan === undefined || e.plan === undefined || e.plan === plan)) ?? data.repos.find((e) => e.name === name);
      if (entry) {
        if (need !== undefined) entry.need = need;
        if (plan !== undefined) entry.plan = plan;
        parts.push({ subject: `repo ${name} updated`, line: `repo ${name} updated` });
      } else {
        if (need === undefined || need.trim() === "") throw new Error(`repo ${name} is new in goal ${goal.slug}: give its need`);
        data.repos.push({ name, need, ...(plan !== undefined && { plan }) });
        parts.push({ subject: `repo ${name} added`, line: `repo ${name} added` });
      }
    }
    if (req.decision !== undefined) parts.push({ subject: "decision added", line: `decision: ${oneLine(req.decision)}` });
    goal.data = data;
    touch(pending, goal, req.decision !== undefined ? (b) => appendDecision(b, req.decision!) : undefined);
    return { scope: { kind: "goal", name: goal.slug }, subject: parts.map((x) => x.subject).join(", "), line: parts.map((x) => x.line).join(", ") };
  }
  const plan = planOf(state, target.plan!);
  const to = req.status! as PlanStatus;
  if (target.module !== undefined) {
    const mod = plan.modules.find((m) => m.name === target.module);
    if (!mod) throw new Error(`Plan ${plan.repo}/${plan.codename} has no module ${target.module} (modules: ${plan.modules.map((m) => m.name).join(", ") || "none"})`);
    const from = dataOf(mod).status;
    const next = transitionPlan<ModuleData>(dataOf(mod), to);
    if ("error" in next) throw new Error(`module ${mod.name}: ${next.error}`);
    mod.data = next.data;
    touch(pending, mod);
    return { scope: { kind: "docs", name: plan.codename }, subject: `module ${mod.name} ${to}`, line: `module ${mod.name}: ${from} → ${to}` };
  }
  const data = dataOf(plan);
  if (to === "implemented") {
    const open = plan.modules.filter((m) => !m.data || !done(m.data.status));
    if (open.length) throw new Error(`the design can't be implemented: modules are not implemented or dropped: ${open.map((m) => `${m.name} (${status(m)})`).join(", ")} (set the modules first)`);
  }
  const next = transitionPlan<DesignData>(data, to);
  if ("error" in next) throw new Error(`design: ${next.error}`);
  plan.data = next.data;
  touch(pending, plan);
  return { scope: { kind: "docs", name: plan.codename }, subject: `design ${to}`, line: `design: ${data.status} → ${to}` };
}

const oneLine = (s: string) => s.trim().replace(/\s*\n\s*/g, " ");

/**
 * Validated state changes (see the plan: project_update), one or a batch. The items apply in order
 * to an in-memory copy of the state, each validated against the state the items before it left;
 * when any item fails nothing is written and the error names it (updates[<index>]). Then every
 * touched file is written once, the generated blocks and indexes are regenerated once, and the
 * result carries one commit subject and, for several items, a body line per item.
 */
export async function updateState(project: Project, params: UpdateParams): Promise<UpdateResult> {
  const { reqs, indexed } = batchOf(params);
  const state = await loadProjectState(project.dir, project.repos);
  const pending = new Map<string, Pending>();
  const items: UpdateItem[] = [];
  for (const [index, req] of reqs.entries()) {
    try {
      checkRequest(req);
      items.push({ index, target: req.target, ...applyUpdate(project, state, req, pending) });
    } catch (err) {
      if (!indexed) throw err;
      throw new Error(`updates[${index}] (${describeTarget(req?.target)}): ${(err as Error).message}; nothing was written`);
    }
  }
  // Render every file before writing any: a file that can't be rendered writes nothing.
  const texts: Array<[string, string]> = [];
  for (const [path, { file, bodies }] of pending) {
    let text = setFrontMatter(await readFile(join(project.dir, path), "utf8"), file.data as Record<string, unknown>);
    if (bodies.length) {
      const rest = parseFrontMatter(text).body;
      text = text.slice(0, text.length - rest.length) + bodies.reduce((b, f) => f(b), rest);
    }
    texts.push([path, text]);
  }
  for (const [path, text] of texts) await writeFile(join(project.dir, path), text);
  const paths = texts.map(([path]) => path);
  for (const path of await writeIndexes(await loadProjectState(project.dir, project.repos))) if (!paths.includes(path)) paths.push(path);

  const scopes = new Set(items.map((i) => `${i.scope.kind}(${i.scope.name})`));
  const many = scopes.size > 1;
  const lines = items.map((i) => (many ? `${i.scope.name} ${i.line}` : i.line));
  const first = items[0]!;
  const message =
    items.length === 1
      ? `${first.scope.kind}(${first.scope.name}): ${first.subject}`
      : `${many ? "chore(project)" : [...scopes][0]}: ${items.length} state updates`;
  return { paths, message, summary: lines, items, ...(items.length > 1 && { body: lines.map((l) => `- ${l}`) }) };
}

const describeTarget = (t: UpdateTarget | undefined) =>
  !t || typeof t !== "object"
    ? "no target"
    : t.goal !== undefined
      ? `goal ${t.goal}${t.milestone !== undefined ? ` milestone ${t.milestone}` : ""}`
      : t.plan !== undefined
        ? `${t.module !== undefined ? `module ${t.module} of ` : "design "}${t.plan}`
        : "bad target";

// ---------------------------------------------------------------------------------------------
// goal_create

export interface GoalCreateRequest {
  slug: string;
  title: string;
  goal: string;
  done_when: string[];
  repos?: Array<{ name: string; need: string }>;
}

export async function createGoal(project: Project, req: GoalCreateRequest, now: Date): Promise<WriteResult & { folder: string }> {
  if (!SLUG.test(req.slug)) throw new Error(`slug must be kebab-case words (a-z, 0-9), got ${JSON.stringify(req.slug)}`);
  if (/^\d{4}-\d{2}(-|$)/.test(req.slug)) throw new Error("slug without the YYYY-MM prefix: goal_create adds it");
  if (req.title.trim() === "") throw new Error("title is empty");
  if (req.done_when.length === 0) throw new Error("done_when needs at least one criterion");
  const existing = (await readdir(join(project.dir, "goals"), { withFileTypes: true }).catch(() => []))
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const clash = existing.find((name) => name === req.slug || name.replace(/^\d{4}-\d{2}-/, "") === req.slug);
  if (clash) throw new Error(`A goal with the slug ${req.slug} already exists: goals/${clash}/`);
  const repos = req.repos ?? [];
  for (const r of repos) {
    if (!project.repos.some((x) => x.name === r.name)) throw new Error(`repo ${r.name} is not in project.yaml; add it with project_repo_add`);
  }
  const folder = `${yearMonth(now)}-${req.slug}`;
  const path = `goals/${folder}/GOAL.md`;
  const body = [
    `# ${req.title.trim()}`,
    "",
    "## Goal",
    req.goal.trim(),
    "",
    "## Done when",
    ...req.done_when.map((c) => `- ${c.trim()}`),
    "",
    "## Milestones",
    "",
    "## Repos",
    "",
    "## Decisions",
    "",
    "## Open questions",
    "",
  ].join("\n");
  const data = { status: "active", milestones: [], repos: repos.map((r) => ({ name: r.name, need: r.need })) };
  await mkdir(join(project.dir, dirname(path)), { recursive: true });
  await writeFile(join(project.dir, path), setFrontMatter(body, data));
  const paths = [path];
  for (const p of await writeIndexes(await loadProjectState(project.dir, project.repos))) if (!paths.includes(p)) paths.push(p);
  return { folder, paths, message: `goal(${folder}): create goal`, summary: [`created ${path}`] };
}

// ---------------------------------------------------------------------------------------------
// plan_create

export interface PlanCreateRequest {
  repo: string;
  title: string;
  goal?: string;
  codename?: string;
  based_on?: string[];
  modules: Array<{ name: string; role?: string; summary?: string }>;
}

/** Every codename used under plans/ (any repo folder). */
async function takenCodenames(dir: string): Promise<Set<string>> {
  const taken = new Set<string>();
  const sub = async (p: string) => (await readdir(p, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const repo of await sub(join(dir, "plans"))) for (const name of await sub(join(dir, "plans", repo))) taken.add(name);
  return taken;
}

export async function createPlan(
  project: Project,
  req: PlanCreateRequest,
  opts: { now: Date; run?: SyncRunner; random?: () => number },
): Promise<WriteResult & { codename: string }> {
  const run = opts.run ?? execSyncCommand;
  const repo = project.repos.find((r) => r.name === req.repo);
  if (!repo) throw new Error(`repo ${req.repo} is not in project.yaml (repos: ${project.repos.map((r) => r.name).join(", ") || "none"}); add it with project_repo_add`);
  if (req.title.trim() === "") throw new Error("title is empty");
  const names = new Set<string>();
  for (const m of req.modules) {
    if (!MODULE_NAME.test(m.name)) throw new Error(`module name ${JSON.stringify(m.name)}: use letters, digits and . _ - (it is the file name)`);
    if (names.has(m.name)) throw new Error(`module ${m.name} is given twice`);
    names.add(m.name);
    if (m.role !== undefined && m.role.trim() === "") throw new Error(`module ${m.name}: role is empty`);
    if (m.summary !== undefined && /\n/.test(m.summary.trim())) throw new Error(`module ${m.name}: summary is one line`);
  }
  const state = await loadProjectState(project.dir, project.repos);
  let goal: GoalItem | undefined;
  if (req.goal !== undefined) {
    goal = findGoal(state, req.goal);
    dataOf(goal);
  }
  const taken = await takenCodenames(project.dir);
  let codename: string;
  if (req.codename !== undefined) {
    if (!CODENAME_PATTERN.test(req.codename)) throw new Error(`codename must look like <YYYY-MM>-<adjective>-<noun>, got ${JSON.stringify(req.codename)}`);
    if (taken.has(req.codename)) throw new Error(`codename ${req.codename} is already used under plans/`);
    codename = req.codename;
  } else {
    codename = pickCodename(opts.now, taken, opts.random);
  }
  let basedOn = req.based_on;
  if (basedOn === undefined || basedOn.length === 0) {
    const head = await run("git", ["-C", repo.path, "rev-parse", "HEAD"]).then(
      (o) => o.trim(),
      () => undefined,
    );
    if (!head) throw new Error(`${repo.relPath} is not cloned (or has no commit): run project_sync, or give based_on`);
    basedOn = [`${repo.name}@${head}`];
  }
  const folder = `plans/${repo.name}/${codename}`;
  const modules = req.modules.map((m) => ({ name: m.name, role: m.role?.trim() || "code-writer", summary: m.summary?.trim() || undefined }));
  const design = { codename, status: "draft", repo: repo.name, based_on: basedOn, ...(goal && { goal: goal.slug }) };
  const designBody = [
    `# ${repo.name}: ${req.title.trim()}`,
    "",
    "## Goal",
    "",
    "## Scope",
    "",
    "## Architecture",
    "",
    "## Module plans",
    "",
    // Filled by writeIndexes below; the links keep the modules in the order given.
    openMarker("modules"),
    ...modules.map((m) => `- [${m.name}](plan/${m.name}.md)`),
    CLOSE_MARKER,
    "",
  ].join("\n");
  const paths: string[] = [];
  await mkdir(join(project.dir, folder, "plan"), { recursive: true });
  await writeFile(join(project.dir, folder, "design.md"), setFrontMatter(designBody, design));
  paths.push(`${folder}/design.md`);
  for (const m of modules) {
    const path = `${folder}/plan/${m.name}.md`;
    await writeFile(join(project.dir, path), setFrontMatter(`# Plan: ${m.name}\n`, { role: m.role, status: "draft", summary: m.summary }));
    paths.push(path);
  }
  if (goal) {
    const data: GoalData = structuredClone(goal.data!);
    const open = data.repos.find((e) => e.name === repo.name && e.plan === undefined);
    if (open) open.plan = codename;
    else data.repos.push({ name: repo.name, need: req.title.trim(), plan: codename });
    await writeFrontMatter(project.dir, goal, data);
    paths.push(goal.path);
  }
  for (const p of await writeIndexes(await loadProjectState(project.dir, project.repos))) if (!paths.includes(p)) paths.push(p);
  return { codename, paths, message: `docs(${codename}): create plan`, summary: [`created ${folder}/ (design.md${modules.length ? ` and ${modules.length} module plan${modules.length === 1 ? "" : "s"}` : ""})`] };
}
