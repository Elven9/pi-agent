# pi-agent
Extensions to pi: scenarios, projects and the flags they add (`--scenario`, `--project`, `--tags`).
Code: `~/projects/agents-infra/repos/pi-agent` (installed from `github.com/Elven9/pi-agent`). Earlier designs live in that repo's `docs/`.

## Milestones (oldest first)
| # | Milestone | Delivers | Status | Builds on |
|---|-----------|----------|--------|-----------|
| 1 | [tidal-badger](2026-12-tidal-badger/) | Long-lived subagents managed by the leader over pi RPC | implemented | pi-agent 0.20.0 |
| 2 | [ember-wren](2026-12-ember-wren/) | Subagents that spawn subagents within a user-set depth budget | implemented | tidal-badger, pi-agent 0.21.0 |
| 3 | [north-kestrel](2027-01-north-kestrel/) | Scenarios for top-level leaders, roles for subagents; a leader for cross-project goals | implemented | ember-wren, pi-agent 0.22.0 |
