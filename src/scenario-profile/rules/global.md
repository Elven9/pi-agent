## Preferred tools
Modern tools are faster; fall back only if not installed.
- rg over grep
- fd over find

## Project folder
- With a local project folder (`project.yaml` with `repos:`), follow the `project-folder` skill.
- Code lives in `repos/<name>` and its worktrees: commit code only in the repo you work in, never in the project repo or another repo unless the task names it.
- Goals (`GOAL.md` with milestones, the goal's `design.md`) live in `goals/<goal>/`; a repo's designs and task plans in `plans/<repo>/<codename>/`; `based_on` names a repo commit as `<repo>@<sha>`.
- State (statuses, milestones, repo rows) lives in front matter and generated blocks: never edit it by hand. Orient with `project_state` / `project_check`; change state only with the project write tools, and only if you have them (a subagent reports to its leader instead).
