# the-sculptor skills

Skills for the `the-sculptor` role (`src/shared/profiles/roles/the-sculptor.ts`). This is a
**role folder**: only subagents running this role load these skills; other scenarios and roles
leave them out.

```
skills/the-sculptor/<skill>/SKILL.md     name: <skill>
```

- A role has no user to start a skill, so a role folder holds only model-invoked skills: never
  set `disable-model-invocation: true` here. Manual skills for design work belong to the
  `sculptor-lead` scenario (`skills/sculptor-lead/`).
- Say in `description` when a skill applies, so the model loads it only for matching tasks.
- Keep the directory name equal to the skill's `name`, unique across all skills.
