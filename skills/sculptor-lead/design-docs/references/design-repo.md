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
  design.md            repo-level design: header, goal, scope, architecture within the repo, plan table
  plan/<module>.md     one detailed plan per module or task, executed by the role in its `Role:` header
```

- Find existing designs by their `design.md` files (`fd -g design.md plans`) and read the
  header of each to see codename, status and base.
- `Target` is the `<repo>` folder name (add paths inside it when useful).
- `Goal` links the goal folder by relative path (`../../../goals/<goal>/`) when the design
  belongs to a goal; a design without a goal has no `Goal` line.
- The plan table in `design.md` links each plan with a relative path (`plan/<module>.md`).
- Each plan names who executes it with `Role: <role>` in its header (`code-writer` for code
  changes; other roles for other kinds of tasks).
- Read the target at the commit in `Based on` (`git -C repos/<name> show <sha>:<path>`, or its
  current `HEAD` when you pin a new base); `Based on` names it `<name>@<sha>`.

## Project-wide design

A goal that touches several repos gets its design in the goal folder, not in `plans/`:

```
goals/<goal>/
  GOAL.md              goal, done-when, milestones, Repos table
  design.md            fixed name: architecture across repos, contracts between them, setup, rollout
```

- Write it first, with the same content as a main design at the level of the whole system;
  instead of a plan table, the Repos table of `GOAL.md` links one `plans/<repo>/<codename>/`
  per repo (Design column, `../../plans/<repo>/<codename>/`).
- Its header has a title, `Status` and `Based on` (one `<repo>@<sha>` per repo it read); it
  has no codename of its own: the goal names it.
- Each per-repo design links the goal and keeps to the contracts the goal's design sets.
- Commit it with the goal (`goal(<YYYY-MM>-<slug>): ...`, staging `goals/<goal>/`), following
  the `project-folder` skill.

## Commits

Commit after each settled change, so the history shows how the design evolved and other designs
can pin it by commit:

- Stage only files of the design you work on (`git add plans/<repo>/<codename>/`), never
  anything else.
- Conventional commit messages scoped by codename, e.g.
  `docs(2026-12-amber-falcon): add storage plan`, `docs(2026-12-amber-falcon): settle retry limits`.
- Do not push, rebase or rewrite history unless the user asks.
- Tell the user the commit sha after each commit.
