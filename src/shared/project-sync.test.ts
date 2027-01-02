import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectRepo } from "./project.ts";
import { execCli } from "./project-source.ts";
import {
  ensureIgnoreEntries,
  execSyncCommand,
  formatSyncReport,
  ignoreTargets,
  notIgnored,
  syncRepo,
  syncRepos,
  type SyncRunner,
} from "./project-sync.ts";

const exists = (p: string) => stat(p).then(() => true, () => false);
const tmp = async () => realpath(await mkdtemp(join(tmpdir(), "pi-agent-sync-")));
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** A bare "remote" with one commit on `main` (plus a `dev` branch), and a working clone `src` to push from. */
async function makeRemote(root: string) {
  const src = join(root, "src");
  await mkdir(src, { recursive: true });
  git(src, "init", "-q", "-b", "main");
  await writeFile(join(src, "a.txt"), "1\n");
  git(src, "add", ".");
  git(src, "commit", "-q", "-m", "one");
  git(src, "branch", "dev");
  const remote = join(root, "remote.git");
  execFileSync("git", ["clone", "-q", "--bare", src, remote]);
  git(src, "remote", "add", "origin", remote);
  /** Commits a change in `src` and pushes it. */
  const push = async (content: string) => {
    await writeFile(join(src, "a.txt"), content);
    git(src, "commit", "-q", "-am", content.trim());
    git(src, "push", "-q", "origin", "main");
  };
  return { remote, push };
}

const repo = (project: string, name: string, extra: Partial<ProjectRepo> = {}): ProjectRepo => ({
  name,
  url: "unused",
  relPath: `repos/${name}`,
  path: join(project, "repos", name),
  ...extra,
});

test("default clone: git clone [--branch] into the repo path, parent folders created", async () => {
  const root = await tmp();
  const { remote } = await makeRemote(root);
  const project = join(root, "project");
  await mkdir(project);

  const main = await syncRepo(repo(project, "core", { url: remote }), project, execSyncCommand);
  assert.deepEqual(main, { name: "core", relPath: "repos/core", status: "cloned", detail: "cloned into repos/core" });
  assert.equal(git(join(project, "repos", "core"), "branch", "--show-current").trim(), "main");

  const dev = await syncRepo(repo(project, "dev", { url: remote, branch: "dev" }), project, execSyncCommand);
  assert.equal(dev.status, "cloned");
  assert.equal(git(join(project, "repos", "dev"), "branch", "--show-current").trim(), "dev");
});

test("default update: fetch, then fast-forward the clean default branch; up to date says so", async () => {
  const root = await tmp();
  const { remote, push } = await makeRemote(root);
  const project = join(root, "project");
  const r = repo(project, "core", { url: remote });
  await syncRepo(r, project, execSyncCommand);

  assert.deepEqual(await syncRepo(r, project, execSyncCommand), { name: "core", relPath: "repos/core", status: "updated", detail: "up to date with origin/main" });
  await push("2\n");
  const updated = await syncRepo(r, project, execSyncCommand);
  assert.equal(updated.status, "updated");
  assert.equal(updated.detail, "fast-forwarded main by 1 commit(s) from origin/main");
  assert.equal(await readFile(join(r.path, "a.txt"), "utf8"), "2\n");
});

test("default update: fetched but not fast-forwarded when dirty, on another branch, or diverged", async () => {
  const root = await tmp();
  const { remote, push } = await makeRemote(root);
  const project = join(root, "project");
  const r = repo(project, "core", { url: remote });
  await syncRepo(r, project, execSyncCommand);
  await push("2\n");

  await writeFile(join(r.path, "a.txt"), "local\n");
  assert.deepEqual(await syncRepo(r, project, execSyncCommand), {
    name: "core",
    relPath: "repos/core",
    status: "fetched",
    detail: "fetched; skipped fast-forward: working tree has changes",
  });
  git(r.path, "checkout", "-q", "--", "a.txt");

  git(r.path, "checkout", "-q", "dev");
  assert.equal((await syncRepo(r, project, execSyncCommand)).detail, "fetched; skipped fast-forward: on branch dev, not main");
  assert.equal((await syncRepo({ ...r, branch: "dev" }, project, execSyncCommand)).status, "updated");
  git(r.path, "checkout", "-q", "main");

  await writeFile(join(r.path, "b.txt"), "b\n");
  git(r.path, "add", "b.txt");
  git(r.path, "commit", "-q", "-m", "local");
  assert.equal((await syncRepo(r, project, execSyncCommand)).detail, "fetched; skipped fast-forward: main and origin/main have diverged");
  // It was fetched all the same.
  assert.equal(git(r.path, "show", "origin/main:a.txt"), "2\n");
});

test("an existing path that is not a repo's checkout is a failure", async () => {
  const project = await tmp();
  git(project, "init", "-q"); // the project repo around it does not count
  await mkdir(join(project, "repos", "core"), { recursive: true });
  assert.deepEqual(await syncRepo(repo(project, "core"), project, execSyncCommand), {
    name: "core",
    relPath: "repos/core",
    status: "failed",
    detail: "repos/core exists but is not a git repository",
  });
});

test("custom commands: clone in the project folder, update in the repo folder, with the PI_* environment", async () => {
  const project = await tmp();
  const r = repo(project, "core", {
    url: "git@example.com:o/core.git",
    sync: {
      clone: ['mkdir -p "$PI_REPO_PATH"', 'pwd > "$PI_REPO_PATH/clone-cwd"; env | grep -E "^PI_(REPO|PROJECT)_" | sort > "$PI_REPO_PATH/env"'],
      update: ["pwd > update-cwd", 'echo "$PI_REPO_BRANCH" > branch'],
    },
  });
  const cloned = await syncRepo(r, project, execSyncCommand);
  assert.deepEqual(cloned, { name: "core", relPath: "repos/core", status: "cloned", detail: "cloned into repos/core (2 custom command(s))" });
  assert.equal(await readFile(join(r.path, "clone-cwd"), "utf8"), `${project}\n`);
  assert.equal(
    await readFile(join(r.path, "env"), "utf8"),
    [`PI_PROJECT_DIR=${project}`, "PI_REPO_BRANCH=", "PI_REPO_NAME=core", `PI_REPO_PATH=${r.path}`, "PI_REPO_URL=git@example.com:o/core.git", ""].join("\n"),
  );

  git(r.path, "init", "-q");
  const updated = await syncRepo({ ...r, branch: "main" }, project, execSyncCommand);
  assert.deepEqual(updated, { name: "core", relPath: "repos/core", status: "updated", detail: "ran 2 custom update command(s)" });
  assert.equal(await readFile(join(r.path, "update-cwd"), "utf8"), `${r.path}\n`);
  assert.equal(await readFile(join(r.path, "branch"), "utf8"), "main\n");
});

test("a failing command stops its repo with the stderr tail; the other repos go on", async () => {
  const root = await tmp();
  const { remote } = await makeRemote(root);
  const project = join(root, "project");
  await mkdir(project);
  const bad = repo(project, "bad", { sync: { clone: ["echo one >&2; echo boom >&2; exit 3", 'mkdir -p "$PI_REPO_PATH"'] } });
  const missing = repo(project, "missing", { url: join(root, "nope.git") });
  const good = repo(project, "good", { url: remote });
  const seen: string[] = [];
  const results = await syncRepos([bad, missing, good], project, execSyncCommand, (r) => seen.push(r.name));

  assert.deepEqual(seen, ["bad", "missing", "good"]);
  assert.deepEqual(results.map((r) => r.status), ["failed", "failed", "cloned"]);
  assert.equal(results[0]!.detail, "`echo one >&2; echo boom >&2; exit 3` failed:\none\nboom");
  assert.equal(await exists(bad.path), false); // the second command never ran
  assert.match(results[1]!.detail, /^git clone failed:\n/);
  assert.ok(await exists(join(good.path, "a.txt")));
});

test("commands go through the injected runner; custom clone commands that create nothing fail the repo", async () => {
  const calls: Array<{ command: string; args: string[]; cwd?: string; env?: Record<string, string> }> = [];
  const run: SyncRunner = async (command, args, opts) => {
    calls.push({ command, args, ...opts });
    return "";
  };
  const project = await tmp();
  const r = repo(project, "core", { url: "u", branch: "b" });
  assert.equal((await syncRepo(r, project, run)).status, "cloned");
  assert.deepEqual(calls, [{ command: "git", args: ["clone", "--branch", "b", "u", r.path], cwd: project } as (typeof calls)[number]]);

  calls.length = 0;
  const custom = await syncRepo({ ...r, sync: { clone: ["true"] } }, project, run);
  assert.deepEqual(custom, { name: "core", relPath: "repos/core", status: "failed", detail: "the clone commands did not create repos/core" });
  assert.deepEqual(calls.map((c) => [c.command, c.args, c.cwd, c.env?.PI_REPO_BRANCH]), [["sh", ["-c", "true"], project, "b"]]);
});

test("ensureIgnoreEntries appends missing lines only, creates the files, keeps what is there; idempotent", async () => {
  const project = await tmp();
  await writeFile(join(project, ".gitignore"), "node_modules/\nrepos/a"); // no final newline; repos/a is covered
  const targets = { repoPaths: ["repos/a", "repos/b"], worktreeDir: ".worktrees" };

  assert.deepEqual(await ensureIgnoreEntries(project, targets), { gitignore: ["/repos/b/", "/.worktrees/"], ignore: ["!/repos/a/", "!/repos/b/"] });
  assert.equal(await readFile(join(project, ".gitignore"), "utf8"), "node_modules/\nrepos/a\n/repos/b/\n/.worktrees/\n");
  assert.equal(await readFile(join(project, ".ignore"), "utf8"), "!/repos/a/\n!/repos/b/\n");

  assert.deepEqual(await ensureIgnoreEntries(project, targets), { gitignore: [], ignore: [] });
  assert.equal(await readFile(join(project, ".gitignore"), "utf8"), "node_modules/\nrepos/a\n/repos/b/\n/.worktrees/\n");
});

test("ignoreTargets: the worktree folder only when it is inside the project folder", () => {
  const repos = [repo("/p", "a")];
  assert.deepEqual(ignoreTargets("/p", repos, "/p/.worktrees"), { repoPaths: ["repos/a"], worktreeDir: ".worktrees" });
  assert.deepEqual(ignoreTargets("/p", repos, "/elsewhere/wt"), { repoPaths: ["repos/a"] });
  assert.deepEqual(ignoreTargets("/p", repos, "/p"), { repoPaths: ["repos/a"] });
  assert.deepEqual(ignoreTargets("/p", [], undefined), { repoPaths: [] });
});

test("notIgnored: the targets git does not ignore, in one call; undefined outside a git repo", async () => {
  const project = await tmp();
  const targets = { repoPaths: ["repos/a", "repos/b"], worktreeDir: ".worktrees" };
  assert.equal(await notIgnored(execCli, project, targets), undefined);
  git(project, "init", "-q");
  assert.deepEqual(await notIgnored(execCli, project, targets), ["repos/a/", "repos/b/", ".worktrees/"]);
  await writeFile(join(project, ".gitignore"), "/repos/a/\n/.worktrees/\n");
  assert.deepEqual(await notIgnored(execCli, project, targets), ["repos/b/"]);
  let calls = 0;
  assert.deepEqual(await notIgnored(async () => (calls++, ""), project, { repoPaths: [] }), []);
  assert.equal(calls, 0);
});

test("formatSyncReport: one line per repo, then the ignore changes", () => {
  const text = formatSyncReport(
    "/p",
    [
      { name: "a", relPath: "repos/a", status: "cloned", detail: "cloned into repos/a" },
      { name: "b", relPath: "repos/b", status: "failed", detail: "git fetch failed:\nfatal: nope" },
    ],
    { kind: "done", gitignore: ["/repos/a/"], ignore: [] },
  );
  assert.equal(
    text,
    [
      "Project sync (/p):",
      "  a (repos/a): cloned: cloned into repos/a",
      "  b (repos/b): FAILED: git fetch failed:",
      "      fatal: nope",
      "Added to .gitignore: /repos/a/",
      "Commit them in the project repo.",
    ].join("\n"),
  );
  assert.match(formatSyncReport("/p", [], { kind: "not-a-repo" }), /no repos to sync\nThe project folder is not in a git repository/);
});
