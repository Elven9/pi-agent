import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { branchMerged, commitExists, repoFacts } from "./git.ts";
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

test("commitExists: true for a commit of the clone, false for an unknown sha", async () => {
  const { clone, first } = await cloned();
  assert.equal(await commitExists(clone, first), true);
  assert.equal(await commitExists(clone, first.slice(0, 7)), true);
  assert.equal(await commitExists(clone, "deadbeefdeadbeef"), false);
});
