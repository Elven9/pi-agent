---
name: design-docs
description: Versioned software design docs and component plans (doc/<version>-design.md, doc/plan/<version>/<component>.md) written for agents to implement from. Start new ones or continue existing ones.
disable-model-invocation: true
---

# Design docs

Write down the design as a versioned main design plus one plan per component. From now on,
keep these documents up to date as the discussion goes, without waiting to be asked: whenever
something worth keeping is settled (a goal, a scope decision, a component, an interface, a
behavior, an open question), write or update the document it belongs in and tell the user what
changed. Skip side talk that decides nothing.

## Start or continue

1. Look for existing docs: `doc/*-design.md`, `doc/plan/`. If there are none, use `v0.1`
   unless the user names a version.
2. If docs exist, read the main design and the plans of the version in progress (the newest
   one, unless the user names another) before you change anything. Summarize to the user where
   the design stands: what is settled, which plans are missing or still drafts, the open
   questions. Then continue from there.
3. A version whose components are built is closed: start a new version (new design, new plans)
   instead of editing it. Ask when it is unclear whether a version is closed.

## Layout

One set per version (e.g. `v0.1`):

- `doc/<version>-design.md`: the main design, kept high level. Goal, division of
  responsibility, system boundary (in scope / out of scope), architecture (components, how they
  connect, the one question each answers), key behaviors and open questions. It opens with a
  table linking every component plan (mark the ones not drafted yet).
- `doc/plan/<version>/<component>.md`: one plan per component, starting with a status line and
  a link to the main design. Sections: Responsibility (what it does and does not do), Interface
  (exact type and function definitions), Behavior, Errors (error, meaning, what the caller
  does), Implementation plan and Open Questions. Add sections the component needs.
- `doc/plan/README.md`: explains the plans' purpose and lifetime; create it if missing.

If the project already uses a different layout for its design docs, follow the project and
tell the user where it differs from this one.

## Do not write

- Implementation code; signatures, config shapes and short snippets are fine.
- The conversation; record the decision and a one-line reason.
- The same fact twice; link to it instead.
- What the code or common knowledge already says.
- Vague requirements ("fast", "robust") without a number or testable behavior.
- Assumptions as decisions; mark them or move them to Open Questions.
- Designs for out-of-scope features, progress tracking, or secrets.

## Plans

Plans are written for agents who implement them: precise enough to build and test the
component without guessing. Give concrete types, limits and edge cases, decide instead of
listing options, and move anything undecided to Open Questions.

A plan is the source of truth only until its component is built; after that the code and its
tests are. Plans are not kept in sync with the code: they stay as the record of intent for their
version. Update a plan only while its version is in progress; a new version gets a new design
and new plans.
