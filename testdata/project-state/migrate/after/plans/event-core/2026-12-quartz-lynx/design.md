---
codename: 2026-12-quartz-lynx
status: implemented
repo: event-core
based_on:
  - event-core@1a737be9c5658a2854671c69a9045f35633370b4 (release 0.3.0 plus birch-otter)
  - design 2026-12-iron-sparrow@32862e6
  - design 2026-12-slate-wren@32862e6
---
# event-core: worker pools for job dispatch

## Module plans
<!-- pi-agent:generated modules -->
| Module | Summary | Role | Status |
|---|---|---|---|
| [schema](plan/schema.md) | `pool` on `Job` and the lifecycle events; subject `job.run.{pool}.{kind}` | code-writer | implemented |
| [client](plan/client.md) | `WithPool` for `Push` and `Subscribe`; `Push` checks the target consumer exists | code-writer | implemented |
| [provision](plan/provision.md) | pools from config; one consumer per pool and kind; compose env | code-writer | implemented |
| [testkit](plan/testkit.md) | `WithPools` | code-writer | implemented |
| [exporter](plan/exporter.md) | `pool` label on job metrics | code-writer | implemented |
<!-- /pi-agent:generated -->

## Goal
Let the caller of `Push` choose which group of workers runs a job, e.g. jobs that must run on the
company machine go to pool `company`, others to the personal dev server. A worker (an agent-core
instance) receives only jobs of the pools it subscribes to. Workers of the same pool share its jobs.
