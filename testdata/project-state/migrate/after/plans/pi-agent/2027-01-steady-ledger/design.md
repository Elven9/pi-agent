---
codename: 2027-01-steady-ledger
status: ready
repo: pi-agent
goal: 2027-01-project-state-tools
based_on:
  - pi-agent@a307307e3961834c64ebda178407a437d0650560
---
# pi-agent: project state in front matter, checked and changed through tools

## Goal
Implement the state model and tools of the goal design
([goals/2027-01-project-state-tools/design.md](../../../goals/2027-01-project-state-tools/design.md)):
a library that reads and writes project state, a drift check with mechanical fixes, agent tools,
`/project migrate` for existing folders, and the skills/prompts that use them.

## Scope
In: the modules below. Out: remote projects (read tools say "local project only"), scheduled
checks (agent-core job, later), any change to project.yaml's schema.

## Architecture
- `src/shared/project-state/` (library, no pi imports): front matter parse/write keeping the body
  byte for byte, TypeBox schemas, load the whole state of a project folder, status transitions,
  generated blocks, git facts (through the injectable runner of project-sync.ts).
- `src/shared/project-state/check.ts`: drift rules and fixes, on top of the library.
- Tools live in a new extension `src/project-state/index.ts`, loaded after the project extension
  (reads PROJECT_CHANNEL for the folder and repos). Read tools are active with a local project;
  write tools are registered inactive (opt-in, like `ask_user`) and turned on by a scenario's
  `tools` list, or by this extension when no scenario is running (a human is there).
- Commits: stage only the paths the call touched; message by kind (`goal(<slug>): …`,
  `docs(<codename>): …`, `chore(project): fix drift`); trailer `Agent: <profile or "pi"> <session id>`;
  retry 3× on `index.lock`; never push.

## Module plans
<!-- pi-agent:generated modules -->
| Module | Summary | Role | Status |
|---|---|---|---|
| [state](plan/state.md) | – | code-writer | ready |
| [check](plan/check.md) | – | code-writer | ready |
| [migrate](plan/migrate.md) | – | code-writer | ready |
| [tools](plan/tools.md) | – | code-writer | ready |
| [prompts](plan/prompts.md) | – | code-writer | ready |
<!-- /pi-agent:generated -->

Order: state → (check, migrate) → tools. prompts runs in parallel from the start (tool names and
formats are fixed here).
