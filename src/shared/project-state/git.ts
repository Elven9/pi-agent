import { execSyncCommand, isCheckout, type SyncRunner } from "../project-sync.ts";

/** Git facts about a project repo's clone, read through the injectable runner of project-sync.ts. */

export interface RepoFacts {
  /** The path is the top of a git checkout. The other fields are only set when it is. */
  cloned: boolean;
  /** Current branch; undefined when detached. */
  branch?: string;
  /** The remote's default branch (origin/HEAD), else the repos[].branch given. */
  defaultBranch?: string;
  /** Changes in the working tree (untracked files included). */
  dirty?: boolean;
  /** The current branch's upstream, with the commits it is ahead / behind. */
  upstream?: string;
  ahead?: number;
  behind?: number;
}

const quiet = <T>(p: Promise<T>) => p.then((v) => v, () => undefined);

/** Facts about the clone at `repoPath`; `branch`: the repo's project.yaml branch (fallback default branch). */
export async function repoFacts(repoPath: string, branch?: string, run: SyncRunner = execSyncCommand): Promise<RepoFacts> {
  if (!(await isCheckout(run, repoPath))) return { cloned: false };
  const git = (...args: string[]) => run("git", ["-C", repoPath, ...args]).then((out) => out.trim());
  const current = await quiet(git("symbolic-ref", "--quiet", "--short", "HEAD"));
  const originHead = await quiet(git("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"));
  const defaultBranch = originHead ? originHead.replace(/^origin\//, "") : branch;
  const dirty = (await git("status", "--porcelain")) !== "";
  const facts: RepoFacts = { cloned: true, ...(current && { branch: current }), ...(defaultBranch && { defaultBranch }), dirty };
  const upstream = current ? await quiet(git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")) : undefined;
  if (upstream) {
    const [ahead, behind] = (await git("rev-list", "--left-right", "--count", "HEAD...@{u}")).split(/\s+/).map(Number);
    Object.assign(facts, { upstream, ahead, behind });
  }
  return facts;
}

const refExists = (run: SyncRunner, repoPath: string, ref: string) =>
  run("git", ["-C", repoPath, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).then(() => true, () => false);

/**
 * How `branch` was found merged into `into`: "branch merged" (the branch exists, see below) or
 * "merge commit <sha>" (the branch is gone, see below); undefined when not merged.
 *
 * Whether `branch` (the local branch or origin/<branch>) is merged into `into` (the local branch
 * or origin/<into>, so a merge not pulled yet counts). False when either doesn't exist.
 *
 * Being an ancestor is not enough: a branch just created, with no commits of its own, becomes an
 * ancestor of `into` as soon as `into` moves on. So the tip must be an ancestor of `into` AND
 * the branch must have its own work, shown by either
 * - a merge commit on `into`'s first-parent history with the tip as a non-first parent, or
 * - the tip on `into`'s first-parent history (a fast-forward) and different from the commit the
 *   branch was created at: the oldest entry of the local branch's reflog. Without that reflog
 *   (e.g. only origin/<branch> exists) only the merge-commit form counts.
 *
 * When neither the local branch nor origin/<branch> exists (merged, then deleted), it counts as
 * merged when `into`'s first-parent history has a merge commit whose subject names it (see
 * mergesBranch).
 */
export async function branchMergeEvidence(repoPath: string, branch: string, into: string, run: SyncRunner = execSyncCommand): Promise<string | undefined> {
  const git = (...args: string[]) => run("git", ["-C", repoPath, ...args]);
  const existing = async (name: string) => {
    const refs: string[] = [];
    for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) if (await refExists(run, repoPath, ref)) refs.push(ref);
    return refs;
  };
  const targets = await existing(into);
  if (targets.length === 0) return undefined;
  const refs = await existing(branch);
  if (refs.length === 0) {
    for (const target of targets) {
      const log = await git("log", "--first-parent", "--merges", "--format=%h %s", target).then((o) => o, () => "");
      for (const line of log.split("\n")) {
        const space = line.indexOf(" ");
        if (space > 0 && mergesBranch(line.slice(space + 1).trim(), branch)) return `merge commit ${line.slice(0, space)}`;
      }
    }
    return undefined;
  }
  const createdAt = refs.includes(`refs/heads/${branch}`) ? await creationCommit(run, repoPath, `refs/heads/${branch}`) : undefined;
  for (const ref of refs) {
    const tip = (await git("rev-parse", `${ref}^{commit}`)).trim();
    for (const target of targets) {
      if (!(await git("merge-base", "--is-ancestor", tip, target).then(() => true, () => false))) continue;
      // Merge commits that have the tip as a parent are descendants of the tip: only tip..target.
      const merges = await git("rev-list", "--first-parent", "--merges", "--parents", `${tip}..${target}`);
      if (merges.split("\n").some((line) => line.trim().split(/\s+/).slice(2).includes(tip))) return "branch merged";
      if (createdAt === undefined || createdAt === tip) continue;
      const firstParents = await git("rev-list", "--first-parent", target);
      if (firstParents.split("\n").some((sha) => sha.trim() === tip)) return "branch merged";
    }
  }
  return undefined;
}

/** Whether `branch` is merged into `into` (see branchMergeEvidence). */
export const branchMerged = async (repoPath: string, branch: string, into: string, run: SyncRunner = execSyncCommand) =>
  (await branchMergeEvidence(repoPath, branch, into, run)) !== undefined;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether a merge commit subject merges `branch`, by the subjects git and GitHub write:
 * "Merge branch '<branch>'", "Merge branch '<branch>' into <x>",
 * "Merge remote-tracking branch 'origin/<branch>'" (also "… into <x>") and
 * "Merge pull request #<n> from <owner>/<branch>". The name must match whole: feat/x-2 is not feat/x.
 */
export function mergesBranch(subject: string, branch: string): boolean {
  const b = escapeRegExp(branch);
  return new RegExp(`^Merge (?:branch '${b}'|remote-tracking branch 'origin/${b}')(?: into \\S+)?$`).test(subject) ||
    new RegExp(`^Merge pull request #\\d+ from [^/\\s]+/${b}$`).test(subject);
}

/** The commit a local branch was created at: the oldest entry of its reflog; undefined without one. */
async function creationCommit(run: SyncRunner, repoPath: string, ref: string): Promise<string | undefined> {
  const out = await run("git", ["-C", repoPath, "reflog", "show", "--format=%H", ref]).then((o) => o, () => "");
  const shas = out.split("\n").map((s) => s.trim()).filter(Boolean);
  return shas.at(-1);
}

/** Whether `sha` names a commit in the clone. */
export const commitExists = (repoPath: string, sha: string, run: SyncRunner = execSyncCommand) =>
  /^[0-9a-f]{4,40}$/i.test(sha) ? refExists(run, repoPath, sha) : Promise.resolve(false);
