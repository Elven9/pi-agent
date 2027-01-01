# Leader scenarios and subagent roles

- Status: active

## Goal
pi-agent uses one profile type for top-level sessions and subagents, so prompts mix both uses.
Split it into scenarios (top level) and roles (subagents), and ship two leaders that drive the
roles: a sculptor leader for designs and goals, a code leader for implementation.

## Done when
- `pi --scenario sculptor-lead` and `pi --scenario code-lead` start, and `--scenario` with a role name is refused.
- `subagent_spawn` takes `role` and refuses roles outside the leader's allowlist.
- agent-core starts its jobs with a leader scenario.

## Projects
| Project | What this goal needs there | Design | Status |
|---|---|---|---|
| pi-agent | Scenario and Role types, leader scenarios, goal-folder skill | [2027-01-north-kestrel](../../plans/2027-01-north-kestrel/design.md) | implementing |
| agent-core | Default job scenario changes from `code-writer` to a leader | — | todo |

## Decisions
- Roles never ask the user: they run without a human; questions go to their leader.

## Open questions
- Which leader should agent-core start by default, sculptor-lead or code-lead?
