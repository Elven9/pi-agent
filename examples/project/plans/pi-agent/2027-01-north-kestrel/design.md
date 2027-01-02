# pi-agent: scenarios for top-level leaders, roles for subagents

- Codename: 2027-01-north-kestrel
- Status: ready
- Target: pi-agent (`src/shared/scenarios/`, `src/scenario-profile/`, `src/subagent/`, `skills/`)
- Goal: [2027-01-leader-scenarios](../../../goals/2027-01-leader-scenarios/GOAL.md)

## Goal

Split who an agent works for from what it does:

- **Scenario**: a top-level session, driven by a human or started by agent-core. Never a subagent.
- **Role**: a subagent, resident or task. Never a top-level session.

Ship two leader scenarios, `sculptor-lead` and `code-lead`; code-writer, the-sculptor and
debugger become roles.

## Modules

| Module | Question it answers | Status |
|---|---|---|
| registry | What are `Scenario` and `Role`, and how are they registered? | ready |
| subagent | How does `subagent_spawn` select a role, and who may spawn what? | ready |
| goal | Where goals live and how leaders write and commit to them | ready |
| leaders | The `sculptor-lead` and `code-lead` scenarios | ready |

## Decisions

- Scenario and Role are separate types: each prompt, tool set and result contract serves one use.
- Goal conventions ship as a shared `goal-folder` skill: every leader type reads the same rules.

## Open questions

None.
