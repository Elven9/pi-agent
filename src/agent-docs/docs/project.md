# Project context

A project is a folder with a `project.yaml`. With a project, the agent gets the project's
description, rules, commands, CLI tools and an index of its workflows and docs in its system
prompt. It reads a workflow or doc file only when the task matches.

## Use a project

```sh
pi --project ./path/to/project-folder                              # this run only
pi --project https://github.com/org/repo@v1.2.0                    # a repo pinned to a tag
pi --project git@github.com:org/repo.git@v1.2.0:projects/billing   # ssh remote, project in a subfolder
pi --project gitlab:https://git.example.com/group/repo@v1.2.0      # host name says neither: give the provider
pi --scenario code-lead --project ./path/to/project-folder          # with a scenario
```

- Remote form: `[github:|gitlab:]<repo-url>@<tag>[:<path>]`. `<repo-url>` is https,
  `ssh://user@host/path` or `user@host:path`; the tag is required; `:<path>` is the folder with
  `project.yaml` (default: the repo root).
- The provider comes from the host name (`github` / `gitlab` in it); otherwise prefix
  `github:` or `gitlab:`.

Or set it once in `settings.json` (`~/.pi/agent/settings.json` or `.pi/settings.json`):

```json
"project": { "type": "local", "dir": "/abs/path/to/project-folder" }
"project": { "type": "github", "repo": "https://github.com/org/repo", "tag": "v1.2.0", "path": "projects/billing" }
```

- `--project` wins over the settings entry.
- Optional `worktreeDir` (any type): where the worktree extension creates worktrees; see
  `pi --pi-agent-docs worktree`.
- A relative `dir` is resolved against the cwd pi runs in, not the settings file. `~` is not
  expanded.
- `repo` in settings may also be an ssh remote; it is read as its https URL.
- A remote project (flag or `github` / `gitlab`) reads the repo at the tag through the logged-in `gh` / `glab` (nothing is
  cloned). The agent then reads workflows and docs with the `project_read` tool.
- With a project, pi's own AGENTS.md/CLAUDE.md discovery is turned off. The `AGENTS.md` files
  of the cwd and every parent folder (up to `/`) are added instead, outermost first.

## Write project.yaml

```yaml
version: 1
name: billing
description: |
  What the project is, in two or three lines.
rules:                       # short, always on, in order
  - Run `just check` before you finish.
cli_tools:                   # executable -> what it is for (must be installed)
  gh: GitHub issues and PRs
workflows:                   # step-by-step for one task each; read on demand
  - path: workflows/release.md
    when: Cutting a release.
docs:                        # reference material; read on demand
  - path: docs/architecture.md
    when: Before changing module boundaries.
skills:                      # skills for this project, by skill name
  include: [golang, agent-browser]
repos:                       # required; [] when the project has no repos
  - name: billing-api        # unique; letters, digits, . _ -
    url: git@github.com:org/billing-api.git
    path: repos/billing-api  # optional, default repos/<name>
    branch: main             # optional, default: the remote's default branch
worktrees:
  dir: .worktrees            # optional; folder for new worktrees
```

- Only these keys are allowed; any other key is an error.
- Paths are relative to the project folder, and every listed file must exist.
- Write `when` as the trigger for reading the file, not as a summary of it.
- Keep rules short. Move detail into a workflow or doc. The whole project section is re-sent
  every turn.

## Repos and worktrees

The project folder holds the code repos the team works on, each cloned into it and git-ignored
by the project repo.

- `repos` is required. Each entry needs `name` and `url`. `path` (default `repos/<name>`)
  is relative to the project folder. Names and paths must be unique.
- `branch`: the branch to keep up to date. Without it, the remote's default branch.
- `sync` (optional) replaces the default steps with your own shell commands:

  ```yaml
  sync:
    clone: ["git clone --depth 1 \"$PI_REPO_URL\" \"$PI_REPO_PATH\""]  # in the project folder, when the path is missing
    update: ["git pull --ff-only"]                                       # in the repo folder, when it exists
  ```

  Each command runs with `sh -c`. They get `PI_REPO_NAME`, `PI_REPO_URL`, `PI_REPO_PATH`
  (absolute), `PI_REPO_BRANCH` (empty if unset) and `PI_PROJECT_DIR`.
- `worktrees.dir`: where `worktree_add` creates worktrees, relative to the project folder
  (`~` is expanded). See `pi --pi-agent-docs worktree` for the full order.
- The worktree tools accept a repo name as `repo` (e.g. `repo: billing-api`), and
  `worktree_list` includes the project's cloned repos.
- The project repo should ignore the repos and the worktree folder, and have a committed `.ignore`
  with `!/<repo path>/` per repo, so rg and fd search the repos (each repo's own `.gitignore`
  still applies) but not the worktrees. At startup pi warns when a repo path or the worktree
  folder is not git-ignored.

### /project sync

The user runs `/project sync` (all repos) or `/project sync <name> ...` in the TUI. Local
projects only. Repo by repo; a failing repo is reported and the others go on:

- Path missing: `git clone [--branch <branch>] <url> <path>` (or the `sync.clone` commands).
- Path is a checkout: `git fetch --prune`, then a fast-forward (`git merge --ff-only @{u}`) only
  if tracked files are unchanged, the current branch is `branch` (or the remote's default
  branch) and the upstream is ahead, not diverged. Otherwise: "fetched; skipped fast-forward:
  <reason>". With `sync.update`, its commands run instead.
- Path exists but is no git checkout: an error for that repo.

Then, if the project folder is in a git repo, missing lines are appended (never reordered or
removed) to `.gitignore` (`/<repo path>/` per repo, and `/<worktrees.dir>/` when it is inside
the project folder) and `.ignore` (`!/<repo path>/` per repo). Commit them yourself: sync never
commits. One summary lists each repo as cloned, updated, fetched or FAILED.

### /project add

The user runs `/project add <remote> [--name <name>] [--branch <branch>] [--path <path>]` in the
TUI to add a repo without editing `project.yaml` by hand. Local projects only.

- `<remote>`: an ssh (`git@host:owner/repo.git`, `ssh://...`), https or `file://` URL, or a
  local path (made absolute against the session's folder).
- `--name`: default the remote's last path segment without `.git`. `--path`: default
  `repos/<name>`, relative and inside the project folder. `--branch`: cloned and written as `branch`.
- Refused, with nothing changed, when the name, path or url (compared without a trailing `.git`
  and `/`) is already in `repos`, or the path exists and is not a checkout of that remote. A path
  that already is a checkout whose `origin` is the remote is adopted (not cloned again).
- Clones first (`git clone [--branch <branch>] <url> <path>`); a failed clone leaves
  `project.yaml` untouched and shows git's error.
- Then appends the entry to `repos` (only `name`, `url`, `path` when not the default, `branch`
  when given). The rest of the file stays byte for byte: comments, quoting and key order. `[]`
  becomes a block list; a list of flow maps gets a flow map. If the file no longer validates, it is
  restored.
- Then the repo's `.gitignore` / `.ignore` lines are added (as sync does). Commit
  `project.yaml`, `.gitignore` and `.ignore` yourself: add never commits. The session picks up
  the new repo at once (the worktree tools accept its name).

### /project migrate

The user runs `/project migrate [--dry-run]` in the TUI to move a project folder's state from
bullet headers into YAML front matter. Local projects only. Files that already have front matter
are left alone, so a second run changes nothing.

- `plans/<repo>/<codename>/design.md`: `- Codename:`, `- Status:`, `- Target:` and
  `- Based on:` after the `# ` title become `codename`, `status`, `repo` (the folder name) and
  `based_on` (split on `; `, notes kept). Target's text is dropped; other bullets stay.
- `plan/<module>.md`: `role: code-writer` and `status`; the Codename, Status, Design and Main
  design bullets go.
- A status that is not draft, ready, implementing, implemented, blocked or dropped is reported and
  the file skipped.
- Per-plan READMEs (`plans/<repo>/<codename>/README.md`) are deleted; a table right under a
  `## Milestones` heading in `plans/README.md` or `plans/<repo>/README.md` is dropped.
- A `GOAL.md` without front matter gets `status` from `- Status:` and `repos` from its Projects
  or Repos table (name, need, plan from a `plans/…` link); `milestones` starts empty.
- Then the generated blocks (`<!-- pi-agent:generated … -->`) of `goals/README.md`,
  `plans/README.md`, `plans/<repo>/README.md` and each `GOAL.md` are written.

`--dry-run` lists the same report and writes nothing. Review the changes and commit them
yourself: migrate never commits.

## Project state tools

The agent reads and changes goals and plans (their front matter) with the project state tools:
`project_state`, `project_check`, `project_fix`, `project_update`, `goal_create`, `plan_create`,
and `project_repo_add` / `project_sync` (`/project add` and `/project sync` as tools). They work
with a local project folder in git and commit their own changes. See
`pi --pi-agent-docs project-state`.

## Skills

- `skills.include` lists skills by name (frontmatter `name`, else the folder name).
- Without `--scenario`, only the listed skills are active.
- With a scenario (the lead), they are added to the scenario's shared and own skills; its
  allowlist (`allowedSkills`) then does not apply.
- A role (subagent) gets only the listed skills its allowlist names, on top of the shared
  skills and its own; e.g. `include: [golang, agent-browser, rex]` gives code-writer golang and
  agent-browser, the debugger all three, the-sculptor none.
- Without `skills.include`, scenarios and roles get their whole allowlist.
- Names are looked up in pi-agent's own skills (any of them), then `~/.pi/agent/skills` and
  `~/.agents/skills`. A name that is not installed is skipped with a warning.
- Without the `skills` key the project does not change the skills; `include: []` means none.
- The startup hint lists the active skills.

## Commands

Commands are `just` recipes, not `project.yaml` entries:

- Put a `justfile` next to `project.yaml` and/or in the workspace root. If both have a recipe
  with the same name, the workspace's wins.
- The agent runs `just <recipe>` from any folder. Recipes always run in the workspace.
- A recipe's doc comment (`# ...` above it) is shown to the agent, so write it as the usage.

## Check it

- In the TUI, run `/project` to see the sections that are sent and their sizes, and
  `/project sync` to clone or update the repos, `/project add <url>` to add one, and
  `/project migrate --dry-run` to see what moving plan headers into front matter would change.
- If `project.yaml` is invalid or missing, or a justfile can't be read, pi prints
  `[pi-agent] <message>` and stops.
