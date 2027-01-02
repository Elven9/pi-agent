---
role: code-writer
status: ready
---
# Plan: host

## Responsibility

Defines how the RustFS container runs on the server: `hosts/server/compose.yml`, the `.env`
knobs, the root-credential files and the checks that guard the data path.

Does not: prepare or size the disk under `DATA_DIR` (operator), create buckets or users
