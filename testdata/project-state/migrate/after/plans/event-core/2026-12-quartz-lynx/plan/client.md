---
role: code-writer
status: implemented
summary: "`WithPool` for `Push` and `Subscribe`; `Push` checks the target consumer exists"
---
# client

## Responsibility
Lets a caller push a job to a pool and a worker subscribe to a pool. Copies the pool into
lifecycle events. Does not choose pools, list them, or filter `Watch` by pool.

## Interface
```go
