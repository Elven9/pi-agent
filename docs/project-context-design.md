# Design: project context and prompt-cache placement

> Status: **implemented** (see "Implementation notes").
> Based on pi `@earendil-works/pi-coding-agent` 1.0.4
> (`system-prompt.js`, `extensions.md`, the Anthropic provider) and the `cpa` provider.

## Goal

Give each session its project's rules, commands, workflows and docs, written by the user in one
manifest (`project.yaml`, commands in a justfile next to it) and loaded by a pi extension,
while keeping the prompt cache effective:

- The system prompt, append prompt and skills stay byte-stable, so their cached prefix is reused
  across projects.
- Project content sits after them, stable for the whole session.
- The conversation only ever grows by appending.

Out of scope for now:

- **Memory.** No memory store and no tool for the agent to save anything. All project context
  is written by the user; the agent only reads it. Memory may be designed later (see "Future").

## Cache background

- Anthropic caches by **exact prefix** over `tools → system → messages`. A cache marker stores
  the prefix up to that point; a later request reuses it if its own prefix is byte-identical.
- At most **4 markers** per request. A lookup checks about **20 blocks** back from each marker.
- Minimum cacheable size about 1–4k tokens (model-dependent). Lifetime 5 minutes, refreshed on
  every hit.
- Caches are separate per organization/API key, so all requests must reach the same upstream
  account. Today that holds: `cpa` has session affinity on and a single Claude account.
- pi sends a request on **every turn** (after each batch of tool calls), not only per user
  message. Within a run, gaps are usually seconds, so the 5-minute lifetime rarely expires.
- With `cpa` pricing (Sonnet 5.5: input $2/M, cache write $2.5/M, cache read $0.2/M), a cold
  start of a ~5k shared prefix costs about $0.01. On long runs the cost is dominated by
  re-reading the whole context each turn, so **context size matters more than prefix sharing**.

## pi today

```
[tools] ◆
[system: preamble → tool list → rules → docs → APPEND_SYSTEM → project_context (AGENTS.md)
         → skills → <cwd> → extension sections] ◆   (one text block)
[messages …] ◆                                       (marker on the last message)
```

With OAuth, pi adds a "You are Claude Code" system block with its own marker.

Two problems: pi's own `project_context` (AGENTS.md from the cwd and its parents) comes before
skills, so nothing from skills onwards is shared between projects; and the whole system prompt
is a single cached block, so there is no project-independent cache point inside it.

With a project, the extension drops pi's context files (as `-nc` would), so
`project_context` is empty. Extension sections (`systemPromptOptions.sections`, one tag per key)
come after `<cwd>`, which is exactly where block B belongs.

## Layout

```
┌ Block A: shared by every project, for one scenario ───────────────────┐
│ tools: fixed for the whole session                                     │
│ system: preamble, APPEND_SYSTEM, skills, <cwd>,                        │
│         <tool_refs> (tool-ref), <rules> (scenario-profile: extension   │
│         tools' and codemode's guidelines), <global_rules>              │
│         (scenario-profile: rules/global.md)                            │
└──────────────────────────────────────────────────────────── ◆ marker ┘
┌ Block B: per project, fixed for the session ──────────────────────────┐
│ <project> <project_rules> <agents_md> <project_commands>               │
│ <project_cli_tools> <project_workflows> <project_docs>  ("Rendering")  │
└──────────────────────────────────────────────────────────── ◆ marker ┘
┌ Messages: append only ────────────────────────────────────────────────┐
│ task prompt                                                           │
│ result format: the scenario's detail schema, sent once (done)         │
│ turns…                                                                │
└────────────────────────────────────────────── ◆ marker (last message) ┘
```

Block B is the only place project context goes. Nothing is attached to tool results.

Marker budget: A, B, last message = 3. The marker after the tools is dropped (A covers tools +
A), and so is pi's OAuth marker. The fourth marker is kept free for a later "anchor" marker on
the previous request's last block (protects against the 20-block lookback on very wide turns;
deferred).

Tier sharing in practice: each scenario has its own tool list and system prompt, and tools come
first, so **block A is shared across projects within one scenario, not across scenarios**.
Accepted: smaller per-scenario skill menus likely help task quality more than the ~$0.01 per cold
start costs. Skills must not change during a run.

### Proxy cloaking (current OAuth subscription)

The `cpa` proxy (CLIProxyAPI) cloaks requests on OAuth accounts as Claude Code. In short: it
moves our system blocks after the first user message (the task), so block A is not shared across
runs; it replaces our cache markers with its own (forced 1h TTL, at most 4: sending A, B and last
message keeps all three); and the move causes one full cache write at turn 2. Within a run,
caching works normally.

Not a problem for now, and the design stays as is: it is built for a future API-key plan, where
the proxy does not cloak and the layout above is sent unchanged. (`"prompt_cache_options":
{"mode": "explicit"}` makes the proxy keep our markers even when cloaking.)

## Scenarios and projects

A scenario chooses the system prompt and the skills (plus its tools and result schema). A project
chooses rules, commands, workflows and docs. Neither refers to the other: `project.yaml` has no
scenario-specific sections.

## The project folder

```
/project/                      mounted read-only; the agent cannot change its own instructions
  project.yaml
  justfile                     commands, as just recipes (optional)
  workflows/release.md
  workflows/payments-change.md
  docs/architecture.md
```

The workspace (code) is the cwd. Paths in `project.yaml` are relative to the folder that
contains it. The project folder's path appears in block B, so keep it the same every time.

### `project.yaml`

```yaml
version: 1
name: billing-service
description: Payment and invoicing backend (Node 22, Postgres).

# Short, always-on rules, in this order.
rules:
  - Never commit to main; work on the current branch.
  - Do not add dependencies without saying why in the result.

# General-purpose CLI tools the agent may use. Key = executable name, value = what it is for.
# The agent learns each one from its own help (`<tool> docs`, `<tool> skill`, `<tool> -h`).
cli_tools:
  synotool: Synology internal tooling (chat, deploy).

# Skills for this project, by skill name. Without a scenario only these are active; with one
# they are added to the scenario's. Not part of block B (pi lists skills itself).
skills:
  include: [golang]

# Strictly step-by-step instructions for one specific task. Index only; read on demand.
# Guidance for one area of the code is a workflow too.
workflows:
  - path: workflows/release.md
    when: Cutting a release or bumping the version.
  - path: workflows/payments-change.md
    when: Changing anything under src/payments/.

# Reference material. Index only; read on demand.
docs:
  - path: docs/architecture.md
    when: Before changing module boundaries or adding a service.
```

`when` is written as a trigger: the condition under which the agent should read the file.

### Commands: `justfile`

Commands are not in the manifest (an old `commands` key is an error that says so). Listing
exact commands in the prompt did not make the agent run them word for word; a `just` recipe
does: the agent runs `just test` and the recipe holds the command.

```just
# Install dependencies from the lockfile.
ci:
    npm ci

# Run the tests, or only those matching a pattern.
test *args:
    npm test -- {{args}}
```

The project's justfile and the workspace's (at the cwd root) are both optional, and never
merged: merging moved `justfile_directory()` to a generated file in the temp folder, so a
project recipe could not reach its own scripts. Each file is listed with the full command that
runs its recipes in the workspace: `just <recipe>` for the workspace's, `just --justfile
<project justfile> --working-directory <cwd> <recipe>` for the project's. A recipe in both is
listed twice. No environment variable is set. `just` cannot read a Makefile, so make targets
are wrapped in recipes. The recipe list comes from `just --dump --dump-format json`. A remote
project's justfile is written to a path named after its source (not a hash), so block B stays
the same between runs.

### `AGENTS.md`

Not part of the manifest. The extension reads `AGENTS.md` in the workspace (cwd) and in each of
its parent folders up to the filesystem root, the same walk as pi's context files (no depth
limit), and includes each in full, outermost first, in one `<agents_md>` section (each file
starts with its `path:` line, separated by a blank line). Only `AGENTS.md`: no subfolders, no
`CLAUDE.md`, not pi's agent dir. An unreadable parent file is skipped. They are read once at session start; edits the agent makes to it during the run show up
in the next session. It is included with or without a project manifest.

pi's own context-file loading stays off (`-nc`), because it would place the files before skills.

In personal pi (the extension is in the package manifest) pi's context files may be on. With
`--project`, `before_agent_start` empties `systemPromptOptions.contextFiles` on every prompt, the
same effect as `-nc`. Without `--project`, if pi loaded any context files, the extension adds no sections and
skips the cache split; only the commands section's text (the cwd's justfile recipes), if any, is
appended to `systemPromptOptions.contextFiles` under the justfile's path, so pi renders it
after its own files in `<project_context>`.

### Rendering

Block B is a set of extension sections after `<cwd>`, in this order; pi wraps each in a tag of
the same name. Names are prefixed so they can't collide with pi's own sections (`rules`, `docs`).

```
<project>
name: billing-service
Payment and invoicing backend (Node 22, Postgres).
</project>

<project_rules>
- Never commit to main; work on the current branch.
- Do not add dependencies without saying why in the result.
</project_rules>

<agents_md>
path: /work/AGENTS.md
…file content…
</agents_md>

<project_commands>
Run these commands with `just`, typing each one exactly as listed (with its options): every recipe runs in /work. Use a recipe instead of typing its commands yourself. To see a recipe's arguments or what it runs, replace the recipe and its arguments with `--usage <recipe>` or `--show <recipe>`.
From /project/justfile:
- `just --justfile /project/justfile --working-directory /work ci`: Install dependencies from the lockfile.
- `just --justfile /project/justfile --working-directory /work test [<args>]...`: Run the tests, or only those matching a pattern.
</project_commands>

<project_cli_tools>
General-purpose CLI tools. Before using one, learn it from its own help: run `<tool> docs`, `<tool> skill` or `<tool> -h` (whichever it supports; subcommands may have their own) and follow it:
- `synotool`: Synology internal tooling (chat, deploy).
</project_cli_tools>

<project_workflows>
Before doing one of these tasks, read its file and follow the steps in order. If several apply, follow them one after another, finishing each before starting the next:
- /project/workflows/release.md: Cutting a release or bumping the version.
- /project/workflows/payments-change.md: Changing anything under src/payments/.
</project_workflows>

<project_docs>
Read every doc whose condition applies; a task can need several docs on different topics:
- /project/docs/architecture.md: Before changing module boundaries or adding a service.
</project_docs>
```

Rules for byte-identical output:

- Keep the manifest's order everywhere; never sort. (Recipes are listed sorted by name, as
  `just -l` does.)
- Line endings become `\n`, trailing whitespace is trimmed, file content ends with exactly one
  newline. File content is otherwise included as written.
- No generated values in the text: no timestamps, sizes, hashes or counts.
- Empty or missing sections are left out.

### Validation

TypeBox schema, strict:

- `version: 1`; `name` required; `description`, `rules`, `cli_tools`, `workflows`,
  `docs`, `skills` optional.
- `skills.include`: skill names, none listed twice or with surrounding spaces. Not installed
  ones are a warning, not an error (installed skills differ per machine).
- Unknown keys are errors (a typo must not silently do nothing).
- `cli_tools` keys are one word (an executable).
- Justfiles must parse (`just --dump`); `just` must be installed when there is one.
- Every `workflows`/`docs` path must exist inside the project folder; no file listed twice.

### Wiring

- Order: `--project <dir | repo@tag[:path]>`, then the `project` entry in settings.json (see "Project source").
- A missing or invalid manifest is an error entry, and pi shuts down.
- `src/shared/project.ts`: schema, loading and rendering, used by the project extension. YAML
  via the `yaml` package.

### Project source

The `project` entry in pi's `settings.json` selects the project without a flag. `type` is read
first and decides the allowed keys (errors name only that type's keys):

- `local`: `dir`, the folder with `project.yaml`. A relative `dir` is resolved against the
  working directory pi runs in (the extension's session cwd), not
  against settings.json: pi merges global and project settings, so the file an entry came from
  is unknown. A missing or invalid manifest is an error, like `--project`.
- `github` / `gitlab`: a repository pinned to a tag: `repo` URL, `tag`, and optionally
  `path` (the folder with `project.yaml`, so a repository can hold several projects sharing
  its tags; every read is under it and all project paths stay relative to it).

`--project` takes either form: a folder, or `[github:|gitlab:]<repo>@<tag>[:<path>]`
(`parseProjectFlag`), turned into the same setting as an entry (without `worktreeDir`). A value
with a URL scheme (`https://`, `ssh://`, …) or the scp-like `user@host:` start is a remote;
anything else is a folder. The tag starts at the first `@` after the host (repository paths
have none), the path at the first `:` after the tag (git tag names can't contain `:`). The
provider comes from the host name (`github` / `gitlab` in it) unless prefixed.

`repo` (entry or flag) may be https or an SSH remote (`ssh://user@host[:port]/path`,
`user@host:path`). Reads go through the host's API, so an SSH remote is normalized to
`https://<host>/<path>` (user and SSH port dropped): the same project identity as the https URL.

`--project` wins over the entry. Every project file is read through one
`ProjectSource` (`src/shared/project-source.ts`): a local folder, or the logged-in `gh` /
`glab` CLI (`gh api repos/<o>/<r>/contents/<path>?ref=<commit>`,
`glab api projects/<id>/repository/files/<path>?ref=<commit>`).

- The tag is resolved to a commit once per session; all reads use the commit, so a moved tag
  can't mix versions within a session.
- Path checks read each listed file (in parallel); the content is cached for `project_read`.
- The agent reads workflows and docs with `project_read` (active only with a remote project).
  Block B lists repo-relative paths and says to use the tool; no tag or commit in the text.

## Mechanisms (`src/project/` extension)

| What | How |
|---|---|
| Block B | `before_agent_start`: load the manifest and `<cwd>/AGENTS.md` once per session, render, and set them as `systemPromptOptions.sections`. Edit sections only; returning a full `systemPrompt` would replace the prompt. The same sections on every prompt, so pi sends no delta |
| Split A / B | `before_provider_request`: split the system text before the first project section into two text blocks, each with a cache marker; remove the tools and OAuth markers to stay within 4 |
| Inspection | `/project` command: block B's sections with token estimates. The project and block B are also announced on `PROJECT_CHANNEL` for `/context` (`src/context-view/`), which shows the whole setup and the full system prompt split at block B |

## Stability rules

- Block A and B content must be **byte-identical** across sessions: fixed ordering, no
  timestamps, run IDs or counters. Keep the workspace and project folders at the same paths.
- Never rewrite block B mid-session. Anything that changes goes into a new message at the end.
- Keep the model and thinking level fixed during a session (each model has its own cache; changing
  thinking settings invalidates cached messages). Use subagents for cheaper work.
- Tool additions during a session are fine (pi adds them inline); removing or redefining tools is
  not.
- Compaction is the only planned point where the message prefix is rebuilt. Pruning old tool
  output, if added, happens in batches, never a little every turn.

## Already done

| Commit | Change |
|---|---|
| `4a2d623` | `cacheMisses` in the session metrics: requests that read under 95% of what the previous request cached |
| `657d66d` | `src/shared/project.ts`: manifest schema and loading, `AGENTS.md`, deterministic rendering |
| `fa56d80` | Project extension: block B sections, `/project` |
| `46ed6f2` | A/B split of the system prompt with cache markers |

## Decisions

- **Manifest only.** Project context comes only from `project.yaml`; nothing is discovered by
  scanning folders. The project owner keeps the manifest up to date. The one fixed exception is
  `AGENTS.md` in the workspace and its parent folders (the same walk as pi's context files).
- **No scoped instructions.** Nothing is attached to tool results; area-specific guidance is a
  workflow.
- **Commands are just recipes** (project and workspace justfiles, merged); multi-step
  procedures the agent must follow with judgment are workflows.
- **Scenarios** choose the system prompt and skills only; projects don't vary by scenario.
- **Cache retention: 5 minutes** (pi's default). No 1-hour option planned.
- **No memory** for now.

## Future: memory

Not designed yet. The layout leaves room for it without changing the cache rules: a memory index
would go into block B as a snapshot taken at session start (like the docs index), and anything
saved during a run would only show up in the next session. Whether the agent may write memory
at all, and with what review, is part of that later design.

## Implementation notes

- **No reordering needed.** With a project, pi's context files are dropped, so pi's
  `project_context` is empty, and pi places extension sections after `<cwd>`. `<cwd>` therefore
  ends block A, except that under `--scenario` the
  scenario-profile extension adds a `<rules>` section (extension tools' `promptGuidelines`,
  which pi drops with a custom prompt), and in every session a `<global_rules>` section. It
  loads before this extension, so both come before block B and stay in block A. tool-ref loads last but puts its `<tool_refs>` section
  first among the extension sections, so it is in block A too.
- **Split robustness.** The split looks for the exact rendered block B (preceded by pi's
  section separator) in the system text. If it isn't found (compaction summaries, a resumed
  session whose `AGENTS.md` changed so pi sent a delta, other APIs) or caching is off, the
  request is left as pi built it.
- **Bundling.** `yaml`'s Node entry is CommonJS, so the bundles in `dist/` get a `createRequire`
  banner.

## Verification

Done:

- Unit tests: manifest validation and error messages, rendering (golden output, byte-identical
  across loads), section order, the extension's sections and `/project`, the A/B split and marker
  placement for API-key and OAuth payloads.
- Real pi 1.0.4: the request payload had two marked system blocks (A ending at `</cwd>`, B the
  project sections), no tool marker, and the marker on the last message.

Not done yet:

- Cache regression check: two projects × one scenario back to back, on an API-key upstream (the
  current OAuth proxy rearranges the prompt). On the second session's first request, `cacheRead`
  must be at least block A's size; `cacheMisses` in its `pi-agent.metrics` entry must be empty
  outside compactions.
