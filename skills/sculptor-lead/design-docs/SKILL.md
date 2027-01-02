---
name: design-docs
description: Software design docs and module plans, each design named by a codename and based on a commit or other designs, written for agents to implement from. Start new ones or continue existing ones.
disable-model-invocation: true
---

# Design docs

Write down the design as a main design plus one plan per module. From now on, keep these
documents up to date as the discussion goes, without waiting to be asked: whenever something
worth keeping is settled (a goal, a scope decision, a module, an interface, a behavior, an open
question), write or update the document it belongs in and tell the user what changed. Skip side
talk that decides nothing.

## Name and base

A design is not tied to a release version. Each design is one change to the target, named by a
codename: `<YYYY-MM>-<adjective>-<noun>`, e.g. `2026-12-amber-falcon` (year and month the
design started, then two random words). Pick one that no existing design uses; never rename it.

Every main design opens with this header:

```markdown
# <title>

- Codename: 2026-12-amber-falcon
- Status: draft | ready | implemented
- Target: <repo (and path) the design changes>
- Based on: <repo>@<commit sha>; design 2026-11-quiet-otter@<commit sha>
- Goal: <link to the goal it belongs to; omit when none>
```

A design changes one repo. Work that spans several repos is a goal (`project-folder` skill):
its project-wide design comes first, then one design per repo.

- `Based on` lists what the design builds on: a commit of the target (`git rev-parse HEAD`
  when you read it), and other designs it extends or replaces, pinned to the commit (or comment
  revision) you read. Give at least one entry, and update it when you re-read a newer state.
- Every plan starts with the same codename, its own status, `Role: <role>` (who executes it:
  `code-writer` unless the plan names another role) and a link to the main design.
- `ready` is set only when the user says so. When you think a plan or the design is ready (no open
  questions, exact interfaces, acceptance criteria that can be checked), say so and ask.

## Start or continue

1. Pick the layout (see Layout) and look for existing designs in it. If there are none, or the user asks for a new one,
   pick a codename and fill in the header.
2. If designs exist, read the main design and plans of the one in progress (the newest draft,
   unless the user names another) before you change anything. Summarize to the user where the
   design stands: what is settled, which plans are missing or still drafts, the open questions.
   Then continue from there.
3. A design whose modules are implemented is closed: start a new design (new codename) whose
   `Based on` points to it instead of editing it. Ask when it is unclear whether one is closed.

## Layout

Ask the user which layout to use when starting a design (suggest one if the context makes it
clear), then read its reference and follow it:

| Layout      | Where the design lives                                          | Reference                  |
| ----------- | --------------------------------------------------------------- | -------------------------- |
| Design repo | `plans/<repo>/<codename>/` of the project folder, committed as it grows; project-wide design in `goals/<goal>/design.md` | `references/design-repo.md` |
| Issue       | Comments of a GitHub or Synology WorkPlus issue                 | `references/issue.md`       |

Both hold the same content:

- **Main design**: kept high level. Header (above), goal, division of responsibility, system
  boundary (in scope / out of scope), architecture (modules, how they connect, the one question
  each answers), key behaviors, decisions and open questions. It has a table linking every module
  plan (mark the ones not drafted yet).
- **Module plans**: one per module or task, the detailed plan its role executes. Sections: Responsibility (what it does and does not do),
  Interface (exact type and function definitions), Behavior, Errors (error, meaning, what the
  caller does), Decisions, Implementation plan (ordered steps, each ending in something that can
  be built and tested), Acceptance criteria (checks and edge cases that prove the module works)
  and Open Questions. Add sections the module needs.

## Decisions

Each design and plan has a short Decisions section: one line per decision, `<decision>: <reason>`.
Decisions across modules go in the main design, the others in their plan. Add one when it is
settled; an assumption is not a decision until the user confirms it.

## Open questions

Settle a plan's Open Questions with the user through `ask_user`: related ones in one call, each
with your recommended option. Move every answer to Decisions and remove it from Open Questions.

If the working directory already has design docs in another layout (e.g. versioned
`doc/<version>-design.md`), continue in that layout and tell the user where it differs.

## Do not write

- Implementation code; signatures, config shapes and short snippets are fine.
- The conversation; record the decision and a one-line reason.
- The same fact twice; link to it instead.
- What the code or common knowledge already says.
- Vague requirements ("fast", "robust") without a number or testable behavior.
- Assumptions as decisions; mark them or move them to Open Questions.
- Designs for out-of-scope features, progress tracking, or secrets.

## Plans

Plans are written for agents who implement them: precise enough to build and test the module
without guessing. Give concrete types, limits and edge cases, decide instead of listing options,
and move anything undecided to Open Questions.

A plan is the source of truth only until its module is built; after that the code and its tests
are. Plans are not kept in sync with the code: they stay as the record of intent for their
design. Update a plan only while its design is in progress; a later change gets a new design.
