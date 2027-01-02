import { execSyncCommand, type SyncRunner } from "../shared/project-sync.ts";

/**
 * Commits of the state tools in the project repo: only the paths a call touched are staged and
 * committed (`git commit --only`, so anything else in the index stays out), the message ends with
 * the `Agent: <profile or "pi"> <session id>` trailer, a held `index.lock` (another agent
 * committing) is retried 3 times after 1s, 2s and 4s. Never pushes.
 */

export interface CommitRequest {
  /** The project folder (inside the project repo). */
  dir: string;
  /** Paths relative to `dir`, as written by the call. */
  paths: readonly string[];
  /** Subject line, e.g. `chore(project): fix drift`. */
  message: string;
  /** Body lines between the subject and the trailer (none: subject and trailer only). */
  body?: readonly string[];
  /** Scenario or role name; "pi" without one. */
  agent: string;
  sessionId: string;
}

export interface CommitDeps {
  run?: SyncRunner;
  /** Waits between retries (tests replace it). */
  sleep?: (ms: number) => Promise<void>;
}

export const RETRY_DELAYS_MS = [1000, 2000, 4000] as const;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The full commit message: subject, a blank line, the body lines (when given) and a blank line, the Agent trailer (always last). */
export const commitMessage = (message: string, agent: string, sessionId: string, body: readonly string[] = []) =>
  `${message}\n\n${body.length ? `${body.join("\n")}\n\n` : ""}Agent: ${agent} ${sessionId}`;

/** Whether the project folder is inside a git work tree. */
export const inGitRepo = (dir: string, run: SyncRunner = execSyncCommand) =>
  run("git", ["-C", dir, "rev-parse", "--is-inside-work-tree"]).then(
    (out) => out.trim() === "true",
    () => false,
  );

/** Throws the state tools' error when the project folder is not in a git repository. */
export async function requireGitRepo(dir: string, run: SyncRunner = execSyncCommand): Promise<void> {
  if (!(await inGitRepo(dir, run))) {
    throw new Error(`The project folder ${dir} is not in a git repository: the state tools write only to a project folder in git (they commit each change).`);
  }
}

const isLockError = (err: unknown) => /index\.lock/.test(String((err as Error)?.message ?? err));

/**
 * Stages and commits exactly `paths`; returns the new commit's sha, or undefined when the paths
 * do not differ from HEAD (nothing to commit). Throws when the commit fails (after the retries for
 * a held index.lock); the files stay written either way.
 */
export async function commitPaths(req: CommitRequest, deps: CommitDeps = {}): Promise<string | undefined> {
  const run = deps.run ?? execSyncCommand;
  const sleep = deps.sleep ?? wait;
  const paths = [...new Set(req.paths)];
  if (paths.length === 0) throw new Error("nothing to commit");
  const git = (...args: string[]) => run("git", ["-C", req.dir, ...args]);
  const message = commitMessage(req.message, req.agent, req.sessionId, req.body);
  for (let attempt = 0; ; attempt++) {
    try {
      // -A: deleted paths are staged too.
      await git("add", "-A", "--", ...paths);
      if ((await git("diff", "--cached", "--name-only", "HEAD", "--", ...paths).catch(() => "new repo")).trim() === "") return undefined;
      await git("commit", "-q", "--only", "-m", message, "--", ...paths);
      return (await git("rev-parse", "HEAD")).trim();
    } catch (err) {
      const delay = RETRY_DELAYS_MS[attempt];
      if (!isLockError(err) || delay === undefined) throw err;
      await sleep(delay);
    }
  }
}
