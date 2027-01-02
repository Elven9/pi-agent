# pi-agent

My pi resources: extensions, skills, scenarios and roles, as one pi package. Usage docs for
agents ship with it: `pi --pi-agent-docs [topic]` (`project`, `project-state`, `scenario`,
`subagent`, `worktree`).

## Layout

| Path | What |
|---|---|
| `skills/` | Skills: shared (`skills/<skill>/`), grouped (`skills/<group>/<skill>/`) and per profile (`skills/<scenario or role>/<skill>/`) |
| `prompts/` | Prompt templates (`/name` commands); none ship now |
| `src/shared/` | Code several extensions use: scenarios and roles (`src/shared/profiles/`), protocol, project context, project state (`src/shared/project-state/`: front matter, drift check, migrate), worktrees |
| `src/scenario-profile/` | `--scenario <name>`: the scenario's system prompt, tools, skills and MCP servers; global rules in every session |
| `src/project/` | `--project`: `project.yaml`, `AGENTS.md` files and justfile commands in the system prompt; `/project` (their size), `/project sync [name ...]` (clone or update the project's repos, add their ignore entries), `/project add <remote> [--name] [--branch] [--path]` (clone a repo and append it to `project.yaml`), `/project migrate [--dry-run]` (plan and goal bullet headers to front matter, hand-made module tables to generated blocks with each row's text as the plan's `summary`, indexes generated) |
| `src/project-state/` | Project state tools: `project_state`, `project_check` (local project), opt-in `project_fix`, `project_update`, `goal_create`, `plan_create`, `project_repo_add`, `project_sync` (commit their changes) |
| `src/worktree/` | Git worktrees (`worktree_*` tools, `/worktree`) |
| `src/subagent/` | Background pi agents (`subagent_*` tools, `/agent`) |
| `src/tool-ref/` | `[tool-ref #N]` handles on tool results, `tool_ref_get` / `tool_ref_grep`, `/ref` |
| `src/ask-user/` | `ask_user` dialog for the model's questions (opt-in per scenario, TUI only) |
| `src/agent-docs/` | `--pi-agent-docs`: prints the usage docs in `src/agent-docs/docs/` |
| `src/activation-hint/` | Startup widget with the active scenario, project and skills |
| `src/context-view/` | `/context`: what the model gets |
| `src/tags/` | Session tags (`--tags`, `/tags`) |
| `src/metrics/` | Session metrics (`pi-agent.metrics` entries) |
| `src/skill-loads/` | One `pi-agent.skill-load` entry per skill load, `/skills-loaded` |
| `src/session-upload/` | Uploads session files to a session server |
| `src/session-version/` | Records the pi-agent release that wrote a session |
| `src/quick-quit/` | `/q!`: quit without shutdown work |
| `go/` | Go module `github.com/Elven9/pi-agent/go`: session file parser (`go/pkg/session-parser/`) |
| `examples/project/` | Example project folder for this repo |
| `testdata/` | Fixtures for subagent tests |

## Install

```sh
npm install && npm run build
pi install ~/projects/agents-infra/pi-agent        # local path, edits apply on /reload
pi install git:github.com/Elven9/pi-agent@vX.Y.Z   # a release
```

The scenario profile, subagent and agent-docs extensions load from `dist/` (scenarios import
`.md` prompts, which pi's loader can't); rerun `npm run build` after changing them. The rest
load from source.

```sh
pi --scenario code-lead --project ./my-project   # see pi --pi-agent-docs
```

## Configuration

- **Session upload**: off unless `~/.pi/agent/extensions/session-upload.json` exists (global
  only). Sends `PUT <endpoint>/v1/sessions/<machineId>/<sessionId>` on `/upload`, `/quit`,
  `/new`, `/resume` and `/fork`, together with the session's subagent files.

  ```json
  {
    "machineId": "macbook",
    "endpoint": "https://sessions.example.com",
    "headers": { "CF-Access-Client-Id": "$CF_ACCESS_CLIENT_ID" },
    "parallelSubagentUploads": 4
  }
  ```

- **Tags**: `tags.presets` in `settings.json` (a list, or named groups) feeds `/tags`
  completion. Without `--tags`, a new session is tagged with the cwd's folder name.
- **Tool refs**: `toolRef.exclude` lists tools whose results the lookup tools hide;
  `toolRef.summaryModel` (`provider/id`) enables summaries in the `/ref` panel.
- **Project**: a `project` entry in `settings.json` replaces `--project`; see
  `pi --pi-agent-docs project`.
- **Subagent command**: `PI_AGENT_SUBAGENT_COMMAND` (JSON argv) overrides how a child pi starts.

## Session file entries

Custom entries pi-agent writes (never model context), for readers such as the Go parser:

| Entry | Content |
|---|---|
| `pi-agent.scenario`, `pi-agent.role`, `pi-agent.project` | The session's setup, appended when it changes; a recorded setup is enforced on later starts (`--allow-setup-change` to override). `pi-agent.scenario` is written by top-level sessions, `pi-agent.role` by subagents (older subagent sessions recorded their role as `pi-agent.scenario`) |
| `pi-agent.tags` | Whole tag list; the last entry wins |
| `pi-agent.metrics` | Cumulative turns, model calls, tool calls, compactions, context peak (tokens and cost are summed from the session itself) |
| `pi-agent.skill-load` | One per skill load |
| `pi-agent.session-version` | pi-agent release, appended when it changes |
| `pi-agent.parent` | In a subagent's session: its leader's session and agent ID |

Subagent usage is also added to the leader as `usage` entries: when summing sessions, count a
leader and not its children.

A leader's subagent records (`subagent-start`, `subagent-resident-start`, result and message
details) name the child's role in `role`; records written by pi-agent 0.22.0 and older say
`scenario` and are still read as the role (files are never rewritten).

## Adding a scenario or a role

1. Write the prompt in `src/shared/profiles/prompts/<name>.md` (and optional rules in
   `rules/<name>.md`); only this profile's definition may import them.
2. Create `src/shared/profiles/scenarios/<name>.ts` with `defineScenario({...})` (a top-level
   session) or `src/shared/profiles/roles/<name>.ts` with `defineRole({...})` (a subagent with a
   result contract), and register it in `src/shared/profiles/index.ts`.
3. Put its skills in `skills/<name>/` (a role's skills must be model-invoked). Describe a
   scenario in `src/agent-docs/docs/scenario.md`; a role is listed in the subagent docs from its
   `description`. Run `npm run build`.

## Updating pi

pi is pinned as a devDependency. Bump it, `npm install`, read pi's changelog, run
`npm run check` and `cd go && go test ./...` (record new parser fixtures when the session
format changes), then try each scenario and a subagent.

## Commits and releases

[Conventional Commits](https://www.conventionalcommits.org/) with the area as scope, e.g.
`feat(project): …`. [release-please](https://github.com/googleapis/release-please) keeps a
release PR open; merging it tags `vX.Y.Z`. Below 1.0.0, `feat` and breaking changes bump the
minor, `fix` the patch. The workflow rebuilds the committed `dist/` bundles into the release
PR (pi installs git packages without building). It needs the `RELEASE_PLEASE_TOKEN` secret.

The Go module is versioned separately: commits under `go/` bump it, it has its own release PR,
config and manifest (`release-please-config.go.json`, `.release-please-manifest.go.json`), and
tags `go/vX.Y.Z` (`go get github.com/Elven9/pi-agent/go@v0.1.0`). It stays below 1.0.0 while
the API changes. `.github/workflows/go.yml` runs gofmt, vet, tests and golangci-lint.
