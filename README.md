# pi-agent

My pi resources and the sandbox agent runner, in one repo.

| Path | What |
|---|---|
| `skills/` | Shared (`skills/<skill>/`, grouped `skills/<group>/<skill>/`) and scenario (`skills/<scenario>/<skill>/`) skills for runs; also a pi package resource |
| `prompts/` | Personal pi prompt templates, loaded as a pi package (`package.json` → `pi`) |
| `src/shared/` | Task, scenarios, result envelope, `report.json` contract, wrapper↔extension protocol |
| `src/extension/` | pi extension (runner only): `submit_result`, one resubmit nudge |
| `src/scenario-profile/` | pi extension: `--scenario <name>` applies the scenario's system prompt, tools and skills (runner and personal pi) |
| `src/metrics/` | pi extension: session metrics as `pi-agent.metrics` entries in the session file (runner and personal pi) |
| `src/skill-loads/` | pi extension: one `pi-agent.skill-load` entry in the session file per skill load (a read of its SKILL.md, also from codemode, or `/skill:name`); `/skills-loaded` lists them (runner and personal pi) |
| `src/session-upload/` | pi extension (personal pi only): uploads the raw session file to a session server |
| `src/quick-quit/` | pi extension (personal pi only): `/q!` quits at once, skipping every extension's shutdown work (session upload, metrics, ...) |
| `src/tags/` | pi extension: session tags (`--tags`, `/tags`) as `pi-agent.tags` entries in the session file (runner and personal pi) |
| `go/pkg/session-parser/` | Go package (module `github.com/Elven9/pi-agent/go`): parses session files for the session server; `cd go && go test ./...` |
| `src/session-version/` | pi extension: the pi-agent release that wrote the session, as `pi-agent.session-version` entries (runner and personal pi) |
| `src/project/` | pi extension: project context (`project.yaml` + `AGENTS.md`) in the system prompt, cache split |
| `src/worktree/` | pi extension (personal pi only): git worktrees (`worktree_*` tools, `/worktree`); an entered worktree confines the session's tools to it |
| `src/agent-docs/` | pi extension (personal pi only): `pi --pi-agent-docs [topic]` prints usage docs for agents (`docs/*.md`) and exits; the flag is listed in `pi --help` |
| `src/activation-hint/` | pi extension (personal pi only): a startup widget with the active scenario, project and skills; UI only (never in the session or the model's context), cleared on the first prompt |
| `src/herdr-session-name/` | pi extension (personal pi only): the pi session name as the herdr pane label and agent name |
| `src/subagent/` | pi extension (personal pi only): subagents, background pi agents (one process each, RPC mode) that run a task (with a scenario, or as a general pi agent) and report into the leader's context (`subagent_*` tools, `/agent`) |
| `src/tool-ref/` | pi extension: a handle (`[tool-ref #N]`) on every tool result, `tool_ref_get` / `tool_ref_grep` to look calls up (runner and personal pi) |
| `src/wrapper/` | `pi-agent run`: starts the stock pi CLI in JSON mode, writes `report.json` |
| `examples/` | Example task file and project folder (`project/`: `project.yaml`, a workflow, a doc) |
| `testdata/` | Recorded pi run + `fake-pi.mjs` for wrapper tests; `fake-pi-rpc.mjs` and `subagent-*` for subagent tests |
| `Dockerfile`, `docker/`, `openshell/`, `config/` | Sandbox image and OpenShell setup |
| `docs/cli-vs-sdk-decision.md` | Why the CLI and not the SDK (from agents-core) |
| `docs/project-context-design.md` | Project context and prompt-cache placement |
| `docs/tool-ref-design.md` | Tool-call handles (`tool-ref`) |
| `docs/subagent-design.md`, `docs/subagent-herd-design.md` | Subagents (v1: one-shot tasks) and the planned resident herds |

## Personal pi

```sh
pi install ~/Project/pi-agent   # local path: loaded in place, edits apply on /reload
```

The manifest exposes `skills/`, `prompts/*.md` and these extensions: project context
(`src/project/`), worktrees (`src/worktree/`, after project), activation hint (`src/activation-hint/`, after project), context view (`src/context-view/`), session metrics (`src/metrics/`), session
upload (`src/session-upload/`), quick quit (`src/quick-quit/`), herdr session name (`src/herdr-session-name/`), session tags (`src/tags/`), session version (`src/session-version/`) and tool-ref (`src/tool-ref/`, listed last), loaded from source,
and the scenario profile and subagents, loaded from `dist/scenario-profile.js` and
`dist/subagent.js` because scenarios import their prompts as `.md`, which pi's loader can't import. Run `npm run build`
after cloning and after changing a scenario. Not the runner extension.

```sh
pi --scenario work-request-triage   # that scenario's system prompt, tools and skills
```

The scenario's prompt replaces pi's default preamble (appended prompts, context files, skills
and project context still follow). Built-in tools are exactly the scenario's; tools from other
extensions (MCP, personal) stay. Every scenario lists `codemode`; with `"codemode": { "mode":
"only" }` in `settings.json` the model writes scripts that call the scenario's tools. The
scenario's `<rules>` has the scenario's own rules (`src/shared/scenarios/rules/<name>.md`, as
written, if it has any), then the extension tools' guidelines and codemode's (other built-in tools'
rules and those of tools only scripts call stay out). Skills of other scenarios (`skills/<other>/`) are left out of
the prompt; shared, grouped and skills from outside this package stay. There is no
`submit_result` and no instruction to call it: both come from the runner extension. In every
session, with or without `--scenario`, the extension adds the global rules
(`src/scenario-profile/rules/global.md`, as is) as a `<global_rules>` section after `<rules>`;
without `--scenario` that is all it does.

A scenario can also ask for MCP servers (`mcpServers`, presets in `src/shared/mcp-servers.ts`).
`code-writer` asks for gopls: when the cwd or a parent has a `go.mod`/`go.work` and `gopls` is
installed (PATH, `GOBIN`, `GOPATH/bin` or `~/go/bin`), the extension registers `gopls mcp`
with codemode exposure (scripts call `mcp__gopls__go_*`; `go_vulncheck` is hidden). Without
gopls it shows a warning and the session goes on without it; outside a Go module nothing
happens. In personal pi this needs pi's built-in MCP support (on by default; `--no-mcp` turns
it off).

```sh
pi --project ~/path/to/project-folder   # project.yaml + AGENTS.md of cwd and parents; pi's context files off
pi                                      # pi's own AGENTS.md handling, plus the cwd justfile's commands after them
```

With `--project`, the extension drops pi's context files (AGENTS.md/CLAUDE.md from the agent
dir, cwd and parents) from every prompt, as `-nc` would, and adds the `AGENTS.md` files of the
cwd and its parent folders (not CLAUDE.md, not the agent dir's) in its own section. Startup still lists them under `[Context]`; `/project` shows what is
actually sent. Without `--project`, while pi loads context files itself, it adds no sections: when the cwd has
a justfile and `just` is installed, its commands are appended to pi's context files as one more
file (shown under the justfile's path, last in pi's `<project_context>`).

### Session upload

Off unless `~/.pi/agent/extensions/session-upload.json` exists (global only, so a repo can't
redirect uploads):

```json
{
  "machineId": "macbook-retro9",
  "endpoint": "https://sessions.example.com",
  "headers": { "CF-Access-Client-Id": "$CF_ACCESS_CLIENT_ID", "CF-Access-Client-Secret": "${CF_ACCESS_CLIENT_SECRET}" }
}
```

It sends the raw session file as `PUT <endpoint>/v1/sessions/<machineId>/<sessionId>`
(`Content-Type: application/x-ndjson`); the server replaces what it has. `headers` are optional;
a value of `$NAME`/`${NAME}` comes from that environment variable. When: `/upload` (with a
notification), and on `/quit`, `/new`, `/resume` and `/fork` for the session being left
(failures go to stderr; `/reload` does not upload). Before each upload the metrics extension
appends its latest totals, so the file ends with them. A session with no file yet is skipped;
the timeout is 15 s, no retry. A crashed session is not uploaded; its file stays on disk.
A subagent's session (it has a `pi-agent.parent` entry) is sent with `x-pi-parent-session-id`
(the leader's session ID, same `machineId`) and `x-pi-parent-agent-id` (e.g. `a3`) headers.
Sandbox runs never load it (`-ne`): the orchestrator uploads the session and report.

### herdr session name

Inside a [herdr](https://herdr.dev) pane (`HERDR_ENV=1`, `HERDR_PANE_ID`), in the TUI only, the pi
session name (`/name`) is shown in herdr:

| Where | Value | herdr call |
|---|---|---|
| Pane label | the name, cut to 24 characters with `…` | `pane rename` |
| `herdr agent list` | a slug: `Refactor auth module` → `refactor-auth-module` (32 max; `-<pane>` added when another agent has it) | `agent rename` |
| Sidebar agent name | the full name (80 max) | `pane report-metadata --display-agent` |

A named session sets them at start and on `/name`; clearing the name clears them. Leaving the
session (`/quit`, `/new`, `/resume`, `/fork`, `/reload`) clears all three, including labels set by
hand; the next session sets its own. A failed herdr call is retried on the next prompt (3 times
at most). herdr calls go through its CLI (1 s timeout each, 2 s at most when leaving) and never
block pi; a name with nothing usable for a slug (e.g. `日本語`) skips the agent name. Separate
from herdr's own `~/.pi/agent/extensions/herdr-agent-state.ts`. Sandbox runs never load it.

### Session tags

Tags are metadata for a session, recorded in its file for whoever reads it later (the model
never sees them). A tag is a simple string: lowercased, `a-z 0-9 . _ : / -`, up to 64
characters.

```sh
pi --tags bug,ui            # at startup (also with -c / --session): replaces the session's tags
```

- Without `--tags`, a session that was never tagged (at startup or `/new`) gets the last
  segment of the cwd as its tag (`~/Project/pi-agent` → `pi-agent`; characters a tag cannot hold
  become `-`). `/tags --clear` removes it for good.

- `/tags` shows the tags, `/tags a,b` replaces them, `/tags --clear` clears them. Completion
  is a small tree: the cwd's default tag (as above), the frequently used tags of `tags.presets`
  in `settings.json` (global or project), then the tags used recently in this folder (`here`)
  and in other folders (`other`), most recent first, from the tag history (below). Typing
  filters the tags of every section alike (not the section names); a tag shows once, in its
  first section. Typing `,` opens the menu again for
  the next tag.

  ```
  /tags my-repo,
  → work ├ bug
         └ review
    ops  └ deployment
    here └ release
  ```

  `tags.presets` is a list (one `presets` section) or named groups, shown in the order given;
  groups are for display only. Read at session start (`/reload` applies a change); invalid
  tags are skipped with a warning. pi merges an object setting key by key, so project groups add
  to the global ones (a group with the same name replaces it); a list replaces the global value.

  ```json
  { "tags": { "presets": { "work": ["bug", "review"], "ops": ["deployment"] } } }
  ```

  The comma trigger wraps pi's editor (or a custom one another extension set) in the TUI and
  uses a private pi-tui editor method; without it, the menu opens on the next letter as before.
- The footer shows the current tags left of the cwd (`[bug,ui] ~/repo (main)`), in the footer's
  own dim color. It is pi's footer with that prefix, installed only while there are tags (a
  virtual model's routed target is not shown then).
- Each change appends a `pi-agent.tags` custom entry with the whole list
  (`{ "version": 1, "tags": [...], "source": "flag" | "command" | "default" }`); the **last entry in the
  file** is the session's tags (the whole session, not per branch). Nothing is written when the
  list does not change. `src/tags/tags.ts` reads them (`currentTags`, `sessionFileTags`).
- Tag history: tags set with `--tags` or `/tags` are appended to
  `~/.pi/agent/pi-agent/tag-history.jsonl` (pi's agent dir, `PI_CODING_AGENT_DIR`), one line per
  change: `{ "cwd": "/a/repo", "tags": ["bug"], "at": "<ISO time>" }`. The cwd's default tag and
  the `tags.presets` tags are left out (completion offers them anyway). Only the 10 most recently
  used tags of each folder count; the file is compacted to those once it passes 64 KB. Appends
  are safe with parallel sessions. Sandbox runs pass `--skip-tag-history` and record nothing.
- `--tags` only applies at startup; `/new`, `/resume`, `/fork` and `/reload` keep the
  tags of the session they open. `--tags` cannot be repeated (pi keeps the last one): use one
  comma-separated list. An invalid `--tags` stops pi with an error.

### Session version

The header's `version` (`{"type":"session","version":3,…}`) is pi's session format: pi
writes it and migrates older files on load, so pi-agent must not change it. The session-version
extension (`src/session-version/`) records pi-agent's own version next to it: at every session
start it appends a `pi-agent.session-version` custom entry, `{ "version": "0.11.0" }` (the
release in package.json, inlined into `dist/` at build time), unless the file's latest one
already has that version.

- A session resumed by a newer release gets a second entry: entries after one were written by
  that release. `src/session-version/session-version.ts` reads the latest (`latestSessionVersion`).
- Files without any entry were written by releases up to 0.11.0.

### Session setup (scenario and project)

The scenario and the project a session's system prompt is built with are recorded in its file
(`src/shared/session-setup.ts`), for whoever reads it later:

- `pi-agent.scenario`: `{ "version": 1, "name": "code-writer" }`, appended by the scenario
  profile when `--scenario` is active.
- `pi-agent.project`: `{ "version": 1, "name": "...", "source": { "kind": "local", "dir": "/abs" } }`
  or `"source": { "kind": "remote", "provider": "github", "repo": "https://...", "path"?, "tag", "commit" }`,
  appended by the project extension when a project is loaded.
- Each is appended at session start only when it differs from the file's last one, so a session
  resumed with the same setup gets no new entry. The last entry of each type in the file is the
  session's (`sessionScenario`, `sessionProject`); none (or `"name": null`) means none was used,
  or the file is older.

The setup is fixed for a session, since it shapes the system prompt (`decideSetup`):

- **Startup** (`pi`, `-c`, `--session`, `--fork`): a session without a recorded scenario or
  project takes the one pi is started with (adding one is allowed). With a recorded one, pi must
  be started with the same one: dropping it or changing it is an error, and pi exits. The same
  project is the same local folder, or the same repository and folder in it (a new tag is fine
  and is recorded).
- **`/resume`, `/fork`, `/reload`**: the session's recorded scenario and project are used,
  whatever pi was started with (a notification says so when they differ); a recorded remote
  project is read at its recorded commit. Without a record, pi's own apply.
- **`/new`**: a new session, so pi's own apply.
- **`--allow-setup-change`** (rare): start a recorded session with another scenario or project,
  or none; the new setup is recorded (none as `"name": null`).

### Tool references

The tool-ref extension (`src/tool-ref/`, design in `docs/tool-ref-design.md`) appends
`[tool-ref #N]` as an extra text block to every tool result, so the model can cite calls by
number. Numbers are unique per session file. `tool_ref_get` shows results by handle (`lines`
for a range, `part: input|both`), `tool_ref_grep` finds calls by regex over input and output
(`pattern: ".", in: "input"` lists them). Both read the raw session entries of the active
branch, so compaction does not hide anything. For yourself, `/ref 12 [14 ...]` shows the
whole original input and output of calls by handle, excluded ones included, in a floating panel
(scroll with ↑/↓, `j`/`k`, PgUp/PgDn; ←/→ between calls, shift+←/→ to the first/last; close with `q` or Esc) that leaves
nothing in the transcript. `/ref` alone pages through every call on the branch, starting at
the newest. The interactive UI hides the trailer; the session file keeps it.

With codemode (`--tools +codemode`) a script's result gets one handle, like any call; the
calls inside it get none (the script's output is the evidence). Scripts that call the two tools
get structured data (whole output, whole grep lines; capped at 1 MiB), and a script's handle
shows what it looked up (`looked up: #12 #14`).

The guidance for the model is tool-ref's own `<tool_refs>` prompt section, the same in every
scenario, project and codemode mode, and placed before the project's sections (cache block A).

`toolRef.exclude` in `settings.json` (global or project; a project list replaces the global one)
names tools whose results the two tools won't show; default `["submit_result"]`. Excluded
calls are still numbered. Read at session start (`/reload` applies a change).

`toolRef.summaryModel` (`provider/modelId`, e.g. `"anthropic/claude-haiku-4-5"`; no default)
turns on quick summaries in the `/ref` panel: `s` switches to one summary per call, streamed
from that model, and `r` summarizes them again. Summaries are kept in memory for the pi
process only (reopening a ref shows them at once); nothing is written to the session.

### Subagents

The subagent extension (`src/subagent/`, design in `docs/subagent-design.md`) gives the model
`subagent_spawn`: a background pi agent (`pi --mode rpc [--scenario <name>]`, one process each, the
leader's model and thinking level unless `model`/`thinking` pick others; without a scenario a general pi agent with pi's own prompt and tools) runs one task and reports once with `send_to_leader`. The result becomes a
`[subagent aN]` message in the leader's context and starts a turn when the leader is idle.
`subagent_kill`, `subagent_restart` (a fresh agent with the same task), `subagent_get` and
`subagent_grep` complete the set. Children get only `send_to_leader`, so they cannot spawn.

While they run, a widget above the editor shows each one's state and current step (its codemode
`// intent:` line), and the end of the footer's cwd line a count (`🤖 2 busy`); display only. A
result row shows the task (cut with `...`); `/agent` opens a panel over all subagents (a click on a
row opens its result, `x` kills a running one); `/agent a3`, `/agent grep <regex>`, `/agent kill a3`, `/agent restart a3`. Ending the
session stops them all (`/new` and `/resume` ask first); unfinished tasks get an `aborted` result
the next time the session is opened. Child sessions go to `subagents/` next to the leader's
session file, with an ID the leader chooses and records at spawn (`childSessionId` in
`subagent-start`); each child records its leader as a `pi-agent.parent` entry
(`{ sessionId, agentId }`). `PI_AGENT_SUBAGENT_COMMAND` (a JSON argv) overrides how a child pi is started.

Never put
`~/.pi/agent` itself under git: it mixes secrets (`auth.json`, `models.json` keys), state
(`sessions/`, `trust.json`, `models-store.json`) and downloaded binaries (`bin/`).

## Runner

```sh
npm install
npm run check                      # typecheck + tests + build
npm start -- run --task task.json [--workdir <dir>] [--out <dir>] [--resume <session.jsonl>] [--project <dir>]
npm run dev -- run --task …        # same, from the .ts sources (no build)
```

`npm start`/`npm run dev` use the pinned pi from `node_modules/.bin`; elsewhere `pi` must be on
`PATH` (or set `PI_AGENT_PI_BIN`). Models, credentials and settings come from the pi agent dir
(`~/.pi/agent`, or `PI_CODING_AGENT_DIR`). The image copies `config/models.json` and
`config/settings.json` there; locally, merge `config/settings.json` into your own
`settings.json` to get the same behavior.

`config/settings.json` makes the 1M-context models compact at about 200k tokens
(`reserveTokens: 800000`) instead of near the window limit. Every turn re-reads the whole context
from the prompt cache, so a smaller context is cheaper per turn, and long contexts also hurt
quality.

| Arg | Default | Purpose |
|---|---|---|
| `--task` | required | Task file (see below) |
| `--workdir` | current folder | pi's cwd: where tools run and the agent's work products go |
| `--out` | `<workdir>/.agent-out` | Report and session files (add to `.gitignore`) |
| `--resume` | none | Previous session file to continue from (`pi --fork`) |
| `--project` | `PI_AGENT_PROJECT` (image: `/project`) | Folder with `project.yaml` (see "Project context") |

| Exit | Meaning |
|---|---|
| `0` | `report.json` written (even if `status` is `error` or `no_result`) |
| `1` | Wrapper itself crashed; no reliable report |
| `2` | Invalid input (bad args, unknown scenario, unreadable task or resume file, invalid or missing `project.yaml`) |

Progress goes to stderr, including the exact `pi` command line (re-run it to debug). stdout
gets only the report path. SIGINT/SIGTERM stop pi (whole process group) and still write a report.

### How a run works

```
pi-agent run ──spawn──▶ pi --mode json -ne -e builtin:codemode -e dist/extension.js -e dist/scenario-profile.js -e dist/project.js -e dist/metrics.js -e dist/skill-loads.js -e dist/tags.js -e dist/session-version.js -e dist/tool-ref.js
     ▲                    │    --scenario <name> [--project <dir>] [--tags <a,b>] --skip-tag-history … -- <prompt>
     │                    │  scenario-profile: owns --scenario; system prompt, tools, skills
     │                    │  extension: submit_result + instruction, nudge once
     │                    │  project:   project sections in the system prompt, cache split
     │                    │  metrics:   pi-agent.metrics entry at every settle
     │                    │  tags:      pi-agent.tags entry with the task's tags
     │                    │  session-version: pi-agent.session-version entry (pi-agent release)
     │                    │  tool-ref:  [tool-ref #N] on every tool result, tool_ref_get/grep (last)
     └──── JSONL events ──┘  (stdout, read continuously; split on LF only)
```

The wrapper loads nothing implicitly: no discovered extensions, skills, prompt templates,
context files, MCP or project config (`-na`: the workdir is not trusted). The scenario decides
the system prompt and tools, the `skills/` layout its skills (shared + the scenario's, one
`--skill` each); the project extension adds the project context. `-ne` also turns off pi's
built-in extensions, so `builtin:codemode` is loaded explicitly when the scenario has the
`codemode` tool, and `builtin:mcp` (instead of `--no-mcp`) when it has `mcpServers`, to connect
the servers the scenario profile registers (the image's agent dir has no `mcp.json`, and the
project's stays out with `-na`); its mode comes from the agent dir's `settings.json`. `submit_result` stays a
tool the model calls itself (`exposure: "model-only"`), not one scripts can call. The scenario profile
extension sets the system prompt and applies the tools and skills in-process, as in personal
pi; `--tools` and `--skill` stay as the hard limits. It announces the scenario on the
`pi-agent.scenario` `pi.events` channel, and the runner extension registers `submit_result`
then (pi rejects a flag registered by two extensions).

Everything in the report comes from pi's event stream, timed by the wrapper as records arrive:
the result (`details` of the last successful `submit_result`), the final model error, tokens and
cost (assistant messages + compactions), turns, model latency/TTFT, tool calls and durations,
retries and compactions, and `cacheMisses`: requests that read under 95% of what the previous
request had cached (not checked for the first request or right after a compaction). The context
peak comes from the metrics extension's `pi-agent.metrics` entry, because pi does not stream
context usage. The session file under `<out>/sessions/` is the full record.

### Session metrics (`pi-agent.metrics` entries)

The metrics extension (`src/metrics/`) runs the same `MetricsCollector` inside pi, in sandbox
runs and in personal pi, and writes its totals into the session file as `custom` entries (not
model context): at every settle (once per prompt), on session shutdown (`/quit`, `/new`,
`/resume`, `/fork`, `/reload`) if anything changed, and when another extension asks for it
(`pi.events` channel `pi-agent.metrics.flush`, e.g. before an upload). Data: the report's
`metrics` without `wallMs`, `phases` and `retries` (wrapper-only), plus `version: 1` and
`samples`, the raw TTFT, latency and tool durations since the previous entry.

The metrics are cumulative for the session branch: on start the extension continues from the
branch's earlier entries, so the newest entry is the total across resumes (and, for a runner
`--resume`, includes the earlier run; report.json covers only the current run except for
`contextPeakPercent`). Percentiles are recomputed from all `samples`; the cache-miss check
starts over after a resume.

### Skill loads (`pi-agent.skill-load` entries)

The skill loads extension (`src/skill-loads/`) appends one `custom` entry (not model context) per
load of a skill: a successful `read` of a loaded skill's `SKILL.md` by the model (`via: "read"`) or
from a codemode script (`via: "codemode"`; pi runs a script's calls through `tool_call` too), or a
user message pi expanded from `/skill:name` (`via: "command"`). Data: `version: 1`, `name`,
`location` (the skill's `SKILL.md`, as pi loaded it) and `toolCallId` for reads. Reads through
other tools (`bash cat`) are not counted. `/skills-loaded` lists the loads on the current branch.

### Task file

```jsonc
{
  "taskId": "t-123",
  "scenario": "demo",               // registered scenario name
  "prompt": "…",
  "model": "cpa/claude-sonnet-5-5", // optional, "provider/id"; default from pi settings
  "thinkingLevel": "medium",        // optional: off | minimal | low | medium | high | xhigh | max
  "tags": ["bug", "ui"]             // optional session tags (see "Session tags"), passed as --tags
}
```

`tags` are normalized like `--tags` (lowercased, duplicates dropped); an invalid tag is invalid
input (exit 2). They go into the session file only, not `report.json`. A resumed run without
`tags` keeps the previous session's tags; with `tags`, they replace them.

### Outputs

```
<out>/
  sessions/<timestamp>_<id>.jsonl   pi session (debugging and resuming)
  report.json                       written last, atomically = "done" marker
```

`report.json` has `status` (`ok | error | no_result`), `result` (`summary`, `detailKind`,
scenario-specific `detail`), `metrics`, `projectContext`, `mcpServers`, `toolCalls`, `session` (paths
relative to `out`), `errors` and `warnings`.

`mcpServers` lists the scenario's MCP servers (`[]` for scenarios without any), each with `name`,
`status` (`registered`, `skipped`: not needed in this workdir, `unavailable`: program missing,
also a warning), `reason`, `command` and `root` (the `go.mod`/`go.work` that made it apply).
The wrapper decides it like the extension does, from the same workdir and environment; whether
the server then connected shows in the session, and its calls in `toolCalls`/`metrics.tools`
(`mcp__gopls__…`). A stale `report.json` is removed when a run starts.

`status` is `error` when pi cannot start, exits nonzero, stops before the agent starts, the
final model response failed and there is no result, or the result fails validation. Otherwise
it is `ok` with a valid result and `no_result` without one.

`toolCalls` lists every tool call in start order: `id`, `tool`, `turn`, `startedAt`,
`durationMs`, `isError`, `args`, text `output` (images become `[image]`) and `ref`, the
tool-ref handle (`#N`) of the result, or `null` without one (unfinished call). Strings in `args`
are cut at 1000 chars and `output` at 2000, with `truncated: true`. `output` never contains the
`[tool-ref #N]` trailer.

### Scenarios

A scenario is a profile (system prompt, tools, skills) plus a TypeBox `detail` object schema, in
`src/shared/scenarios/`. `submit_result` has the same parameters in every scenario (`summary` +
any `detail` object), because tool definitions start the cached prompt prefix. The extension
sends the detail schema once as a message after the task prompt (`pi-agent.result-format`) and
validates `detail` in the tool, so an invalid call fails and the model can retry; the wrapper
checks the result again. It also adds one line to every scenario's system prompt, as pi's
append prompt (the `<addendum>` right after the scenario prompt): "When you are done, call the
submit_result tool exactly once with your final result." (`SUBMIT_INSTRUCTION`), so scenario
prompts don't mention `submit_result`. Without a valid call the agent is
nudged once, then the status is `no_result`. `submit_result` ends the run (`terminate: true`),
which saves a model request.

To add one, write the system prompt in `src/shared/scenarios/prompts/<name>.md` (without the
submit instruction), create
`src/shared/scenarios/<name>.ts` with `defineScenario({...})` (`import systemPrompt from
"./prompts/<name>.md"`) and register it in `src/shared/scenarios/index.ts`. esbuild inlines the
Markdown into the bundles (`loader: { ".md": "text" }`), so `dist/` needs no `.md` files; tests and
`npm run dev` load `.md` imports through `scripts/md-loader.mjs`. Version `detailKind` (`<name>/v1`) and bump it when `detail`
changes.

Skills are picked by folder, not listed in the scenario:

```
skills/<skill>/SKILL.md              shared: loaded for every scenario
skills/<group>/<skill>/SKILL.md      shared too; <group> is listed in SKILL_GROUPS (e.g. synology)
skills/<scenario>/<skill>/SKILL.md   loaded only for that scenario
```

The wrapper resolves them at startup (`src/wrapper/skills.ts`): shared skills first, then the
scenario's, each sorted by folder name, so the skills part of the cached prompt stays stable.
A top-level folder that is neither a skill, a group nor a registered scenario, a group or
scenario subfolder without `SKILL.md`, or two skills with the same folder name stop the run as invalid input (exit
2); a test checks the repo's layout. Paths are absolute, under the app root
(`/usr/local/lib/pi-agent/skills` in the image), so nothing is written to the workdir.

`projectContext` is null without project context, otherwise the project folder and name (null
with only `AGENTS.md`), the section names, size (`chars`, `approxTokens`) and the `sha256` of the
rendered block. If the hash differs between two runs of the same project, so did the cached
prompt prefix.

### Project context

The project extension (`dist/project.js`) adds a project's context to the end of the system
prompt, after the scenario's prompt and skills, as "block B". Design and reasons:
`docs/project-context-design.md`. It has two sources, both read once at session start:

- `project.yaml` in the `--project` folder (in the image: `/project`, mounted read-only). Only
  what the manifest lists is used; nothing is discovered by scanning folders.
- `AGENTS.md` in the workspace and in each of its parent folders, up to the filesystem root
  (no depth limit, like pi), outermost first so the workspace's own file comes last. No
  subfolders, no `CLAUDE.md`.

```yaml
version: 1
name: billing-service
description: Payment and invoicing backend (Node 22, Postgres).
rules:                       # short, always-on rules
  - Never commit to main; work on the current branch.
cli_tools:                   # general-purpose tools: executable → what it is for
  synotool: Synology internal tooling (chat, deploy).
workflows:                   # step-by-step instructions for one task each; read on demand
  - path: workflows/release.md
    when: Cutting a release or bumping the version.
docs:                        # reference material; read on demand
  - path: docs/architecture.md
    when: Before changing module boundaries.
skills:                      # skills for this project, by name (see "Project skills")
  include: [golang, agent-browser]
```

`examples/project/` is a complete example (for this repo), with a justfile, a workflow and a
doc. Paths are relative to the manifest's folder. Unknown keys (including the old `commands`,
see "Project commands"), tool names with spaces, and missing, duplicate or outside paths are
errors. Sections in the prompt, in order:
`<project>`, `<project_rules>`, `<agents_md>`, `<project_commands>`, `<project_cli_tools>`,
`<project_workflows>`, `<project_docs>`; workflows and docs are listed as `path: when`, not
included. `<project_cli_tools>` tells the agent to learn each tool from its own help (`<tool>
docs`, `<tool> skill` or `<tool> -h`) before using it; the tools must be installed where the
agent runs (for sandbox runs: in the image). The rendering is deterministic
(manifest order, normalized text), so the same files give the same bytes and the cached prefix
carries over between runs. Keep the folder at the same path on every run: paths are part of the
text.

Project skills: with `skills.include`, the project decides the skills (they are not part of
block B; they are in pi's `<available_skills>`). Without a scenario only the listed skills are
active; with a scenario they are added to the scenario's (shared, its own and its included
external skills). Names are looked up in this package's `skills/` (any skill, also another
scenario's), then `<agent dir>/skills` and `~/.agents/skills`. A name that is not installed is
skipped with a warning (sandbox runs: in `report.json` `warnings`; personal pi: in the
activation hint). Without the key the project does not change the skills; an empty list means no
skills.

#### Project commands

Commands are [`just`](https://github.com/casey/just) recipes, not prompt text: the agent runs
`just <recipe>` instead of retyping a command and getting it slightly wrong. There are two
sources, both optional:

- the justfile next to `project.yaml` (any name `just` accepts: `justfile`, `Justfile`,
  `.justfile`; a remote project's must be called `justfile` and be self-contained, since its
  imports and modules are not fetched);
- the justfile at the root of the workspace (the cwd).

The two are never merged: each justfile runs on its own, so its settings, imports and
`justfile_directory()` work as when you run it yourself. Every recipe runs in the workspace:

- workspace recipes with a plain `just <recipe>`;
- project recipes with `just --justfile <project justfile> --working-directory <workspace>
  <recipe>`. To reach a script next to the project's justfile, use
  `{{justfile_directory()}}/scripts/x.sh` (`./scripts/x.sh` is relative to the workspace). A
  recipe that calls another one should use `{{just_executable()}} --justfile {{justfile()}}`.

`<project_commands>` lists each file's public recipes (sorted, then submodules as
`module::recipe`), with the full command that runs them, their arguments and doc comment. A
recipe that is in both files is listed twice:

```
From /sandbox/justfile:
- `just lint`: Lint the workspace.
From /project/justfile:
- `just --justfile /project/justfile --working-directory /sandbox check`: Typecheck, run all tests and build dist/.
- `just --justfile /project/justfile --working-directory /sandbox test-file <file>`: Run one test file.
```

A remote project's justfile is written to `<temp folder>/pi-agent-just/<source>/justfile`, a
path that stays the same between runs.

Arguments are shown as `<required>`, `[<optional>]` and `...` for variadic ones; the command
with `--usage <recipe>` instead of the recipe has the details. The section works with or without `project.yaml`. An invalid
justfile is an error (the wrapper exits 2). Without `just` installed, the justfiles are skipped
with a warning and there is no commands section. The image
includes `just` (`JUST_VERSION` in the Dockerfile).

#### Project in settings.json (local folder, GitHub, GitLab)

Instead of passing `--project` every time, add a `project` entry to pi's `settings.json` (the
agent dir's for `pi-agent run`; global or project settings for plain pi). `type` says where the
project is, and each type has its own keys (any other key is an error):

| `type` | Keys |
|---|---|
| `local` | `dir`: the folder with `project.yaml` |
| `github`, `gitlab` | `repo` (URL), `tag`, optional `path` (folder in the repo with `project.yaml`) |

```json
"project": { "type": "local", "dir": "/Users/me/projects/billing" }
```

```json
"project": {
  "type": "gitlab",
  "repo": "https://gitlab.example.com/group/sub/billing",
  "tag": "v1.4.0",
  "path": "projects/billing"
}
```

**A relative `dir` is resolved against the current working directory**: the directory pi runs
in (plain pi: where you start it; `pi-agent run`: `--workdir`), not the folder of
settings.json. So `"dir": "."` means "the workspace itself has the `project.yaml`", and the
same entry points to a different folder in each workspace. `~` is not expanded; use an
absolute path for one fixed folder. The folder must have a valid `project.yaml` (a missing or
invalid one is an error, as with `--project`).

Which project is used: `--project` first, then (`pi-agent run` only) `PI_AGENT_PROJECT` when
that folder has a `project.yaml`, then the settings entry. An empty `PI_AGENT_PROJECT` folder
(like the image's default `/project` with nothing mounted) doesn't hide the entry.

##### Remote project (GitHub / GitLab)

The project can live in a repository, pinned to a tag. `path` (optional, default the root) is
the folder with `project.yaml`, so one repository can hold several projects, all pinned by the
same tag; manifest paths and `project_read` paths are relative to it. At session start the extension resolves the tag to
a commit (GitHub: `refs/tags/<tag>`, so never a branch) and reads `project.yaml` and every
listed workflow and doc at that commit, through the logged-in `gh` / `glab` CLI (`gh api`,
`glab api` with `--hostname` from the URL, so GitHub Enterprise and self-hosted GitLab work).
Nothing is cloned; auth is whatever `gh auth login` / `glab auth login` set up.

The agent reads the workflows and docs with the `project_read` tool (path relative to the
repo root, `offset`/`limit` for long files), registered by the extension and active only with
a remote project (`pi-agent run` adds it to `--tools`). With a remote project it is registered with
`codemode` exposure and activated, so it is both a direct tool (also with `codemode.mode: "only"`,
which hides only active `direct` tools) and callable from codemode scripts; otherwise it is
`hidden`, so it doesn't appear in codemode's tool list. Block B lists repo-relative paths and
no tag or commit, so bumping the tag changes the cached prefix only where files changed.
`pi-agent run` validates the same entry before starting pi (exit 2 when invalid, the tag is
missing or a listed file is not in the repo); `report.json` `projectContext.remote` has the
provider, repo, `path` (when set), tag and resolved commit.

The extension also splits the system prompt into two cached blocks, A (prompt, skills, cwd) and
B (project), so A's cache is shared across projects. On an OAuth account the `cpa` proxy
rearranges the prompt and markers anyway (see the design doc).

Locally, try it with `npm run dev -- run --task task.json --project <dir>`; in an interactive
pi, `pi -e dist/project.js --project <dir> -nc` and `/project` shows the sections and sizes.

### Resuming in a fresh sandbox

`--resume` runs `pi --fork <file>`: the new session file under `<out>/sessions` copies the
previous transcript, and the stream (so the metrics) holds only this run. The session holds
only the transcript, not the files: restoring the workdir is up to the orchestrator. Use the
same workdir path as the previous run, because the transcript contains absolute paths; the
wrapper warns if it differs.

## Updating pi

The extension API, the JSON event shapes and the session format are pi library contracts, so pi
is pinned in three places: `package.json` (devDependency), `Dockerfile` (`PI_VERSION`) and the
recorded fixture. To update:

1. Bump the version in `package.json` and `Dockerfile`, `npm install`, read pi's changelog.
2. Re-record `testdata/demo-run.*`: run the demo task with `PI_AGENT_PI_BIN` pointing at a script
   that tees pi's stdout to `testdata/demo-run.events.jsonl`, and copy the session file to
   `testdata/demo-run.session.jsonl`. Update the expected values in `src/wrapper/run.test.ts`.
3. `npm run check`, then one real run per scenario.

Docker and OpenShell: see `openshell/README.md`.

## Commits and releases

Commit to `main` with [Conventional Commits](https://www.conventionalcommits.org/), the area as
scope: `feat(project): …`, `fix(tool-ref): …`, `docs: …`, `chore: …`.

[release-please](https://github.com/googleapis/release-please) (`.github/workflows/release-please.yml`)
keeps a release pull request open and updated on every push to `main`: the next version in
`package.json` / `package-lock.json` and `.release-please-manifest.json`, and a new
`CHANGELOG.md` section. Merging it releases: tag `vX.Y.Z` and a GitHub release. Below 1.0.0,
`feat` bumps the minor version and a breaking change (`feat!:`) also bumps the minor
(`bump-minor-pre-major`); `fix` bumps the patch. Other types (`docs`, `chore`, `ci`, …) don't
make a release on their own.

Pi installs a git package without building it (`npm install --omit=dev`, no build step), so the
built extensions it loads, `dist/scenario-profile.js` and `dist/agent-docs.js`, are committed
(the rest of `dist/` is ignored). The workflow's `build` job rebuilds them into the release pull
request each time release-please updates it (`npm ci`, `npm run check`, commit if changed), so
a release tag is installable: `pi install git:github.com/Elven9/pi-agent@vX.Y.Z`. The Docker image builds its own
`dist/`.

The workflow needs the repository secret `RELEASE_PLEASE_TOKEN`: a token with contents and pull
request write access to this repository (pull requests opened with the default `GITHUB_TOKEN`
don't trigger other workflows). Versions start at 0.1.0, the commit in `bootstrap-sha` in
`release-please-config.json`.

### Go module (`go/`)

The Go module `github.com/Elven9/pi-agent/go` (`go/pkg/session-parser`, the session file
parser for the session server) has its own version, separate from pi-agent's. release-please
manages it as a separate package, with its own config and manifest
(`release-please-config.go.json`, `.release-please-manifest.go.json`) and a second
release-please step in the workflow:

- Commits that change files under `go/` bump the Go module; all other commits bump pi-agent
  (`exclude-paths`). A commit touching both bumps both. Same rules: `feat` minor, `fix`
  patch, breaking changes minor below 1.0.0.
- Each has its own release pull request. Merging the Go one tags `go/vX.Y.Z` (the form Go
  needs for a module in a subfolder) and adds a section to `go/CHANGELOG.md`; merging
  pi-agent's tags `vX.Y.Z`.
- The two never share a file: with one shared manifest both pull requests edited neighbouring
  lines of it, so merging one left the other conflicting, and release-please does not rebase a
  release pull request whose notes did not change.
- Import a release with `go get github.com/Elven9/pi-agent/go@v0.1.0` (Go strips the `go/`
  prefix of the tag).

Policy:

1. Stay below 1.0.0 while the API changes; breaking changes are allowed there.
2. Tag 1.0.0 once the server depends on it. After that avoid breaking changes: v2 and later
   need a new import path (`.../go/v2`).
3. This version is neither pi's session format (header `version`) nor pi-agent's release.
   When pi or pi-agent change an entry incompatibly, release a minor version that reads it and
   note in `go/CHANGELOG.md` which formats it reads.

`.github/workflows/go.yml` runs gofmt, `go vet`, `go test -race` and golangci-lint on
pushes and pull requests that change `go/`, including the release pull request.
