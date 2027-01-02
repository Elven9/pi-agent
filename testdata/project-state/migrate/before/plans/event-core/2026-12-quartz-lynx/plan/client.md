# client

- Codename: 2026-12-quartz-lynx
- Status: implemented
- Main design: [design.md](../design.md)

## Responsibility
Lets a caller push a job to a pool and a worker subscribe to a pool. Copies the pool into
lifecycle events. Does not choose pools, list them, or filter `Watch` by pool.

## Interface
```go
