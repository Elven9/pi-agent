# Subagents

The subagent extension lets a pi session (the leader) hand self-contained tasks to subagents:
separate pi agents, each in its own process (`pi --mode rpc [--role <name>]`). With a role a
subagent gets that role's prompt, tools and result contract; without one it is a general pi agent
(pi's own prompt, all built-in tools and pi's docs), shown as `general`.
A subagent works in the background and reports once; its result lands in the leader's context.

## Tools (leader)

| Tool | Does |
|---|---|
| `subagent_spawn(task, role?, project?, cwd?, model?, thinking?)` | Starts a subagent and returns its ID (`a3`) at once. `role`: one of the roles this session may spawn (see Roles); left out: a general pi agent. The task must say everything: a subagent cannot ask questions. `cwd`: an existing folder it runs in, e.g. a worktree from `worktree_add` (absolute, `~`, or relative to the entered worktree, else the leader's cwd; default: the entered worktree, else the leader's cwd). `model`: exact `provider/id` of a model with credentials (default: the leader's); `thinking`: `off` … `max` (default: the leader's, clamped to the model). |
| `subagent_kill(id)` | Kills a running subagent; it ends with a `killed` result. |
| `subagent_restart(id)` | Runs a finished subagent's task again in a fresh subagent (new ID, same role, task, project, cwd, model and thinking level). |
| `subagent_get(ids, lines?, maxChars?)` | Shows results by ID: task, summary and structured detail, numbered lines. |
| `subagent_grep(pattern, ids?, context?)` | Finds results by regex, newest first. |

- Results arrive by themselves as `[subagent a3] <role> · <status> · <duration> · <cost>` messages and
  start a new turn when the leader is idle. Do not poll or wait for them. While you are busy, a
  finished subagent's result is already shown by `subagent_get` (marked `not delivered yet`).
- Statuses: `ok` and `error` from the subagent; `failed` (crashed or stopped without a result),
  `killed` and `aborted` (the leader session ended) written by the leader. The header adds
  `· restart of a2` and `· started by user` when they apply; a subagent the user starts is announced
  with a `[subagent a5] started by user` message. A result that did not
  finish by itself also repeats the task, for `subagent_restart`.
- A subagent runs with the model it was given (else the leader's), its role's prompt and tools (pi's own plus
  `codemode` without a role), and one extra tool: `send_to_leader`. With a role its `detail` must match
  the role's schema and is tagged with the role's `detailKind`. Only a middle agent (see Roles) also
  gets the task spawn tools.
- Subagents are codemode-only whatever the user's `codemode.mode` setting: their other tools are
  hidden from the model and called from codemode scripts; `send_to_leader` is called directly.

## Roles

- `role` must be in this session's allowlist; the `role` enum of `subagent_spawn` lists only those,
  each with its description:
  - a top-level session with a scenario (`--scenario`): the scenario's roles;
  - a top-level session without a scenario: every registered role;
  - a middle agent (a subagent that may spawn): its role's roles.
  Any other role fails with `Role "x" is not spawnable here`. Passing `scenario` instead of `role`
  fails with `Unknown parameter scenario: use role`.
- A general agent (`role` left out) is always spawnable, whatever the allowlist.
- General subagents never spawn: they run at depth 0 whatever the leader's depth. A subagent with a
  role gets the task spawn tools only when its depth is at least 1 and its role lists roles.
- The user (`/agent restart`), `subagent_restart` and a reviving resident use the recorded role
  without the allowlist: it was allowed at spawn. A recorded role that no longer exists fails with
  `Unknown role`.

## For the user

- A widget above the editor shows each running subagent's state and what it is doing (the
  `// intent:` line of its codemode scripts, else the tool and its input); the end of the footer's
  cwd line shows a count (`🤖 2 busy`). A finished subagent whose result waits for the leader
  to be idle stays listed as `waiting`.
- A result row shows the task (cut with `...` when long); `/agent a3` (or a click on the row in
  fullscreen mode) opens the whole result.
  Display only: never in the model's context or the session.
- `/agent` pages through all subagents (newest first), `/agent a3` shows one, `/agent grep <regex>`
  the matching results; `x` in the panel kills a running one. `/agent kill a3` and
  `/agent restart a3` do the same without the panel.

## Cost

- A result records what the subagent's session cost in USD (`costUsd`), summed from its session
  file when the result is made: model calls, tool results with usage, cache warming, compaction and
  branch summaries. It is shown in the result header, `/agent` and `subagent_get`. Not recorded
  when the leader has no session file (`--no-session`, so the subagent has none either) or for
  older results.
- The same usage is added to the leader's session as `usage` entries (`kind: "subagent"`, the
  agent ID as `note`), one per model the subagent used, so pi's footer and `/session` totals
  include subagents. A subagent's own session holds the same usage: add up a leader and not its
  subagents' sessions.

## Lifecycle

- Ending the session (`/exit`, `/new`, `/resume`, `/fork`, `/reload`) stops every subagent. `/new`
  and `/resume` ask first. Unfinished tasks get an `aborted` result in that session, written when
  it is next opened (also after a crash).
- Subagent sessions are saved in a `subagents/` folder next to the leader's session file. The
  leader records each child's session ID at spawn (`childSessionId` in `subagent-start`), and each
  child records its leader in a `pi-agent.parent` entry (`{ sessionId, agentId }`).
