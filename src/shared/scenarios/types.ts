import type { TObject } from "typebox";
import { validateExternalSkills, type ExternalSkillsConfig } from "../external-skills.ts";
import type { McpPresetName } from "../mcp-servers.ts";

/**
 * Scenario = profile (prompt + tools) + detail schema. Its skills come from the folder layout:
 * shared `skills/<skill>/` (and grouped `skills/<group>/<skill>/`) plus `skills/<scenario name>/<skill>/` (see src/scenario-profile/skill-layout.ts),
 * plus the external skills it includes (`externalSkills`, see src/shared/external-skills.ts).
 *
 * The scenario profile extension applies the profile (`--scenario`). A subagent running the
 * scenario gets `detailSchema` with its task, and the `detail` it sends to its leader is checked
 * against it (detail.ts).
 */
export interface Scenario<TDetail extends TObject = TObject> {
  /** Name given to `--scenario` and `subagent_spawn`. */
  name: string;
  /** Versioned format tag of `detail`, copied into a subagent result's `detailKind`, e.g. "code-review/v1". */
  detailKind: string;
  /**
   * System prompt for the agent (replaces pi's default prompt). Usually imported from
   * `prompts/<name>.md` in this folder; leading/trailing whitespace is trimmed.
   */
  systemPrompt: string;
  /**
   * Tools to enable: built-in pi tools (exactly these; the others are turned off) and opt-in
   * extension tools, which their extension registers inactive (e.g. `ask_user`). Other
   * extension tools stay active either way.
   */
  tools: string[];
  /** TypeBox schema for the result's `detail` (an object). Its JSON Schema is shown to the model. */
  detailSchema: TDetail;
  /**
   * External skills (installed on the machine outside this package) to include, by skill name;
   * all others are excluded, and included ones that are not installed are ignored. See
   * ExternalSkillsConfig.
   */
  externalSkills?: ExternalSkillsConfig;
  /**
   * Short, always-on rules for this scenario, as Markdown. Usually imported from
   * `rules/<name>.md` in this folder, like the system prompt. They open the `<rules>` section
   * as is (before the extension tools' guidelines, which are `- ` bullets, so write the rules as
   * bullets too). Leading/trailing whitespace is trimmed; an empty text is an error.
   */
  rules?: string;
  /**
   * MCP servers for this scenario (presets in src/shared/mcp-servers.ts), registered by the
   * scenario profile extension when they apply to the workdir (e.g. gopls in a Go module) and
   * their program is installed.
   */
  mcpServers?: readonly McpPresetName[];
  /**
   * Depth budget of an agent running this scenario: start value at the top level, ceiling as a
   * subagent (design 2026-12-ember-wren), so picking a scenario never raises an agent's budget.
   * Integer ≥ 0.
   */
  subagentDepth?: number;
}

/**
 * Keeps the detail schema's type and trims the system prompt and rules (Markdown files end with a
 * newline). Throws on an invalid `externalSkills` (an empty or duplicate name), empty rules or a
 * `subagentDepth` that is not an integer ≥ 0.
 */
export function defineScenario<TDetail extends TObject>(scenario: Scenario<TDetail>): Scenario<TDetail> {
  validateExternalSkills(scenario.name, scenario.externalSkills);
  const rules = scenario.rules?.trim();
  if (rules === "") {
    throw new Error(`Scenario "${scenario.name}": rules must not be empty`);
  }
  const depth = scenario.subagentDepth;
  if (depth !== undefined && !(Number.isSafeInteger(depth) && depth >= 0)) {
    throw new Error(`Scenario "${scenario.name}": subagentDepth must be an integer ≥ 0`);
  }
  return { ...scenario, systemPrompt: scenario.systemPrompt.trim(), ...(rules && { rules }) };
}
