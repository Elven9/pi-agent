# the-sculptor skills

Skills for the `the-sculptor` scenario (`src/shared/profiles/roles/the-sculptor.ts`). This is a
**scenario folder**: sessions with another `--scenario` leave these skills out.

```
skills/the-sculptor/<skill>/SKILL.md     name: <skill>
```

- Every skill here sets `disable-model-invocation: true`: the user starts it with
  `/skill:<name>`, the model never loads one on its own.
- The model can't see such skills, so the scenario prompt lists each one with when to suggest
  it (`src/shared/profiles/prompts/the-sculptor.md`, "Skills"). Add a line there for a new
  skill; a test checks that every skill here is listed and is manual-only.
- Keep the directory name equal to the skill's `name`, unique across all skills.
