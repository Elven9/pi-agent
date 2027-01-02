# Layout: design repo

The designs live in the project folder (the git repo with `project.yaml`), separate from the
code they change: per-repo designs and their plans in `plans/`, a goal's project-wide design in
its goal folder (see the `project-folder` skill). The target is a repo of the project, cloned at
its path (default `repos/<name>`). You run in the project folder (the working directory); the
target repo is only read. Create `plans/` and `plans/<repo>/` on first use.

## Files

One folder per design, under the folder of the repo it changes (`<repo>` is a `repos[].name`
of `project.yaml`). The `<repo>` folder is always required: no designs directly in `plans/`,
no other grouping. Designs live nowhere else:

```
plans/<repo>/<codename>/
  design.md            repo-level design: front matter, goal, scope, architecture within the repo, Module plans (generated)
  plan/<module>.md     one detailed plan per module or task, executed by the role in its front matter `role`
plans/<repo>/survey/   optional research notes for the repo (not a design, no front matter)
```

- Start a design with `plan_create` (`repo`, `title`, `goal`, `modules` with their `role` and `summary`;
  `codename` and `based_on` default to a free codename and `<repo>@<HEAD of the clone>`). It
  writes `design.md` and `plan/<module>.md` with front matter (status `draft`), adds the plan
  to the goal's `repos[]` and commits. Then fill in the bodies by hand.
- Find existing designs with `project_state` (codename, status, modules and roles), or by their
  `design.md` files (`fd -g design.md plans`) and their front matter.
- `repo` and `codename` equal the folder names. `goal` is the goal folder name when the design
  belongs to a goal; a design without a goal has no `goal` key.
- The Module plans table of `design.md` is a generated block (`<!-- pi-agent:generated modules -->`:
  Module | Summary | Role | Status, one row per `plan/<module>.md`, linked): never write a module
  table by hand or edit the block. Describe each module in its plan's front matter `summary`: one
  line, what the module is or the one question it answers. Text around the block (build order,
  notes) is yours.
- Each plan names who executes it with `role: <role>` in its front matter (`code-writer` for
  code changes; other roles for other kinds of tasks). A plan added later gets its front matter
  by hand (`role`, `status: draft`, `summary`); `project_fix` then adds its row.
- Read the target at the commit in `based_on` (`git -C repos/<name> show <sha>:<path>`, or its
  current `HEAD` when you pin a new base); `based_on` names it `<name>@<sha>`.
- Statuses change only with `project_update` (`target: {plan: "<repo>/<codename>"}`, or with
  `module` for a plan). `project_check` reports drift; `project_fix` repairs the mechanical part.
- No README inside a design folder; `plans/README.md` and `plans/<repo>/README.md` are
  generated indexes.

## Project-wide design

A goal that touches several repos gets its design in the goal folder, not in `plans/`:

```
goals/<goal>/
  GOAL.md              goal, done-when, milestones, Repos table (front matter; goal_create)
  design.md            fixed name: architecture across repos, contracts between them, setup, rollout
```

- Write it first, with the same content as a main design at the level of the whole system;
  instead of a plan table, the Repos table of `GOAL.md` links one `plans/<repo>/<codename>/`
  per repo (Design column, `../../plans/<repo>/<codename>/`), generated from its `repos[]`.
- Its front matter has `status` (`draft`, `ready`, `dropped`) and `based_on` (one
  `<repo>@<sha>` per repo it read); it has no codename of its own: the goal names it.

  ```markdown
  ---
  status: draft
  based_on:
    - <repo>@<commit sha>
  ---
  # <title>
  ```
- Each per-repo design names the goal and keeps to the contracts the goal's design sets.
- Commit it with the goal (`goal(<YYYY-MM>-<slug>): ...`, staging `goals/<goal>/`), following
  the `project-folder` skill.

## Commits

The state tools (`plan_create`, `project_update`, `project_fix`) commit their own changes.
Commit your hand-written changes (design bodies, plan text, decisions) after each settled change,
so the history shows how the design evolved and other designs can pin it by commit:

- Stage only files of the design you work on (`git add plans/<repo>/<codename>/`), never
  anything else.
- Conventional commit messages scoped by codename, e.g.
  `docs(2026-12-amber-falcon): add storage plan`, `docs(2026-12-amber-falcon): settle retry limits`.
- Do not push, rebase or rewrite history unless the user asks.
- Tell the user the commit sha after each commit.
