---
codename: 2027-01-north-kestrel
status: implemented
repo: pi-agent
based_on:
  - pi-agent@0022e6678c6691d52c0420cc598f22a92f7ada75 (release 0.22.0)
  - design 2026-12-ember-wren@76b620f
---
# pi-agent: scenarios for top-level leaders, roles for subagents

## Goal

Split who an agent works for from what it does:

- **Scenario**: a top-level session, driven by a human in the TUI or started by the agent infra
  (agent-core). Never a subagent.
- **Role**: a subagent, resident or task. Never a top-level session.

Ship two leader scenarios, with short prompts to start from:

- **`sculptor-lead`**: designs with the user and owns goals across several projects: keeps the

## Module plans

<!-- pi-agent:generated modules -->
| Module | Summary | Role | Status |
|---|---|---|---|
| [goal](plan/goal.md) | – | code-writer | implemented |
<!-- /pi-agent:generated -->
