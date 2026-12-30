# Scenarios

A scenario is a fixed agent role. It sets the system prompt, the built-in tools, the rules and
the skills. Run one with `--scenario <name>`. Without `--scenario`, pi behaves as usual.

## Pick a scenario

- `code-writer`: write or change code and tests in the cwd. Use it for implementation tasks.
- `the-sculptor`: design partner for any area (system design, interfaces, data, infra,
  process). It frames the problem, weighs options and records what is settled; it does not
  change code. Its skills are started by you only (`/skill:design-docs` for design docs and module
  plans named by codename); it suggests one when it fits, e.g. when the cwd already has design docs.
  In the terminal it asks module- and detail-level questions with `ask_user`, a dialog where you
  pick an option with the arrow keys, add a note to it or type your own answer.
- `debugger`: investigate a bug: gather facts, or propose its potential root cause when asked.
  Reads the code, never changes it.

## Run

```sh
pi -p --scenario the-sculptor "How should scenarios share common rules?"
pi -p --scenario code-writer --project ./my-project "Fix the failing test in src/foo"
```

- An unknown name stops pi and lists the known names.
- Built-in tools are exactly the scenario's (table below). Tools from other extensions (MCP,
  personal) stay.
- Only shared skills and the scenario's own skills are loaded. Skills installed outside this
  package are left out unless the scenario includes them. A project's `skills.include` adds
  its skills on top.
- Combine it with `--project` to add project rules and commands on top.
- `code-writer` in a Go module (`go.mod`/`go.work` in the cwd or a parent) registers the gopls
  MCP server for codemode scripts (`mcp__gopls__go_*`) when `gopls` is installed; without it you
  get a warning and the session continues. Needs pi's MCP support (not `--no-mcp`).

## Results

In a session, a scenario only shapes the agent: there is no result tool. A subagent started with
a scenario reports with `send_to_leader`; its optional `detail` must match the scenario's
schema and is tagged with the scenario's `detailKind`.
