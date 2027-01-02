# Add a scenario or a role

A scenario runs a top-level session (`--scenario <name>`); a role runs only as a subagent,
spawned by a leader, and reports a checked `detail`.

1. Write the system prompt in `src/shared/profiles/prompts/<name>.md`; only this profile's
   definition may import it.
2. For a scenario, create `src/shared/profiles/scenarios/<name>.ts` with `defineScenario({ ... })`:
   `name`, `systemPrompt` (`import systemPrompt from "../prompts/<name>.md"`), `tools`, and
   optional `roles` it may spawn, start `depth` and `disabledTools` (extension tools to turn off,
   e.g. `worktree_add`). For a role, create
   `src/shared/profiles/roles/<name>.ts` with `defineRole({ ... })` instead, adding a one-line
   `description`, `detailKind` (`<name>/v1`) and a TypeBox object `detailSchema`.
   Register it in `src/shared/profiles/index.ts` (the `SCENARIOS` or `ROLES` list).
3. If it needs short, always-on rules, write them as `- ` bullets in
   `src/shared/profiles/rules/<name>.md` and set `rules` (`import rules from
   "../rules/<name>.md"`). They open the profile's `<rules>` section as written; the global
   rules (`src/scenario-profile/rules/global.md`) follow in `<global_rules>` and give way to them.
4. If it needs its own skills, put them in `skills/<name>/<skill>/SKILL.md`; they are loaded
   automatically, together with the shared `skills/<skill>/`. Skill folder names must be unique,
   and a role's folder holds no manual-only skill (`disable-model-invocation: true`).
   Skills installed outside this package (e.g. `~/.agents/skills/agent-browser`) and other
   profiles' skills are excluded unless listed by name in `allowedSkills`; the project's
   `skills.include` then narrows them (see `skills/README.md`).
5. Describe a scenario in `src/agent-docs/docs/scenario.md`; a role is listed in the subagent
   docs from its `description`.
6. When changing an existing role's `detailSchema`, bump the version in `detailKind`
   (`<name>/v2`).
7. Add or update tests next to the code (`*.test.ts`).
8. Run `npm run check`; it must pass (it also rebuilds `dist/`).
9. Try it: a scenario in one real session with `pi --scenario <name>`; a role in one subagent
   run spawned from a leader (never with `--scenario`).
