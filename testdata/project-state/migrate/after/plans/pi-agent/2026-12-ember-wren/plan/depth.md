---
role: code-writer
status: implemented
---
# Plan: depth

## Responsibility

Decides the depth of this pi process, lets the user change it at the top level, records it, and
hands a child its depth. Does not spawn, cap or report anything (middle-agent) and draws nothing
beyond the `/depth` command output (ui).

