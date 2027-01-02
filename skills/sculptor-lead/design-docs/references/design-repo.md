# Layout: design repo

The designs live in the `plans/` folder of the project folder (the git repo with
`project.yaml`, next to `goals/`), separate from the code they change. The target is a repo of
the project, cloned at its path (default `repos/<name>`, see the `project-folder` skill). You run
in the project folder (the working directory); the target repo is only read. Create `plans/` on
first use.

## Files

One folder per design in `plans/`, directly or under a subfolder the user gives
(e.g. `plans/fetch-engine/` to group designs by target). Designs live nowhere else:

```
plans/[<subfolder>/]<codename>/
  design.md            main design: header, goal, scope, architecture, plan table
  plan/<module>.md     one plan per module
```

- Find existing designs by their `design.md` files (`fd -g design.md plans`) and read the
  header of each to see codename, status and base.
- The plan table in `design.md` links each plan with a relative path (`plan/<module>.md`).
- Read the target at the commit in `Based on` (`git -C repos/<name> show <sha>:<path>`, or its
  current `HEAD` when you pin a new base); `Based on` names it `<name>@<sha>`.

## Commits

Commit after each settled change, so the history shows how the design evolved and other designs
can pin it by commit:

- Stage only files of the design you work on (`git add plans/[<subfolder>/]<codename>/`),
  never anything else.
- Conventional commit messages scoped by codename, e.g.
  `docs(2026-12-amber-falcon): add storage plan`, `docs(2026-12-amber-falcon): settle retry limits`.
- Do not push, rebase or rewrite history unless the user asks.
- Tell the user the commit sha after each commit.
