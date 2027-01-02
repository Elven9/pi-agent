# Layout: issue

The design lives in the comments of one issue: a GitHub issue or a Synology WorkPlus issue. The
user gives the issue (URL or number); ask for it if not.

## Comments

- **Main comment**: the whole `design.md` (front matter, goal, scope, architecture, plan table).
  Issues have no state tools: put the front matter in a ```` ```yaml ```` fence at the top of the
  comment (a bare `---` block renders as a rule) and edit its `status` by hand.
- **One comment per module plan**: the plan, starting with the same fenced front matter (its
  `role` and `status`, plus the `codename`) and a link to the main comment.
- After you post the plans, update the plan table in the main comment with a link to each plan
  comment.
- Update comments in place when the design changes; do not post new copies. Post a new comment
  only for a new plan. Keep the comment links (URL or comment id) in the main comment's plan
  table so you can find them again.
- To continue a design, read the issue and all its comments first; the main comment is the one
  whose front matter has the codename and `repo`.
- Comments are markdown; keep each one self-contained (no relative file links).

## Tools

- **GitHub**: the `gh` CLI. Read with `gh issue view <n> --comments`; post with
  `gh issue comment <n> --body-file <file>`; edit a comment with
  `gh api -X PATCH repos/<owner>/<repo>/issues/comments/<id> -F body=@<file>`.
- **Synology WorkPlus**: the `synotool` CLI. Learn how to read, post and edit issue comments
  from its own help (`synotool docs`, `synotool -h`) before the first call. It exists only on
  work machines: if the CLI is not there, say so and give the user the comment bodies to post.

Write each comment body to a temp file first (outside any repo) and post from it, so the
markdown is not mangled by the shell. Tell the user the link of every comment you posted or
edited.
