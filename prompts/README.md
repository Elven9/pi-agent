# Prompt templates

Markdown files used as `/name` commands in interactive pi (see pi's
`docs/prompt-templates.md`). Only direct `*.md` children are loaded; this README is excluded in
`package.json` (`pi.prompts`).

Scenario and role system prompts live with their profile in `src/shared/profiles/`
(`prompts/<name>.md` there), not here. The `lead-code-writer` template became the `code-lead`
scenario (`src/shared/profiles/scenarios/code-lead.ts`).
