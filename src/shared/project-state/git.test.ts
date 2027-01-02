import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { branchMerged, branchMergeEvidence, commitExists, mergesBranch, repoFacts } from "./git.ts";
import { commit, git, initRepo, tmpProject } from "./test-helpers.ts";

/** A bare origin with main, and a clone of it. */
async function cloned() {
  const root = await tmpProject();
  const src = join(root, "src");
  const first = await initRepo(src);
  execFileSync("git", ["clone", "-q", "--bare", src, join(root, "origin.git")]);
  execFileSync("git", ["clone", "-q", join(root, "origin.git"), join(root, "clone")]);
  return { root, src, clone: join(root, "clone"), first };
}

test("repoFacts: a missing folder is not cloned", async () => {
  const root = await tmpProject();
  assert.deepEqual(await repoFacts(join(root, "nope")), { cloned: false });
});

test("repoFacts: branch, default branch from origin/HEAD, dirty, ahead and behind the upstream", async () => {
  const { clone } = await cloned();
  assert.deepEqual(await repoFacts(clone, "other"), { cloned: true, branch: "main", defaultBranch: "main", dirty: false, upstream: "origin/main", ahead: 0, behind: 0 });
  await commit(clone, "b.txt");
  await writeFile(join(clone, "new.txt"), "x");
  git(clone, "update-ref", "refs/remotes/origin/main", "HEAD~1");
  const facts = await repoFacts(clone);
  assert.equal(facts.dirty, true);
  assert.equal(facts.ahead, 1);
  assert.equal(facts.behind, 0);
});

test("repoFacts: without origin/HEAD the default branch is the repos[] branch", async () => {
  const root = await tmpProject();
  await initRepo(join(root, "r"));
  assert.deepEqual(await repoFacts(join(root, "r"), "trunk"), { cloned: true, branch: "main", defaultBranch: "trunk", dirty: false });
});

test("branchMerged: a local or origin branch that is an ancestor of the target", async () => {
  const { clone, src } = await cloned();
  git(clone, "checkout", "-q", "-b", "feat/x");
  await commit(clone, "x.txt");
  git(clone, "checkout", "-q", "main");
  assert.equal(await branchMerged(clone, "feat/x", "main"), false);
  git(clone, "merge", "-q", "--no-ff", "-m", "merge", "feat/x");
  assert.equal(await branchMerged(clone, "feat/x", "main"), true);
  assert.equal(await branchMerged(clone, "feat/none", "main"), false);
  // only on origin: pushed from src, merged there
  git(src, "checkout", "-q", "-b", "feat/y");
  await commit(src, "y.txt");
  git(src, "checkout", "-q", "main");
  git(src, "merge", "-q", "--no-ff", "-m", "merge y", "feat/y");
  git(src, "push", "-q", join(clone, "..", "origin.git"), "main", "feat/y");
  git(clone, "fetch", "-q");
  assert.equal(await branchMerged(clone, "feat/y", "main"), true);
});

test("branchMerged: a fresh branch without own commits is not merged once main moves on", async () => {
  const { clone } = await cloned();
  git(clone, "branch", "feat/fresh");
  await commit(clone, "m.txt");
  assert.equal(await branchMerged(clone, "feat/fresh", "main"), false);
});

test("branchMerged: a branch merged with --no-ff is merged", async () => {
  const { clone } = await cloned();
  git(clone, "checkout", "-q", "-b", "feat/noff");
  await commit(clone, "n.txt");
  git(clone, "checkout", "-q", "main");
  await commit(clone, "m.txt");
  git(clone, "merge", "-q", "--no-ff", "-m", "merge", "feat/noff");
  assert.equal(await branchMerged(clone, "feat/noff", "main"), true);
});

test("branchMerged: a branch fast-forwarded into main after a commit of its own is merged", async () => {
  const { clone } = await cloned();
  git(clone, "checkout", "-q", "-b", "feat/ff");
  await commit(clone, "f.txt");
  git(clone, "checkout", "-q", "main");
  git(clone, "merge", "-q", "--ff-only", "feat/ff");
  await commit(clone, "m.txt");
  assert.equal(await branchMerged(clone, "feat/ff", "main"), true);
});

test("branchMerged: a remote-only branch merged with --no-ff is merged", async () => {
  const { clone, src, root } = await cloned();
  git(src, "checkout", "-q", "-b", "feat/remote");
  await commit(src, "r.txt");
  git(src, "checkout", "-q", "main");
  git(src, "merge", "-q", "--no-ff", "-m", "merge r", "feat/remote");
  git(src, "push", "-q", join(root, "origin.git"), "main", "feat/remote");
  git(clone, "fetch", "-q");
  assert.equal(await branchMerged(clone, "feat/remote", "main"), true);
});

test("branchMerged: a remote-only branch fast-forwarded into main does not count (no reflog to tell its start)", async () => {
  const { clone, src, root } = await cloned();
  git(src, "checkout", "-q", "-b", "feat/rff");
  await commit(src, "r.txt");
  git(src, "checkout", "-q", "main");
  git(src, "merge", "-q", "--ff-only", "feat/rff");
  git(src, "push", "-q", join(root, "origin.git"), "main", "feat/rff");
  git(clone, "fetch", "-q");
  assert.equal(await branchMerged(clone, "feat/rff", "main"), false);
});

/** A clone whose main has a merge commit with `subject` and no branch left behind. */
async function mergedAndDeleted(branch: string, subject?: string) {
  const { clone } = await cloned();
  git(clone, "checkout", "-q", "-b", branch);
  await commit(clone, "d.txt");
  git(clone, "checkout", "-q", "main");
  git(clone, "merge", "-q", "--no-ff", ...(subject ? ["-m", subject] : []), branch);
  git(clone, "branch", "-q", "-D", branch);
  return clone;
}

test("branchMerged: a branch deleted after a --no-ff merge is merged, by its merge commit", async () => {
  const clone = await mergedAndDeleted("feat/gone");
  assert.equal(await branchMerged(clone, "feat/gone", "main"), true);
  assert.equal(await branchMergeEvidence(clone, "feat/gone", "main"), `merge commit ${git(clone, "rev-parse", "--short", "HEAD").trim()}`);
});

test("branchMerged: a deleted branch's merge commit may say into <x>, remote-tracking origin/<branch> or a GitHub pull request", async () => {
  for (const subject of ["Merge branch 'feat/v' into main", "Merge remote-tracking branch 'origin/feat/v'", "Merge pull request #12 from someone/feat/v"]) {
    const clone = await mergedAndDeleted("feat/v", subject);
    assert.equal(await branchMerged(clone, "feat/v", "main"), true, subject);
  }
});

test("branchMerged: the merge commit of a similarly named branch does not count", async () => {
  const clone = await mergedAndDeleted("feat/x-2");
  assert.equal(await branchMerged(clone, "feat/x", "main"), false);
  assert.equal(mergesBranch("Merge pull request #3 from someone/feat/x-2", "feat/x"), false);
  assert.equal(mergesBranch("Merge branch 'feat/x' of https://example.invalid/r into main", "feat/x"), false);
});

test("branchMerged: no branch and no merge commit naming it is not merged", async () => {
  const { clone } = await cloned();
  await commit(clone, "m.txt");
  assert.equal(await branchMerged(clone, "feat/never", "main"), false);
});

test("commitExists: true for a commit of the clone, false for an unknown sha", async () => {
  const { clone, first } = await cloned();
  assert.equal(await commitExists(clone, first), true);
  assert.equal(await commitExists(clone, first.slice(0, 7)), true);
  assert.equal(await commitExists(clone, "deadbeefdeadbeef"), false);
});
