import { readFile } from "node:fs/promises";
import { dirname, join, normalize, resolve } from "node:path";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { parse as parseYaml } from "yaml";
import type { JustCommands } from "./just.ts";
import { localSource, projectPath, type ProjectSource } from "./project-source.ts";
import { PROJECT_READ } from "./protocol.ts";
import { resolveFrom } from "./worktree.ts";

/**
 * Project context: `project.yaml` in a read-only project
 * folder plus the `AGENTS.md` files of the workspace and its parent folders, rendered into
 * "block B" of the system prompt.
 * Commands are `just` recipes from the project's and the workspace's justfiles (just.ts).
 *
 * The project files come from a `ProjectSource`: a local folder or a remote repository pinned to
 * a tag (project-source.ts). A remote project's workflows and docs are read with `project_read`.
 *
 * Rendering must stay deterministic: the same inputs always give the same text, or the cached
 * prompt prefix changes between sessions.
 */

export const PROJECT_FILE = "project.yaml";
export const AGENTS_MD = "AGENTS.md";

const Line = Type.String({ minLength: 1, pattern: "^[^\\r\\n]+$" });
const Text = Type.String({ minLength: 1 });
const IndexEntry = Type.Object(
  {
    /** Relative to the project folder. */
    path: Line,
    /** Trigger: when the agent should read the file. */
    when: Line,
  },
  { additionalProperties: false },
);

/** Name of a project repo: one path segment. */
export const REPO_NAME_PATTERN = "^[A-Za-z0-9._-]+$";
/** Folder of a repo without `path`, relative to the project folder: `repos/<name>`. */
export const DEFAULT_REPOS_DIR = "repos";

const RepoSyncSchema = Type.Object(
  {
    /** Replaces the default clone; each runs with `sh -c` in the project folder when the repo's path is missing. */
    clone: Type.Optional(Type.Array(Text)),
    /** Replaces the default update; each runs with `sh -c` in the repo's folder when it exists. */
    update: Type.Optional(Type.Array(Text)),
  },
  { additionalProperties: false },
);

/** A code repository the project works on, cloned into the project folder (`/project sync`). */
const RepoSchema = Type.Object(
  {
    /** Unique; also accepted as the worktree tools' `repo` argument. */
    name: Type.String({ pattern: REPO_NAME_PATTERN }),
    url: Line,
    /** Relative to the project folder; default `repos/<name>`. */
    path: Type.Optional(Line),
    /** Branch to check out and fast-forward; default: the remote's default branch. */
    branch: Type.Optional(Line),
    sync: Type.Optional(RepoSyncSchema),
  },
  { additionalProperties: false },
);
export type ProjectRepoEntry = Static<typeof RepoSchema>;

export const ProjectManifestSchema = Type.Object(
  {
    version: Type.Literal(1),
    name: Line,
    description: Type.Optional(Text),
    /** Short, always-on rules, in order. */
    rules: Type.Optional(Type.Array(Text)),
    /** General-purpose CLI tools: executable name → what it is for. Learned from its own help. */
    cli_tools: Type.Optional(Type.Record(Type.String(), Line)),
    /** Step-by-step instructions for one specific task each. Index only. */
    workflows: Type.Optional(Type.Array(IndexEntry)),
    /** Reference material. Index only. */
    docs: Type.Optional(Type.Array(IndexEntry)),
    /**
     * Skills for this project, by skill name (frontmatter `name`, else the folder name). With
     * this key the project decides the skills: without a scenario only these are active, with one
     * they are added to the scenario's. Looked up in this package's skills, then the user's skill
     * folders (shared/external-skills.ts); not installed ones are skipped with a warning.
     */
    skills: Type.Optional(Type.Object({ include: Type.Array(Line) }, { additionalProperties: false })),
    /** Code repos of the project, cloned into the project folder (git-ignored there). Required; may be empty. */
    repos: Type.Array(RepoSchema),
    worktrees: Type.Optional(
      Type.Object(
        {
          /** Folder for new worktrees; `~` is expanded, a relative path is resolved against the project folder. */
          dir: Type.Optional(Line),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type ProjectManifest = Static<typeof ProjectManifestSchema>;

/** A project repo with its path resolved. */
export interface ProjectRepo {
  name: string;
  url: string;
  /** Relative to the project folder, normalized (`repos/<name>` by default). */
  relPath: string;
  /** Absolute: inside a local project's folder. */
  path: string;
  branch?: string;
  sync?: ProjectRepoEntry["sync"];
}

/** A repo entry's path relative to the project folder, normalized; undefined when it leaves the folder. */
export const repoRelPath = (entry: ProjectRepoEntry) => projectPath(entry.path ?? `${DEFAULT_REPOS_DIR}/${entry.name}`);

/** The repos of a local project, paths resolved against its folder, in manifest order. */
export function projectRepos(project: { dir: string; manifest: ProjectManifest }): ProjectRepo[] {
  return project.manifest.repos.map((r) => {
    const relPath = repoRelPath(r)!; // checked by loadProject
    return {
      name: r.name,
      url: r.url,
      relPath,
      path: join(project.dir, relPath),
      ...(r.branch !== undefined && { branch: r.branch }),
      ...(r.sync !== undefined && { sync: r.sync }),
    };
  });
}

/** `worktrees.dir` of a local project, resolved against its folder (`~` expanded); undefined when not set. */
export function projectWorktreesDir(project: { dir: string; manifest: ProjectManifest }, home?: string): string | undefined {
  const dir = project.manifest.worktrees?.dir;
  return dir === undefined ? undefined : resolveFrom(project.dir, dir, home);
}

export interface Project {
  /** Local project: absolute path of the folder containing `project.yaml`. Undefined when remote. */
  dir?: string;
  manifest: ProjectManifest;
  /** Where the files come from; reads go through it. */
  source: ProjectSource;
}

/** An `AGENTS.md` in the workspace or one of its parent folders. */
export interface AgentsMd {
  path: string;
  content: string;
}

/** Ordered system prompt sections (tag name → content), as pi's `systemPromptOptions.sections`. */
export type ProjectSections = Record<string, string>;

/** Section names, in prompt order. Prefixed so they can't collide with pi's own sections. */
export const SECTION = {
  project: "project",
  rules: "project_rules",
  agentsMd: "agents_md",
  commands: "project_commands",
  cliTools: "project_cli_tools",
  workflows: "project_workflows",
  docs: "project_docs",
} as const;

/** Problems with the manifest that the schema can't express (paths, duplicates, keys). */
async function manifestProblems(source: ProjectSource, m: ProjectManifest): Promise<string[]> {
  const problems: string[] = [];
  for (const tool of Object.keys(m.cli_tools ?? {})) {
    if (!/^\S+$/.test(tool)) {
      problems.push(`/cli_tools: tool ${JSON.stringify(tool)} must be an executable name (one word, no spaces)`);
    }
  }
  const skills = m.skills?.include ?? [];
  for (const [i, name] of skills.entries()) {
    if (name.trim() !== name || name === "") problems.push(`/skills/include/${i}: ${JSON.stringify(name)} must be a skill name without surrounding spaces`);
    else if (skills.indexOf(name) !== i) problems.push(`/skills/include/${i}: skill "${name}" is already listed`);
  }
  const names = new Map<string, number>();
  const repoPaths = new Map<string, string>();
  for (const [i, repo] of m.repos.entries()) {
    if (repo.name === "." || repo.name === "..") problems.push(`/repos/${i}/name: ${JSON.stringify(repo.name)} is not a valid repo name`);
    const previous = names.get(repo.name);
    if (previous !== undefined) problems.push(`/repos/${i}/name: repo "${repo.name}" is already listed at /repos/${previous}`);
    else names.set(repo.name, i);
    const where = `/repos/${i}/path`;
    const rel = repoRelPath(repo);
    if (rel === undefined) {
      problems.push(`${where}: ${repo.path ?? `${DEFAULT_REPOS_DIR}/${repo.name}`} must be a relative path inside the project folder`);
      continue;
    }
    const seenAt = repoPaths.get(rel);
    if (seenAt) problems.push(`${where}: ${repo.path ?? rel} is already listed at ${seenAt}`);
    else repoPaths.set(rel, where);
  }
  const seen = new Map<string, string>();
  const checks: Array<Promise<string | undefined>> = [];
  for (const key of ["workflows", "docs"] as const) {
    for (const [i, entry] of (m[key] ?? []).entries()) {
      const where = `/${key}/${i}/path`;
      const rel = projectPath(entry.path);
      if (rel === undefined) {
        problems.push(`${where}: ${entry.path} must be a relative path inside the project folder`);
        continue;
      }
      const previous = seen.get(rel);
      if (previous) problems.push(`${where}: ${entry.path} is already listed at ${previous}`);
      seen.set(rel, where);
      // In parallel: remote reads are API calls (and fill the source's cache for project_read).
      checks.push(source.read(rel).then((content) => (content === undefined ? `${where}: ${entry.path} is not a file` : undefined)));
    }
  }
  for (const problem of await Promise.all(checks)) if (problem) problems.push(problem);
  return problems;
}

/**
 * Loads and validates `<dir>/project.yaml`. Throws with every problem listed. With `optional`,
 * a missing `project.yaml` returns undefined instead (an invalid one still throws).
 */
export async function loadProject(dir: string, opts: { optional?: boolean } = {}): Promise<Project | undefined> {
  return loadProjectFrom(localSource(resolve(dir)), opts);
}

/** Loads and validates `project.yaml` from any source (see `loadProject`). */
export async function loadProjectFrom(source: ProjectSource, opts: { optional?: boolean } = {}): Promise<Project | undefined> {
  const file = source.dir ? join(source.dir, PROJECT_FILE) : `${PROJECT_FILE} in ${source.label}`;
  const text = await source.read(PROJECT_FILE);
  if (text === undefined) {
    if (opts.optional) return undefined;
    throw new Error(`Cannot read ${file}: no such file`);
  }
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (err) {
    throw new Error(`Invalid ${file}: ${(err as Error).message}`);
  }
  if (!Value.Check(ProjectManifestSchema, raw)) {
    // TypeBox reports an unknown key twice: as "<key> schema is false" and as a generic
    // "must not have additional properties" on the parent. Keep one, naming the key.
    const errors = Value.Errors(ProjectManifestSchema, raw)
      .filter((e) => e.keyword !== "additionalProperties")
      .flatMap((e) => {
        const missing = e.keyword === "required" && e.instancePath === "" ? (e.params as { requiredProperties?: string[] }).requiredProperties : undefined;
        if (missing?.includes("repos")) {
          const others = missing.filter((k) => k !== "repos");
          return [...(others.length ? [`/ must have required properties ${others.join(", ")}`] : []), MISSING_REPOS];
        }
        return [`${e.instancePath || "/"} ${e.message === "schema is false" ? unknownKey(e.instancePath) : e.message}`];
      });
    throw new Error(`Invalid ${file}:\n${errors.join("\n")}`);
  }
  const problems = await manifestProblems(source, raw);
  if (problems.length) throw new Error(`Invalid ${file}:\n${problems.join("\n")}`);
  return { ...(source.dir !== undefined && { dir: source.dir }), manifest: raw, source };
}

const MISSING_REPOS =
  "/repos is missing: add `repos:` listing the code repos the project works on (`repos: []` when the project has no repos)";

function unknownKey(path: string): string {
  return path === "/commands"
    ? "is no longer supported: put the commands in a justfile next to project.yaml (README, Project commands)"
    : "is not a known key";
}

/**
 * Reads `<dir>/AGENTS.md`; undefined if it is missing or blank. With `lenient`, an unreadable
 * file (permissions) is skipped too instead of throwing.
 */
export async function readAgentsMd(dir: string, opts: { lenient?: boolean } = {}): Promise<AgentsMd | undefined> {
  const path = join(dir, AGENTS_MD);
  const content = await readFile(path, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT" || err.code === "EISDIR" || err.code === "ENOTDIR") return undefined;
    if (opts.lenient && (err.code === "EACCES" || err.code === "EPERM")) return undefined;
    throw new Error(`Cannot read ${path}: ${err.message}`);
  });
  return content === undefined || normalizeText(content) === "" ? undefined : { path, content };
}

/**
 * The `AGENTS.md` files of `cwd` and every parent folder up to the filesystem root (as pi
 * discovers context files; no depth limit), outermost first, so the workspace's own file comes
 * last and the most specific instructions are read last. `stopAt` (an ancestor of `cwd`, for
 * tests) ends the walk after that folder. Only `AGENTS.md`: no `CLAUDE.md`, no subfolders,
 * not pi's agent dir. An unreadable parent file is skipped; an unreadable `<cwd>/AGENTS.md` throws.
 */
export async function readAgentsMdFiles(cwd: string, opts: { stopAt?: string } = {}): Promise<AgentsMd[]> {
  const stopAt = opts.stopAt === undefined ? undefined : resolve(opts.stopAt);
  const files: AgentsMd[] = [];
  for (let dir = resolve(cwd), first = true; ; first = false) {
    const file = await readAgentsMd(dir, { lenient: !first });
    if (file) files.unshift(file);
    const parent = dirname(dir);
    if (dir === stopAt || parent === dir) break;
    dir = parent;
  }
  return files;
}

/**
 * LF line endings, no trailing whitespace on any line, no leading or trailing blank lines.
 * pi adds the newline before the closing tag, so content ends with exactly one newline there.
 */
export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

/** Markdown list item; continuation lines are indented under it. */
function item(text: string): string {
  return `- ${normalizeText(text).replaceAll("\n", "\n  ")}`;
}

function code(command: string): string {
  return command.includes("`") ? `\`\` ${command} \`\`` : `\`${command}\``;
}

/**
 * Block B sections, in prompt order. Keeps the manifest's order everywhere (never sorts) and
 * leaves out empty sections. No generated values (dates, sizes, counts) in the text.
 * `just`: the recipes from `loadJustCommands` (with or without a project).
 */
export function renderProjectSections(o: {
  cwd: string;
  project?: Project;
  /** From readAgentsMdFiles: outermost first, rendered in that order. */
  agentsMd?: readonly AgentsMd[];
  just?: JustCommands;
}): ProjectSections {
  const sections: ProjectSections = {};
  const m = o.project?.manifest;
  // Local: absolute paths for the read tool. Remote: paths in the repository, for project_read.
  const dir = o.project?.dir;
  const at = (rel: string) => (dir !== undefined ? join(dir, normalize(rel)) : projectPath(rel)!);
  const via = dir !== undefined ? "" : ` with the ${PROJECT_READ} tool`;
  if (m) {
    sections[SECTION.project] = [`name: ${m.name}`, ...(m.description ? [normalizeText(m.description)] : [])].join("\n");
    if (m.rules?.length) sections[SECTION.rules] = m.rules.map(item).join("\n");
  }
  // One file renders as before (`path: …` then its text); more are separated by a blank line.
  if (o.agentsMd?.length) {
    sections[SECTION.agentsMd] = o.agentsMd.map((f) => `path: ${f.path}\n${normalizeText(f.content)}`).join("\n\n");
  }
  const justSources = o.just?.sources.filter((s) => s.recipes.length) ?? [];
  if (justSources.length) {
    sections[SECTION.commands] = [
      `Run these commands with \`just\`, typing each one exactly as listed (with its options): every recipe runs in ${o.just!.workdir}. Use a recipe instead of typing its commands yourself. To see a recipe's arguments or what it runs, replace the recipe and its arguments with \`--usage <recipe>\` or \`--show <recipe>\`.`,
      ...justSources.flatMap((s) => [
        `From ${s.label}:`,
        ...s.recipes.map((r) => {
          const command = code([s.command, r.name, r.usage].filter(Boolean).join(" "));
          return r.doc ? `- ${command}: ${normalizeText(r.doc).replaceAll("\n", " ")}` : `- ${command}`;
        }),
      ]),
    ].join("\n");
  }
  if (m) {
    const tools = Object.entries(m.cli_tools ?? {});
    if (tools.length) {
      sections[SECTION.cliTools] = [
        "General-purpose CLI tools. Before using one, learn it from its own help: run `<tool> docs`, `<tool> skill` or `<tool> -h` (whichever it supports; subcommands may have their own) and follow it:",
        ...tools.map(([tool, what]) => `- ${code(tool)}: ${what.trim()}`),
      ].join("\n");
    }
    if (m.workflows?.length) {
      sections[SECTION.workflows] = [
        `Before doing one of these tasks, read its file${via} and follow the steps in order. If several apply, follow them one after another, finishing each before starting the next:`,
        ...m.workflows.map((w) => `- ${at(w.path)}: ${w.when.trim()}`),
      ].join("\n");
    }
    if (m.docs?.length) {
      sections[SECTION.docs] = [
        `Read every doc whose condition applies${via}; a task can need several docs on different topics:`,
        ...m.docs.map((d) => `- ${at(d.path)}: ${d.when.trim()}`),
      ].join("\n");
    }
  }
  return sections;
}

/**
 * Block B exactly as it appears in the system prompt: pi wraps each section in its tag and
 * joins sections with a blank line. Empty string when there are no sections.
 */
export function renderBlock(sections: ProjectSections): string {
  return Object.entries(sections)
    .map(([name, content]) => `<${name}>\n${content}\n</${name}>`)
    .join("\n\n");
}

/** Rough token count (4 characters per token); good enough for size warnings. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);
