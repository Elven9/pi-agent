# pi-agent: scenarios for top-level leaders, roles for subagents

- Codename: 2027-01-north-kestrel
- Status: implemented
- Target: pi-agent (`~/.pi/agent/git/github.com/Elven9/pi-agent`, `src/shared/scenarios/`,
  `src/scenario-profile/`, `src/subagent/`, `skills/`, `go/pkg/session-parser/`)
- Based on: pi-agent@0022e6678c6691d52c0420cc598f22a92f7ada75 (release 0.22.0); design
  [2026-12-ember-wren](../2026-12-ember-wren/design.md)@76b620f

## Goal

Split who an agent works for from what it does:

- **Scenario**: a top-level session, driven by a human in the TUI or started by the agent infra
  (agent-core). Never a subagent.
- **Role**: a subagent, resident or task. Never a top-level session.

Ship two leader scenarios, with short prompts to start from:

- **`sculptor-lead`**: designs with the user and owns goals across several projects: keeps the
