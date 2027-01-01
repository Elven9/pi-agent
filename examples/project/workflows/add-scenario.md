# Add a scenario

1. Write the system prompt in `src/shared/profiles/prompts/<name>.md`; only this profile's
   definition may import it.
2. Create `src/shared/profiles/scenarios/<name>.ts` with `defineScenario({ ... })`: `name`,
   `systemPrompt` (`import systemPrompt from "../prompts/<name>.md"`), `tools`. For a subagent,
   create `src/shared/profiles/roles/<name>.ts` with `defineRole({ ... })` instead, adding a
   one-line `description`, `detailKind` (`<name>/v1`) and a TypeBox object `detailSchema`.
   Register it in `src/shared/profiles/index.ts` (the `SCENARIOS` or `ROLES` list).
3. If it needs short, always-on rules, write them as `- ` bullets in
   `src/shared/profiles/rules/<name>.md` and set `rules` (`import rules from
   "../rules/<name>.md"`). They open the scenario's `<rules>` section as written; the global
   rules (`src/scenario-profile/rules/global.md`) follow in `<global_rules>` and give way to them.
4. If it needs its own skills, put them in `skills/<name>/<skill>/SKILL.md`; they are loaded
   automatically, together with the shared `skills/<skill>/`. Skill folder names must be unique.
   Skills installed outside this package (e.g. `~/.agents/skills/agent-browser`) are excluded
   unless listed by name in `externalSkills.include` (see `skills/README.md`).
5. When changing an existing role's `detailSchema`, bump the version in `detailKind`
   (`<name>/v2`).
6. Add or update tests next to the code (`*.test.ts`).
7. Run `npm run check`; it must pass (it also rebuilds `dist/`).
8. Do one real session with `pi --scenario <name>` and one subagent run with that scenario.
