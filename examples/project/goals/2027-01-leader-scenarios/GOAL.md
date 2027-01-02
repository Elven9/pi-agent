---
status: active
milestones:
  - id: leaders-run
    title: "Leaders run: both leader scenarios start and spawn only their roles"
    status: active
    repos: [pi-agent]
  - id: jobs-use-leaders
    title: "Jobs use leaders: agent-core starts its jobs with a leader scenario"
    status: planned
    repos: [agent-core]
repos:
  - name: pi-agent
    need: Scenario and Role types, leader scenarios, goal-folder skill
    plan: 2027-01-north-kestrel
  - name: agent-core
    need: Default job scenario changes from `code-writer` to a leader
---
# Leader scenarios and subagent roles

## Goal
pi-agent uses one profile type for top-level sessions and subagents, so prompts mix both uses.
Split it into scenarios (top level) and roles (subagents), and ship two leaders that drive the
roles: a sculptor leader for designs and goals, a code leader for implementation.

## Done when
- `pi --scenario sculptor-lead` and `pi --scenario code-lead` start, and `--scenario` with a role name is refused.
- `subagent_spawn` takes `role` and refuses roles outside the leader's allowlist.
- agent-core starts its jobs with a leader scenario.

## Milestones
<!-- pi-agent:generated milestones -->
- [ ] Leaders run: both leader scenarios start and spawn only their roles (repos: pi-agent)
- [ ] Jobs use leaders: agent-core starts its jobs with a leader scenario (repos: agent-core)
<!-- /pi-agent:generated -->

## Repos
<!-- pi-agent:generated repos -->
| Repo | Need | Design | Status |
|---|---|---|---|
| pi-agent | Scenario and Role types, leader scenarios, goal-folder skill | [2027-01-north-kestrel](../../plans/pi-agent/2027-01-north-kestrel/design.md) | implementing |
| agent-core | Default job scenario changes from `code-writer` to a leader | — | todo |
<!-- /pi-agent:generated -->

## Decisions
- Roles never ask the user: they run without a human; questions go to their leader.

## Open questions
- Which leader should agent-core start by default, sculptor-lead or code-lead?
