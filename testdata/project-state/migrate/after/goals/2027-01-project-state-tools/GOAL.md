---
status: active
milestones:
  - id: m1
    title: "State and check: front matter, project_state, project_check"
    status: planned
    repos: [pi-agent]
  - id: m2
    title: "Write tools with generated indexes; leader prompts use them"
    status: planned
    repos: [pi-agent]
  - id: m3
    title: "agents-infra migrated: front matter everywhere, per-plan READMEs gone, project_check clean"
    status: planned
    repos: [pi-agent]
repos:
  - name: pi-agent
    need: Project state library, project_* tools, /project migrate, skill and prompt updates
    plan: 2027-01-steady-ledger
---
# Project state tools

## Goal
Plans and goals drift: one status is written in 3–5 places (design.md, plan READMEs, repo README,
root index, goal table) and nothing compares it with the repos (cedar-marten says `ready`, agent-core
merged it). Give each fact one home (front matter), generate every index from it, check it against
git, and let agents change it only through tools that keep all of it consistent and commit.

## Done when
- Every design.md, plan/<module>.md and GOAL.md in agents-infra has valid front matter; per-plan READMEs are gone.
- goals/README.md, plans/README.md, plans/<repo>/README.md index tables and each GOAL.md Repos table are generated.
- `project_check` reports no findings on agents-infra.
- code-lead and sculptor-lead change state only through the project tools (no hand edits of status).

## Milestones

<!-- pi-agent:generated milestones -->
- [ ] State and check: front matter, project_state, project_check (repos: pi-agent)
- [ ] Write tools with generated indexes; leader prompts use them (repos: pi-agent)
- [ ] agents-infra migrated: front matter everywhere, per-plan READMEs gone, project_check clean (repos: pi-agent)
<!-- /pi-agent:generated -->

## Repos

<!-- pi-agent:generated repos -->
| Repo | Need | Design | Status |
|---|---|---|---|
| pi-agent | Project state library, project_* tools, /project migrate, skill and prompt updates | [2027-01-steady-ledger](../../plans/pi-agent/2027-01-steady-ledger/design.md) | ready |
<!-- /pi-agent:generated -->

## Decisions
- Front matter (YAML) is the only home of state; indexes and the Repos table are generated: hand edits drift.
- Per-plan-folder READMEs are deleted: they repeat design.md.
- Write tools commit by themselves (same commit rules as the project-folder skill).
- project_fix repairs only mechanical drift: generated blocks, and a plan whose branch is merged -> implemented.

## Open questions
- none
