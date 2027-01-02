import { isAbsolute, relative, sep } from "node:path";

/** pi's path prefix for built-in tools (`sourceInfo.path`, e.g. `builtin:read`). */
const BUILTIN_PREFIX = "builtin:";

export interface ToolSource {
  name: string;
  sourceInfo: { path: string };
}

/**
 * Built-in tools whose guidelines a scenario keeps. codemode's say when to write a script; with
 * `codemode.mode: "only"` it is the model's main tool, and a scenario prompt does not cover that.
 */
const BUILTIN_RULES_KEPT = new Set(["codemode"]);

export function isBuiltinTool(tool: ToolSource): boolean {
  return tool.sourceInfo.path.startsWith(BUILTIN_PREFIX);
}

/**
 * Active tools for a scenario: built-in tools are exactly the scenario's (in its order), tools
 * from extensions (e.g. subagent tools, MCP tools) stay as they are, except the scenario's
 * `disabled` ones.
 */
export function scenarioActiveTools(
  scenarioTools: readonly string[],
  active: readonly string[],
  all: readonly ToolSource[],
  disabled: readonly string[] = [],
): string[] {
  const builtin = new Set(all.filter(isBuiltinTool).map((t) => t.name));
  const fromExtensions = active.filter((name) => !builtin.has(name) && !scenarioTools.includes(name) && !disabled.includes(name));
  return [...scenarioTools, ...fromExtensions];
}

/** `active` without the `disabled` tools, or undefined when none of them is active (nothing to change). */
export function withoutDisabled(active: readonly string[], disabled: readonly string[] = []): string[] | undefined {
  const next = active.filter((name) => !disabled.includes(name));
  return next.length === active.length ? undefined : next;
}

/**
 * The `<rules>` section for a scenario prompt. pi builds `<rules>` only for its default prompt,
 * so with `customPrompt` extension tools' `promptGuidelines` would be lost. This restores just
 * those, after the scenario's own `rules` (its Markdown, as is): guidelines of active tools that
 * are not built-in (in active order), then the run's `promptGuidelines` (from other extensions;
 * the global rules are a separate section), as `- ` bullets, trimmed and de-duplicated like pi
 * does. Built-in tools' guidelines
 * and pi's fixed rules ("Be concise", ...) stay out: the scenario prompt decides those; except
 * codemode's (BUILTIN_RULES_KEPT).
 *
 * Hidden tools (`hiddenTools`: with `codemode.mode: "only"`, the tools only scripts call) are
 * left out, like pi's own `<rules>` does: the codemode description already carries their
 * guidelines. Returns undefined when there is nothing to add.
 */
export function scenarioRules(
  scenarioOwn: string | undefined,
  active: readonly string[],
  all: readonly ToolSource[],
  toolGuidelines: Readonly<Record<string, readonly string[]>>,
  promptGuidelines: readonly string[],
  hiddenTools: readonly string[] = [],
): string | undefined {
  const skip = new Set([...all.filter((t) => isBuiltinTool(t) && !BUILTIN_RULES_KEPT.has(t.name)).map((t) => t.name), ...hiddenTools]);
  const rules = new Set<string>();
  const add = (rule: string) => {
    const r = rule.trim();
    if (r) rules.add(r);
  };
  for (const name of active) if (!skip.has(name)) (toolGuidelines[name] ?? []).forEach(add);
  promptGuidelines.forEach(add);
  const parts = [scenarioOwn?.trim(), ...[...rules].map((r) => `- ${r}`)].filter((p) => p);
  return parts.length > 0 ? parts.join("\n") : undefined;
}

/** Whether a skill folder is inside this package's skills dir (strictly; the dir itself is not). */
export function isPackageSkill(baseDir: string, skillsDir: string): boolean {
  const rel = relative(skillsDir, baseDir);
  return !(rel === "" || rel.startsWith("..") || isAbsolute(rel));
}

/**
 * Whether a skill stays in the prompt for `profile`. Only this package's profile skills
 * (`<skillsDir>/<other profile>/<skill>/`) are dropped; shared and grouped skills, the
 * profile's own and skills from anywhere else (personal skills, other packages) stay.
 * Same selection as resolveSkills (skill-layout.ts), without its layout checks.
 */
export function keepSkill(baseDir: string, skillsDir: string, profile: string, knownProfiles: readonly string[]): boolean {
  if (!isPackageSkill(baseDir, skillsDir)) return true;
  const rel = relative(skillsDir, baseDir);
  const top = rel.split(sep)[0];
  return top === profile || !knownProfiles.includes(top);
}

/** What decides a session's skills: the profile (if any) and the project's `skills.include` (if any). */
export interface SkillRules {
  /** This package's skills dir (real path). */
  skillsDir: string;
  /** The session's profile: a scenario (top level) or, with `role`, a role (subagent). */
  scenario?: {
    name: string;
    /** Every registered profile name (the profile skill folders). */
    known: readonly string[];
    /** A role (subagent profile): the project narrows its allowlist instead of adding to it. */
    role?: boolean;
    /** The profile's `allowedSkills`. */
    allowed: ReadonlySet<string>;
  };
  /** The project's `skills.include`; undefined when the project does not set it. */
  project?: ReadonlySet<string>;
}

/**
 * Whether a skill (`baseDir`: its real folder) stays in the prompt:
 * - no profile: every skill pi loaded, or only the project's when it sets `skills.include`,
 * - with a profile: always this package's shared skills and the profile's own folder
 *   (keepSkill), plus
 *   - a role: its allowlist, narrowed to the project's skills when the project sets them,
 *   - a scenario: every skill the project includes, or its allowlist when the project sets none.
 * Allowlist and project names match any skill by name: an external one or this package's skill
 * in another profile's folder. A skill in the allowlist follows these rules even when it is
 * shared or in the profile's own folder (code-writer lists its own golang, so a project without
 * golang leaves it out).
 */
export function skillActive(rules: SkillRules, name: string, baseDir: string): boolean {
  const { scenario: s, project: p } = rules;
  if (!s) return p ? p.has(name) : true;
  const listed = s.allowed.has(name);
  if (!listed && isPackageSkill(baseDir, rules.skillsDir) && keepSkill(baseDir, rules.skillsDir, s.name, s.known)) return true;
  if (s.role) return s.allowed.has(name) && (!p || p.has(name));
  return p ? p.has(name) : s.allowed.has(name);
}
