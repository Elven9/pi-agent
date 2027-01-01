---
name: goal-folder
description: Layout and commit rules of goals (goals/<YYYY-MM>-<slug>/ in a project folder). Use when you create, read or update a goal or write results into one.
---

# Goal folder

## Project folder layout

A leader's project folder (the `--project` folder, with `project.yaml`) has two top-level
folders; create each on first use:

```
<project folder>/
  project.yaml
  goals/      goals (below)
  plans/      design docs: [<subfolder>/]<codename>/design.md + plan/<module>.md (design-docs skill, design-repo layout)
```

## Goal layout

```
<project folder>/goals/
  README.md                      index: | Goal | What | Status |, one row per goal
  <YYYY-MM>-<slug>/              one goal; slug: 2–5 kebab-case words saying what it is
    GOAL.md                      required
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

## Projects
| Project | What this goal needs there | Design | Status |
|---|---|---|---|
| <name or repo path> | <one line> | <plans/… path, issue URL, or —> | todo \| designing \| ready \| implementing \| done \| blocked |

## Decisions
- <decision>: <reason>

## Open questions
- <question>
```

## Rules

- **Which goal**: the one the user or the job prompt names (path or name). Without one, list
  `goals/README.md` and ask which, or propose a new goal.
- **Create**: pick `<YYYY-MM>-<slug>` not yet in `goals/`, write `GOAL.md` from the template,
  add its row to `goals/README.md` (create it if missing), commit.
- **Write**: any leader on the goal may change any file in its folder. Keep `GOAL.md` current:
  status, project rows and decisions as they change; the rest is free.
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
- **Not a goal folder's job**: designs go to `plans/` of the same project folder (or an issue),
  code to its target repo; `GOAL.md` links to them by relative path (`../../plans/<codename>/`)
  or URL.

## Errors

| Situation | Do |
|---|---|
| No `--project`, or a remote (read-only) project | say goals need a local project folder; sculptor-lead asks the user for one, code-lead stops and reports |
| Project folder is not a git repo | same as above: goals need git |
| Named goal not found | list `goals/README.md` and ask (or report, without a user) |
| Commit still blocked after 3 retries | report the blocked commit; the files stay written |
