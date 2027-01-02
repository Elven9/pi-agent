# event-core
Owns the event contract of the agent infra: protobuf events and job payloads, a small Go client
(`Connect`, `Push`, `Subscribe`, `Watch`) so other repos never touch NATS, stream and consumer
provisioning, a metrics exporter, and the NATS deployment. Code: `github.com/Elven9/event-core`.

## Milestones (oldest first)

<!-- pi-agent:generated plans -->
| Codename | Title | Status | Goal | Modules |
|---|---|---|---|---|
| [2026-12-quartz-lynx](2026-12-quartz-lynx/design.md) | event-core: worker pools for job dispatch | implemented | – | 1/1 |
<!-- /pi-agent:generated -->
