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
- Never commit code in the project repo: code commits happen in `repos/<name>` or its worktrees.
- Create worktrees with `worktree_add` (`repo`: the repo name or `repos/<name>`) and use the
  path it returns; never hard-code worktree paths.

## Goal layout

```
<project folder>/goals/
  README.md                      index: | Goal | What | Status |, one row per goal
  <YYYY-MM>-<slug>/              one goal; slug: 2–5 kebab-case words saying what it is
    GOAL.md                      required
    design.md                    optional: the goal's project-wide design (architecture across
                                 repos, contracts between them, setup, rollout); fixed name
    results/                     optional: reports worth keeping
      <YYYY-MM-DD>-<who>-<slug>.md   who: scenario name or agent ID (a3)
    …                            any other files a leader wants
```

## GOAL.md template

```markdown
# <goal title>

- Status: active | done | dropped

## Goal
<what and why, 2–5 lines>

## Done when
- <checkable criterion>

## Milestones
- [ ] <milestone>: <what is true when reached> (repos: <names>)

## Repos
| Repo | What this goal needs there | Design | Status |
|---|---|---|---|
| <repos[].name> | <one line> | <../../plans/<repo>/<codename>/, issue URL, or —> | todo \| designing \| ready \| implementing \| done \| blocked |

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
  <repo>/                        a repos[].name of project.yaml; always required
    <codename>/                  one change to that repo (<YYYY-MM>-<adjective>-<noun>)
      design.md                  repo-level design: header, goal, scope, architecture, plan table
      plan/<module>.md           the detailed plan one role executes (header: `Role: <role>`)
```

- A goal holds the why and what across repos (`GOAL.md`, milestones, `design.md`); a plan
  folder holds the how for one repo. Project-wide design, setup and rollout stay in the goal.
- A goal touching several repos: its `design.md` first, then one `plans/<repo>/<codename>/` per
  repo, each linked from the Design column of the Repos table.
- A plan's `design.md` names its goal (`Goal: ../../../goals/<goal>/`) when it belongs to one;
  a plan without a goal is fine.
- Full format, headers and commit rules: the `design-docs` skill (design-repo layout).

## Rules

- **Which goal**: the one the user or the job prompt names (path or name). Without one, list
  `goals/README.md` and ask which, or propose a new goal.
- **Create**: pick `<YYYY-MM>-<slug>` not yet in `goals/`, write `GOAL.md` from the template,
  add its row to `goals/README.md` (create it if missing), commit.
- **Write**: any leader on the goal may change any file in its folder. Keep `GOAL.md` current:
  status, milestones, repo rows and decisions as they change; the rest is free.
- **Results**: a report worth keeping goes to `results/`, written by the leader (roles write
  there only when the brief names the path; the leader still commits it).
- **Status**: `done` when every Done-when criterion holds; `dropped` with a one-line reason in
  Decisions. Update the index row in the same commit.
- **Commit** after each change, staging only paths inside the goal folder and `goals/README.md`
  (`git add goals/<goal>/ goals/README.md`), never other files of the project. Message:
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
| Project folder is not a git repo | same as above: goals need git |
| Named goal not found | list `goals/README.md` and ask (or report, without a user) |
| Repo not in `project.yaml` | the leader asks the user to run `/project add <url>` (you can't run slash commands) |
| Repo clone missing | ask the user to run `/project sync` (without a user, clone it and report) |
| Commit still blocked after 3 retries | report the blocked commit; the files stay written |
