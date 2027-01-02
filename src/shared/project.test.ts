import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { JustCommands } from "./just.ts";
import {
  loadProject,
  projectRepos,
  projectWorktreesDir,
  normalizeText,
  readAgentsMd,
  readAgentsMdFiles,
  renderBlock,
  renderProjectSections,
} from "./project.ts";

/** Temp folder with the given files (path → content). */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-project-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

const MANIFEST = `version: 1
name: billing-service
repos: []
description: |
  Payment and invoicing backend (Node 22, Postgres).
rules:
  - Never commit to main; work on the current branch.
  - "Do not add dependencies\\nwithout saying why."
cli_tools:
  synotool: Synology internal tooling (chat, deploy).
  gh: GitHub pull requests and issues.
workflows:
  - path: workflows/release.md
    when: Cutting a release or bumping the version.
docs:
  - path: docs/architecture.md
    when: Before changing module boundaries.
`;

const JUST: JustCommands = {
  workdir: "/work",
  sources: [
    { label: "/work/justfile", justfile: "/work/justfile", command: "just", recipes: [{ name: "lint", usage: "", doc: "Lint." }] },
    {
      label: "/project/justfile",
      justfile: "/project/justfile",
      command: "just --justfile /project/justfile --working-directory /work",
      recipes: [
        { name: "test", usage: "[args]...", doc: "Run all unit tests." },
        { name: "ci", usage: "" },
        { name: "db::migrate", usage: "<name>", doc: "Create a migration." },
      ],
    },
    { label: "/empty/justfile", justfile: "/empty/justfile", command: "just -f /empty/justfile", recipes: [] },
  ],
};

const projectFiles = {
  "project.yaml": MANIFEST,
  "workflows/release.md": "1. Bump\n",
  "docs/architecture.md": "# Arch\n",
};

test("renders block B in the documented order, keeping the manifest's order", async () => {
  const project = await loadProject(await folder(projectFiles));
  const sections = renderProjectSections({
    cwd: "/work",
    project: { ...project!, dir: "/project" },
    agentsMd: [{ path: "/work/AGENTS.md", content: "\n# Agents\r\nUse pnpm.   \n\n\n" }],
    just: JUST,
  });
  assert.equal(
    renderBlock(sections),
    `<project>
name: billing-service
Payment and invoicing backend (Node 22, Postgres).
</project>

<project_rules>
- Never commit to main; work on the current branch.
- Do not add dependencies
  without saying why.
</project_rules>

<agents_md>
path: /work/AGENTS.md
# Agents
Use pnpm.
</agents_md>

<project_commands>
Run these commands with \`just\`, typing each one exactly as listed (with its options): every recipe runs in /work. Use a recipe instead of typing its commands yourself. To see a recipe's arguments or what it runs, replace the recipe and its arguments with \`--usage <recipe>\` or \`--show <recipe>\`.
From /work/justfile:
- \`just lint\`: Lint.
From /project/justfile:
- \`just --justfile /project/justfile --working-directory /work test [args]...\`: Run all unit tests.
- \`just --justfile /project/justfile --working-directory /work ci\`
- \`just --justfile /project/justfile --working-directory /work db::migrate <name>\`: Create a migration.
</project_commands>

<project_cli_tools>
General-purpose CLI tools. Before using one, learn it from its own help: run \`<tool> docs\`, \`<tool> skill\` or \`<tool> -h\` (whichever it supports; subcommands may have their own) and follow it:
- \`synotool\`: Synology internal tooling (chat, deploy).
- \`gh\`: GitHub pull requests and issues.
</project_cli_tools>

<project_workflows>
Before doing one of these tasks, read its file and follow the steps in order. If several apply, follow them one after another, finishing each before starting the next:
- /project/workflows/release.md: Cutting a release or bumping the version.
</project_workflows>

<project_docs>
Read every doc whose condition applies; a task can need several docs on different topics:
- /project/docs/architecture.md: Before changing module boundaries.
</project_docs>`,
  );
});

test("rendering is byte-identical across loads and tracks content", async () => {
  const dir = await folder(projectFiles);
  const render = async () => renderProjectSections({ cwd: "/w", project: await loadProject(dir), just: { ...JUST, workdir: "/w" } });
  const sections = await render();
  const a = renderBlock(sections);
  assert.equal(renderBlock(await render()), a);
  assert.deepEqual(Object.keys(sections), [
    "project",
    "project_rules",
    "project_commands",
    "project_cli_tools",
    "project_workflows",
    "project_docs",
  ]);
  const other = renderBlock(renderProjectSections({ cwd: "/other", project: await loadProject(dir), just: { ...JUST, workdir: "/other" } }));
  assert.notEqual(other, a);
});

test("leaves out empty sections; AGENTS.md alone works without a manifest", async () => {
  const minimal = await loadProject(await folder({ "project.yaml": "version: 1\nname: x\nrepos: []\nrules: []\n" }));
  assert.deepEqual(renderProjectSections({ cwd: "/w", project: minimal }), { project: "name: x" });
  assert.deepEqual(renderProjectSections({ cwd: "/w", agentsMd: [{ path: "/w/AGENTS.md", content: "Hi" }] }), {
    agents_md: "path: /w/AGENTS.md\nHi",
  });
  assert.equal(renderBlock({}), "");
});

test("commands come from just alone, with or without a manifest; no recipes, no section", () => {
  assert.deepEqual(Object.keys(renderProjectSections({ cwd: "/w", just: JUST })), ["project_commands"]);
  assert.deepEqual(renderProjectSections({ cwd: "/w", just: { ...JUST, sources: JUST.sources.map((s) => ({ ...s, recipes: [] })) } }), {});
});

test("loadProject: missing file is an error unless optional", async () => {
  const dir = await folder({});
  await assert.rejects(loadProject(dir), /Cannot read .*project\.yaml/);
  assert.equal(await loadProject(dir, { optional: true }), undefined);
  assert.equal(await loadProject(join(dir, "nope"), { optional: true }), undefined);
});

test("loadProject reports every problem", async () => {
  const invalid = async (yaml: string, files: Record<string, string> = {}) => {
    const err = await loadProject(await folder({ "project.yaml": yaml, ...files })).then(
      () => assert.fail("expected an error"),
      (e: Error) => e.message,
    );
    return err;
  };
  assert.match(await invalid("version: [\n"), /Invalid .*project\.yaml: /);
  assert.match(await invalid("version: 2\nname: x\n"), /\/version/);
  assert.match(await invalid("version: 1\nname: x\nrepos: []\ninstruction: [a]\n"), /\/instruction is not a known key$/);
  assert.match(await invalid("version: 1\nname: x\nrepos: []\ncommands:\n  a: b\n"), /\/commands is no longer supported: put the commands in a justfile/);
  assert.match(await invalid("version: 1\nname: x\nrepos: []\ncli_tools:\n  synotool docs: x\n"), /\/cli_tools: tool "synotool docs" must be an executable name/);
  assert.match(await invalid("version: 1\nname: x\nrepos: []\ncli_tools:\n  t: \"two\\nlines\"\n"), /\/cli_tools\/t/);
  assert.match(await invalid("version: 1\nname: x\nrepos: []\nname: y\n"), /Invalid .*project\.yaml/); // duplicate key

  const paths = await invalid(
    `version: 1
name: x
repos: []
workflows:
  - { path: w.md, when: a }
  - { path: missing.md, when: b }
  - { path: /etc/passwd, when: c }
docs:
  - { path: ./w.md, when: d }
  - { path: ../outside.md, when: e }
  - { path: sub, when: f }
`,
    { "w.md": "", "sub/x.md": "" },
  );
  assert.match(paths, /\/workflows\/1\/path: missing\.md is not a file/);
  assert.match(paths, /\/workflows\/2\/path: \/etc\/passwd must be a relative path/);
  assert.match(paths, /\/docs\/0\/path: \.\/w\.md is already listed at \/workflows\/0\/path/);
  assert.match(paths, /\/docs\/1\/path: \.\.\/outside\.md must be a relative path/);
  assert.match(paths, /\/docs\/2\/path: sub is not a file/);
});

test("skills.include: names kept in order; blank, padded and duplicate names are errors", async () => {
  const ok = await loadProject(await folder({ "project.yaml": "version: 1\nname: x\nrepos: []\nskills:\n  include: [golang, agent-browser]\n" }));
  assert.deepEqual(ok!.manifest.skills, { include: ["golang", "agent-browser"] });
  const bad = await loadProject(
    await folder({ "project.yaml": 'version: 1\nname: x\nrepos: []\nskills:\n  include: [a, " b", a]\n' }),
  ).then(
    () => assert.fail("expected an error"),
    (e: Error) => e.message,
  );
  assert.match(bad, /\/skills\/include\/1: " b" must be a skill name/);
  assert.match(bad, /\/skills\/include\/2: skill "a" is already listed/);
  await assert.rejects(loadProject(await folder({ "project.yaml": "version: 1\nname: x\nrepos: []\nskills:\n  exclude: [a]\n" })), /Invalid/);
});

/** The error message of loading a project.yaml with this text. */
const loadError = async (yaml: string) =>
  loadProject(await folder({ "project.yaml": yaml })).then(
    () => assert.fail("expected an error"),
    (e: Error) => e.message,
  );

test("repos is required: without it the error says to add repos (repos: [] for none)", async () => {
  const message = await loadError("version: 1\nname: x\n");
  assert.match(message, /\/repos is missing: add `repos:` .*\(`repos: \[\]` when the project has no repos\)/);
  assert.match(await loadError("version: 1\n"), /\/ must have required properties name\n\/repos is missing/);
  const empty = await loadProject(await folder({ "project.yaml": "version: 1\nname: x\nrepos: []\n" }));
  assert.deepEqual(empty!.manifest.repos, []);
});

test("repos: path defaults to repos/<name>; paths and worktrees.dir resolve against the project folder", async () => {
  const dir = await folder({
    "project.yaml": `version: 1
name: x
repos:
  - name: core
    url: git@github.com:o/core.git
  - name: web
    url: https://github.com/o/web
    path: ./code/web/
    branch: main
    sync:
      clone: ["git clone \\"$PI_REPO_URL\\" \\"$PI_REPO_PATH\\""]
      update: ["git pull --ff-only"]
worktrees:
  dir: .worktrees
`,
  });
  const project = (await loadProject(dir))!;
  assert.deepEqual(projectRepos({ dir, manifest: project.manifest }), [
    { name: "core", url: "git@github.com:o/core.git", relPath: "repos/core", path: join(dir, "repos/core") },
    {
      name: "web",
      url: "https://github.com/o/web",
      relPath: "code/web",
      path: join(dir, "code/web"),
      branch: "main",
      sync: { clone: ['git clone "$PI_REPO_URL" "$PI_REPO_PATH"'], update: ["git pull --ff-only"] },
    },
  ]);
  assert.equal(projectWorktreesDir({ dir, manifest: project.manifest }), join(dir, ".worktrees"));
  assert.equal(projectWorktreesDir({ dir, manifest: { ...project.manifest, worktrees: { dir: "~/wt" } } }, "/home/me"), "/home/me/wt");
  assert.equal(projectWorktreesDir({ dir, manifest: { ...project.manifest, worktrees: {} } }), undefined);
});

test("repos: duplicate names and paths, bad names and paths outside the folder are errors", async () => {
  const message = await loadError(`version: 1
name: x
repos:
  - { name: a, url: u1 }
  - { name: a, url: u2, path: other/a }
  - { name: b, url: u3, path: repos/a/ }
  - { name: c, url: u4, path: ../c }
  - { name: "..", url: u5, path: d }
`);
  assert.match(message, /\/repos\/1\/name: repo "a" is already listed at \/repos\/0/);
  assert.match(message, /\/repos\/2\/path: repos\/a\/ is already listed at \/repos\/0\/path/);
  assert.match(message, /\/repos\/3\/path: \.\.\/c must be a relative path inside the project folder/);
  assert.match(message, /\/repos\/4\/name: "\.\." is not a valid repo name/);
  assert.match(await loadError("version: 1\nname: x\nrepos:\n  - { name: 'has space', url: u }\n"), /\/repos\/0\/name/);
});

test("repos entries and worktrees reject unknown keys; url is required", async () => {
  assert.match(await loadError("version: 1\nname: x\nrepos:\n  - { name: a, url: u, tag: v1 }\n"), /\/repos\/0\/tag is not a known key/);
  assert.match(await loadError("version: 1\nname: x\nrepos:\n  - { name: a, url: u, sync: { pull: [x] } }\n"), /\/repos\/0\/sync\/pull is not a known key/);
  assert.match(await loadError("version: 1\nname: x\nrepos: []\nworktrees:\n  path: x\n"), /\/worktrees\/path is not a known key/);
  assert.match(await loadError("version: 1\nname: x\nrepos:\n  - { name: a }\n"), /\/repos\/0 must have required properties url/);
});

test("readAgentsMd reads only <cwd>/AGENTS.md and skips blank files", async () => {
  const dir = await folder({ "AGENTS.md": "Rules\n", "sub/AGENTS.md": "nested" });
  assert.deepEqual(await readAgentsMd(dir), { path: join(dir, "AGENTS.md"), content: "Rules\n" });
  assert.equal(await readAgentsMd(join(dir, "sub", "none")), undefined);
  assert.equal(await readAgentsMd(await folder({ "AGENTS.md": " \n\n" })), undefined);
});

test("readAgentsMdFiles walks from cwd to the root, outermost first, skipping folders without one", async () => {
  const top = await folder({ "AGENTS.md": "Top\n", "a/b/AGENTS.md": "Workspace\n", "a/b/c/AGENTS.md": "below cwd" });
  const cwd = join(top, "a", "b");
  // a/ has none; a/b/c/ is below the cwd and not read.
  assert.deepEqual(await readAgentsMdFiles(cwd, { stopAt: top }), [
    { path: join(top, "AGENTS.md"), content: "Top\n" },
    { path: join(cwd, "AGENTS.md"), content: "Workspace\n" },
  ]);
  // stopAt ends the walk: folders above it are not read.
  assert.deepEqual(await readAgentsMdFiles(cwd, { stopAt: cwd }), [{ path: join(cwd, "AGENTS.md"), content: "Workspace\n" }]);
  assert.deepEqual(await readAgentsMdFiles(join(top, "a"), { stopAt: join(top, "a") }), []);
});

test("several AGENTS.md files render in one section, separated by a blank line", () => {
  const agentsMd = [
    { path: "/AGENTS.md", content: "Top\n" },
    { path: "/w/AGENTS.md", content: "Workspace" },
  ];
  assert.deepEqual(renderProjectSections({ cwd: "/w", agentsMd }), { agents_md: "path: /AGENTS.md\nTop\n\npath: /w/AGENTS.md\nWorkspace" });
});

test("normalizeText", () => {
  assert.equal(normalizeText("\n\na  \r\nb\t\rc\n\n"), "a\nb\nc");
});

test("examples/project is a valid manifest", async () => {
  const dir = new URL("../../examples/project/", import.meta.url).pathname;
  const project = await loadProject(dir);
  assert.equal(project?.manifest.name, "pi-agent");
});
