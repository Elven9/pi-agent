import { execFile } from "node:child_process";
import { appendFile, mkdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import type { ProjectRepo } from "./project.ts";
import { CliError, type CliRunner } from "./project-source.ts";
import { isInside } from "./worktree.ts";

/**
 * `/project sync` (src/project/index.ts): clones or updates a local project's repos
 * (project.yaml `repos`, cloned into the project folder) and keeps the project repo's
 * `.gitignore` / `.ignore` entries for them; plus the cheap startup check that they are ignored.
 *
 * Per repo, sequentially; a failing repo is reported and the others go on:
 * - path missing: clone. Default `git clone [--branch <branch>] <url> <path>` (parent folders
 *   created); `sync.clone` replaces it with its commands, run with `sh -c` in the project folder.
 * - path is a repo's checkout: update. Default `git fetch --prune`, then `git merge --ff-only @{u}`
 *   only when the working tree has no changes to tracked files, the current branch is `branch`
 *   (default: the remote's default branch, from `origin/HEAD`) and has an upstream that is ahead
 *   and not diverged; otherwise "fetched; skipped fast-forward: <reason>". `sync.update` replaces
 *   it with its commands, run with `sh -c` in the repo folder.
 * - path exists but is no repo's checkout: failed.
 * Custom commands get PI_REPO_NAME, PI_REPO_URL, PI_REPO_PATH (absolute), PI_REPO_BRANCH (empty
 * when unset) and PI_PROJECT_DIR; the first failing one stops that repo.
 *
 * Ignore entries (only when the project folder is in a git repo): `/<path>/` in `.gitignore` for
 * each repo and for the worktree folder when it is inside the project folder, `!/<path>/` in
 * `.ignore` for each repo, so rg and fd search the repos (their own .gitignore still applies) but
 * not the worktrees. Missing lines are appended; existing lines are never reordered or removed.
 */

/** Like `CliRunner`, with a working directory and extra environment variables. */
export type SyncRunner = (command: string, args: string[], opts?: { cwd?: string; env?: Record<string, string> }) => Promise<string>;

/** Clones can take long; a command that runs longer is stopped. */
const SYNC_TIMEOUT_MS = 10 * 60_000;

/**
 * Runs a command for the sync. Rejects with `CliError` when it fails. `GIT_TERMINAL_PROMPT=0`:
 * git must fail instead of waiting for a password nobody can type.
 */
export const execSyncCommand: SyncRunner = (command, args, opts = {}) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd: opts.cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...opts.env },
        maxBuffer: 64 * 1024 * 1024,
        timeout: SYNC_TIMEOUT_MS,
        encoding: "utf8",
      },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        if ((err as NodeJS.ErrnoException).code === "ENOENT") {
          return reject(new CliError(`${command} is not installed (or not on PATH)`, "", true));
        }
        const detail = [stderr, stdout].map((s) => s.trim()).filter(Boolean).join("\n");
        reject(new CliError(`${command} ${args.join(" ")} failed: ${detail || err.message}`, `${stderr}\n${stdout}`));
      },
    );
  });

export type RepoSyncStatus = "cloned" | "updated" | "fetched" | "failed";

export interface RepoSyncResult {
  name: string;
  /** Relative to the project folder. */
  relPath: string;
  /** `fetched`: fetched, fast-forward skipped (the detail says why). */
  status: RepoSyncStatus;
  detail: string;
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** The last lines of a failed command's output (or its message). */
export function errorTail(err: unknown, lines = 5): string {
  if (err instanceof CliError && !err.missing) {
    const out = err.stderr.split("\n").map((l) => l.trimEnd()).filter(Boolean);
    if (out.length) return out.slice(-lines).join("\n");
  }
  return (err as Error).message;
}

/** Whether `path` is the top folder of a git checkout (not just a folder inside another repo). */
export async function isCheckout(run: SyncRunner, path: string): Promise<boolean> {
  try {
    const top = (await run("git", ["-C", path, "rev-parse", "--show-toplevel"])).trim();
    return (await realpath(top)) === (await realpath(path));
  } catch (err) {
    if (err instanceof CliError && err.missing) throw err;
    return false;
  }
}

/** Runs the commands with `sh -c` one after another; the first failure throws, naming it. */
async function runCommands(run: SyncRunner, commands: readonly string[], cwd: string, env: Record<string, string>) {
  for (const command of commands) {
    try {
      await run("sh", ["-c", command], { cwd, env });
    } catch (err) {
      throw new Error(`\`${command}\` failed:\n${errorTail(err)}`);
    }
  }
}

/** The fast-forward step of the default update; returns the detail, or throws `Skip`. */
class Skip extends Error {}

async function fastForward(git: (...args: string[]) => Promise<string>, branch: string | undefined): Promise<string> {
  if ((await git("status", "--porcelain", "--untracked-files=no")).trim() !== "") throw new Skip("working tree has changes");
  const current = await git("symbolic-ref", "--quiet", "--short", "HEAD").then(
    (out) => out.trim(),
    () => undefined,
  );
  if (current === undefined) throw new Skip("detached HEAD");
  let wanted = branch;
  if (wanted === undefined) {
    const head = await git("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD").then(
      (out) => out.trim(),
      () => undefined,
    );
    if (!head) throw new Skip("the remote's default branch is unknown (origin/HEAD is not set; set branch in project.yaml)");
    wanted = head.replace(/^origin\//, "");
  }
  if (current !== wanted) throw new Skip(`on branch ${current}, not ${wanted}`);
  const upstream = await git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}").then(
    (out) => out.trim(),
    () => undefined,
  );
  if (!upstream) throw new Skip(`${current} has no upstream branch`);
  const [ahead, behind] = (await git("rev-list", "--left-right", "--count", "HEAD...@{u}")).trim().split(/\s+/).map(Number);
  if (behind === 0) return ahead ? `up to date with ${upstream} (${ahead} local commit(s) not pushed)` : `up to date with ${upstream}`;
  if (ahead) throw new Skip(`${current} and ${upstream} have diverged`);
  await git("merge", "--ff-only", "@{u}");
  return `fast-forwarded ${current} by ${behind} commit(s) from ${upstream}`;
}

/** Clones or updates one repo (see the top of this file). Never throws for the repo's own problems. */
export async function syncRepo(repo: ProjectRepo, projectDir: string, run: SyncRunner): Promise<RepoSyncResult> {
  const result = (status: RepoSyncStatus, detail: string): RepoSyncResult => ({ name: repo.name, relPath: repo.relPath, status, detail });
  const env = {
    PI_REPO_NAME: repo.name,
    PI_REPO_URL: repo.url,
    PI_REPO_PATH: repo.path,
    PI_REPO_BRANCH: repo.branch ?? "",
    PI_PROJECT_DIR: projectDir,
  };
  try {
    if (!(await exists(repo.path))) {
      await mkdir(dirname(repo.path), { recursive: true });
      if (repo.sync?.clone) {
        await runCommands(run, repo.sync.clone, projectDir, env);
        if (!(await exists(repo.path))) return result("failed", `the clone commands did not create ${repo.relPath}`);
        return result("cloned", `cloned into ${repo.relPath} (${repo.sync.clone.length} custom command(s))`);
      }
      try {
        await run("git", ["clone", ...(repo.branch ? ["--branch", repo.branch] : []), repo.url, repo.path], { cwd: projectDir });
      } catch (err) {
        return result("failed", `git clone failed:\n${errorTail(err)}`);
      }
      return result("cloned", `cloned into ${repo.relPath}${repo.branch ? ` (branch ${repo.branch})` : ""}`);
    }
    if (!(await isCheckout(run, repo.path))) return result("failed", `${repo.relPath} exists but is not a git repository`);
    if (repo.sync?.update) {
      await runCommands(run, repo.sync.update, repo.path, env);
      return result("updated", `ran ${repo.sync.update.length} custom update command(s)`);
    }
    const git = (...args: string[]) => run("git", ["-C", repo.path, ...args]);
    try {
      await git("fetch", "--prune");
    } catch (err) {
      return result("failed", `git fetch failed:\n${errorTail(err)}`);
    }
    try {
      return result("updated", await fastForward(git, repo.branch));
    } catch (err) {
      if (err instanceof Skip) return result("fetched", `fetched; skipped fast-forward: ${err.message}`);
      return result("failed", `fetched; fast-forward failed:\n${errorTail(err)}`);
    }
  } catch (err) {
    return result("failed", (err as Error).message);
  }
}

/** Syncs the repos one after another; `onDone` hears each result as it comes. */
export async function syncRepos(
  repos: readonly ProjectRepo[],
  projectDir: string,
  run: SyncRunner,
  onDone?: (result: RepoSyncResult) => void,
): Promise<RepoSyncResult[]> {
  const results: RepoSyncResult[] = [];
  for (const repo of repos) {
    const r = await syncRepo(repo, projectDir, run);
    onDone?.(r);
    results.push(r);
  }
  return results;
}

/** `path` relative to the project folder with `/` separators, when it is inside it (and not the folder itself). */
export function insideProject(projectDir: string, path: string): string | undefined {
  if (!isInside(path, projectDir)) return undefined;
  const rel = relative(projectDir, path);
  return rel === "" ? undefined : rel.split(sep).join("/");
}

/** What has to be ignored in the project repo: the repos' paths and the worktree folder (both relative). */
export interface IgnoreTargets {
  repoPaths: readonly string[];
  /** The worktree folder, when it is inside the project folder. */
  worktreeDir?: string;
}

/** The ignore targets of a local project: its repos and project.yaml's worktree folder (if inside the folder). */
export function ignoreTargets(projectDir: string, repos: readonly ProjectRepo[], worktreesDir: string | undefined): IgnoreTargets {
  const worktreeDir = worktreesDir === undefined ? undefined : insideProject(projectDir, worktreesDir);
  return { repoPaths: repos.map((r) => r.relPath), ...(worktreeDir !== undefined && { worktreeDir }) };
}

/**
 * The targets (as `<path>/`) that git does not ignore in the project folder, with one
 * `git check-ignore` call. Undefined when that can't be told (the folder is not in a git repo,
 * git is missing or fails): the caller then says nothing.
 */
export async function notIgnored(run: CliRunner, projectDir: string, targets: IgnoreTargets): Promise<string[] | undefined> {
  // A trailing slash makes git match directory patterns even when the folder does not exist yet.
  const paths = [...targets.repoPaths, ...(targets.worktreeDir !== undefined ? [targets.worktreeDir] : [])].map((p) => `${p}/`);
  if (paths.length === 0) return [];
  let out: string;
  try {
    out = await run("git", ["-C", projectDir, "check-ignore", "--", ...paths]);
  } catch (err) {
    // Exit 1 (nothing ignored) has no output; "fatal: not a git repository" and the like do.
    if (!(err instanceof CliError) || err.missing || err.stderr.trim() !== "") return undefined;
    out = "";
  }
  const ignored = new Set(out.split("\n").map((l) => l.trim()).filter(Boolean));
  return paths.filter((p) => !ignored.has(p));
}

/** Lines that mean the same as `/<rel>/` (with `prefix`, e.g. `!`). */
const equivalents = (prefix: string, rel: string) => [`${prefix}/${rel}/`, `${prefix}/${rel}`, `${prefix}${rel}/`, `${prefix}${rel}`];

/** Appends the missing lines to `file` (created if missing); returns the lines added. */
async function appendMissing(file: string, wanted: Array<{ line: string; same: string[] }>): Promise<string[]> {
  const text = await readFile(file, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return "";
    throw new Error(`Cannot read ${file}: ${err.message}`);
  });
  const present = new Set(text.split("\n").map((l) => l.trim()));
  const added: string[] = [];
  for (const w of wanted) {
    if (w.same.some((l) => present.has(l)) || added.includes(w.line)) continue;
    added.push(w.line);
  }
  if (added.length) await appendFile(file, `${text === "" || text.endsWith("\n") ? "" : "\n"}${added.join("\n")}\n`);
  return added;
}

/**
 * Appends the missing ignore entries to `<project>/.gitignore` and `<project>/.ignore` (see the
 * top of this file). Idempotent; returns the lines added to each.
 */
export async function ensureIgnoreEntries(projectDir: string, targets: IgnoreTargets): Promise<{ gitignore: string[]; ignore: string[] }> {
  const ignored = [...targets.repoPaths, ...(targets.worktreeDir !== undefined ? [targets.worktreeDir] : [])];
  const gitignore = await appendMissing(
    join(projectDir, ".gitignore"),
    ignored.map((rel) => ({ line: `/${rel}/`, same: equivalents("", rel) })),
  );
  const ignore = await appendMissing(
    join(projectDir, ".ignore"),
    targets.repoPaths.map((rel) => ({ line: `!/${rel}/`, same: equivalents("!", rel) })),
  );
  return { gitignore, ignore };
}

/** The ignore step's outcome for the report. */
export type IgnoreOutcome = { kind: "not-a-repo" } | { kind: "failed"; message: string } | { kind: "done"; gitignore: string[]; ignore: string[] };

const LABEL: Record<RepoSyncStatus, string> = { cloned: "cloned", updated: "updated", fetched: "fetched", failed: "FAILED" };

/** The `/project sync` summary: one line (or block) per repo, then the ignore changes. */
export function formatSyncReport(projectDir: string, results: readonly RepoSyncResult[], ignore: IgnoreOutcome): string {
  const lines = [`Project sync (${projectDir}):`];
  if (results.length === 0) lines.push("  no repos to sync");
  for (const r of results) {
    const [first, ...rest] = r.detail.split("\n");
    lines.push(`  ${r.name} (${r.relPath}): ${LABEL[r.status]}: ${first}`, ...rest.map((l) => `      ${l}`));
  }
  if (ignore.kind === "not-a-repo") lines.push("The project folder is not in a git repository: no ignore entries written.");
  else if (ignore.kind === "failed") lines.push(`Ignore entries: ${ignore.message}`);
  else if (ignore.gitignore.length === 0 && ignore.ignore.length === 0) lines.push(".gitignore and .ignore already have every entry.");
  else {
    if (ignore.gitignore.length) lines.push(`Added to .gitignore: ${ignore.gitignore.join(" ")}`);
    if (ignore.ignore.length) lines.push(`Added to .ignore: ${ignore.ignore.join(" ")}`);
    lines.push("Commit them in the project repo.");
  }
  return lines.join("\n");
}
