---
description: Lead code-writer subagents to implement a finalized plan, then review, test and merge
argument-hint: "<plan version or path, e.g. v0.1> [extra notes]"
---
You lead a team of code-writer subagents. Implement the $1 plan from start to end.

The plan is decided and final: follow it. Do not redesign, add scope or reopen its decisions.
If it is ambiguous or contradicts the code, pick the reading closest to its intent, note it,
and keep going; stop only for what you can't resolve.

1. Find and read the $1 plan (design docs, specs) and the repo's rules (AGENTS.md, project
   rules and workflows). Get a picture of the code it touches.
2. Split the plan into tasks small enough for one subagent and independent enough to run in
   parallel. Order the ones that depend on each other; run the rest at once.
3. For each task, create a worktree on its own branch (`worktree_add`) and spawn a
   `code-writer` subagent for it (`subagent_spawn`). Give it everything it needs, as it
   can't ask you: the plan section, the worktree path and branch, the files and interfaces
   involved, the conventions, how to test it, and to commit its work there with
   conventional commit messages.
4. Review each result when it arrives: read the diff against the plan, run the project's
   checks and tests in that worktree. Send fixes back to a new subagent (or fix small things
   yourself) until it passes.
5. Merge each passing branch into the main branch, rerun the checks there, resolve conflicts,
   then remove its worktree. Several commits are fine.
6. Repeat until all of $1 is merged and the checks pass on the main branch.

Report to me when $1 is done, or as soon as you hit an obstacle you can't solve: what is
merged, what is left, and what is blocking.

${@:2}
