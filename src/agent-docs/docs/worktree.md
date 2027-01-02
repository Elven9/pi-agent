# Git worktrees

The worktree extension creates git worktrees and can confine a session to one of them.

## Tools and command

| Tool | `/worktree` | Does |
|---|---|---|
| `worktree_list()` | `list` | Worktrees of every repo in the workspace (the cwd's repo, the repos in its direct subfolders and the local project's cloned `repos`). `*` marks the one the session works in: the entered worktree, else the checkout of the cwd. |
| `worktree_add(branch, repo?, base?, enter?)` | `add <branch> [--repo <dir|name>] [--base <ref>] [--enter]` | Creates `<folder>/<repo>-wt/<branch, / as ->`. Checks out the local branch if it exists, else tracks `<remote>/<branch>`, else creates the branch from `base` (default: HEAD). |
| `worktree_enter(branch, repo?)` | `enter <branch> [--repo <dir|name>]` | Enters the branch's worktree for the rest of the session. |
| `worktree_remove(branch, repo?)` | `remove <branch> [--repo <dir|name>]` | Removes the worktree, keeps the branch. Fails with uncommitted changes, or while the session is in it. |
| `worktree_exit()` | `exit` | Leaves the entered worktree: tools run in the session's cwd again. Does nothing outside a worktree. |

- `repo` is a folder relative to the session's cwd (or absolute), or the `name` of one of the
  project's `repos` (used when no folder of that name exists). Without it: the entered
  worktree's repo, else the repo the cwd is in.
- `worktree_add` also adds `/.pi/` to the repo's `.git/info/exclude`, and gives the worktree a
  `.pi/settings.json` (a copy of the main checkout's, else this session's `project` entry) so
  pi started there finds the project. An existing file is never replaced.

## While a worktree is entered

- Relative paths of `read`, `write`, `edit`, `ls`, `grep` and `find` (no path: the worktree)
  and every `bash` command run in the worktree. Calls from codemode scripts too.
- `write` and `edit` outside the worktree (and the temp folder) are blocked. Reads and bash are not.
- The system prompt gets a `<worktree>` section saying so.
- The footer shows `wt:<branch>` in front of the cwd, dimmed like it (`wt:feat/login ~/repo (main)`).
- It is kept in the session: `/resume` and `/tree` restore it. A deleted worktree is left
  with a warning.

## Where worktrees go

The first that is set:

1. `"project": { ..., "worktreeDir": "..." }` in the session's `settings.json`
   (`~/.pi/agent/settings.json` or `.pi/settings.json`): relative to a local project's folder,
   else to the cwd.
2. `worktrees: { dir: .worktrees }` in the local project's `project.yaml`: relative to the project folder.
3. `"worktree": { "dir": "~/worktrees" }` in the session's `settings.json`: relative to the cwd.
4. `"worktree": { "dir": "..." }` in the target repo's own `<repo>/.pi/settings.json` (its main
   checkout): relative to that repo. Read when a worktree is added.
5. `.pi/worktree` in the local project's folder (next to `project.yaml`), else in the cwd.

`~` is expanded. An invalid `worktree` entry in the session's settings stops pi with
`[pi-agent] <message>`; an invalid one in the repo's settings fails `worktree_add`, naming the file.
