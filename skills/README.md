# Skills

One directory per skill, each with a `SKILL.md` (see pi's `docs/skills.md`). Keep the
directory name equal to the skill's `name` so other Agent Skills tools accept it too.

```
skills/<skill>/SKILL.md                shared skill: loaded for every scenario
skills/<skill>/references/…            optional files the skill points to (relative paths)
skills/<group>/<skill>/SKILL.md        grouped skill: shared, only organized in a folder
skills/<scenario>/<skill>/SKILL.md     profile skill: that scenario or role (and profiles allowing it)
```

`<group>` is listed in `SKILL_GROUPS` (`src/scenario-profile/skill-layout.ts`), e.g. `synology/`; prefix its
skill names with the group (`synology-deploy`), since pi has no skill namespaces. `<scenario>` is
a registered profile name, scenario or role (`src/shared/profiles/`). Any other top-level folder without a
`SKILL.md` fails the layout test, and skill folder names must be unique across shared, grouped and
scenario skills. Files directly in `skills/`, `skills/<group>/` or `skills/<scenario>/` (like
this README) are ignored.

pi loads all of them through the package manifest (`package.json` → `pi.skills`); under
`--scenario`, the scenario profile extension keeps the shared skills plus the scenario's, and
the allowed and project skills below.

## Allowed and external skills

Skills installed on the machine outside this package (`<agent dir>/skills`, `~/.agents/skills`)
and this package's skills in another profile's folder are excluded by default under a scenario
or role. A profile names the ones it may use in its allowlist, by skill name:

```ts
defineRole({ name: "debugger", /* … */ allowedSkills: ["golang", "agent-browser", "rex"] });
```

Allowed skills are kept in the prompt when installed, or added if pi's settings turned them
off; not installed ones are ignored. Whether an allowed skill is active depends on the project
(next section). Without `--scenario`, pi loads whatever its settings say
(`src/shared/external-skills.ts`, `src/scenario-profile/profile.ts` `skillActive`).

## Project skills

A project can list skills too (`project.yaml` → `skills.include`, by name): the project decides
which skills are relevant, a profile which ones it may use.

| Session | Skills besides the shared ones and the profile's own folder |
| --- | --- |
| no scenario | the project's (none set: everything pi loads) |
| scenario (lead) | every skill the project includes; its allowlist only when the project sets none |
| role (subagent) | its allowlist ∩ the project's; its whole allowlist when the project sets none |

A skill in the allowlist follows the table even in the profile's own folder (code-writer lists
its own `golang`, so a project without golang leaves it out). Project names are looked up here
first (any skill, also another profile's), then in the external folders. See README "Project
context".
