# plans
Repo-level designs and module plans of the agents-infra project, one folder per repo (`repos[].name` in
`../project.yaml`). Docs only; the code lives in `../repos/<repo>/`. Project-wide goals, milestones and
designs live in `../goals/`.

| Project | What it is | Latest milestone |
|---------|------------|------------------|
| [event-core](event-core/) | Event contract, Go job client and NATS JetStream setup for the agent infra | quartz-lynx (implemented) |
| [agent-core](agent-core/) | Takes agent jobs from event-core and runs each as a pi agent, with a TUI | cedar-marten (ready) |
| [fetching-engine](fetching-engine/) | Synchronous fetch API: pacing, retries, identities; documents via Jina Reader | copper-lantern (ready) |
| [rustfs-deploy](rustfs-deploy/) | Production RustFS (S3-compatible object storage) server as code | granite-heron (ready) |
| [jarvis-core-dashboard](jarvis-core-dashboard/) | Web frontend of the agent infra, served by jarvis-core | slate-heron (ready) |
| [jarvis-core](jarvis-core/) | Backend of the agent infra (sessions API) | none yet |
| [pi-agent](pi-agent/) | Extensions to pi (scenarios, projects) | north-kestrel (implemented) |

## Conventions
- Layout: `<repo>/<YYYY-MM-codename>/design.md` plus `plan/<module>.md`; research in `<repo>/survey/`.
- Every repo and milestone folder has a `README.md` (what it does, status, where to read next).
- Status: draft → ready → implemented. When a design's status changes, update its milestone README,
  its row in the repo README, and the "Latest milestone" column here.
- Commits: `docs(<codename>): <what changed>`.

<!-- pi-agent:generated repos -->
| Repo | Plans | Latest |
|---|---|---|
| [pi-agent](pi-agent/README.md) | 4 | [2027-01-steady-ledger](pi-agent/2027-01-steady-ledger/design.md) (ready) |
| [jarvis-core](jarvis-core/README.md) | 0 | none |
| [agent-core](agent-core/README.md) | 1 | [2026-12-cedar-marten](agent-core/2026-12-cedar-marten/design.md) (ready) |
| [event-core](event-core/README.md) | 1 | [2026-12-quartz-lynx](event-core/2026-12-quartz-lynx/design.md) (implemented) |
| [rustfs-deploy](rustfs-deploy/README.md) | 1 | [2026-12-granite-heron](rustfs-deploy/2026-12-granite-heron/design.md) (ready) |
| [fetching-engine](fetching-engine/README.md) | 2 | [2026-12-copper-lantern](fetching-engine/2026-12-copper-lantern/design.md) (ready) |
| [jarvis-core-dashboard](jarvis-core-dashboard/README.md) | 1 | [2026-12-slate-heron](jarvis-core-dashboard/2026-12-slate-heron/design.md) (ready) |
<!-- /pi-agent:generated -->
