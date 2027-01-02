---
codename: 2026-12-ember-wren
status: implemented
repo: pi-agent
based_on:
  - pi-agent@5ebcf4e22540ffe885cafa08b41e7107bdf72e35 (release 0.21.0)
  - design 2026-12-tidal-badger@e957b34821bdbf5d2ffb21e02a8803e31e6c83e6
---
# pi-agent: nested subagents by depth

## Goal

Let a subagent spawn subagents, bounded by a depth budget like a depth-limited DFS. The user
sets the budget; an agent only follows it and can never raise it.

## Starting point (pi-agent 0.21.0)

- Every child runs with `PI_AGENT_SUBAGENT=1` and registers only `send_to_leader`: no nesting
  (`src/subagent/index.ts`, `protocol.ts`; v1 `docs/subagent-design.md`).
- Child sessions live in `<leader session dir>/subagents` and record a `pi-agent.parent` link
  (`src/shared/parent-link.ts`); both already work one level further down unchanged.
- `Scenario` has no depth field (`src/shared/scenarios/types.ts`).

## Module plans

<!-- pi-agent:generated modules -->
| Module | Summary | Role | Status |
|---|---|---|---|
| [depth](plan/depth.md) | – | code-writer | implemented |
<!-- /pi-agent:generated -->
