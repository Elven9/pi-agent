import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import projectContext, { createProjectContext } from "./index.ts";
import { ENTRY, PROJECT_CHANNEL, PROJECT_READ, PROJECT_REPOS_CHANGED_CHANNEL } from "../shared/protocol.ts";
import { ALLOW_SETUP_CHANGE_CHANNEL } from "../shared/session-setup.ts";
import { CliError, execCli, type CliRunner } from "../shared/project-source.ts";
import type { SyncRunner } from "../shared/project-sync.ts";
import { execFileSync } from "node:child_process";

const hasJust = (() => {
  try {
    execFileSync("just", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

type ContextFile = { path: string; content: string };

/** Minimal stand-in for the parts of ExtensionAPI the extension uses. */
function fakePi(
  flags: Record<string, string | undefined>,
  cwd: string,
  piContextFiles: ContextFile[] = [],
  o: { settings?: object; run?: CliRunner; syncRun?: SyncRunner; active?: string[] } = {},
) {
  const handlers = new Map<string, (event: any, ctx: any) => any>();
  const tools = new Map<string, { exposure?: string; execute: (...args: any[]) => Promise<any> }>();
  let active = o.active ?? ["read", "bash"];
  const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void> }>();
  const entries: Array<{ customType: string; data: unknown }> = [];
  const notices: string[] = [];
  const announced: unknown[] = [];
  const listeners = new Map<string, Array<(data: unknown) => void>>();
  let shutdown = false;
  const pi = {
    events: {
      emit: (channel: string, data: unknown) => void (channel === PROJECT_CHANNEL && announced.push(data)),
      on: (channel: string, l: (data: unknown) => void) => void listeners.set(channel, [...(listeners.get(channel) ?? []), l]),
    },
    registerFlag() {},
    getFlag: (name: string) => flags[name],
    on: (event: string, handler: (event: any, ctx: any) => any) => void handlers.set(event, handler),
    registerCommand: (name: string, options: any) => void commands.set(name, options),
    appendEntry: (customType: string, data: unknown) => void entries.push({ customType, data }),
    registerTool: (tool: { name: string; exposure?: string; execute: (...args: any[]) => Promise<any> }) => void tools.set(tool.name, tool),
    getActiveTools: () => [...active],
    setActiveTools: (names: string[]) => void (active = [...names]),
    getSettings: () => o.settings ?? {},
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd,
    shutdown: () => (shutdown = true),
    getSystemPromptOptions: () => ({ cwd, contextFiles: piContextFiles }),
    ui: { notify: (message: string) => void notices.push(message) },
    sessionManager: { getEntries: () => entries.map((e) => ({ type: "custom", ...e })) },
  };
  (o.run || o.syncRun ? createProjectContext({ run: o.run, syncRun: o.syncRun }) : projectContext)(pi);
  return {
    get active() {
      return active;
    },
    tool: (name: string, params: object) => tools.get(name)!.execute("id", params, undefined, undefined, ctx),
    exposure: (name: string) => tools.get(name)?.exposure,
    entries,
    notices,
    announced,
    get shutdown() {
      return shutdown;
    },
    emit: (name: string, event: object = {}) => handlers.get(name)?.({ type: name, ...event }, ctx),
    command: (name: string, args = "") => commands.get(name)!.handler(args, ctx),
    completions: (name: string, prefix: string) => (commands.get(name) as any).getArgumentCompletions(prefix),
    /** Another extension's announcement (e.g. scenario-profile's --allow-setup-change). */
    hear: (channel: string, data: unknown) => listeners.get(channel)?.forEach((l) => l(data)),
  };
}

async function tmp(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-projext-"));
  for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content);
  return dir;
}

/** Runs before_agent_start with pi's existing prompt options and returns them afterwards. */
function promptOptions(pi: ReturnType<typeof fakePi>, contextFiles: ContextFile[] = []) {
  const systemPromptOptions = { sections: { cwd: "/w" } as Record<string, string>, contextFiles: [...contextFiles] };
  pi.emit("before_agent_start", { prompt: "go", systemPrompt: "", systemPromptOptions });
  return systemPromptOptions;
}

const promptSections = (pi: ReturnType<typeof fakePi>) => promptOptions(pi).sections;

const PI_AGENTS_MD: ContextFile = { path: "/w/AGENTS.md", content: "From pi." };

/** A minimal Anthropic payload whose system prompt contains `text`, with a cache marker. */
const payload = (text: string) => ({ system: [{ type: "text", text, cache_control: { type: "ephemeral" } }] });

test("adds the project sections after pi's own, the same on every prompt", async () => {
  const project = await tmp({ "project.yaml": "version: 1\nname: demo\nrepos: []\nrules: [Be careful.]\n" });
  const workspace = await tmp({ "AGENTS.md": "Use pnpm.\n" });
  const pi = fakePi({ project }, workspace);
  await pi.emit("session_start");

  const first = promptSections(pi);
  assert.deepEqual(Object.keys(first), ["cwd", "project", "project_rules", "agents_md"]);
  assert.equal(first.project, "name: demo");
  assert.equal(first.agents_md, `path: ${join(workspace, "AGENTS.md")}\nUse pnpm.`);

  // Read once per session: later file changes don't reach this session's prompt.
  await writeFile(join(workspace, "AGENTS.md"), "Changed.\n");
  assert.deepEqual(promptSections(pi), first);

  // Announced for /context: at session start (not applied yet), then on each prompt.
  const atStart = pi.announced[0] as { sections: string[] };
  assert.deepEqual(atStart, { project: { name: "demo", dir: project }, block: "", sections: atStart.sections, folder: project, repos: [] });
  // Block B's section names are announced before any prompt (for /context in resumed sessions).
  assert.equal(atStart.sections[0], "project");
  assert.ok(atStart.sections.includes("project_rules"));
  assert.match((pi.announced.at(-1) as { block: string }).block, /^<project>\nname: demo\n<\/project>\n\n<project_rules>/);

  await pi.command("project");
  assert.match(pi.notices[0], /^Project: demo \(.*\); pi's context files are off\n  <project>  ~\d+ tokens\n/);
  assert.match(pi.notices[0], /Block B total: ~\d+ tokens$/);
});

test("announces project.yaml's worktrees dir and the repos (absolute paths) for the worktree extension", async () => {
  const project = await tmp({
    "project.yaml": "version: 1\nname: demo\nrepos:\n  - { name: core, url: u }\n  - { name: web, url: u2, path: code/web }\nworktrees:\n  dir: .worktrees\n",
  });
  const pi = fakePi({ project }, await tmp({}), [], { run: async () => "" });
  await pi.emit("session_start");
  const announced = pi.announced[0] as { worktreesDir?: string; repos?: unknown };
  assert.equal(announced.worktreesDir, join(project, ".worktrees"));
  assert.deepEqual(announced.repos, [
    { name: "core", path: join(project, "repos", "core") },
    { name: "web", path: join(project, "code", "web") },
  ]);
});

test("session start warns when a repo path or the worktree folder is not git-ignored in the project repo", async (t) => {
  const yaml = "version: 1\nname: demo\nrepos:\n  - { name: core, url: u }\n  - { name: web, url: u }\nworktrees:\n  dir: .worktrees\n";
  const project = await tmp({ "project.yaml": yaml, ".gitignore": "/repos/core/\n" });
  const errors: string[] = [];
  t.mock.method(console, "error", (m: string) => void errors.push(m));

  // Not a git repo (yet): nothing to say.
  await fakePi({ project }, await tmp({}), [], { run: execCli }).emit("session_start");
  assert.deepEqual(errors, []);

  execFileSync("git", ["-C", project, "init", "-q"]);
  const pi = fakePi({ project }, await tmp({}), [], { run: execCli });
  await pi.emit("session_start");
  assert.equal(pi.shutdown, false);
  assert.deepEqual(errors, [
    `[pi-agent] warning: Not git-ignored in the project repo ${project}: repos/web/, .worktrees/. Run /project sync to add them to .gitignore (and the repos to .ignore), then commit.`,
  ]);
});

test("/project sync clones the repos and appends the ignore entries; names select repos; unknown names are errors", async (t) => {
  t.mock.method(console, "error", () => {}); // the startup ignore warning
  const root = await tmp({});
  const src = join(root, "src");
  await mkdir(src);
  const g = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
  g(src, "init", "-q", "-b", "main");
  g(src, "commit", "-q", "--allow-empty", "-m", "one");
  execFileSync("git", ["clone", "-q", "--bare", src, join(root, "remote.git")]);
  const yaml = `version: 1\nname: demo\nrepos:\n  - { name: core, url: "${join(root, "remote.git")}" }\n  - { name: web, url: "${join(root, "missing.git")}" }\n`;
  const project = await tmp({ "project.yaml": yaml });
  execFileSync("git", ["-C", project, "init", "-q"]);
  const pi = fakePi({ project }, await tmp({}), [], { run: async () => "" });
  await pi.emit("session_start");

  assert.deepEqual(pi.completions("project", "s"), [{ value: "sync ", label: "sync" }]);
  assert.deepEqual(pi.completions("project", "sync core w"), [{ value: "sync core web", label: "web", description: "repos/web" }]);
  assert.equal(pi.completions("project", "sync core c"), null);

  await pi.command("project", "sync nope core");
  assert.deepEqual(pi.notices, ["Unknown repo nope (known: core, web)."]);

  pi.notices.length = 0;
  await pi.command("project", "sync core");
  assert.equal(pi.notices[0], "Syncing 1 repo of demo…");
  assert.equal(
    pi.notices[1],
    [
      `Project sync (${project}):`,
      "  core (repos/core): cloned: cloned into repos/core",
      "Added to .gitignore: /repos/core/ /repos/web/",
      "Added to .ignore: !/repos/core/ !/repos/web/",
      "Commit them in the project repo.",
    ].join("\n"),
  );

  pi.notices.length = 0;
  await pi.command("project", "sync");
  assert.match(pi.notices[1], /^  core \(repos\/core\): updated: up to date with origin\/main$/m);
  assert.match(pi.notices[1], /^  web \(repos\/web\): FAILED: git clone failed:$/m);
  assert.match(pi.notices[1], /\.gitignore and \.ignore already have every entry\.$/);

  pi.notices.length = 0;
  await pi.command("project", "bogus");
  assert.match(pi.notices[0], /^Unknown subcommand "bogus"\n\/project: show/);
});

test("/project add clones the repo, appends it to project.yaml and announces the new repos; bad arguments are errors", async (t) => {
  t.mock.method(console, "error", () => {});
  const root = await tmp({});
  const src = join(root, "src");
  await mkdir(src);
  const g = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
  g(src, "init", "-q", "-b", "main");
  g(src, "commit", "-q", "--allow-empty", "-m", "one");
  execFileSync("git", ["clone", "-q", "--bare", src, join(root, "core.git")]);
  const project = await tmp({ "project.yaml": "version: 1\nname: demo\nrepos: []\n" });
  execFileSync("git", ["-C", project, "init", "-q"]);
  const pi = fakePi({ project }, root, [], { run: async () => "" });
  await pi.emit("session_start");

  assert.deepEqual(pi.completions("project", ""), [{ value: "sync ", label: "sync" }, { value: "add ", label: "add" }, { value: "migrate ", label: "migrate" }]);
  assert.deepEqual(pi.completions("project", "add x --name n --"), [
    { value: "add x --name n --branch ", label: "--branch" },
    { value: "add x --name n --path ", label: "--path" },
  ]);

  await pi.command("project", "add");
  assert.match(pi.notices[0], /^\/project add needs a remote/);
  await pi.command("project", "add x --nmae y");
  assert.match(pi.notices[1], /^Unknown option --nmae for \/project add/);

  pi.notices.length = 0;
  await pi.command("project", "add core.git --branch=main");
  assert.match(pi.notices[0], /^Project add \(.*\):\n  core \(repos\/core\): cloned: cloned into repos\/core \(branch main\)\n/);
  assert.match(pi.notices[0], /Commit project\.yaml, \.gitignore, \.ignore in the project repo \(not committed\)\.\nThis session knows the new repo now\.$/);
  assert.deepEqual((pi.announced.at(-1) as { repos: unknown }).repos, [{ name: "core", path: join(project, "repos", "core") }]);

  await pi.command("project", "add core.git");
  assert.match(pi.notices[1], /^\/project add: A repo named core is already in project\.yaml/);
});

test("repos changed by another extension (project_repo_add) are taken and announced; another folder's are ignored", async () => {
  const project = await tmp({ "project.yaml": "version: 1\nname: demo\nrepos: []\n" });
  const pi = fakePi({ project }, project, [], { run: async () => "" });
  await pi.emit("session_start");
  const before = pi.announced.length;
  pi.hear(PROJECT_REPOS_CHANGED_CHANNEL, { folder: "/elsewhere", repos: [{ name: "x", url: "u" }] });
  assert.equal(pi.announced.length, before);
  pi.hear(PROJECT_REPOS_CHANGED_CHANNEL, { folder: project, repos: [{ name: "core", url: "u" }] });
  assert.deepEqual((pi.announced.at(-1) as { repos: unknown }).repos, [{ name: "core", path: join(project, "repos", "core") }]);
});

test("/project add needs a local project", async () => {
  const remote = fakePi({}, await tmp({}), [], { settings: SETTINGS, run: fakeGh(REMOTE_FILES, []) });
  await remote.emit("session_start");
  await remote.command("project", "add git@h:o/x.git");
  assert.deepEqual(remote.notices, ["https://github.com/acme/proj@v1.0.0 is a remote project: /project add works only with a local project folder."]);
});

test("/project migrate converts bullet headers to front matter; --dry-run writes nothing; bad arguments are errors", async () => {
  const design = "# core: x\n\n- Codename: 2027-01-x\n- Status: ready\n- Target: core\n- Based on: core@abcdef1\n\nBody.\n";
  const project = await tmp({ "project.yaml": "version: 1\nname: demo\nrepos:\n  - { name: core, url: unused }\n" });
  await mkdir(join(project, "plans", "core", "2027-01-x"), { recursive: true });
  await writeFile(join(project, "plans", "core", "2027-01-x", "design.md"), design);
  const pi = fakePi({ project }, project, [], { run: async () => "" });
  await pi.emit("session_start");
  assert.deepEqual(pi.completions("project", "migrate "), [{ value: "migrate --dry-run", label: "--dry-run" }]);

  await pi.command("project", "migrate --force");
  assert.match(pi.notices[0], /^\/project migrate takes only --dry-run, got --force\n\/project: show/);

  await pi.command("project", "migrate --dry-run");
  assert.match(pi.notices[1], /, dry run \(nothing written\):\n  plans\/core\/2027-01-x\/design\.md: converted: /);
  assert.equal(await readFile(join(project, "plans", "core", "2027-01-x", "design.md"), "utf8"), design);

  await pi.command("project", "migrate");
  assert.match(pi.notices[2], /file\(s\) changed\. Review and commit them in the project repo\.$/);
  assert.match(await readFile(join(project, "plans", "core", "2027-01-x", "design.md"), "utf8"), /^---\ncodename: 2027-01-x\nstatus: ready\nrepo: core\n/);
});

test("/project migrate needs a local project", async () => {
  const remote = fakePi({}, await tmp({}), [], { settings: SETTINGS, run: fakeGh(REMOTE_FILES, []) });
  await remote.emit("session_start");
  await remote.command("project", "migrate");
  assert.deepEqual(remote.notices, ["https://github.com/acme/proj@v1.0.0 is a remote project: /project migrate works only with a local project folder."]);
});

test("/project sync needs a local project", async () => {
  const remote = fakePi({}, await tmp({}), [], { settings: SETTINGS, run: fakeGh(REMOTE_FILES, []) });
  await remote.emit("session_start");
  await remote.command("project", "sync");
  assert.deepEqual(remote.notices, ["https://github.com/acme/proj@v1.0.0 is a remote project: /project sync works only with a local project folder."]);
  const none = fakePi({}, await tmp({}));
  await none.emit("session_start");
  await none.command("project", "sync");
  assert.match(none.notices[0], /^No project: \/project sync needs a local project folder/);
});

test("justfiles: the commands section lists each recipe with the full command that runs it", { skip: hasJust ? false : "just is not installed" }, async () => {
  const project = await tmp({ "project.yaml": "version: 1\nname: demo\nrepos: []\n", justfile: "# Run the tests.\ntest:\n  npm test\n" });
  const workspace = await tmp({});
  const pi = fakePi({ project }, workspace);
  await pi.emit("session_start");
  const justfile = join(project, "justfile");
  assert.match(
    promptSections(pi).project_commands,
    new RegExp(`\\nFrom ${justfile}:\\n- \`just --justfile ${justfile} --working-directory ${workspace} test\`: Run the tests\\.$`),
  );

  // An invalid justfile stops the session.
  await writeFile(justfile, "oops");
  await pi.emit("session_start");
  assert.equal(pi.shutdown, true);
});

test("just not installed: no commands section, a warning, the session goes on", async (t) => {
  const project = await tmp({ "project.yaml": "version: 1\nname: demo\nrepos: []\n", justfile: "test:\n  npm test\n" });
  const run: CliRunner = async (command) => {
    throw new CliError(`${command} is not installed (or not on PATH)`, "", true);
  };
  const errors: string[] = [];
  t.mock.method(console, "error", (m: string) => void errors.push(m));
  const pi = fakePi({ project }, await tmp({}), [], { run });
  await pi.emit("session_start");
  assert.equal(pi.shutdown, false);
  assert.deepEqual(Object.keys(promptSections(pi)), ["cwd", "project"]);
  assert.deepEqual(errors, [`[pi-agent] warning: just is not installed (or not on PATH): skipped the commands from ${join(project, "justfile")}`]);
});

test("without --project or AGENTS.md it adds nothing", async () => {
  const pi = fakePi({}, await tmp({}));
  await pi.emit("session_start");
  assert.deepEqual(promptSections(pi), { cwd: "/w" });
  await pi.command("project");
  assert.match(pi.notices[0], /^No project context/);
});

test("with --project, pi's context files are dropped (as with -nc)", async () => {
  const project = await tmp({ "project.yaml": "version: 1\nname: demo\nrepos: []\n" });
  const workspace = await tmp({ "AGENTS.md": "Use pnpm.\n" });
  const piFiles = [{ path: "/home/AGENTS.md", content: "Global." }, PI_AGENTS_MD];
  const pi = fakePi({ project }, workspace, piFiles);
  await pi.emit("session_start");
  const options = promptOptions(pi, piFiles);
  assert.deepEqual(options.contextFiles, []);
  assert.deepEqual(Object.keys(options.sections), ["cwd", "project", "agents_md"]);
  await pi.command("project");
  assert.match(pi.notices[0], /pi's context files are off/);
});

test("without --project, pi's own context files win and nothing is added or split", async () => {
  const workspace = await tmp({ "AGENTS.md": "Use pnpm.\n" });
  const pi = fakePi({}, workspace, [PI_AGENTS_MD]);
  await pi.emit("session_start");
  // /project knows before the first prompt.
  await pi.command("project");
  assert.match(pi.notices[0], /^No project context: no project, pi loads its own context files \(1\)/);
  const options = promptOptions(pi, [PI_AGENTS_MD]);
  const last = pi.announced.at(-1) as { sections: string[] };
  assert.deepEqual(last, { project: undefined, block: "", sections: last.sections });
  assert.deepEqual(options.contextFiles, [PI_AGENTS_MD]);
  assert.deepEqual(options.sections, { cwd: "/w" });
  const request = payload(`prompt\n\n<agents_md>\npath: ${join(workspace, "AGENTS.md")}\nUse pnpm.\n</agents_md>`);
  assert.equal(pi.emit("before_provider_request", { payload: request }), undefined);
});

test("without --project, pi's context files stay and a justfile still adds the commands", { skip: hasJust ? false : "just is not installed" }, async () => {
  const workspace = await tmp({ "AGENTS.md": "Use pnpm.\n", justfile: "# Lint.\nlint:\n  @true\n" });
  const pi = fakePi({}, workspace, [PI_AGENTS_MD]);
  await pi.emit("session_start");
  const justfile = join(workspace, "justfile");
  await pi.command("project");
  assert.match(pi.notices[0], new RegExp(`^No project context: no project, pi loads its own context files \\(1\\); the commands \\(~\\d+ tokens\\) are appended to them as ${justfile}\\.$`));

  // Appended after pi's own context files; no sections, no cache split.
  const options = promptOptions(pi, [PI_AGENTS_MD]);
  assert.deepEqual(options.sections, { cwd: "/w" });
  assert.deepEqual(options.contextFiles.map((f) => f.path), [PI_AGENTS_MD.path, justfile]);
  assert.match(options.contextFiles[1]!.content, new RegExp(`^Run these commands with \`just\`[^\\n]*\\nFrom ${justfile}:\\n- \`just lint\`: Lint\\.$`));
  assert.equal((pi.announced.at(-1) as { block: string }).block, "");
  assert.equal(pi.emit("before_provider_request", { payload: payload("prompt") }), undefined);
  // Every prompt starts from pi's base options: appended once each time.
  assert.equal(promptOptions(pi, [PI_AGENTS_MD]).contextFiles.length, 2);
});

test("reads the AGENTS.md files of the parent folders too, outermost first", async () => {
  const parent = await tmp({ "AGENTS.md": "From the parent.\n" });
  const workspace = join(parent, "ws");
  await mkdir(workspace);
  await writeFile(join(workspace, "AGENTS.md"), "Use pnpm.\n");
  const pi = fakePi({}, workspace);
  await pi.emit("session_start");
  const section = promptSections(pi).agents_md!;
  // Folders above the temp folder may have their own; the last two are ours, in order.
  assert.ok(
    section.endsWith(`path: ${join(parent, "AGENTS.md")}\nFrom the parent.\n\npath: ${join(workspace, "AGENTS.md")}\nUse pnpm.`),
    section,
  );
});

test("without --project and without pi's context files (-nc), AGENTS.md is block B", async () => {
  const workspace = await tmp({ "AGENTS.md": "Use pnpm.\n" });
  const pi = fakePi({}, workspace);
  await pi.emit("session_start");
  assert.deepEqual(Object.keys(promptSections(pi)), ["cwd", "agents_md"]);
});

test("a relative --project resolves against the cwd", async () => {
  const workspace = await tmp({ "project.yaml": "version: 1\nname: here\nrepos: []\n" });
  const pi = fakePi({ project: "." }, workspace);
  await pi.emit("session_start");
  assert.equal(promptSections(pi).project, "name: here");
});

test("invalid manifest: records an error entry and shuts down", async () => {
  const pi = fakePi({ project: await tmp({ "project.yaml": "version: 1\n" }) }, await tmp({}));
  await pi.emit("session_start");
  assert.equal(pi.shutdown, true);
  assert.equal(pi.entries[0].customType, ENTRY.error);
  assert.match((pi.entries[0].data as { message: string }).message, /Invalid .*project\.yaml/);
});


// --- Remote project (settings.json "project") ---

const b64 = (s: string) => Buffer.from(s).toString("base64");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";

/** Fake gh for one GitHub repo at one tag: file path → content. Records the calls. */
function fakeGh(files: Record<string, string>, calls: string[][] = []): CliRunner {
  return async (command, args) => {
    calls.push([command, ...args]);
    const endpoint = args[3];
    if (endpoint === "repos/acme/proj/commits/refs/tags/v1.0.0") return `${COMMIT}\n`;
    const m = /^repos\/acme\/proj\/contents\/(.+)\?ref=(\w+)$/.exec(endpoint);
    if (m && m[2] === COMMIT && decodeURIComponent(m[1]) in files) {
      return JSON.stringify({ type: "file", encoding: "base64", content: b64(files[decodeURIComponent(m[1])]) });
    }
    throw new CliError(`gh failed`, "gh: Not Found (HTTP 404)");
  };
}

const SETTINGS = { project: { repo: "https://github.com/acme/proj", type: "github", tag: "v1.0.0" } };
const REMOTE_FILES = {
  "project.yaml": "version: 1\nname: remote-demo\nrepos: []\ndocs:\n  - path: docs/a.md\n    when: Always.\n",
  "docs/a.md": "line 1\nline 2\nline 3\n",
};

test("settings.json project: loads project.yaml from the repo without --project", async () => {
  const calls: string[][] = [];
  const pi = fakePi({}, await tmp({}), [], { settings: SETTINGS, run: fakeGh(REMOTE_FILES, calls) });
  assert.equal(pi.exposure(PROJECT_READ), "hidden");
  await pi.emit("session_start");
  assert.equal(pi.shutdown, false);
  // Declared to the model and callable from codemode scripts (also with codemode.mode "only").
  assert.equal(pi.exposure(PROJECT_READ), "codemode");
  const sections = promptSections(pi);
  assert.equal(sections.project, "name: remote-demo");
  assert.equal(
    sections.project_docs,
    "Read every doc whose condition applies with the project_read tool; a task can need several docs on different topics:\n- docs/a.md: Always.",
  );
  assert.ok(pi.active.includes(PROJECT_READ));
  const first = pi.announced[0] as { sections: string[] };
  assert.deepEqual(first, { project: { name: "remote-demo", dir: "https://github.com/acme/proj@v1.0.0" }, block: "", sections: first.sections });
  assert.equal(first.sections[0], "project");
  await pi.command("project");
  assert.match(pi.notices[0], /^Project: remote-demo \(https:\/\/github\.com\/acme\/proj@v1\.0\.0 = 0123456789ab\)/);

  // project_read: served from the cache filled by validation (docs/a.md was read once).
  const result = await pi.tool(PROJECT_READ, { path: "./docs/a.md" });
  assert.equal(result.content[0].text, "line 1\nline 2\nline 3\n");
  assert.deepEqual(result.details, { path: "docs/a.md", commit: COMMIT });
  assert.equal(calls.filter((c) => c[4].includes("docs/a.md")).length, 1);
  const page = await pi.tool(PROJECT_READ, { path: "docs/a.md", offset: 2, limit: 1 });
  assert.equal(page.content[0].text, "line 2\n\n[2 more lines. Use offset=3 to continue.]");
  await assert.rejects(pi.tool(PROJECT_READ, { path: "../secret" }), /not a path inside the project/);
  await assert.rejects(pi.tool(PROJECT_READ, { path: "nope.md" }), /no such file in the project/);
});

test("--project wins over settings.json project (not even read)", async () => {
  const project = await tmp({ "project.yaml": "version: 1\nname: local\nrepos: []\n" });
  const run: CliRunner = async () => assert.fail("gh must not run");
  const pi = fakePi({ project }, await tmp({}), [], { settings: { project: { bogus: true } }, run, active: ["read", PROJECT_READ] });
  await pi.emit("session_start");
  assert.equal(promptSections(pi).project, "name: local");
  assert.ok(!pi.active.includes(PROJECT_READ));
  assert.equal(pi.exposure(PROJECT_READ), "hidden");
  await assert.rejects(pi.tool(PROJECT_READ, { path: "x" }), /no remote project/);
});

test("--project <repo>@<tag>: a remote project from the flag, over settings.json; ssh is the same project as https", async () => {
  for (const flag of ["https://github.com/acme/proj@v1.0.0", "git@github.com:acme/proj.git@v1.0.0", "github:ssh://git@github.com/acme/proj@v1.0.0"]) {
    const calls: string[][] = [];
    const pi = fakePi({ project: flag }, await tmp({}), [], { settings: { project: { bogus: true } }, run: fakeGh(REMOTE_FILES, calls) });
    await pi.emit("session_start");
    assert.equal(pi.shutdown, false, flag);
    assert.equal(promptSections(pi).project, "name: remote-demo");
    assert.equal(pi.exposure(PROJECT_READ), "codemode");
    assert.ok(pi.active.includes(PROJECT_READ));
    assert.ok(calls.length > 0 && calls.every((c) => c[0] === "gh" && c[3] === "github.com"));
    assert.deepEqual(pi.entries.map((e) => e.data), [
      { version: 1, name: "remote-demo", source: { kind: "remote", provider: "github", repo: "https://github.com/acme/proj", tag: "v1.0.0", commit: COMMIT } },
    ]);
    // No worktreeDir from the flag: the worktree extension uses its default.
    assert.equal((pi.announced[0] as { worktreeDir?: string }).worktreeDir, undefined);
  }

  // A session recorded with the https repo at another tag: the ssh flag is the same project.
  const resumed = fakePi({ project: "git@github.com:acme/proj@v1.0.0" }, await tmp({}), [], { run: fakeGh(REMOTE_FILES) });
  resumed.entries.push({
    customType: ENTRY.project,
    data: { version: 1, name: "remote-demo", source: { kind: "remote", provider: "github", repo: "https://github.com/acme/proj", tag: "v0.9.0", commit: COMMIT } },
  });
  await resumed.emit("session_start", { reason: "startup" });
  assert.equal(resumed.shutdown, false);
  assert.equal((resumed.entries[1]!.data as { source: { tag: string } }).source.tag, "v1.0.0");
});

test("--project <repo> without a tag, or an unknown host: error entry and shutdown, nothing fetched", async () => {
  const run: CliRunner = async () => assert.fail("gh must not run");
  const error = console.error;
  console.error = () => {};
  try {
    for (const [flag, message] of [
      ["https://github.com/acme/proj", /^Invalid --project "https:\/\/github\.com\/acme\/proj": tag is missing/],
      ["git@git.corp.io:o/r@v1", /host git\.corp\.io is neither GitHub nor GitLab by name: prefix github: or gitlab:/],
    ] as const) {
      const pi = fakePi({ project: flag }, await tmp({}), [], { run });
      await pi.emit("session_start");
      assert.equal(pi.shutdown, true);
      assert.match((pi.entries[0]!.data as { message: string }).message, message);
    }
  } finally {
    console.error = error;
  }
});

test("invalid settings.json project or a missing tag: error entry and shutdown", async () => {
  const bad = fakePi({}, await tmp({}), [], { settings: { project: { repo: "x", type: "github" } }, run: fakeGh({}) });
  await bad.emit("session_start");
  assert.equal(bad.shutdown, true);
  assert.match((bad.entries[0].data as { message: string }).message, /Invalid "project" in settings\.json:\n\/ must have required properties tag/);

  const untyped = fakePi({}, await tmp({}), [], { settings: { project: { repo: "https://github.com/acme/proj", tag: "v1" } }, run: fakeGh({}) });
  await untyped.emit("session_start");
  assert.equal(untyped.shutdown, true);
  assert.match((untyped.entries[0].data as { message: string }).message, /\/type must be one of github, gitlab, local \(is missing\)/);

  const settings = { project: { ...SETTINGS.project, tag: "v9" } };
  const missing = fakePi({}, await tmp({}), [], { settings, run: fakeGh(REMOTE_FILES) });
  await missing.emit("session_start");
  assert.equal(missing.shutdown, true);
  assert.match((missing.entries[0].data as { message: string }).message, /Cannot open project https:\/\/github\.com\/acme\/proj@v9 with gh .*tag v9 not found/);
});

// --- Local project (settings.json "project" with type "local") ---

test("settings.json local project: dir resolved against the session cwd, no project_read", async () => {
  const workspace = await tmp({});
  const project = await tmp({ "project.yaml": "version: 1\nname: from-settings\nrepos: []\n" });
  const run: CliRunner = async () => assert.fail("gh must not run");
  const settings = { project: { type: "local", dir: relative(workspace, project) } };
  const pi = fakePi({}, workspace, [], { settings, run });
  await pi.emit("session_start");
  assert.equal(pi.shutdown, false);
  assert.equal(promptSections(pi).project, "name: from-settings");
  assert.equal((pi.announced[0] as { project: { dir: string } }).project.dir, project);
  assert.ok(!pi.active.includes(PROJECT_READ));
  assert.equal(pi.exposure(PROJECT_READ), "hidden");

  // --project still wins.
  const flagged = await tmp({ "project.yaml": "version: 1\nname: flag\nrepos: []\n" });
  const both = fakePi({ project: flagged }, workspace, [], { settings, run });
  await both.emit("session_start");
  assert.equal(promptSections(both).project, "name: flag");
});

test("settings.json local project: a missing or invalid project.yaml is an error", async () => {
  for (const [files, message] of [
    [{}, /Cannot read .*project\.yaml: no such file/],
    [{ "project.yaml": "version: 1\nname: x\nrepos: []\nbogus: 1\n" }, /Invalid .*project\.yaml:\n\/bogus is not a known key/],
  ] as const) {
    const dir = await tmp(files);
    const pi = fakePi({}, await tmp({}), [], { settings: { project: { type: "local", dir } } });
    await pi.emit("session_start");
    assert.equal(pi.shutdown, true);
    assert.match((pi.entries[0].data as { message: string }).message, message);
  }
});

test("announces a local project's folder and the resolved project.worktreeDir for the worktree extension", async () => {
  const project = await tmp({ "project.yaml": "version: 1\nname: demo\nrepos: []\n" });
  const workspace = await tmp({});
  const viaFlag = fakePi({ project }, workspace);
  await viaFlag.emit("session_start");
  const flagged = viaFlag.announced.at(-1) as { folder?: string; worktreeDir?: string };
  assert.equal(flagged.folder, project);
  assert.equal(flagged.worktreeDir, undefined);

  const settings = { project: { type: "local", dir: project, worktreeDir: "wt" } };
  const viaSettings = fakePi({}, workspace, [], { settings });
  await viaSettings.emit("session_start");
  const announced = viaSettings.announced.at(-1) as { folder?: string; worktreeDir?: string };
  assert.equal(announced.folder, project);
  assert.equal(announced.worktreeDir, join(project, "wt"));
});

test("pi-agent.project entry: local and remote, once per setup, none without a project", async () => {
  const dir = await tmp({ "project.yaml": "version: 1\nname: local\nrepos: []\n" });
  const local = fakePi({ project: dir }, await tmp({}));
  await local.emit("session_start");
  await local.emit("session_start", { reason: "resume" });
  const recorded = local.entries.filter((e) => e.customType === ENTRY.project);
  assert.deepEqual(recorded.map((e) => e.data), [{ version: 1, name: "local", source: { kind: "local", dir } }]);

  const remote = fakePi({}, await tmp({}), [], { settings: SETTINGS, run: fakeGh(REMOTE_FILES) });
  await remote.emit("session_start");
  assert.deepEqual(remote.entries.map((e) => e.data), [
    { version: 1, name: "remote-demo", source: { kind: "remote", provider: "github", repo: "https://github.com/acme/proj", tag: "v1.0.0", commit: COMMIT } },
  ]);

  const none = fakePi({}, await tmp({}));
  await none.emit("session_start");
  assert.equal(none.entries.length, 0);
});

test("setup rule: resume reads the recorded project at its commit; startup mismatch errors; a new tag is the same project", async () => {
  const OTHER = "fedcba9876543210fedcba9876543210fedcba98";
  const remoteEntry = { version: 1, name: "remote-demo", source: { kind: "remote", provider: "github", repo: "https://github.com/acme/proj", tag: "v0.9.0", commit: COMMIT } };
  // /resume: the recorded v0.9.0 commit, the tag is not resolved again; no new entry.
  const calls: string[][] = [];
  const resumed = fakePi({}, await tmp({}), [], { settings: SETTINGS, run: fakeGh(REMOTE_FILES, calls) });
  resumed.entries.push({ customType: ENTRY.project, data: remoteEntry });
  await resumed.emit("session_start", { reason: "resume" });
  assert.equal(resumed.shutdown, false);
  assert.ok(!calls.some((c) => c[4]?.includes("refs/tags")));
  assert.equal(resumed.entries.length, 1);

  // startup with the same repo at v1.0.0: the same project, the new tag is recorded.
  const bumped = fakePi({}, await tmp({}), [], { settings: SETTINGS, run: fakeGh(REMOTE_FILES) });
  bumped.entries.push({ customType: ENTRY.project, data: { ...remoteEntry, source: { ...remoteEntry.source, commit: OTHER } } });
  await bumped.emit("session_start", { reason: "startup" });
  assert.equal(bumped.shutdown, false);
  assert.equal((bumped.entries[1]!.data as { source: { tag: string } }).source.tag, "v1.0.0");

  // startup with another project, or none: error and exit.
  const local = await tmp({ "project.yaml": "version: 1\nname: local\nrepos: []\n" });
  const error = console.error;
  console.error = () => {};
  try {
    for (const flags of [{ project: local }, {}]) {
      const pi = fakePi(flags, await tmp({}));
      pi.entries.push({ customType: ENTRY.project, data: remoteEntry });
      await pi.emit("session_start", { reason: "startup" });
      assert.equal(pi.shutdown, true);
      assert.match((pi.entries[1]!.data as { message: string }).message, /recorded with the project https:\/\/github\.com\/acme\/proj/);
    }
  } finally {
    console.error = error;
  }

  // --allow-setup-change without a project: recorded as none.
  const dropped = fakePi({}, await tmp({}));
  dropped.hear(ALLOW_SETUP_CHANGE_CHANNEL, { allow: true });
  dropped.entries.push({ customType: ENTRY.project, data: remoteEntry });
  await dropped.emit("session_start", { reason: "startup" });
  assert.equal(dropped.shutdown, false);
  assert.deepEqual(dropped.entries[1]!.data, { version: 1, name: null });
});
