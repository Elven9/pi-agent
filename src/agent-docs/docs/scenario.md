# Scenarios

A scenario is a fixed setup for a top-level session: the system prompt, the tools, the rules,
the skills and the roles it may spawn. Run one with `--scenario <name>`. Without `--scenario`,
pi behaves as usual.

Scenarios run only at the top level (the TUI, `-p`, an agent-core job). Roles (code-writer,
the-sculptor, debugger) run only as subagents, spawned by a leader: see
`pi --pi-agent-docs subagent`. `--scenario` with a role name is refused.

## Pick a scenario

- `sculptor-lead`: design lead. Works with you on designs and on goals that span several
  repos; keeps a `the-sculptor` resident per repo of the project and spawns `debugger` tasks; it does not
  implement. Its skills are started by you only (`/skill:design-docs` for design docs and module
  plans named by codename, kept in `plans/<repo>/<codename>/` of the project folder, with a goal's
  project-wide design in `goals/<goal>/design.md`); it suggests one when it fits.
  In the terminal it asks module- and detail-level questions with `ask_user`, a dialog where you
  pick an option with the arrow keys, add a note to it or type your own answer.
- `code-lead`: implements a finalized design (a plan folder `plans/<repo>/<codename>/` or an
  issue URL) by leading `code-writer` tasks (or the role a plan's `Role:` names) on a feature branch in worktrees of the target repo, then reviews, tests and merges it, or opens a pull
  request when asked (`pr`). It has no `ask_user` and reports obstacles instead, so it also runs
  unattended.

Both follow the shared `project-folder` skill for the `--project` folder: its code repos are the
`repos` entries of `project.yaml`, cloned into `repos/<name>/` (`/project sync`), and code is
committed only there, never in the project repo. Goal and plan state (statuses, milestones, a
goal's repos) lives in front matter and changes only through the project state tools
(`project_update`, `goal_create`, `plan_create`, `project_fix`), which regenerate the indexes and
commit. When the work is a goal (`goals/` of the project folder), a repo's row shows its plan's
status; once sculptor-lead sets a design `ready`, you run `code-lead` on it, which marks its
modules and the design `implementing` and `implemented` as they merge.

## Run

```sh
pi --scenario sculptor-lead --project ~/myplan
pi -p --scenario code-lead --project ./my-project "Implement the design in plans/pi-agent/2027-01-north-kestrel, open a pr"
```

- An unknown name stops pi and lists the known names.
- Built-in tools are exactly the scenario's (table below). Tools from other extensions (MCP,
  personal) stay, except the ones its `disabledTools` turns off (they stay off even when their
  extension turns them on later).
- Skills: shared skills and the scenario's (or role's) own skills are always loaded. Other
  skills (installed outside pi-agent, or in another profile's folder) come from the profile's
  allowlist (`allowedSkills`) and the project's `skills.include`:
  - a scenario gets every skill the project includes; its allowlist only when the project sets
    no `skills.include` (or there is no project),
  - a role gets its allowlist, narrowed to the project's skills when the project sets them;
    a skill it does not allow never reaches it,
  - an allowlisted skill follows these rules even in the profile's own folder; names that are
    not installed are ignored.
- Combine it with `--project` to add project rules and commands on top.
- `code-lead` in a Go module (`go.mod`/`go.work` in the cwd or a parent) registers the gopls
  MCP server for codemode scripts (`mcp__gopls__go_*`) when `gopls` is installed; without it you
  get a warning and the session continues. Needs pi's MCP support (not `--no-mcp`).

## Results

A scenario only shapes the agent: there is no result tool. It talks to you, or writes its output
(e.g. into a goal's `results/`). Result contracts (`detail`, `detailKind`) belong to roles.
