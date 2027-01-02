# agent-core M1: job intake, worker slots and local runtime env

- Codename: 2026-12-cedar-marten
- Status: ready
- Target: agent-core (`~/projects/agents-infra/repos/agent-core`, module `github.com/Elven9/agent-core`)
- Based on: agent-core (no commits yet; only `go.mod`, the design comes before the code);
  event-core@3cc2353d6621ef781109e8835ea681dec16b36ec (release v0.4.0); design 2026-12-quartz-lynx@239326f;
  design 2026-12-birch-otter@37b5dbe; design 2026-12-slate-wren@32862e6

## Module plans
| Module | Question it answers | Plan | Status |
|--------|---------------------|------|--------|
| config | What does one agent-core instance serve, with which limits and env? | [config](plan/config.md) | ready |
| intake | How do jobs get from event-core into agent-core? | [intake](plan/intake.md) | ready |
| dispatch | Who runs a job, in which slot, and how does it end? | [dispatch](plan/dispatch.md) | ready |
| runtime | What is an execution env, independent of where it lives? | [runtime](plan/runtime.md) | ready |
| runtime-local | How is an env made on this machine (folder, copy, env vars, child process)? | [runtime-local](plan/runtime-local.md) | ready |
| piagent | How is pi started, and what do its JSON events say (log, activity, verdict)? | [piagent](plan/piagent.md) | ready |
| viewer | Where can the operator watch an agent live? (a rex window per agent) | [viewer](plan/viewer.md) | ready |
| status | What is running right now, and what just ended? | [status](plan/status.md) | ready |
