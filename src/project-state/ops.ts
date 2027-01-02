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

/** One validated state change (see the plan: project_update). Writes the files and regenerates the blocks. */
export async function updateState(project: Project, req: UpdateRequest): Promise<WriteResult> {
  const { target } = req;
  if ((target.goal === undefined) === (target.plan === undefined)) throw new Error("target needs exactly one of goal or plan");
  if (target.milestone !== undefined && target.goal === undefined) throw new Error("target.milestone goes with target.goal");
  if (target.module !== undefined && target.plan === undefined) throw new Error("target.module goes with target.plan");
  if (req.status === undefined && req.decision === undefined && req.repo === undefined) throw new Error("nothing to change: give status, decision or repo");
  if (target.plan !== undefined && (req.decision !== undefined || req.repo !== undefined)) {
    throw new Error("decision and repo change a goal: use target {goal}");
  }
  if (req.decision !== undefined && req.decision.trim() === "") throw new Error("decision is empty");
  const state = await loadProjectState(project.dir, project.repos);
  const paths: string[] = [];
  const summary: string[] = [];
  let message: string;

  if (target.goal !== undefined) {
    const goal = findGoal(state, target.goal);
    const data: GoalData = structuredClone(dataOf(goal));
    if (req.status !== undefined) {
      if (target.milestone !== undefined) {
        const m = data.milestones.find((x) => x.id === target.milestone);
        if (!m) throw new Error(`Goal ${goal.slug} has no milestone ${target.milestone} (milestones: ${data.milestones.map((x) => x.id).join(", ") || "none"})`);
        const error = checkTransition("milestone", m.status, req.status);
        if (error) throw new Error(`milestone ${m.id}: ${error}`);
        m.status = req.status as typeof m.status;
        summary.push(`milestone ${m.id} ${req.status}`);
      } else {
        const error = checkTransition("goal", data.status, req.status);
        if (error) throw new Error(`goal ${goal.slug}: ${error}`);
        if (req.status === "done") {
          const open = data.milestones.filter((m) => !["done", "dropped"].includes(m.status));
          if (open.length) throw new Error(`goal ${goal.slug} can't be done: milestones are not done or dropped: ${open.map((m) => `${m.id} (${m.status})`).join(", ")} (set them first)`);
        }
        data.status = req.status as GoalData["status"];
        summary.push(`goal ${req.status}`);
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
          await writeFrontMatter(project.dir, p, { ...pd, goal: goal.slug });
          paths.push(p.path);
        }
      }
      const entry = data.repos.find((e) => e.name === name && (plan === undefined || e.plan === undefined || e.plan === plan)) ?? data.repos.find((e) => e.name === name);
      if (entry) {
        if (need !== undefined) entry.need = need;
        if (plan !== undefined) entry.plan = plan;
        summary.push(`repo ${name} updated`);
      } else {
        if (need === undefined || need.trim() === "") throw new Error(`repo ${name} is new in goal ${goal.slug}: give its need`);
        data.repos.push({ name, need, ...(plan !== undefined && { plan }) });
        summary.push(`repo ${name} added`);
      }
    }
    if (req.decision !== undefined) summary.push("decision added");
    await writeFrontMatter(project.dir, goal, data, req.decision !== undefined ? (b) => appendDecision(b, req.decision!) : undefined);
    paths.unshift(goal.path);
    message = `goal(${goal.slug}): ${summary.join(", ")}`;
  } else {
    const plan = planOf(state, target.plan!);
    const to = req.status! as PlanStatus;
    if (target.module !== undefined) {
      const mod = plan.modules.find((m) => m.name === target.module);
      if (!mod) throw new Error(`Plan ${plan.repo}/${plan.codename} has no module ${target.module} (modules: ${plan.modules.map((m) => m.name).join(", ") || "none"})`);
      const next = transitionPlan<ModuleData>(dataOf(mod), to);
      if ("error" in next) throw new Error(`module ${mod.name}: ${next.error}`);
      await writeFrontMatter(project.dir, mod, next.data);
      paths.push(mod.path);
      summary.push(`module ${mod.name} ${to}`);
    } else {
      const data = dataOf(plan);
      if (to === "implemented") {
        const open = plan.modules.filter((m) => !m.data || !done(m.data.status));
        if (open.length) throw new Error(`the design can't be implemented: modules are not implemented or dropped: ${open.map((m) => `${m.name} (${status(m)})`).join(", ")} (set the modules first)`);
      }
      const next = transitionPlan<DesignData>(data, to);
      if ("error" in next) throw new Error(`design: ${next.error}`);
      await writeFrontMatter(project.dir, plan, next.data);
      paths.push(plan.path);
      summary.push(`design ${to}`);
    }
    message = `docs(${plan.codename}): ${summary.join(", ")}`;
  }
  for (const path of await writeIndexes(await loadProjectState(project.dir, project.repos))) if (!paths.includes(path)) paths.push(path);
  return { paths, message, summary };
}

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
