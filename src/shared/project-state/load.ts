import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TSchema } from "typebox";
import type { ProjectRepo } from "../project.ts";
import { parseFrontMatter } from "./front-matter.ts";
import {
  DesignSchema,
  GoalDesignSchema,
  goalProblems,
  GoalSchema,
  ModuleSchema,
  validate,
  type DesignData,
  type GoalData,
  type GoalDesignData,
  type ModuleData,
  type Problem,
} from "./schemas.ts";

/**
 * The whole state of a project folder: every goals/<goal>/GOAL.md (+ design.md) and every
 * plans/<repo>/<codename>/design.md (+ plan/*.md). Problems with a file (no front matter,
 * invalid front matter) are collected on the item, never thrown.
 */

/** One state file. Paths are relative to the project folder, with `/`. */
export interface StateFile<T> {
  path: string;
  /** The first `# ` heading of the body; "" when there is none. */
  title: string;
  /** The front matter when it is valid; undefined otherwise (see problems). */
  data?: T;
  /** The parsed front matter as written (undefined without a block). */
  frontMatter: unknown;
  /** The text after the front matter. */
  body: string;
  problems: Problem[];
}

export interface GoalItem extends StateFile<GoalData> {
  /** The goal folder's name. */
  slug: string;
  design?: StateFile<GoalDesignData>;
}

export interface ModuleItem extends StateFile<ModuleData> {
  /** The file name without `.md`. */
  name: string;
}

export interface PlanItem extends StateFile<DesignData> {
  /** plans/<repo>/: the repo folder's name. */
  repo: string;
  /** The plan folder's name. */
  codename: string;
  modules: ModuleItem[];
}

export interface ProjectState {
  dir: string;
  repos: ProjectRepo[];
  goals: GoalItem[];
  plans: PlanItem[];
  /** The plans/<repo>/ folder names (with or without plans). */
  planFolders: string[];
  /** Problems that belong to no loaded file (e.g. a plan folder without design.md). */
  problems: Problem[];
}

/** Reads a file (absolute path); undefined when it does not exist. Replaceable for dry runs. */
export type FileReader = (absPath: string) => Promise<string | undefined>;

export const readIfExists: FileReader = (path) =>
  readFile(path, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT" || err.code === "ENOTDIR" || err.code === "EISDIR") return undefined;
    throw err;
  });

export interface LoadOptions {
  read?: FileReader;
}

/** Folder names that look like a plan codename (`YYYY-MM-<words>`). */
export const CODENAME_PATTERN = /^\d{4}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function subdirs(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();
}

async function mdFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => e.name)
    .sort();
}

export const titleOf = (body: string) => /^# +(.+?)\s*$/m.exec(body)?.[1] ?? "";

/** Parses and validates one file's front matter. */
export function parseStateFile<T>(path: string, text: string, schema: TSchema, extra?: (data: T) => Problem[]): StateFile<T> {
  const fm = parseFrontMatter(text);
  const base = { path, title: titleOf(fm.body), frontMatter: fm.data, body: fm.body };
  if (fm.raw === undefined) return { ...base, problems: [{ path, message: "has no front matter" }] };
  if (fm.error) return { ...base, problems: [{ path, message: `invalid front matter: ${fm.error.split("\n")[0]}` }] };
  const problems = validate(schema, fm.data ?? {}, path);
  if (problems.length) return { ...base, problems };
  const data = fm.data as T;
  const more = extra?.(data) ?? [];
  return { ...base, ...(more.length === 0 && { data }), problems: more };
}

/** Loads the state of a project folder (see the top of this file). */
export async function loadProjectState(projectDir: string, repos: ProjectRepo[], opts: LoadOptions = {}): Promise<ProjectState> {
  const read = opts.read ?? readIfExists;
  const problems: Problem[] = [];
  const goals: GoalItem[] = [];
  for (const slug of await subdirs(join(projectDir, "goals"))) {
    const path = `goals/${slug}/GOAL.md`;
    const text = await read(join(projectDir, path));
    if (text === undefined) {
      problems.push({ path: `goals/${slug}/`, message: "has no GOAL.md" });
      continue;
    }
    const goal: GoalItem = { slug, ...parseStateFile<GoalData>(path, text, GoalSchema, (d) => goalProblems(d, path)) };
    const designPath = `goals/${slug}/design.md`;
    const design = await read(join(projectDir, designPath));
    if (design !== undefined) goal.design = parseStateFile<GoalDesignData>(designPath, design, GoalDesignSchema);
    goals.push(goal);
  }
  const plans: PlanItem[] = [];
  const planFolders = await subdirs(join(projectDir, "plans"));
  for (const repo of planFolders) {
    for (const codename of await subdirs(join(projectDir, "plans", repo))) {
      if (codename === "survey") continue;
      const folder = `plans/${repo}/${codename}`;
      const text = await read(join(projectDir, folder, "design.md"));
      if (text === undefined) {
        if (CODENAME_PATTERN.test(codename)) problems.push({ path: `${folder}/`, message: "has no design.md" });
        continue;
      }
      const modules: ModuleItem[] = [];
      for (const file of await mdFiles(join(projectDir, folder, "plan"))) {
        const path = `${folder}/plan/${file}`;
        const moduleText = await read(join(projectDir, path));
        if (moduleText === undefined) continue;
        modules.push({ name: file.slice(0, -3), ...parseStateFile<ModuleData>(path, moduleText, ModuleSchema) });
      }
      plans.push({ repo, codename, modules, ...parseStateFile<DesignData>(`${folder}/design.md`, text, DesignSchema) });
    }
  }
  return { dir: projectDir, repos, goals, plans, planFolders, problems };
}

/** Every problem of the state: folder problems, then each file's. */
export function allProblems(state: ProjectState): Problem[] {
  return [
    ...state.problems,
    ...state.goals.flatMap((g) => [...g.problems, ...(g.design?.problems ?? [])]),
    ...state.plans.flatMap((p) => [...p.problems, ...p.modules.flatMap((m) => m.problems)]),
  ];
}

/** The plan of a repo by codename. */
export const findPlan = (state: ProjectState, repo: string, codename: string) =>
  state.plans.find((p) => p.repo === repo && p.codename === codename);

/** The branch of a plan: front matter `branch`, else `feat/<codename>`. */
export const planBranch = (plan: PlanItem) => plan.data?.branch ?? `feat/${plan.codename}`;
