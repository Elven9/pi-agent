# Project state tools

Tools that read and change a project folder's goals and plans (the YAML front matter of
`goals/<goal>/GOAL.md`, `goals/<goal>/design.md`, `plans/<repo>/<codename>/design.md` and
`plan/<module>.md`). Local project folder only (`--project <dir>`); the write tools also need the
folder to be in a git repository, because they commit each change.

## Tools

| Tool | Params | Does |
|---|---|---|
| `project_state` | `goal?`, `repo?` | goals (status, milestones, repo rows), plans per repo (status, branch, modules with role), repos (cloned, branch, ahead/behind, dirty) |
| `project_check` | – | drift findings grouped by kind, fixable ones marked; changes nothing |
| `project_fix` | – | fixes the fixable findings (merged plan branch → design and open modules `implemented`; generated blocks and index files regenerated); commits `chore(project): fix drift` |
| `project_update` | `target`, `status?`, `decision?`, `repo?` | one validated state change; regenerates the blocks; commits `goal(<slug>): …` or `docs(<codename>): …` |
| `goal_create` | `slug`, `title`, `goal`, `done_when[]`, `repos?` | `goals/<YYYY-MM>-<slug>/GOAL.md` from the template, index row; commits |
| `plan_create` | `repo`, `title`, `goal?`, `codename?`, `based_on?`, `modules[]` | `plans/<repo>/<codename>/design.md` and `plan/<module>.md` skeletons (status `draft`); commits |
| `project_repo_add` | `remote`, `name?`, `branch?`, `path?` | `/project add` as a tool; commits `chore(project): add repo <name>` |
| `project_sync` | `names?` | `/project sync` as a tool; commits new ignore lines (`chore(project): ignore repos`) |

### project_check: merged plan branches

A `ready` or `implementing` design is reported `status-merged` when its branch (`branch`, else
`feat/<codename>`) is merged into the repo's default branch (local or `origin/`). The message says
how it was seen:

- `branch merged`: the branch (local or `origin/`) still exists, its tip is in the default
  branch and it has work of its own: a merge commit on the default branch's first-parent history
  has the tip as a second parent, or the tip is on that history (fast-forward) and differs from
  where the local branch was created (its reflog). A just-created branch without commits does not
  count.
- `merge commit <sha>`: the branch is gone (merged, then deleted) and a merge commit on the
  default branch's first-parent history has the subject `Merge branch '<branch>'` (optionally
  `… into <x>`), `Merge remote-tracking branch 'origin/<branch>'` or `Merge pull request #<n>
  from <owner>/<branch>`. The name matches whole: `feat/x-2` is not `feat/x`.

### project_update

- `target`: `{goal}`, `{goal, milestone}`, `{plan: "<repo>/<codename>"}` or `{plan, module}`.
- `status` follows the status lists: plan `draft → ready → implementing → implemented`, `blocked`
  and back, `dropped`; milestone `planned → active → done`, `dropped`; goal `active → done |
  dropped`. A design becomes `implemented` only when every module is `implemented` or `dropped`,
  and a goal `done` only when every milestone is `done` or `dropped`: set those first.
- `decision` (goal targets): appended as a bullet under `## Decisions` of `GOAL.md`.
- `repo: {name, need?, plan?}` (goal targets): adds or updates the goal's `repos[]` row; a new row
  needs `need`; `name` must be in `project.yaml`, `plan` must exist (a plan without a `goal`
  gets this goal).

### plan_create

- `codename` default: `<YYYY-MM>-<adjective>-<noun>`, free across every `plans/<repo>/`.
- `based_on` default: `<repo>@<HEAD of the clone>` (the repo must be cloned).
- `modules[].role` default `code-writer`.
- With `goal`, the goal's `repos[]` row of the repo gets the plan (a new row when every row of the
  repo already has a plan).

## Who gets them

- No project, or a remote project: none of the tools.
- A local project: `project_state` and `project_check` in every session (roles too).
- The write tools (`project_fix`, `project_update`, `goal_create`, `plan_create`,
  `project_repo_add`, `project_sync`) are opt-in: a scenario gets those in its `tools` list
  (sculptor-lead: all; code-lead: `project_fix`, `project_update`, `project_sync`). Without
  `--scenario` (a plain top-level session) all of them are on. Roles don't get them.

## Commits

- Only the paths the call wrote are staged and committed; anything else in the index stays out.
- The message ends with the trailer `Agent: <scenario or role, else pi> <session id>`.
- A held `index.lock` is retried 3 times (after 1s, 2s, 4s); after that the tool fails and the
  files stay written: commit them yourself.
- Nothing is pushed.
