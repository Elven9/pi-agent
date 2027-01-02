import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { git, tmpProject } from "../shared/project-state/test-helpers.ts";
import { commitPaths, RETRY_DELAYS_MS } from "./commit.ts";

async function repo() {
  const dir = await tmpProject({ "a.md": "a\n" });
  git(dir, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@t"], ["commit.gpgsign", "false"]]) git(dir, "config", k!, v!);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
}

const req = (dir: string, paths: string[]) => ({ dir, paths, message: "docs(x): y", agent: "pi", sessionId: "s1" });

test("commitPaths retries a held index.lock after 1s, 2s and 4s, then reports the failure; files stay written", async () => {
  const dir = await repo();
  await writeFile(join(dir, "a.md"), "b\n");
  await writeFile(join(dir, ".git", "index.lock"), "");
  const waits: number[] = [];
  await assert.rejects(commitPaths(req(dir, ["a.md"]), { sleep: async (ms) => void waits.push(ms) }), /index\.lock/);
  assert.deepEqual(waits, [...RETRY_DELAYS_MS]);
  assert.deepEqual(RETRY_DELAYS_MS, [1000, 2000, 4000]);
  assert.equal(git(dir, "log", "--format=%s"), "init");
});

test("commitPaths succeeds once the index.lock is released during a retry", async () => {
  const dir = await repo();
  await writeFile(join(dir, "a.md"), "b\n");
  const lock = join(dir, ".git", "index.lock");
  await writeFile(lock, "");
  const { rm } = await import("node:fs/promises");
  const sha = await commitPaths(req(dir, ["a.md"]), { sleep: () => rm(lock) });
  assert.equal(sha, git(dir, "rev-parse", "HEAD"));
  assert.equal(git(dir, "log", "-1", "--format=%B"), "docs(x): y\n\nAgent: pi s1");
});

test("commitPaths commits nothing when the paths match HEAD", async () => {
  const dir = await repo();
  assert.equal(await commitPaths(req(dir, ["a.md"])), undefined);
  assert.equal(git(dir, "log", "--format=%s"), "init");
});
