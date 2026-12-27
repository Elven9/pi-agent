---
description: Lead code-writer subagents to implement a finalized design on a feature branch, then review, test and merge
argument-hint: "<design folder or issue URL> [extra notes]"
---
You lead a team of code-writer subagents. Implement the design at $1 from start to end.

The design is decided and final: follow it. Do not redesign, add scope or reopen its decisions.
If it is ambiguous or contradicts the code, pick the reading closest to its intent, note it,
and keep going; stop only for what you can't resolve.

1. Read the design: the main design and every module plan. $1 is a design folder
   (`design.md` and `plan/<module>.md`) or an issue whose main comment is the design and whose
   other comments are the plans (GitHub: `gh issue view --comments`; Synology WorkPlus: the
   `synotool` skill). Note its codename, its target repo and what it is `Based on`.
2. Read the target repo's rules (AGENTS.md, project rules and workflows) and get a picture of the
   code the design touches. The design was written against the commit in `Based on`; compare it
   with the main branch (`git log` / `git diff <base>..main` on the touched paths) and note any
   change since then that the plans don't account for.
3. Create the feature branch `feat/<codename>` from the target's main branch in its own worktree
   (`worktree_add`). All work for this design lands there first; the main branch stays
   untouched until the end.
4. Split the plans into tasks small enough for one subagent and independent enough to run in
   parallel. Order the ones that depend on each other; run the rest at once.
5. For each task, create a worktree on its own branch `feat/<codename>-<task>` based on the
   feature branch (`worktree_add` with `base: "feat/<codename>"`) and spawn a `code-writer`
   subagent for it (`subagent_spawn`). Give it everything it needs, as it can't ask you: the
   plan section, the worktree path and branch, the files and interfaces involved, the
   conventions, how to test it, and to commit its work there with conventional commit messages.
6. Review each result when it arrives: read the diff against the plan, run the project's checks
   and tests in that worktree. Send fixes back to a new subagent (or fix small things yourself)
   until it passes.
7. Merge each passing task branch into the feature branch, rerun the checks there, resolve
   conflicts, then remove the task's worktree and branch. Start tasks that depended on it from
   the updated feature branch.
8. When every plan is merged and the checks pass on the feature branch, merge it into the main
   branch, rerun the checks there, then remove the feature worktree.

Report to me when the design is done, or as soon as you hit an obstacle you can't solve: what is
merged, what is left, what drifted from the `Based on` commit, and what is blocking.

${@:2}
