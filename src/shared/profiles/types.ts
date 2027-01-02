import type { TObject } from "typebox";
import type { McpPresetName } from "../mcp-servers.ts";

/** What a profile name must look like: also its skill folder (`skills/<name>/`) and file names. */
export const PROFILE_NAME = /^[a-z][a-z0-9-]*$/;

/** Longest role description: one line, listed in `subagent_spawn`. */
export const MAX_DESCRIPTION = 120;

/**
 * What scenarios and roles share: a prompt, tools and skills. Its skills come from the folder
 * layout: shared `skills/<skill>/` (and grouped `skills/<group>/<skill>/`) plus
 * `skills/<profile name>/<skill>/` (see src/scenario-profile/skill-layout.ts), plus the skills
 * its allowlist names (`allowedSkills`), as far as the project lets it (profile.ts, skillActive).
 *
 * Each profile's prompt (`prompts/<name>.md`) and rules (`rules/<name>.md`) are its own: only its
 * definition imports them (checked by prompt-files.test.ts).
 */
export interface ProfileBase {
  /** Matches PROFILE_NAME; unique across scenarios and roles. */
  name: string;
  /**
   * System prompt for the agent (replaces pi's default prompt), imported from
   * `prompts/<name>.md`; leading/trailing whitespace is trimmed.
   */
  systemPrompt: string;
  /**
   * Tools to enable: built-in pi tools (exactly these; the others are turned off) and opt-in
   * extension tools, which their extension registers inactive (e.g. `ask_user`). Other
   * extension tools stay active unless listed in `disabledTools`.
   */
  tools: string[];
  /**
   * Extension tools to turn off for this profile (e.g. `worktree_add`): removed from the active
   * set at session start and again before every agent run, so they stay off even when their
   * extension activates or registers them later. Names must not also be in `tools`
   * (checkRegistry); names no loaded extension registers are ignored. Built-in tools are
   * decided by `tools` alone.
   */
  disabledTools?: readonly string[];
  /**
   * Short, always-on rules for this profile, as Markdown, imported from `rules/<name>.md`. They
   * open the `<rules>` section as is (before the extension tools' guidelines, which are `- `
   * bullets, so write the rules as bullets too). Leading/trailing whitespace is trimmed; an empty
   * text is an error.
   */
  rules?: string;
  /**
   * Skills this profile may use beyond the shared ones and its own folder, by skill name
   * (frontmatter `name`, else the folder name): this package's skills in another profile's
   * folder (e.g. `skills/code-writer/golang`) or external ones installed on the machine
   * (src/shared/external-skills.ts). Not installed ones are ignored. A role gets them all without
   * a project `skills.include`, else only those the project includes; a scenario gets them only
   * when the project sets no `skills.include` (it gets the project's skills instead).
   */
  allowedSkills?: readonly string[];
  /**
   * MCP servers for this profile (presets in src/shared/mcp-servers.ts), registered by the
   * scenario profile extension when they apply to the workdir (e.g. gopls in a Go module) and
   * their program is installed.
   */
  mcpServers?: readonly McpPresetName[];
  /** Roles it may spawn, each a registered role (checkRegistry); default none. */
  roles?: readonly string[];
}

/** A profile for a top-level session (`--scenario <name>`): talks to its human, no result contract. */
export interface Scenario extends ProfileBase {
  /** Start depth at the top level (design 2026-12-ember-wren), integer ≥ 0; default 1. */
  depth?: number;
}

/**
 * A profile for a subagent (spawned by a leader). It gets `detailSchema` with its task, and the
 * `detail` it sends to its leader is checked against it (detail.ts).
 */
export interface Role<TDetail extends TObject = TObject> extends ProfileBase {
  /** One line, at most MAX_DESCRIPTION characters: when a leader should spawn it. */
  description: string;
  /** Versioned format tag of `detail`, copied into a subagent result's `detailKind`, e.g. "code-writer/v1". */
  detailKind: string;
  /** TypeBox schema for the result's `detail` (an object). Its JSON Schema is shown to the model. */
  detailSchema: TDetail;
  /** Ceiling of its depth as a subagent, integer ≥ 0; default none. */
  maxDepth?: number;
}

const isDepth = (n: number | undefined) => n === undefined || (Number.isSafeInteger(n) && n >= 0);

const invalid = (name: string, what: string) => new Error(`Profile "${name}": ${what}`);

/** Checks the fields both types share and returns the trimmed prompt and rules. */
function checkBase(p: ProfileBase): Pick<ProfileBase, "systemPrompt" | "rules"> {
  if (!PROFILE_NAME.test(p.name)) throw invalid(p.name, `name must match ${PROFILE_NAME}`);
  const skills = p.allowedSkills ?? [];
  const dupSkill = skills.find((n, i) => skills.indexOf(n) !== i);
  if (dupSkill !== undefined) throw invalid(p.name, `allowedSkills lists "${dupSkill}" twice`);
  if (skills.some((n) => n.trim() === "")) throw invalid(p.name, "allowedSkills has an empty skill name");
  const rules = p.rules?.trim();
  if (rules === "") throw invalid(p.name, "rules must not be empty");
  const roles = p.roles ?? [];
  const dup = roles.find((r, i) => roles.indexOf(r) !== i);
  if (dup !== undefined) throw invalid(p.name, `roles lists "${dup}" twice`);
  return { systemPrompt: p.systemPrompt.trim(), ...(rules && { rules }) };
}

/**
 * Checks a scenario and trims its prompt and rules (Markdown files end with a newline). Throws
 * `Profile "<name>": <field> …` on a bad name, invalid `allowedSkills`, empty rules, duplicate
 * roles or a `depth` that is not an integer ≥ 0.
 */
export function defineScenario(scenario: Scenario): Scenario {
  const base = checkBase(scenario);
  if (!isDepth(scenario.depth)) throw invalid(scenario.name, "depth must be an integer ≥ 0");
  return { ...scenario, ...base };
}

/**
 * Keeps the detail schema's type and checks the role like defineScenario (with `maxDepth` for
 * `depth`), plus its description: one line of 1 to MAX_DESCRIPTION characters.
 */
export function defineRole<TDetail extends TObject>(role: Role<TDetail>): Role<TDetail> {
  const base = checkBase(role);
  if (!isDepth(role.maxDepth)) throw invalid(role.name, "maxDepth must be an integer ≥ 0");
  const d = role.description;
  if (d.trim() === "" || /[\r\n]/.test(d) || d.length > MAX_DESCRIPTION) {
    throw invalid(role.name, `description must be one line of 1–${MAX_DESCRIPTION} characters`);
  }
  return { ...role, ...base };
}
