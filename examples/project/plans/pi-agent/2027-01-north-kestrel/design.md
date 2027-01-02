---
codename: 2027-01-north-kestrel
status: implementing
repo: pi-agent
goal: 2027-01-leader-scenarios
based_on:
  - pi-agent@0022e66 0.22.0
---
# pi-agent: scenarios for top-level leaders, roles for subagents

## Goal

Split who an agent works for from what it does:

- **Scenario**: a top-level session, driven by a human or started by agent-core. Never a subagent.
- **Role**: a subagent, resident or task. Never a top-level session.

Ship two leader scenarios, `sculptor-lead` and `code-lead`; code-writer, the-sculptor and
debugger become roles. Part of the goal
[2027-01-leader-scenarios](../../../goals/2027-01-leader-scenarios/GOAL.md); touches
`src/shared/scenarios/`, `src/scenario-profile/`, `src/subagent/` and `skills/`.

## Module plans

<!-- pi-agent:generated modules -->
| Module | Summary | Role | Status |
|---|---|---|---|
| [registry](plan/registry.md) | What are `Scenario` and `Role`, and how are they registered? | code-writer | implemented |
| [leaders](plan/leaders.md) | The `sculptor-lead` and `code-lead` scenarios | code-writer | implementing |
<!-- /pi-agent:generated -->

## Decisions

- Scenario and Role are separate types: each prompt, tool set and result contract serves one use.
- Goal conventions ship as a shared `goal-folder` skill: every leader type reads the same rules.

## Open questions

None.
