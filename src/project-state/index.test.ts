import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import scenarioProfile from "../scenario-profile/index.ts";
import projectContext from "../project/index.ts";
import { createRegistry, defineScenario, getRole, roleNames } from "../shared/profiles/index.ts";
import { PROJECT_CHANNEL, PROJECT_REPOS_CHANGED_CHANNEL, type ProjectAnnounced } from "../shared/protocol.ts";
import { git, initRepo, md, tmpProject, writeFiles } from "../shared/project-state/test-helpers.ts";
import { SUBAGENT } from "../scenario-profile/test-profiles.ts";
import { createProjectState, READ_TOOLS, TOOL, WRITE_TOOLS } from "./index.ts";

const ALL = [...READ_TOOLS, ...WRITE_TOOLS];
const BUILTIN = ["codemode", "read", "bash", "edit", "write"];

type Factory = (pi: ExtensionAPI) => void;

/** Test-local scenarios: one lists project_fix, one lists no state tool. */
const REGISTRY = createRegistry(
  [
    defineScenario({ name: "fixer", systemPrompt: "You fix.", tools: ["read", TOOL.fix] }),
    defineScenario({ name: "plain", systemPrompt: "You read.", tools: ["read"] }),
  ],
  roleNames().map(getRole),
);

/**
 * The real extensions on one fake pi with a shared event bus, active tools like pi's (a direct
 * tool is activated on registration unless defaultActive is false), session_start run in load order.
 */
async function session(
  o: { flags?: Record<string, string>; env?: NodeJS.ProcessEnv; project?: Factory | ProjectAnnounced; cwd?: string; now?: Date; random?: () => number } = {},
) {
  const listeners = new Map<string, Array<(data: unknown) => void>>();
  const emitted: Array<{ channel: string; data: unknown }> = [];
  const events = {
    emit: (channel: string, data: unknown) => {
      emitted.push({ channel, data });
      listeners.get(channel)?.forEach((l) => l(data));
    },
    on: (channel: string, l: (data: unknown) => void) => void listeners.set(channel, [...(listeners.get(channel) ?? []), l]),
  };
  const handlers: Array<{ event: string; handler: (event: any, ctx: any) => any }> = [];
  const tools = new Map<string, any>();
  let active = [...BUILTIN];
  const flags = o.flags ?? {};
  const pi = {
    events,
    registerFlag() {},
    getFlag: (name: string) => flags[name],
    on: (event: string, handler: (event: any, ctx: any) => any) => void handlers.push({ event, handler }),
    registerCommand() {},
    registerTool: (t: any) => {
      const first = !tools.has(t.name);
      tools.set(t.name, t);
      if (first && t.defaultActive !== false && !active.includes(t.name)) active.push(t.name);
    },
    getSettings: () => ({}),
    getCommands: () => [],
    getActiveTools: () => [...active],
    getAllTools: () => [...BUILTIN.map((name) => ({ name, sourceInfo: { path: `builtin:${name}` } })), ...[...tools.keys()].map((name) => ({ name, sourceInfo: { path: "/ext" } }))],
    setActiveTools: (names: string[]) => void (active = [...names]),
    appendEntry() {},
    registerMcpServer() {},
  } as unknown as ExtensionAPI;
  const env = o.env ?? {};
  scenarioProfile(pi, "/pkg/skills", [], "", {}, { registry: REGISTRY, env });
  if (typeof o.project === "function") o.project(pi);
  else {
    const announcement = o.project;
    pi.on("session_start", () => void (announcement && events.emit(PROJECT_CHANNEL, announcement)));
  }
  createProjectState({ env, now: () => o.now ?? new Date(2027, 0, 15), random: o.random ?? (() => 0), sleep: async () => {} })(pi);
  const ctx = {
    cwd: o.cwd ?? "/",
    mode: "print",
    hasUI: false,
    ui: { notify() {} },
    shutdown() {},
    sessionManager: { getEntries: () => [], getSessionId: () => "sess-1" },
  };
  const original = console.error;
  console.error = () => {};
  try {
    for (const { event, handler } of handlers) if (event === "session_start") await handler({ type: "session_start", reason: "startup" }, ctx);
  } finally {
    console.error = original;
  }
  return {
    active: () => active.filter((n) => ALL.includes(n)).sort(),
    call: (name: string, params: object = {}) => tools.get(name).execute("id", params, undefined, undefined, ctx),
    emitted,
  };
}

const sorted = (names: readonly string[]) => [...names].sort();

test("activation: no project or a remote project: no state tool, whatever the scenario", async () => {
  const remote: ProjectAnnounced = { project: { name: "r", dir: "github.com/o/r@v1" }, block: "" };
  for (const project of [undefined, remote]) {
    assert.deepEqual((await session({ project })).active(), []);
    assert.deepEqual((await session({ project, flags: { scenario: "fixer" } })).active(), []);
  }
});

test("activation with a local project: read tools always; write tools from the scenario, all without one, none for a role", async () => {
  const project: ProjectAnnounced = { project: { name: "p", dir: "/p" }, block: "", folder: "/p", repos: [] };
  assert.deepEqual((await session({ project })).active(), sorted(ALL), "no scenario: a human is there");
  assert.deepEqual((await session({ project, flags: { scenario: "fixer" } })).active(), sorted([...READ_TOOLS, TOOL.fix]));
  assert.deepEqual((await session({ project, flags: { scenario: "plain" } })).active(), sorted(READ_TOOLS));
  assert.deepEqual((await session({ project, env: SUBAGENT, flags: { role: "code-writer" } })).active(), sorted(READ_TOOLS));
  assert.deepEqual((await session({ project, env: SUBAGENT })).active(), sorted(READ_TOOLS), "a subagent never gets them on its own");
});

test("package manifest loads project-state right after the project extension", async () => {
  const manifest = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
  const list: string[] = manifest.pi.extensions;
  assert.equal(list.indexOf("./src/project-state/index.ts"), list.indexOf("./src/project/index.ts") + 1);
});

// ---------------------------------------------------------------------------------------------
// Tools, on a temp project folder in git with repo core cloned at repos/core.

const GOAL = "goals/2027-01-g/GOAL.md";
const DESIGN = "plans/core/2027-01-a/design.md";
const MODULE = "plans/core/2027-01-a/plan/m.md";

async function project(o: { git?: boolean } = {}) {
  const root = await tmpProject();
  const src = join(root, "core-src");
  const first = await initRepo(src);
  const dir = join(root, "proj");
  await writeFiles(dir, {
    "project.yaml": `version: 1\nname: p\nrepos:\n  - name: core\n    url: ${src}\n`,
    ".gitignore": "/repos/core/\n",
    ".ignore": "!/repos/core/\n",
    [GOAL]: md(
      "status: active\nmilestones:\n  - { id: m1, title: One, status: active, repos: [core] }\nrepos:\n  - { name: core, need: stuff, plan: 2027-01-a }",
      "# Goal G\n\n## Goal\nG.\n\n## Milestones\n\n## Repos\n\n## Decisions\n- <decision>: <reason>\n\n## Open questions\n",
    ),
    [DESIGN]: md(`codename: 2027-01-a\nstatus: implementing\nrepo: core\nbased_on:\n  - core@${first}\ngoal: 2027-01-g`, "# core: A\n"),
    [MODULE]: md("role: code-writer\nstatus: implementing", "# Plan: m\n"),
  });
  execFileSync("git", ["clone", "-q", src, join(dir, "repos", "core")]);
  if (o.git !== false) {
    git(dir, "init", "-q", "-b", "main");
    git(dir, "config", "user.name", "t");
    git(dir, "config", "user.email", "t@t");
    git(dir, "config", "commit.gpgsign", "false");
  }
  const s = await session({ project: projectContext, flags: { project: dir }, cwd: dir });
  if (o.git !== false) {
    // Start from a clean, consistent state: generated blocks written and committed.
    await s.call(TOOL.fix);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--allow-empty", "-m", "init");
  }
  return { root, dir, src, first, s };
}

/** The files of the last commit and its message. */
const lastCommit = (dir: string) => ({
  files: git(dir, "show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort(),
  message: git(dir, "log", "-1", "--format=%B"),
});
const text = (r: { content: Array<{ text: string }> }) => r.content[0]!.text;

test("tools without a project, or with a remote one, refuse", async () => {
  const none = await session({ project: undefined });
  await assert.rejects(none.call(TOOL.state), /No project: the project state tools need a local project folder/);
  const remote = await session({ project: { project: { name: "r", dir: "github.com/o/r@v1" }, block: "" } });
  await assert.rejects(remote.call(TOOL.check), /is a remote project: the project state tools work with a local project folder only/);
});

test("project_state lists goals, plans with modules and repos; a goal filter narrows it; unknown goals are errors", async () => {
  const { s } = await project();
  const out = await s.call(TOOL.state);
  assert.match(text(out), /- 2027-01-g \(active\): Goal G\n    milestone m1 \(active\): One \[core\]\n    repo core: stuff -> 2027-01-a \(implementing\)/);
  assert.match(text(out), /- core\/2027-01-a \(implementing\): core: A \[goal 2027-01-g\] \[branch feat\/2027-01-a\]\n    module m \(code-writer, implementing\)/);
  assert.match(text(out), /- core \(repos\/core\): branch main, default main/);
  assert.equal(out.details.plans[0].modules[0].role, "code-writer");
  assert.equal((await s.call(TOOL.state, { repo: "core" })).details.plans.length, 1);
  await assert.rejects(s.call(TOOL.state, { goal: "nope" }), /No goal nope \(goals: 2027-01-g\)/);
});

test("project_check reports drift grouped by kind with the fixable ones marked; a clean project has none", async () => {
  const { dir, s } = await project();
  assert.equal(text(await s.call(TOOL.check)), "No drift: the project state is consistent.");
  await writeFile(join(dir, "goals/README.md"), "# goals\n");
  const out = await s.call(TOOL.check);
  assert.match(text(out), /^1 finding, 1 fixable with project_fix:\n\ngenerated-stale \(fixable\):\n- goals\/README.md: /);
  assert.equal(out.details.findings[0].kind, "generated-stale");
});

/** Real drift: a status edited by hand and committed, so the generated plans/core/README.md is stale. */
async function handEdit(dir: string) {
  const text = await readFile(join(dir, MODULE), "utf8");
  await writeFile(join(dir, MODULE), text.replace("status: implementing", "status: implemented"));
  git(dir, "commit", "-q", "-am", "by hand");
}

test("project_fix commits only the files it fixed, with the Agent trailer; nothing fixable: no commit", async () => {
  const { dir, s } = await project();
  await handEdit(dir);
  await writeFile(join(dir, "notes.txt"), "unrelated\n");
  git(dir, "add", "notes.txt");
  const out = await s.call(TOOL.fix);
  assert.match(text(out), /Committed [0-9a-f]{12} "chore\(project\): fix drift":\n  plans\/core\/(README|2027-01-a\/design).md/);
  assert.deepEqual(lastCommit(dir), { files: [DESIGN, "plans/core/README.md"], message: "chore(project): fix drift\n\nAgent: pi sess-1" });
  assert.equal(git(dir, "diff", "--cached", "--name-only"), "notes.txt", "what else was staged stays staged, uncommitted");
  const head = git(dir, "rev-parse", "HEAD");
  assert.match(text(await s.call(TOOL.fix)), /^Nothing to fix: no fixable findings; nothing committed\./);
  assert.equal(git(dir, "rev-parse", "HEAD"), head);
});

test("project_update sets a module status and regenerates; a design can't be implemented before its modules", async () => {
  const { dir, s } = await project();
  await assert.rejects(
    s.call(TOOL.update, { target: { plan: "core/2027-01-a" }, status: "implemented" }),
    /the design can't be implemented: modules are not implemented or dropped: m \(implementing\) \(set the modules first\)/,
  );
  await s.call(TOOL.update, { target: { plan: "core/2027-01-a", module: "m" }, status: "implemented" });
  assert.match(await readFile(join(dir, MODULE), "utf8"), /status: implemented/);
  assert.deepEqual(lastCommit(dir), { files: [DESIGN, MODULE, "plans/core/README.md"], message: "docs(2027-01-a): module m implemented\n\nAgent: pi sess-1" });
  assert.match(await readFile(join(dir, DESIGN), "utf8"), /\| \[m\]\(plan\/m\.md\) \| – \| code-writer \| implemented \|/, "the modules block is regenerated");
  await s.call(TOOL.update, { target: { plan: "core/2027-01-a" }, status: "implemented" });
  assert.deepEqual(lastCommit(dir).files, [GOAL, DESIGN, "plans/README.md", "plans/core/README.md"].sort());
  await assert.rejects(s.call(TOOL.update, { target: { plan: "core/2027-01-a" }, status: "ready" }), /implemented is final/);
});

test("project_update on a goal: milestone status, a decision under ## Decisions and a repo row, in one commit", async () => {
  const { dir, s } = await project();
  await s.call(TOOL.update, { target: { goal: "2027-01-g", milestone: "m1" }, status: "done" });
  assert.equal(lastCommit(dir).message, "goal(2027-01-g): milestone m1 done\n\nAgent: pi sess-1");
  await s.call(TOOL.update, { target: { goal: "2027-01-g" }, decision: "Use YAML: one parser", repo: { name: "core", need: "more stuff" } });
  const goal = await readFile(join(dir, GOAL), "utf8");
  assert.match(goal, /## Decisions\n\n- Use YAML: one parser\n\n## Open questions/);
  assert.match(goal, /need: more stuff/);
  assert.deepEqual(lastCommit(dir).files, [GOAL]);
  await assert.rejects(s.call(TOOL.update, { target: { goal: "2027-01-g" }, repo: { name: "nope", need: "x" } }), /repo nope is not in project.yaml/);
  await assert.rejects(s.call(TOOL.update, { target: { goal: "2027-01-g", milestone: "m9" }, status: "done" }), /has no milestone m9/);
});

const PLAN = "core/2027-01-a";
const commitCount = (dir: string) => Number(git(dir, "rev-list", "--count", "HEAD"));

test("project_update with updates applies module and design transitions in one commit, listing each item before the trailer", async () => {
  const { dir, s } = await project();
  const before = commitCount(dir);
  const out = await s.call(TOOL.update, {
    updates: [
      { target: { plan: PLAN, module: "m" }, status: "implemented" },
      { target: { plan: PLAN }, status: "implemented" },
    ],
  });
  assert.equal(commitCount(dir), before + 1);
  assert.deepEqual(lastCommit(dir), {
    files: [GOAL, DESIGN, MODULE, "plans/README.md", "plans/core/README.md"].sort(),
    message: "docs(2027-01-a): 2 state updates\n\n- module m: implementing → implemented\n- design: implementing → implemented\n\nAgent: pi sess-1",
  });
  assert.match(text(out), /^module m: implementing → implemented\ndesign: implementing → implemented\nCommitted [0-9a-f]{12} "docs\(2027-01-a\): 2 state updates":/);
  assert.equal(out.details.commit, git(dir, "rev-parse", "HEAD"));
  assert.deepEqual(out.details.items.map((i: { line: string }) => i.line), ["module m: implementing → implemented", "design: implementing → implemented"]);
});

test("project_update with updates validates each item against the state the items before it left", async () => {
  const { dir, s } = await project();
  await s.call(TOOL.update, {
    updates: [
      { target: { plan: PLAN, module: "m" }, status: "blocked" },
      { target: { plan: PLAN, module: "m" }, status: "implementing" },
      { target: { plan: PLAN, module: "m" }, status: "implemented" },
    ],
  });
  const mod = await readFile(join(dir, MODULE), "utf8");
  assert.match(mod, /status: implemented/);
  assert.doesNotMatch(mod, /blocked_from/);
  assert.match(lastCommit(dir).message, /^docs\(2027-01-a\): 3 state updates\n\n- module m: implementing → blocked\n- module m: blocked → implementing\n- module m: implementing → implemented\n\nAgent: pi sess-1$/);
});

test("project_update with updates is all or nothing: a failing item names its index and leaves every file and the history untouched", async () => {
  const { dir, s } = await project();
  const head = git(dir, "rev-parse", "HEAD");
  const files = await Promise.all([GOAL, DESIGN, MODULE].map((p) => readFile(join(dir, p), "utf8")));
  await assert.rejects(
    s.call(TOOL.update, {
      updates: [
        { target: { goal: "2027-01-g", milestone: "m1" }, status: "done" },
        { target: { plan: PLAN }, status: "implemented" },
        { target: { plan: PLAN, module: "m" }, status: "implemented" },
      ],
    }),
    /updates\[1\] \(design core\/2027-01-a\): the design can't be implemented: modules are not implemented or dropped/,
  );
  assert.deepEqual(await Promise.all([GOAL, DESIGN, MODULE].map((p) => readFile(join(dir, p), "utf8"))), files);
  assert.equal(git(dir, "rev-parse", "HEAD"), head);
  assert.equal(git(dir, "status", "--porcelain"), "");
});

test("project_update refuses the single form and updates together", async () => {
  const { s } = await project();
  await assert.rejects(
    s.call(TOOL.update, { target: { goal: "2027-01-g" }, status: "done", updates: [{ target: { plan: PLAN, module: "m" }, status: "implemented" }] }),
    /give either updates or the single form \(target, status, decision, repo\), not both/,
  );
});

test("project_update with updates across a goal and a plan commits chore(project), each line naming its scope", async () => {
  const { dir, s } = await project();
  await s.call(TOOL.update, {
    updates: [
      { target: { goal: "2027-01-g", milestone: "m1" }, status: "done" },
      { target: { plan: PLAN, module: "m" }, status: "implemented" },
    ],
  });
  assert.equal(
    lastCommit(dir).message,
    "chore(project): 2 state updates\n\n- 2027-01-g milestone m1: active → done\n- 2027-01-a module m: implementing → implemented\n\nAgent: pi sess-1",
  );
  assert.deepEqual(lastCommit(dir).files, [GOAL, "goals/README.md", DESIGN, MODULE, "plans/core/README.md"].sort());
});

test("write tools refuse a project folder that is not in git", async () => {
  const { s } = await project({ git: false });
  await assert.rejects(s.call(TOOL.update, { target: { goal: "2027-01-g" }, status: "done" }), /is not in a git repository/);
  await assert.rejects(s.call(TOOL.fix), /is not in a git repository/);
});

test("goal_create writes goals/<YYYY-MM>-<slug>/GOAL.md with front matter and the index row, and commits; a used slug is an error", async () => {
  const { dir, s } = await project();
  const out = await s.call(TOOL.goalCreate, { slug: "faster-builds", title: "Faster builds", goal: "Builds take too long.", done_when: ["CI under 5 min"], repos: [{ name: "core", need: "cache" }] });
  assert.equal(out.details.goal, "2027-01-faster-builds");
  const goal = await readFile(join(dir, "goals/2027-01-faster-builds/GOAL.md"), "utf8");
  assert.match(goal, /^---\nstatus: active\nmilestones: \[\]\nrepos:\n  - name: core\n    need: cache\n---\n# Faster builds\n\n## Goal\nBuilds take too long\.\n\n## Done when\n- CI under 5 min\n/);
  assert.match(goal, /\| core \| cache \| – \| todo \|/);
  assert.match(await readFile(join(dir, "goals/README.md"), "utf8"), /2027-01-faster-builds/);
  assert.deepEqual(lastCommit(dir), {
    files: ["goals/2027-01-faster-builds/GOAL.md", "goals/README.md"],
    message: "goal(2027-01-faster-builds): create goal\n\nAgent: pi sess-1",
  });
  await assert.rejects(s.call(TOOL.goalCreate, { slug: "g", title: "G", goal: "x", done_when: ["y"] }), /A goal with the slug g already exists: goals\/2027-01-g\//);
});

test("plan_create picks a free codename, pins based_on to the clone's HEAD, writes the skeletons, links the goal and commits", async () => {
  const { dir, s, first } = await project();
  const out = await s.call(TOOL.planCreate, {
    repo: "core",
    title: "Cache",
    goal: "2027-01-g",
    modules: [{ name: "docs", role: "debugger" }, { name: "cache", summary: "What is cached, and for how long?" }],
  });
  const codename = out.details.codename;
  assert.equal(codename, "2027-01-amber-anchor");
  const folder = `plans/core/${codename}`;
  const design = await readFile(join(dir, folder, "design.md"), "utf8");
  assert.match(design, new RegExp(`^---\\ncodename: ${codename}\\nstatus: draft\\nrepo: core\\nbased_on:\\n  - core@${first}\\ngoal: 2027-01-g\\n---\\n# core: Cache\\n`));
  assert.match(
    design,
    /\n## Module plans\n\n<!-- pi-agent:generated modules -->\n\| Module \| Summary \| Role \| Status \|\n\|---\|---\|---\|---\|\n\| \[docs\]\(plan\/docs\.md\) \| – \| debugger \| draft \|\n\| \[cache\]\(plan\/cache\.md\) \| What is cached, and for how long\? \| code-writer \| draft \|\n<!-- \/pi-agent:generated -->\n/,
  );
  assert.equal(
    await readFile(join(dir, folder, "plan/cache.md"), "utf8"),
    "---\nrole: code-writer\nstatus: draft\nsummary: What is cached, and for how long?\n---\n# Plan: cache\n",
  );
  assert.equal(await readFile(join(dir, folder, "plan/docs.md"), "utf8"), "---\nrole: debugger\nstatus: draft\n---\n# Plan: docs\n");
  // The goal's core row already has a plan: a new row for this one.
  assert.match(await readFile(join(dir, GOAL), "utf8"), new RegExp(`  - name: core\\n    need: Cache\\n    plan: ${codename}\\n`));
  assert.deepEqual(lastCommit(dir), {
    files: [GOAL, `${folder}/design.md`, `${folder}/plan/cache.md`, `${folder}/plan/docs.md`, "plans/README.md", "plans/core/README.md"].sort(),
    message: `docs(${codename}): create plan\n\nAgent: pi sess-1`,
  });
  await assert.rejects(s.call(TOOL.planCreate, { repo: "core", title: "X", codename: "2027-01-a", modules: [] }), /codename 2027-01-a is already used under plans\//);
  await assert.rejects(s.call(TOOL.planCreate, { repo: "nope", title: "X", modules: [] }), /repo nope is not in project.yaml/);
});

test("project_repo_add clones, appends to project.yaml, commits it with the ignore files and tells the project extension", async () => {
  const { root, dir, s } = await project();
  const other = join(root, "other");
  await initRepo(other);
  const out = await s.call(TOOL.repoAdd, { remote: other });
  assert.match(text(out), /other \(repos\/other\): cloned/);
  assert.doesNotMatch(text(out), /not committed/);
  assert.deepEqual(lastCommit(dir), { files: [".gitignore", ".ignore", "project.yaml"], message: "chore(project): add repo other\n\nAgent: pi sess-1" });
  const announced = s.emitted.filter((e) => e.channel === PROJECT_CHANNEL).at(-1)!.data as ProjectAnnounced;
  assert.deepEqual(announced.repos?.map((r) => r.name), ["core", "other"]);
  assert.ok(s.emitted.some((e) => e.channel === PROJECT_REPOS_CHANGED_CHANNEL));
  await assert.rejects(s.call(TOOL.repoAdd, { remote: other }), /already in project.yaml/);
});

test("project_sync clones missing repos and commits the ignore lines it added; unknown names are errors", async () => {
  const { dir, s } = await project();
  await rm(join(dir, "repos/core"), { recursive: true });
  await writeFile(join(dir, ".ignore"), "");
  git(dir, "commit", "-q", "-am", "drop ignore");
  const out = await s.call(TOOL.sync, { names: ["core"] });
  assert.match(text(out), /core \(repos\/core\): cloned/);
  assert.deepEqual(lastCommit(dir), { files: [".ignore"], message: "chore(project): ignore repos\n\nAgent: pi sess-1" });
  const head = git(dir, "rev-parse", "HEAD");
  assert.doesNotMatch(text(await s.call(TOOL.sync)), /Committed/);
  assert.equal(git(dir, "rev-parse", "HEAD"), head);
  await assert.rejects(s.call(TOOL.sync, { names: ["nope"] }), /Unknown repo nope \(known: core\)/);
});

test("the commit trailer names the scenario", async () => {
  const { dir } = await project();
  const s = await session({ project: projectContext, flags: { project: dir, scenario: "fixer" }, cwd: dir });
  await handEdit(dir);
  await s.call(TOOL.fix);
  assert.equal(lastCommit(dir).message, "chore(project): fix drift\n\nAgent: fixer sess-1");
});
