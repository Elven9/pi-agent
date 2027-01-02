# event-core
Owns the event contract of the agent infra: protobuf events and job payloads, a small Go client
(`Connect`, `Push`, `Subscribe`, `Watch`) so other repos never touch NATS, stream and consumer
provisioning, a metrics exporter, and the NATS deployment. Code: `github.com/Elven9/event-core`.

## Milestones (oldest first)
| # | Milestone | Delivers | Status | Builds on |
|---|-----------|----------|--------|-----------|
| 1 | [iron-sparrow](2026-12-iron-sparrow/) | v0.1: event contract, job client API, single-node NATS | implemented | – |
| 2 | [slate-wren](2026-12-slate-wren/) | Code implementation and research job kinds, review requests | implemented | iron-sparrow |
| 3 | [amber-swift](2026-12-amber-swift/) | WebSocket transport for remote clients, outcome retry | implemented | slate-wren |
| 4 | [birch-otter](2026-12-birch-otter/) | pi agent options (scenario, project, prompt) in job requests | implemented | slate-wren |
| 5 | [quartz-lynx](2026-12-quartz-lynx/) | Worker pools for job dispatch (v0.4.0) | implemented | iron-sparrow, slate-wren, birch-otter |
