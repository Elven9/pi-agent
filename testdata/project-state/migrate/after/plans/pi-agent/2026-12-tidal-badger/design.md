---
codename: 2026-12-tidal-badger
status: implemented
repo: pi-agent
based_on:
  - pi-agent@6c378b02bb84aa7c0fd248329a6ad17d15e9cda1 (release 0.20.0), incl. its in-repo designs `docs/subagent-design.md` (v1 task subagents, implemented) and `docs/subagent-herd-design.md` (herd sketch, never built; this design replaces it)
  - pi 1.12.0 docs (`rpc.md`, `rpc-commands.md`, `rpc-extension-ui.md`, `json.md`, `cli.md`)
---
# pi-agent: long-lived subagents

## Goal

A leader pi session keeps subagents alive across several tasks, manages their lifecycle and
chats with them both ways over pi's RPC protocol. Builds on the v1 one-shot `task` subagents,
which stay as they are.


## Architecture

Everything stays in the subagent extension (`src/subagent/`); `task` children are unchanged.

Data flow: leader tool → resident-manager → RPC `prompt`/`steer`/`follow_up`/`abort` → child;
child `send_to_leader` (or its last text) → RPC event stream → resident-manager → leader inbox →
`subagent-message` custom message (wakes the leader).

## Modules

<!-- pi-agent:generated modules -->
| Module | Summary | Role | Status |
|---|---|---|---|
| [records](plan/records.md) | What is written to the leader session for a resident, and what state does a branch's records imply after a restart? | code-writer | implemented |
| [resident-manager](plan/resident-manager.md) | Which process (if any) runs each resident, in which state, and how do messages reach it? | code-writer | implemented |
| [child](plan/child.md) | How does a resident agent receive leader messages and answer them? | code-writer | implemented |
| [leader-tools](plan/leader-tools.md) | What can the leader model do with residents (spawn, send, abort, kill, look up)? | code-writer | implemented |
| [ui](plan/ui.md) | How does the user see and control residents (widget, footer, `/agent`)? | code-writer | implemented |
<!-- /pi-agent:generated -->

Build order: records → child → resident-manager → leader-tools → ui.
