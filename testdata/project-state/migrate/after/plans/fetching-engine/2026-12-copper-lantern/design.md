---
codename: 2026-12-copper-lantern
status: ready
repo: fetching-engine
based_on:
  - fetching-engine@2ecaec640
  - design 2026-12-cobalt-kestrel@2e078b134
  - Reader survey notes in [../survey/](../survey/)
---
# Fetch engine v0.2: build, deploy, logging and metrics

v0.2 makes the v0.1 engine shippable and observable: a container build and deployment, a logging
policy, and Prometheus metrics. Request handling (admission, scheduling, execution, storage) is
unchanged from [v0.1 (2026-12-cobalt-kestrel)](../2026-12-cobalt-kestrel/design.md); this document only covers what v0.2 adds or changes.

<!-- pi-agent:generated modules -->
| Module | Summary | Role | Status |
|---|---|---|---|
| [build-deploy](plan/build-deploy.md) | Dockerfile (linux/amd64, built locally), local Reader image build, Compose deployment with Reader, container healthcheck, CI checks | code-writer | ready |
| [logging](plan/logging.md) | Level policy, standard fields, event catalog, request summary line, redaction | code-writer | ready |
| [metrics](plan/metrics.md) | Ops listener (`/metrics`, `/healthz`), metric catalog, instrumentation hooks in the API handler and Scheduler | code-writer | ready |
<!-- /pi-agent:generated -->

## Goal

An operator can:

1. Build one image locally from the repo and run the engine plus Reader with one
   `docker compose up` on any Docker host.
2. Tell from the logs, without debug level, what each request did (one summary line per
   request) and which lines need action (`error` = act, `warn` = watch, `info` = record).
3. Answer from Prometheus: how many requests succeed or fail and why, how many are refused at
   admission, how deep the queues are and how long tasks wait, how full the pools are, and how
   often and why the engine retries.

| Part | Question it answers |
|---|---|
| Image | What exactly runs? (one static binary, version and revision baked in) |
| Compose deployment | How do engine and Reader run together, with config, secrets and blobs? |
| Ops listener | Is the process alive, and what are its numbers? |
| `internal/metrics` | How do engine events become Prometheus series? It is the only package that imports the Prometheus client |
| Observers | What happened? Narrow interfaces declared by `api` and `scheduler`; no-op by default |
| Logging policy | Which events are logged, at which level, with which fields? |
