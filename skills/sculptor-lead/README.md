# sculptor-lead skills

Skills for the `sculptor-lead` scenario (`src/shared/profiles/scenarios/sculptor-lead.ts`). This
is a **profile folder**: sessions with another scenario or role leave these skills out.

```
skills/sculptor-lead/<skill>/SKILL.md     name: <skill>
```

- Every skill here sets `disable-model-invocation: true`: the user starts it with
  `/skill:<name>`, the model never loads one on its own.
- The model can't see such skills, so the scenario prompt lists each one with when to suggest
  it (`src/shared/profiles/prompts/sculptor-lead.md`, "Skills"). Add a line there for a new
  skill; a test checks that every skill here is listed and is manual-only.
- Role folders (`skills/<role>/`) hold no manual-only skills: a role has no user to start one.
- Keep the directory name equal to the skill's `name`, unique across all skills.
