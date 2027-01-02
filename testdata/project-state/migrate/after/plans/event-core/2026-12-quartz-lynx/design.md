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
| Module | Plan | Status |
|--------|------|--------|
| schema: `pool` on `Job` and the lifecycle events; subject `job.run.{pool}.{kind}` | [schema](plan/schema.md) | implemented |
| client: `WithPool` for `Push` and `Subscribe`; `Push` checks the target consumer exists | [client](plan/client.md) | implemented |
| provision: pools from config; one consumer per pool and kind; compose env | [provision](plan/provision.md) | implemented |
| testkit: `WithPools` | [testkit](plan/testkit.md) | implemented |
| exporter: `pool` label on job metrics | [exporter](plan/exporter.md) | implemented |

## Goal
Let the caller of `Push` choose which group of workers runs a job, e.g. jobs that must run on the
company machine go to pool `company`, others to the personal dev server. A worker (an agent-core
instance) receives only jobs of the pools it subscribes to. Workers of the same pool share its jobs.
