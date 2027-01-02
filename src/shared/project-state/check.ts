import { readFile, stat, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { execSyncCommand, type SyncRunner } from "../project-sync.ts";
import { setFrontMatter } from "./front-matter.ts";
import { staleIndexes, writeIndexes } from "./generated.ts";
import { branchMergeEvidence, commitExists, repoFacts, type RepoFacts } from "./git.ts";
import { allProblems, loadProjectState, planBranch, readIfExists, type FileReader, type PlanItem, type ProjectState, type StateFile } from "./load.ts";
import { formatProblem, parseBasedOn } from "./schemas.ts";
import { isFinal } from "./transitions.ts";

/**
 * Drift check of a project folder (plan check.md): `gatherFacts` does the I/O (git, files),
 * `checkProject` turns state + facts into findings, `fixProject` repairs the fixable kinds only
 * (a merged plan becomes implemented; generated blocks and index files are regenerated).
 */

export type FindingKind =
  | "front-matter"
  | "folder-mismatch"
  | "missing-role"
  | "generated-stale"
  | "status-merged"
  | "status-mismatch"
  | "goal-repo"
  | "based-on"
  | "link"
  | "goal-done";

export interface Finding {
  kind: FindingKind;
  /** Relative to the project folder. */
  path: string;
  message: string;
  fixable: boolean;
}

export const FIXABLE: ReadonlySet<FindingKind> = new Set(["generated-stale", "status-merged"]);

/** What the check needs from outside the state files. */
export interface CheckFacts {
  /** Per project repo name. */
  repos: Record<string, RepoFacts>;
  /** Plan design path → the default branch its branch is merged into and how that was seen (only merged ones). */
  merged: Record<string, { into: string; how: string }>;
  /** `<repo>@<sha>` → whether the commit exists in the clone (only cloned repos). */
  commits: Record<string, boolean>;
  /** Generated files whose content differs from renderIndexes. */
  stale: string[];
  /** Relative links to missing files. */
  missingLinks: Array<{ path: string; target: string }>;
}

/** Every state file of the project (goals, goal designs, plan designs, modules). */
function stateFiles(state: ProjectState): Array<StateFile<unknown>> {
  return [
    ...state.goals.flatMap((g) => [g, ...(g.design ? [g.design] : [])]),
    ...state.plans.flatMap((p) => [p, ...p.modules]),
  ];
}

/**
 * The relative link targets of a markdown text, outside code fences, code spans and generated
 * blocks (those are checked by rendering them: generated-stale, goal-repo).
 */
export function markdownLinks(body: string): string[] {
  const text = body
    .replace(/<!-- pi-agent:generated [^]*?<!-- \/pi-agent:generated -->/g, "")
    .replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n[^]*?^\1\2[^\n]*$/gm, "")
    .replace(/(`+)[^`]*?\1/g, "");
  const targets: string[] = [];
  for (const m of text.matchAll(/!?\[(?:[^[\]]|\[[^\]]*\])*\]\(\s*<?([^)\s>]+)>?(?:\s+["'(][^)]*)?\)/g)) {
    const target = m[1]!;
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || /^[#/~]/.test(target)) continue;
    const path = target.replace(/[#?].*$/, "");
    if (path) targets.push(path);
  }
  return targets;
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** The design files with based_on entries. */
const designs = (state: ProjectState) => [
  ...state.plans.map((p) => ({ path: p.path, basedOn: p.data?.based_on ?? [] })),
  ...state.goals.flatMap((g) => (g.design ? [{ path: g.design.path, basedOn: g.design.data?.based_on ?? [] }] : [])),
];

/** Collects the git and file facts the check needs. */
export async function gatherFacts(state: ProjectState, opts: { run?: SyncRunner; read?: FileReader } = {}): Promise<CheckFacts> {
  const run = opts.run ?? execSyncCommand;
  const repos: Record<string, RepoFacts> = {};
  for (const r of state.repos) repos[r.name] = await repoFacts(r.path, r.branch, run);
  const merged: CheckFacts["merged"] = {};
  for (const plan of state.plans) {
    const status = plan.data?.status;
    const facts = repos[plan.repo];
    const clone = state.repos.find((r) => r.name === plan.repo);
    if ((status !== "ready" && status !== "implementing") || !facts?.cloned || !facts.defaultBranch || !clone) continue;
    const how = await branchMergeEvidence(clone.path, planBranch(plan), facts.defaultBranch, run);
    if (how) merged[plan.path] = { into: facts.defaultBranch, how };
  }
  const commits: Record<string, boolean> = {};
  for (const d of designs(state)) {
    for (const entry of d.basedOn) {
      const b = parseBasedOn(entry);
      const clone = b.kind === "repo" ? state.repos.find((r) => r.name === b.repo) : undefined;
      if (b.kind !== "repo" || !clone || !repos[b.repo]?.cloned) continue;
      const key = `${b.repo}@${b.sha}`;
      if (!(key in commits)) commits[key] = await commitExists(clone.path, b.sha, run);
    }
  }
  const stale = [...(await staleIndexes(state, { read: opts.read ?? readIfExists })).keys()];
  const missingLinks: CheckFacts["missingLinks"] = [];
  const uncloned = state.repos.filter((r) => !repos[r.name]?.cloned).map((r) => r.relPath);
  for (const file of stateFiles(state)) {
    for (const target of markdownLinks(file.body)) {
      let rel: string;
      try {
        rel = posix.normalize(posix.join(posix.dirname(file.path), decodeURI(target)));
      } catch {
        rel = posix.normalize(posix.join(posix.dirname(file.path), target));
      }
      if (rel.startsWith("../") || uncloned.some((p) => rel === p || rel.startsWith(`${p}/`))) continue;
      if (!(await exists(join(state.dir, rel)))) missingLinks.push({ path: file.path, target });
    }
  }
  return { repos, merged, commits, stale, missingLinks };
}

const done = (s: string | undefined) => s === "implemented" || s === "dropped";

/** The drift findings of a project (see the plan). Changes nothing. */
export function checkProject(state: ProjectState, facts: CheckFacts): Finding[] {
  const findings: Finding[] = [];
  const add = (kind: FindingKind, path: string, message: string) => findings.push({ kind, path, message, fixable: FIXABLE.has(kind) });
  const modulePaths = new Set(state.plans.flatMap((p) => p.modules.map((m) => m.path)));

  for (const p of allProblems(state)) {
    if (p.key === "role" && p.missing && modulePaths.has(p.path)) add("missing-role", p.path, "the module plan has no role");
    else add("front-matter", p.path, formatProblem(p));
  }

  const repoNames = new Set(state.repos.map((r) => r.name));
  for (const folder of state.planFolders) {
    if (!repoNames.has(folder)) add("folder-mismatch", `plans/${folder}/`, `plans/${folder}/ is not a repo of project.yaml (repos[].name)`);
  }
  for (const plan of state.plans) {
    if (!plan.data) continue;
    if (plan.data.codename !== plan.codename) add("folder-mismatch", plan.path, `codename ${plan.data.codename} differs from the folder name ${plan.codename}`);
    if (plan.data.repo !== plan.repo) add("folder-mismatch", plan.path, `repo ${plan.data.repo} differs from the folder name ${plan.repo}`);
  }

  for (const path of facts.stale) add("generated-stale", path, `${path} differs from the generated content`);

  for (const plan of state.plans) {
    const m = facts.merged[plan.path];
    if (m && plan.data) {
      add("status-merged", plan.path, `the design is ${plan.data.status} but its branch ${planBranch(plan)} is merged into ${plan.repo}'s ${m.into} (${m.how})`);
    }
    statusMismatch(plan, add);
  }

  goalRepos(state, add);

  for (const d of designs(state)) {
    for (const entry of d.basedOn) {
      const b = parseBasedOn(entry);
      if (b.kind === "repo" && facts.commits[`${b.repo}@${b.sha}`] === false) add("based-on", d.path, `based_on ${b.repo}@${b.sha}: no such commit in the ${b.repo} clone`);
    }
  }

  for (const l of facts.missingLinks) add("link", l.path, `link to ${l.target}: no such file`);

  for (const goal of state.goals) {
    if (goal.data?.status !== "done") continue;
    const open = goal.data.milestones.filter((m) => m.status !== "done" && m.status !== "dropped");
    if (open.length) add("goal-done", goal.path, `the goal is done but milestones are not: ${open.map((m) => `${m.id} (${m.status})`).join(", ")}`);
  }
  return findings;
}

function statusMismatch(plan: PlanItem, add: (kind: FindingKind, path: string, message: string) => void) {
  const status = plan.data?.status;
  const modules = plan.modules.filter((m) => m.data);
  if (!status || modules.length === 0) return;
  if (status === "implemented") {
    const open = modules.filter((m) => !done(m.data!.status));
    if (open.length) add("status-mismatch", plan.path, `the design is implemented but modules are not: ${open.map((m) => `${m.name} (${m.data!.status})`).join(", ")}`);
  } else if (status !== "dropped" && modules.every((m) => done(m.data!.status)) && modules.some((m) => m.data!.status === "implemented")) {
    add("status-mismatch", plan.path, `all modules are implemented (or dropped) but the design is ${status}`);
  }
}

function goalRepos(state: ProjectState, add: (kind: FindingKind, path: string, message: string) => void) {
  const repoNames = new Set(state.repos.map((r) => r.name));
  for (const goal of state.goals) {
    for (const entry of goal.data?.repos ?? []) {
      if (!repoNames.has(entry.name)) add("goal-repo", goal.path, `repo ${entry.name} is not in project.yaml`);
      if (entry.plan === undefined) continue;
      const plan = state.plans.find((p) => p.repo === entry.name && p.codename === entry.plan);
      if (!plan) add("goal-repo", goal.path, `plan plans/${entry.name}/${entry.plan}/ does not exist`);
      else if (plan.data && plan.data.goal !== goal.slug) {
        add("goal-repo", goal.path, `plan ${entry.plan} does not name this goal back (its goal is ${plan.data.goal ?? "not set"})`);
      }
    }
  }
  for (const plan of state.plans) {
    const slug = plan.data?.goal;
    if (slug === undefined) continue;
    const goal = state.goals.find((g) => g.slug === slug);
    if (!goal) add("goal-repo", plan.path, `goal ${slug} does not exist`);
    else if (goal.data && !goal.data.repos.some((r) => r.name === plan.repo && r.plan === plan.codename)) {
      add("goal-repo", plan.path, `goal ${slug} does not list this plan in its repos`);
    }
  }
}

/**
 * Fixes the fixable findings only: each status-merged design and its non-final modules become
 * implemented (front matter only), then every generated block and index file is regenerated.
 * Returns the paths written; nothing else is touched.
 */
export async function fixProject(projectDir: string, state: ProjectState, findings: readonly Finding[]): Promise<{ changed: string[] }> {
  const changed: string[] = [];
  for (const finding of findings) {
    if (finding.kind !== "status-merged") continue;
    const plan = state.plans.find((p) => p.path === finding.path);
    if (!plan?.data) continue;
    for (const file of [plan, ...plan.modules]) {
      if (!file.data || isFinal("plan", file.data.status)) continue;
      const { blocked_from: _, ...rest } = file.data;
      const abs = join(projectDir, file.path);
      await writeFile(abs, setFrontMatter(await readFile(abs, "utf8"), { ...rest, status: "implemented" }));
      changed.push(file.path);
    }
  }
  const fresh = changed.length ? await loadProjectState(projectDir, state.repos) : state;
  for (const path of await writeIndexes(fresh)) if (!changed.includes(path)) changed.push(path);
  return { changed };
}
