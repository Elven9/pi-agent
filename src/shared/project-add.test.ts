import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addRepo, appendRepoEntry, defaultRepoName, formatAddReport, normalizeRemote, resolveRemote } from "./project-add.ts";
import { execSyncCommand } from "./project-sync.ts";

const exists = (p: string) => stat(p).then(() => true, () => false);
const tmp = async () => realpath(await mkdtemp(join(tmpdir(), "pi-agent-add-")));
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** A bare remote `<name>.git` in `root` with one commit on `main` and a `dev` branch. */
function makeRemote(root: string, name = "core") {
  const src = join(root, `${name}-src`);
  execFileSync("mkdir", ["-p", src]);
  git(src, "init", "-q", "-b", "main");
  git(src, "commit", "-q", "--allow-empty", "-m", "one");
  git(src, "branch", "dev");
  const remote = join(root, `${name}.git`);
  execFileSync("git", ["clone", "-q", "--bare", src, remote]);
  return remote;
}

/** A project folder (a git repo) with `project.yaml`. */
async function makeProject(root: string, yaml: string) {
  const dir = join(root, "project");
  await mkdir(dir);
  await writeFile(join(dir, "project.yaml"), yaml);
  git(dir, "init", "-q");
  return dir;
}

const HEAD = "# the project\nversion: 1\nname: demo\n";

test("the default name is the remote's last path segment without .git", () => {
  assert.equal(defaultRepoName("git@github.com:acme/billing-api.git"), "billing-api");
  assert.equal(defaultRepoName("ssh://git@host:22/acme/web.git/"), "web");
  assert.equal(defaultRepoName("https://gitlab.com/acme/group/tool"), "tool");
  assert.equal(defaultRepoName("file:///srv/git/core.git"), "core");
  assert.equal(normalizeRemote("https://h/o/r.git/"), normalizeRemote("https://h/o/r"));
});

test("a local path remote is made absolute; URLs and user@host:path stay; other schemes are refused", () => {
  assert.equal(resolveRemote("../core.git", "/work/here"), "/work/core.git");
  assert.equal(resolveRemote("~/git/core", "/w", "/home/u"), "/home/u/git/core");
  assert.equal(resolveRemote("git@github.com:acme/x.git", "/w"), "git@github.com:acme/x.git");
  assert.equal(resolveRemote("file:///srv/x.git", "/w"), "file:///srv/x.git");
  assert.throws(() => resolveRemote("ftp://h/x.git", "/w"), /Unsupported remote/);
});

test("add clones into repos/<name>, appends name and url to project.yaml and the ignore entries", async () => {
  const root = await tmp();
  const remote = makeRemote(root);
  const dir = await makeProject(root, `${HEAD}repos: []\n`);
  const r = await addRepo(dir, { remote }, execSyncCommand);

  assert.equal(r.action, "cloned");
  assert.equal(git(join(dir, "repos", "core"), "branch", "--show-current").trim(), "main");
  assert.equal(await readFile(join(dir, "project.yaml"), "utf8"), `${HEAD}repos:\n  - name: core\n    url: ${remote}\n`);
  assert.deepEqual(r.project.manifest.repos, [{ name: "core", url: remote }]);
  assert.equal(await readFile(join(dir, ".gitignore"), "utf8"), "/repos/core/\n");
  assert.equal(await readFile(join(dir, ".ignore"), "utf8"), "!/repos/core/\n");
  assert.equal(
    formatAddReport(dir, r),
    [
      `Project add (${dir}):`,
      "  core (repos/core): cloned: cloned into repos/core",
      `Added to project.yaml repos: { name: core, url: ${remote} }`,
      "Added to .gitignore: /repos/core/",
      "Added to .ignore: !/repos/core/",
      "Commit project.yaml, .gitignore, .ignore in the project repo (not committed).",
    ].join("\n"),
  );
});

test("--name, --branch and --path are honored and written; a default path is not written", async () => {
  const root = await tmp();
  const remote = makeRemote(root);
  const dir = await makeProject(root, `${HEAD}repos: []\n`);
  await addRepo(dir, { remote, name: "api", branch: "dev", path: "code/api/" }, execSyncCommand);
  assert.equal(git(join(dir, "code", "api"), "branch", "--show-current").trim(), "dev");
  await addRepo(dir, { remote: makeRemote(root, "web"), name: "w", path: "repos/w" }, execSyncCommand);
  const yaml = await readFile(join(dir, "project.yaml"), "utf8");
  assert.equal(
    yaml,
    `${HEAD}repos:\n  - name: api\n    url: ${remote}\n    path: code/api\n    branch: dev\n  - name: w\n    url: ${join(root, "web.git")}\n`,
  );
});

test("refuses a name, path or url already in repos, or a bad name or path, changing nothing", async () => {
  const root = await tmp();
  const remote = makeRemote(root);
  const yaml = `${HEAD}repos:\n  - { name: core, url: "${remote}" }\n  - { name: web, url: "git@h:o/web", path: lib/web }\n`;
  const dir = await makeProject(root, yaml);
  const refuse = (req: Parameters<typeof addRepo>[1], re: RegExp) => assert.rejects(addRepo(dir, req, execSyncCommand), re);
  await refuse({ remote: makeRemote(root, "other"), name: "core" }, /A repo named core is already in project\.yaml/);
  await refuse({ remote: `${remote}/`, name: "again" }, /is already in project\.yaml as repos\/0 \(core\)/);
  await refuse({ remote: "git@h:o/web.git", name: "web2" }, /already in project\.yaml as repos\/1 \(web\)/);
  await refuse({ remote: "git@h:o/x.git", path: "lib/web/" }, /The path lib\/web is already used by repos\/1/);
  await refuse({ remote: "git@h:o/x.git", path: "../x" }, /must be a relative path inside the project folder/);
  await refuse({ remote: "git@h:o/x.git", name: "a b" }, /Invalid repo name/);
  assert.equal(await readFile(join(dir, "project.yaml"), "utf8"), yaml);
  assert.equal(await exists(join(dir, "repos")), false);
});

test("an existing path that is a checkout of the remote is adopted without cloning; another checkout or folder is refused", async () => {
  const root = await tmp();
  const remote = makeRemote(root);
  const dir = await makeProject(root, `${HEAD}repos: []\n`);
  execFileSync("git", ["clone", "-q", `${remote}/`, join(dir, "repos", "core")]);
  await mkdir(join(dir, "repos", "plain"));
  execFileSync("git", ["clone", "-q", makeRemote(root, "web"), join(dir, "repos", "web")]);

  await assert.rejects(addRepo(dir, { remote, name: "plain" }, execSyncCommand), /repos\/plain already exists and is not a git checkout/);
  await assert.rejects(addRepo(dir, { remote, name: "web" }, execSyncCommand), /repos\/web already is a checkout of .*web\.git, not of/);
  assert.equal(await readFile(join(dir, "project.yaml"), "utf8"), `${HEAD}repos: []\n`);

  const calls: string[][] = [];
  const r = await addRepo(dir, { remote }, async (cmd, args, opts) => (calls.push(args), execSyncCommand(cmd, args, opts)));
  assert.equal(r.action, "adopted");
  assert.match(r.detail, /^repos\/core already is a checkout of .*core\.git\/: not cloned again$/);
  assert.ok(!calls.some((a) => a[0] === "clone"));
  assert.match(await readFile(join(dir, "project.yaml"), "utf8"), /- name: core\n/);
});

test("a failed clone leaves project.yaml and the folder untouched and reports git's error", async () => {
  const root = await tmp();
  const dir = await makeProject(root, `${HEAD}repos: []\n`);
  await assert.rejects(
    addRepo(dir, { remote: join(root, "missing.git") }, execSyncCommand),
    /Cannot clone .*missing\.git into repos\/missing; project\.yaml is unchanged:\ngit clone failed:\n.*does not exist/s,
  );
  assert.equal(await readFile(join(dir, "project.yaml"), "utf8"), `${HEAD}repos: []\n`);
  assert.equal(await exists(join(dir, "repos")), false);
  assert.equal(await exists(join(dir, ".gitignore")), false);
});

const ENTRY = { name: "new", url: "git@h:o/new.git" };

test("appending to repos: [] keeps the comments and the rest of the file", () => {
  const text = `${HEAD}\n# repos here\nrepos: [] # none yet\n\n# worktrees\nworktrees:\n  dir: .wt\n`;
  assert.equal(
    appendRepoEntry(text, ENTRY),
    `${HEAD}\n# repos here\nrepos: # none yet\n  - name: new\n    url: git@h:o/new.git\n\n# worktrees\nworktrees:\n  dir: .wt\n`,
  );
  assert.equal(appendRepoEntry(`${HEAD}repos: []`, ENTRY), `${HEAD}repos:\n  - name: new\n    url: git@h:o/new.git\n`);
});

test("appending to a block list keeps its indentation, comments and key order", () => {
  const text = `${HEAD}repos:\n  # the core\n  - url: "git@h:o/core.git"   # quoted\n    name: core\n  # after core\n\n# end\nrules: [ "x" ]\n`;
  assert.equal(
    appendRepoEntry(text, { ...ENTRY, branch: "dev" }),
    `${HEAD}repos:\n  # the core\n  - url: "git@h:o/core.git"   # quoted\n    name: core\n  - name: new\n    url: git@h:o/new.git\n    branch: dev\n  # after core\n\n# end\nrules: [ "x" ]\n`,
  );
  const flush = `${HEAD}repos:\n- name: core\n  url: u\nrules: []\n`;
  assert.equal(appendRepoEntry(flush, ENTRY), `${HEAD}repos:\n- name: core\n  url: u\n- name: new\n  url: git@h:o/new.git\nrules: []\n`);
});

test("appending to a list of flow maps adds a flow map", () => {
  const text = `${HEAD}repos:\n  - {name: core, url: u}  # c\n# end\n`;
  assert.equal(appendRepoEntry(text, ENTRY), `${HEAD}repos:\n  - {name: core, url: u}  # c\n  - { name: new, url: git@h:o/new.git }\n# end\n`);
  const flow = `${HEAD}repos: [ {name: core, url: u} ] # c\n`;
  assert.equal(appendRepoEntry(flow, ENTRY), `${HEAD}repos: [ {name: core, url: u}, { name: new, url: git@h:o/new.git } ] # c\n`);
});

test("an entry that makes project.yaml invalid is rolled back and reported", async () => {
  const root = await tmp();
  const remote = makeRemote(root);
  // repos is anchored and reused: the new entry also lands in skills.include, which must be names.
  const yaml = `${HEAD}repos: &r []\nskills:\n  include: *r\n`;
  const dir = await makeProject(root, yaml);
  await assert.rejects(addRepo(dir, { remote }, execSyncCommand), /project\.yaml was invalid with the new entry and is restored \(repos\/core stays cloned\):\nInvalid .*skills\/include\/0/s);
  assert.equal(await readFile(join(dir, "project.yaml"), "utf8"), yaml);
});
