// Helpers for the project-state tests (not a test file itself).
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ProjectRepo } from "../project.ts";

/** A temp folder with the files (relative path → content). */
export async function tmpProject(files: Record<string, string> = {}): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pi-agent-state-")));
  await writeFiles(dir, files);
  return dir;
}

export async function writeFiles(dir: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
}

export const read = (dir: string, path: string) => readFile(join(dir, path), "utf8");

export const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

/** A git repo at `dir` with one commit on `main`; returns that commit's sha. */
export async function initRepo(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  await writeFile(join(dir, "a.txt"), "1\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "one");
  return git(dir, "rev-parse", "HEAD");
}

/** Commits a new file on the current branch; returns the sha. */
export async function commit(dir: string, file: string, content = "x\n"): Promise<string> {
  await writeFile(join(dir, file), content);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", file);
  return git(dir, "rev-parse", "HEAD");
}

export const repo = (project: string, name: string, extra: Partial<ProjectRepo> = {}): ProjectRepo => ({
  name,
  url: "unused",
  relPath: `repos/${name}`,
  path: join(project, "repos", name),
  ...extra,
});

/** Front matter + body. */
export const md = (frontMatter: string, body: string) => `---\n${frontMatter.trim()}\n---\n${body}`;
