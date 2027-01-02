---
codename: 2026-12-granite-heron
status: ready
repo: rustfs-deploy
based_on:
  - rustfs-deploy (empty repo, no commits yet)
  - survey notes in [survey/](../survey/)
  - rustfs source @5350a1586
  - image rustfs/rustfs:1.1.0 (sha256:2b7ab5b97481)
---
# RustFS production server (single node, single drive)

## Goal

Run one new production RustFS server as a container, defined as code in `rustfs-deploy`. This
design covers the server and its server-wide settings only. Buckets, retention and per-application
access are decided per application later; backup (restic) is the next milestone. Done when:

- `just up` on the server brings RustFS up from a fresh clone + `.env` + `secrets/`, and

## Module plans

<!-- pi-agent:generated modules -->
| Module | Summary | Role | Status |
|---|---|---|---|
| [host](plan/host.md) | – | code-writer | ready |
<!-- /pi-agent:generated -->
