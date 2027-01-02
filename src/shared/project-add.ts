import { readFile, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Document, isMap, isScalar, isSeq, parseDocument, type Pair } from "yaml";
import { DEFAULT_REPOS_DIR, loadProject, PROJECT_FILE, REPO_NAME_PATTERN, type Project, type ProjectRepo, type ProjectRepoEntry } from "./project.ts";
import { projectPath } from "./project-source.ts";
import { CliError } from "./project-source.ts";
import { ensureIgnoreEntries, errorTail, ignoreTargets, isCheckout, syncRepo, type IgnoreOutcome, type SyncRunner } from "./project-sync.ts";
import { resolveFrom } from "./worktree.ts";

/**
 * `/project add <remote> [--name <name>] [--branch <branch>] [--path <path>]` (src/project/index.ts):
 * adds a repo to a local project. In order, stopping (with nothing changed) at the first problem:
 *
 * 1. Checks: project.yaml loads; the name (default: the remote's last path segment without
 *    `.git`) and the path (default `repos/<name>`, relative, inside the project folder) are
 *    valid; the name, path and url (compared without a trailing `.git` and `/`) are not in
 *    `repos` yet; an existing path is a checkout whose `origin` is that remote (then it is adopted).
 * 2. Clones with `syncRepo` (the default `git clone [--branch]`); a failed clone changes nothing.
 * 3. Appends the entry to project.yaml's `repos`: the new text is spliced into the file at the
 *    end of the list (located with yaml's Document API), so every other byte (comments, quoting,
 *    key order) stays as it was. `[]` becomes a block list; a list of flow maps gets a flow map.
 *    The file is then loaded and validated again; if that fails, the original is written back.
 * 4. Appends the new repo's `.gitignore` / `.ignore` entries (ensureIgnoreEntries) when the
 *    project folder is in a git repo. Never commits.
 */

export interface AddRepoRequest {
  /** Git remote: ssh (`user@host:path`, `ssh://`), http(s), `git://`, `file://` or a local path. */
  remote: string;
  name?: string;
  branch?: string;
  /** Relative to the project folder. */
  path?: string;
  /** Resolves a relative local path remote; default: the project folder. */
  cwd?: string;
  /** For `~` in a local path (tests). */
  home?: string;
}

export interface AddRepoResult {
  /** The entry as written to project.yaml (only the keys given). */
  entry: ProjectRepoEntry;
  repo: ProjectRepo;
  /** `adopted`: the path already was a checkout of the remote. */
  action: "cloned" | "adopted";
  detail: string;
  /** The project as loaded after the change. */
  project: Project;
  ignore: IgnoreOutcome;
}

const URL_SCHEME = /^([a-z][a-z0-9+.-]*):\/\//i;
const SCHEMES = new Set(["ssh", "git+ssh", "https", "http", "git", "file"]);
/** scp-like remote: `[user@]host:path` (no `/` before the colon). */
const SCP_REMOTE = /^(?:[^@/:\s]+@)?[^@/:\s]+:.+$/;

/**
 * The remote as it goes into project.yaml: URLs and scp-like remotes as given, a local path made
 * absolute (against `cwd`, `~` expanded). Throws for an unsupported URL scheme.
 */
export function resolveRemote(remote: string, cwd: string, home?: string): string {
  const scheme = URL_SCHEME.exec(remote)?.[1];
  if (scheme !== undefined) {
    if (!SCHEMES.has(scheme.toLowerCase())) throw new Error(`Unsupported remote ${remote}: use an ssh, https or file URL, user@host:path or a local path`);
    return remote;
  }
  if (SCP_REMOTE.test(remote)) return remote;
  return resolveFrom(cwd, remote, home);
}

/** A remote for comparison: without trailing `/` and `.git`. */
export const normalizeRemote = (url: string) => url.trim().replace(/\/+$/, "").replace(/\.git$/, "").replace(/\/+$/, "");

/** The default repo name: the remote's last path segment without `.git`; undefined when there is none. */
export function defaultRepoName(remote: string): string | undefined {
  const name = normalizeRemote(remote).split(/[/:\\]/).pop();
  return name === undefined || name === "" ? undefined : name;
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** The line break used in `text`. */
const eolOf = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");

/** Column of `offset` in `text`. */
const columnOf = (text: string, offset: number) => offset - (text.lastIndexOf("\n", offset - 1) + 1);

/** `node` as one item of a block list (`- ...`), each line indented by `indent` spaces, without a final line break. */
function blockItem(node: unknown, indent: number, eol: string): string {
  const doc = new Document([node]);
  return doc
    .toString({ lineWidth: 0 })
    .trimEnd()
    .split("\n")
    .map((line) => " ".repeat(indent) + line)
    .join(eol);
}

/**
 * project.yaml's text with `entry` appended to its `repos` list; everything else unchanged.
 * Throws when the file can't be parsed or `repos` is not a list.
 */
export function appendRepoEntry(text: string, entry: ProjectRepoEntry): string {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(`Cannot parse ${PROJECT_FILE}: ${doc.errors[0]!.message}`);
  if (!isMap(doc.contents)) throw new Error(`${PROJECT_FILE} is not a map`);
  const pair = doc.contents.items.find((p) => isScalar(p.key) && p.key.value === "repos") as Pair<unknown, unknown> | undefined;
  const seq = pair?.value;
  if (!pair || !isSeq(seq) || !seq.range || !isScalar(pair.key) || !pair.key.range) {
    throw new Error(`${PROJECT_FILE}: repos is not a list written in the file (an alias or missing); add the entry by hand`);
  }
  const eol = eolOf(text);
  const node = doc.createNode(entry);
  let out: string;
  if (seq.flow && seq.items.length === 0) {
    // `repos: [] # comment` -> `repos: # comment` and a block list under it.
    let start = seq.range[0];
    while (start > 0 && (text[start - 1] === " " || text[start - 1] === "\t")) start--;
    let end = text.indexOf("\n", seq.range[1]);
    if (end === -1) end = text.length;
    else if (text[end - 1] === "\r") end--;
    const rest = text.slice(seq.range[1], end).trim();
    const item = blockItem(node, columnOf(text, pair.key.range[0]) + 2, eol);
    out = `${text.slice(0, start)}${rest ? ` ${rest}` : ""}${eol}${item}${end === text.length ? eol : text.slice(end)}`;
  } else if (seq.flow) {
    const last = seq.items.at(-1) as { range?: [number, number, number] };
    if (!last.range) throw new Error(`${PROJECT_FILE}: cannot find the end of repos`);
    (node as { flow?: boolean }).flow = true;
    const at = last.range[1];
    out = `${text.slice(0, at)}, ${new Document(node).toString({ lineWidth: 0 }).trim()}${text.slice(at)}`;
  } else {
    // After the line holding the list's last content (with its trailing comment, if any).
    const indent = columnOf(text, seq.range[0]);
    if (seq.items.length && seq.items.every((i) => isMap(i) && i.flow)) (node as { flow?: boolean }).flow = true;
    let pos = seq.range[1];
    while (pos > 0 && /\s/.test(text[pos - 1]!)) pos--;
    const nl = text.indexOf("\n", pos);
    const item = blockItem(node, indent, eol) + eol;
    out = nl === -1 ? `${text}${eol}${item}` : `${text.slice(0, nl + 1)}${item}${text.slice(nl + 1)}`;
  }
  // The splice must give exactly the old list plus the entry.
  const check = parseDocument(out);
  const before = (doc.toJS() as { repos: unknown[] }).repos;
  const after = check.errors.length ? undefined : (check.toJS() as { repos?: unknown }).repos;
  if (JSON.stringify(after) !== JSON.stringify([...before, entry])) {
    throw new Error(`${PROJECT_FILE}: cannot append to repos in this layout; add the entry by hand`);
  }
  return out;
}

/** Removes the folders from `dir` up to (and with) `top` while they are empty. */
async function removeEmpty(dir: string, top: string) {
  for (let d = dir; ; d = dirname(d)) {
    if (!(await rmdir(d).then(() => true, () => false))) return;
    if (d === top) return;
  }
}

/** Adds a repo to the local project in `projectDir` (see the top of this file). Throws, with nothing changed, when it can't. */
export async function addRepo(projectDir: string, req: AddRepoRequest, run: SyncRunner): Promise<AddRepoResult> {
  const project = (await loadProject(projectDir))!;
  const file = join(projectDir, PROJECT_FILE);
  const original = await readFile(file, "utf8");
  const url = resolveRemote(req.remote, req.cwd ?? projectDir, req.home);
  const name = req.name ?? defaultRepoName(url);
  if (name === undefined) throw new Error(`Cannot tell a repo name from ${req.remote}: give one with --name`);
  if (!new RegExp(REPO_NAME_PATTERN).test(name) || name === "." || name === "..") {
    throw new Error(`Invalid repo name ${JSON.stringify(name)}: use letters, digits, ".", "_" and "-"${req.name === undefined ? " (set one with --name)" : ""}`);
  }
  const relPath = projectPath(req.path ?? `${DEFAULT_REPOS_DIR}/${name}`);
  if (relPath === undefined) throw new Error(`${req.path} must be a relative path inside the project folder`);
  if (req.branch !== undefined && !/^[^\r\n]+$/.test(req.branch)) throw new Error("Invalid branch");

  for (const [i, r] of project.manifest.repos.entries()) {
    const at = `repos/${i} (${r.name})`;
    if (r.name === name) throw new Error(`A repo named ${name} is already in ${PROJECT_FILE} (${at}); choose another with --name`);
    if (normalizeRemote(r.url) === normalizeRemote(url)) throw new Error(`${url} is already in ${PROJECT_FILE} as ${at}`);
    if (projectPath(r.path ?? `${DEFAULT_REPOS_DIR}/${r.name}`) === relPath) throw new Error(`The path ${relPath} is already used by ${at}; choose another with --path`);
  }

  const entry: ProjectRepoEntry = {
    name,
    url,
    ...(req.path !== undefined && relPath !== `${DEFAULT_REPOS_DIR}/${name}` && { path: relPath }),
    ...(req.branch !== undefined && { branch: req.branch }),
  };
  const repo: ProjectRepo = { name, url, relPath, path: join(projectDir, relPath), ...(req.branch !== undefined && { branch: req.branch }) };
  // Before any change: the file must take the entry.
  const updated = appendRepoEntry(original, entry);

  let action: AddRepoResult["action"];
  let detail: string;
  if (await exists(repo.path)) {
    if (!(await isCheckout(run, repo.path))) throw new Error(`${relPath} already exists and is not a git checkout; choose another --path or remove it`);
    const origin = await run("git", ["-C", repo.path, "remote", "get-url", "origin"]).then(
      (out) => out.trim(),
      (err) => {
        if (err instanceof CliError && err.missing) throw err;
        return undefined;
      },
    );
    if (origin === undefined) throw new Error(`${relPath} already is a git checkout without an origin remote, not a clone of ${url}`);
    if (normalizeRemote(origin) !== normalizeRemote(url)) throw new Error(`${relPath} already is a checkout of ${origin}, not of ${url}`);
    action = "adopted";
    detail = `${relPath} already is a checkout of ${origin}: not cloned again`;
  } else {
    // The first parent folder the clone creates (undefined: none), to remove again if it fails.
    let top: string | undefined;
    for (let d = dirname(repo.path); !(await exists(d)); d = dirname(d)) top = d;
    const result = await syncRepo(repo, projectDir, run);
    if (result.status !== "cloned") {
      if (top !== undefined) await removeEmpty(dirname(repo.path), top);
      throw new Error(`Cannot clone ${url} into ${relPath}; ${PROJECT_FILE} is unchanged:\n${result.detail}`);
    }
    action = "cloned";
    detail = result.detail;
  }

  await writeFile(file, updated);
  let reloaded: Project;
  try {
    reloaded = (await loadProject(projectDir))!;
  } catch (err) {
    await writeFile(file, original);
    throw new Error(`${PROJECT_FILE} was invalid with the new entry and is restored (${relPath} stays ${action}):\n${(err as Error).message}`);
  }

  let ignore: IgnoreOutcome;
  try {
    const inRepo = await run("git", ["-C", projectDir, "rev-parse", "--is-inside-work-tree"]).then(
      () => true,
      () => false,
    );
    ignore = inRepo ? { kind: "done", ...(await ensureIgnoreEntries(projectDir, ignoreTargets(projectDir, [repo], undefined))) } : { kind: "not-a-repo" };
  } catch (err) {
    ignore = { kind: "failed", message: errorTail(err) };
  }
  return { entry, repo, action, detail, project: reloaded, ignore };
}

/** The `/project add` summary. */
export function formatAddReport(projectDir: string, r: AddRepoResult): string {
  const keys = Object.entries(r.entry)
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
  const lines = [
    `Project add (${projectDir}):`,
    `  ${r.repo.name} (${r.repo.relPath}): ${r.action}: ${r.detail}`,
    `Added to ${PROJECT_FILE} repos: { ${keys} }`,
  ];
  const changed = [PROJECT_FILE];
  if (r.ignore.kind === "not-a-repo") lines.push("The project folder is not in a git repository: no ignore entries written.");
  else if (r.ignore.kind === "failed") lines.push(`Ignore entries: ${r.ignore.message}`);
  else if (r.ignore.gitignore.length === 0 && r.ignore.ignore.length === 0) lines.push(".gitignore and .ignore already have the entries.");
  else {
    if (r.ignore.gitignore.length) {
      lines.push(`Added to .gitignore: ${r.ignore.gitignore.join(" ")}`);
      changed.push(".gitignore");
    }
    if (r.ignore.ignore.length) {
      lines.push(`Added to .ignore: ${r.ignore.ignore.join(" ")}`);
      changed.push(".ignore");
    }
  }
  lines.push(`Commit ${changed.join(", ")} in the project repo (not committed).`);
  return lines.join("\n");
}
