# code-writer skills

Skills loaded only for the `code-writer` role (`src/shared/profiles/roles/code-writer.ts`).
This is a **role folder**: only subagents running this role load these skills; other scenarios
and roles leave them out unless they allow them (`allowedSkills`, see `skills/README.md`).

```
skills/code-writer/<skill>/SKILL.md     name: <skill>
```

- A role has no user to start a skill, so a role folder holds only model-invoked skills: never
  set `disable-model-invocation: true` here.
- Keep the directory name equal to the skill's `name`. Names must be unique across shared,
  grouped, scenario and role skills (pi has no namespaces; on collisions it keeps the first one).
- Every subfolder here needs a `SKILL.md`, or the skills layout test fails.
- Files directly in this folder (like this README) are ignored.
- pi without `--scenario` loads these too (through `package.json` → `pi.skills`), so say in `description`
  when a skill applies, so the model doesn't pick it for unrelated tasks.
