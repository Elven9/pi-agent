# Plan: depth

- Codename: 2026-12-ember-wren
- Status: implemented
- Design: [../design.md](../design.md)

## Responsibility

Decides the depth of this pi process, lets the user change it at the top level, records it, and
hands a child its depth. Does not spawn, cap or report anything (middle-agent) and draws nothing
beyond the `/depth` command output (ui).

