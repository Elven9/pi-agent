---
codename: 2026-12-cedar-marten
status: ready
repo: agent-core
based_on:
  - agent-core (no commits yet; only `go.mod`, the design comes before the code)
  - event-core@3cc2353d6621ef781109e8835ea681dec16b36ec (release v0.4.0)
  - design 2026-12-quartz-lynx@239326f
  - design 2026-12-birch-otter@37b5dbe
  - design 2026-12-slate-wren@32862e6
---
# agent-core M1: job intake, worker slots and local runtime env

## Module plans
<!-- pi-agent:generated modules -->
| Module | Summary | Role | Status |
|---|---|---|---|
| [config](plan/config.md) | What does one agent-core instance serve, with which limits and env? | code-writer | ready |
| [intake](plan/intake.md) | How do jobs get from event-core into agent-core? | code-writer | ready |
| [dispatch](plan/dispatch.md) | Who runs a job, in which slot, and how does it end? | code-writer | ready |
| [runtime](plan/runtime.md) | What is an execution env, independent of where it lives? | code-writer | ready |
| [runtime-local](plan/runtime-local.md) | How is an env made on this machine (folder, copy, env vars, child process)? | code-writer | ready |
| [piagent](plan/piagent.md) | How is pi started, and what do its JSON events say (log, activity, verdict)? | code-writer | ready |
| [viewer](plan/viewer.md) | Where can the operator watch an agent live? (a rex window per agent) | code-writer | ready |
| [status](plan/status.md) | What is running right now, and what just ended? | code-writer | ready |
| [app](plan/app.md) | – | code-writer | ready |
| [tui](plan/tui.md) | – | code-writer | ready |
<!-- /pi-agent:generated -->
