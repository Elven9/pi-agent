---
name: project-folder
description: "Layout and commit rules of a project folder: project.yaml, repos/, worktrees, goals/, plans/. Use when you create, read or update a goal, write results into one, or work on a repo of the project."
---

# Project folder

## Project folder layout

A leader's project folder (the `--project` folder, with `project.yaml`) is a git repo that holds
everything the team needs; create each folder on first use:

```
<project folder>/
  project.yaml   repos: (required list of {name, url, path?, branch?, sync?}), worktrees.dir (optional)
  .gitignore     one line per repo path and the worktree folder: git ignores them
  .ignore        one `!/repos/<name>/` line per repo: rg and fd search the repos (the worktree folder stays hidden)
  AGENTS.md      project rules
  goals/         goals: why and what, across repos (below)
  plans/         plans: how, for one repo: <repo>/<codename>/design.md + plan/<module>.md (below)
  workflows/     runbooks
  repos/<name>/  git clones of the code repos (path: default repos/<name>), each with its own history
  .worktrees/    the worktree folder (worktrees.dir, e.g. .worktrees): <repo>-wt/<branch>/
```

## Repos

- A repo the work needs is a `repos[]` entry of `project.yaml`; refer to it by its `name`.
- A repo not in `project.yaml`: the leader asks the user to run `/project add <url>` (it clones
  the repo and adds the entry); don't edit `repos` by hand.
- A missing clone: ask the user to run `/project sync` (you can't run slash commands). Without a
  user, clone it yourself (`git clone <url> <path>`) and say so in your report.
- A leader that has the `project_repo_add` / `project_sync` tools runs them itself instead of
  asking the user; they commit the `project.yaml`, `.gitignore` and `.ignore` changes.
- Never commit code in the project repo: code commits happen in `repos/<name>` or its worktrees.
- Create worktrees with `worktree_add` (`repo`: the repo name or `repos/<name>`) and use the
  path it returns; never hard-code worktree paths.

## Project state

State lives in YAML front matter, one home per fact; everything else is generated or checked.

| File | Front matter |
|---|---|
| `goals/<goal>/GOAL.md` | `status`, `milestones[]`, `repos[]` |
| `goals/<goal>/design.md` | `status`, `based_on[]` (no codename: the goal names it) |
| `plans/<repo>/<codename>/design.md` | `codename`, `status`, `repo`, `based_on[]`, `goal?`, `branch?` (`codename`/`repo` equal the folder names) |
| `plans/<repo>/<codename>/plan/<module>.md` | `role`, `status`, `summary?` (one line: what the module is or the question it answers) |

- Plan status (design and module): `draft → ready → implementing → implemented`; `blocked` from
  any non-final status and back to the one it left; `dropped` from any non-final status.
  `implemented` and `dropped` are final: a later change gets a new codename.
- Milestone status: `planned → active → done`, `dropped` from any non-final status.
- Goal status: `active → done | dropped`.
- A goal's repo row shows its plan's status; without a plan yet: `todo`.
- `based_on` entries: `<repo>@<sha>`, `design <codename>@<sha>`, each with an optional note.
- Generated blocks sit between `<!-- pi-agent:generated <name> -->` and
  `<!-- /pi-agent:generated -->`: the index tables of `goals/README.md`, `plans/README.md` and
  `plans/<repo>/README.md`, the Milestones and Repos sections of each `GOAL.md`, and the Module
  plans table of each plan's `design.md` (`modules`: Module | Summary | Role | Status, from the
  plans' front matter). Text outside the markers is hand-written and kept.
- Never hand-edit a `status` (or `blocked_from`) or a generated block: change state through the
  tools below, which validate the change, regenerate the blocks and commit.

## State tools

Local project folder in git only.

| Tool | Who | Does |
|---|---|---|
| `project_state` | everyone | goals, milestones, plans (status, role), repos (cloned, branch, behind, dirty) |
| `project_check` | everyone | drift findings (stale blocks, merged branches, broken links, …); changes nothing |
| `project_fix` | leaders | fixes the mechanical findings only (generated blocks, merged plan → `implemented`), commits |
| `project_update` | leaders | state changes: goal, milestone, plan or module statuses, goal decisions, goal repo rows; several in one call (`updates[]`), one commit |
| `goal_create` | sculptor-lead | scaffolds `goals/<YYYY-MM>-<slug>/GOAL.md`, index row, commit |
| `plan_create` | sculptor-lead | scaffolds `plans/<repo>/<codename>/` (free codename, `based_on` pinned), commit |
| `project_repo_add`, `project_sync` | leaders | `/project add` and `/project sync` as tools |

- **Orient** with `project_state`; **check** with `project_check`; **repair** with `project_fix`
  (mechanical drift only: fix the rest by hand or report it).
- **Roles** (subagents) may call `project_state` and `project_check` to orient; they never change
  project state. Leaders do.
- The tools commit their own changes (only the paths they touched, with the `Agent:` trailer);
  don't commit them again.

## Goal layout

```
<project folder>/goals/
  README.md                      index (generated): | Goal | Title | Status | Milestones |
  <YYYY-MM>-<slug>/              one goal; slug: 2–5 kebab-case words saying what it is
    GOAL.md                      required
    design.md                    optional: the goal's project-wide design (architecture across
                                 repos, contracts between them, setup, rollout); fixed name
    results/                     optional: reports worth keeping
      <YYYY-MM-DD>-<who>-<slug>.md   who: scenario name or agent ID (a3)
    …                            any other files a leader wants
```

## GOAL.md template

`goal_create` writes it; the Milestones and Repos sections are generated from the front matter.

```markdown
---
status: active
milestones:
  - id: m1
    title: <what is true when reached>
    status: planned
    repos: [<repos[].name>]
repos:
  - name: <repos[].name>
    need: <what this goal needs there, one line>
    plan: <codename, once its plan exists>
---
# <goal title>

## Goal
<what and why, 2–5 lines>

## Done when
- <checkable criterion>

## Milestones
<!-- pi-agent:generated milestones -->
- [ ] <milestone title> (repos: <names>)
<!-- /pi-agent:generated -->

## Repos
<!-- pi-agent:generated repos -->
| Repo | Need | Design | Status |
|---|---|---|---|
| <repos[].name> | <need> | <link to ../../plans/<repo>/<codename>/design.md, or —> | <plan status, or todo> |
<!-- /pi-agent:generated -->

## Decisions
- <decision>: <reason>

## Open questions
- <question>
```

The project-wide design, when the goal needs one, is `design.md` next to `GOAL.md` (see the
`design-docs` skill); `GOAL.md` links it instead of repeating it.

## Plans

```
<project folder>/plans/
  README.md                      index (generated): | Repo | Plans | Latest |
  <repo>/                        a repos[].name of project.yaml; always required
    README.md                    index (generated): | Codename | Title | Status | Goal | Modules |
    <codename>/                  one change to that repo (<YYYY-MM>-<adjective>-<noun>)
      design.md                  repo-level design: front matter, goal, scope, architecture, Module plans (generated)
      plan/<module>.md           the detailed plan one role executes (front matter: `role`, `status`, `summary`)
    survey/                      optional: research notes for that repo (no front matter, not indexed)
```

- A goal holds the why and what across repos (`GOAL.md`, milestones, `design.md`); a plan
  folder holds the how for one repo. Project-wide design, setup and rollout stay in the goal.
- A goal touching several repos: its `design.md` first, then one `plans/<repo>/<codename>/` per
  repo, each linked from the Design column of the Repos table (the `plan` of its `repos[]` entry).
- A plan's `design.md` names its goal in its front matter (`goal: <goal folder name>`) when it
  belongs to one, and the goal lists the plan back in `repos[]`; a plan without a goal is fine.
- No README inside a plan folder: `design.md` is its entry point.
- Start a plan with `plan_create`; full format and commit rules: the `design-docs` skill
  (design-repo layout).

## Rules

- **Which goal**: the one the user or the job prompt names (path or name). Without one, list
  goals with `project_state` and ask which, or propose a new goal.
- **Create**: `goal_create` (free `<YYYY-MM>-<slug>`, `GOAL.md` from the template, index row,
  commit).
- **Change state** with `project_update`: goal, milestone, plan and module statuses, a decision
  (appended under `## Decisions`), a goal repo row (`repos[]`: name, need, plan). Several
  changes go in one call (`updates[]`, applied in order, one commit). To add or
  reword a milestone, edit the `milestones[]` entries of the front matter (a new one starts
  `planned`) and run `project_fix` to regenerate the Milestones section.
- **Write**: any leader on the goal may change the hand-written text of any file in its folder
  (Goal, Done when, Decisions prose, Open questions, design bodies); the rest is free.
- **Results**: a report worth keeping goes to `results/`, written by the leader (roles write
  there only when the brief names the path; the leader still commits it).
- **Status**: `done` when every Done-when criterion holds and every milestone is `done` or
  `dropped`; `dropped` with a one-line reason as its decision (both with `project_update`).
- **Commit** hand-written changes after each change, staging only paths inside the goal folder
  and `goals/README.md` (`git add goals/<goal>/ goals/README.md`),
  never other files of the project. Message:
  ```
  goal(<YYYY-MM>-<slug>): <what changed>

  Agent: <scenario> <session id>
  ```
  On a failed commit because another agent holds the index (`index.lock`), wait a few seconds
  and retry, up to 3 times, then report it. Never push, rebase or rewrite history unless told.
- **Not a goal folder's job**: per-repo designs and plans go to `plans/<repo>/<codename>/` (or
  an issue), code to `repos/<name>`; `GOAL.md` links to them by relative path
  (`../../plans/<repo>/<codename>/`) or URL.

## Errors

| Situation | Do |
|---|---|
| No `--project`, or a remote (read-only) project | say goals need a local project folder; sculptor-lead asks the user for one, code-lead stops and reports |
| Project folder is not a git repo | same as above: goals need git (the state tools refuse to write) |
| Named goal not found | list goals with `project_state` and ask (or report, without a user) |
| A state tool refuses a change (invalid transition, design `implemented` before its modules) | fix the order (e.g. set the modules first) or report it; never hand-edit the status instead |
| `project_check` reports drift outside your work | report it; don't fix it |
| Repo not in `project.yaml` | the leader asks the user to run `/project add <url>` (you can't run slash commands) |
| Repo clone missing | ask the user to run `/project sync` (without a user, clone it and report) |
| Commit still blocked after 3 retries | report the blocked commit; the files stay written |
