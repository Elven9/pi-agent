# quartz-lynx: worker pools
Status: implemented · Target repo: event-core · Builds on: iron-sparrow, slate-wren, birch-otter

**What it does:** Lets the caller of `Push` pick a pool of workers for a job; workers get only the pools they subscribe to and share each pool's jobs.
**Modules:** schema, client, provision, testkit, exporter
**Read next:** [design.md](design.md) · plans in [plan/](plan/)
