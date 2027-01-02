# Fetch engine v0.1: synchronous fetch core

- Codename: 2026-12-cobalt-kestrel
- Status: implemented
- Target: fetching-engine
- Based on: fetching-engine@2ecaec640; Reader survey notes in [../survey/](../survey/)

High-level architecture. Interfaces, error codes and detailed behavior live in the module plans:

| Module | Covers | Plan |
|---|---|---|
| API server | Routes, request / response, storage modes, text encoding | [plan/api-server.md](plan/api-server.md) (implemented) |
| Admission | Validation, profile file, routing → `Task` | [plan/admission.md](plan/admission.md) (implemented) |
| Scheduler | Rate limits, concurrency, retries; `FetchResult` | [plan/scheduler.md](plan/scheduler.md) (implemented) |
| Executor | One attempt → `AttemptResult`; backends: Reader, HTTP | [plan/executor.md](plan/executor.md) (implemented) |
| Blob store | Opaque refs, local filesystem implementation | [plan/blob-store.md](plan/blob-store.md) (implemented) |
| Identity / secrets | Static; key-value secrets file read at startup (part of the executor plan) | [plan/executor.md#secrets](plan/executor.md#secrets) (implemented) |

## Goal

The fetch engine is a request management system. It decides **whether, when, how often, and as
whom** a fetch happens, and what happens to the result. Fetching itself is split by content
type:

- **Documents** (web pages, PDF, Word / Excel / PowerPoint, XML feeds / sitemaps) are delegated
  to a self-hosted [Jina Reader](../survey/jina-reader.md). Reader handles
  the fetching, rendering and conversion to markdown.
- **Data and API requests** (JSON, CSV, other non-HTML text, and any non-GET method such as POST)
  are fetched by the engine itself with its own HTTP backend. The raw body is returned without
  conversion.

A caller sends a target URL and options in one synchronous HTTP call. It gets back flags it
can use to handle errors and retry at the application level, and either a blob ref (`stored`)
or the content inline (`transient`). Text is always returned as UTF-8. Async jobs are not part of v0.1.

## Architecture

    caller
      │  HTTP (sync)
      ▼
    API handler ── req ──► Admission.Build ── Task ──┐
      │                                              │
      │ Submit(ctx, Task) → (<-chan FetchResult, err)▼
      ├──────────────────────────────────────► Scheduler ── queue / rate limit / slots / retry
      │                                              │ Start(ctx, Task, Lease) → <-chan AttemptResult
      │                                              ▼
      │                                         Executor ──┬─► Reader adapter ──► Reader   (documents)
      │                                                    └─► HTTP backend ──► origin   (data / POST)
      │ final FetchResult
      ▼
    stored? → Blob store.Put → response

Each component answers a single question:

| Component | Question | Hands on |
|---|---|---|
| API handler | What did the caller ask for, and how do they get the answer? | generates the request ID, builds via Admission, submits to the Scheduler with the request context, waits on the result channel, writes `stored` results to the blob store |
| Admission | Is this request valid, and where does it go? | an immutable `Task` (no context, no side effects), or a refusal |
| Scheduler | When may it run, and should it run again? | starts an Executor attempt with the context and a `Lease`; on a retryable result, queues `Task.Next()`; otherwise builds the final `FetchResult` (its own type) and sends it |
| Executor | How does this one attempt run? | one `AttemptResult` on a channel: facts of one attempt, no retry decision, no storage |
| Blob store | Where do stored bytes live? | an opaque ref |

**Context passing.** Admission never sees a context. The API handler submits the task together
with the HTTP request's context. The Scheduler keeps them together while the task is queued or in
backoff, and passes the same context to the Executor. A client disconnect therefore removes a
queued task, stops a backoff wait, or cancels a running backend call.
