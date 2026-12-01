import type { TObject } from "typebox";
import { validateExternalSkills, type ExternalSkillsConfig } from "../external-skills.ts";
import type { McpPresetName } from "../mcp-servers.ts";

/**
 * Scenario = profile (prompt + tools) + detail schema. Its skills come from the folder layout:
 * shared `skills/<skill>/` (and grouped `skills/<group>/<skill>/`) plus `skills/<scenario name>/<skill>/` (see src/scenario-profile/skill-layout.ts),
 * plus the external skills it includes (`externalSkills`, see src/shared/external-skills.ts).
 *
 * The wrapper turns the profile into pi CLI flags. `submit_result` has the same parameters in
 * every scenario (keeps the cached prompt prefix shared); the extension sends `detailSchema` to
 * the model as a message and validates `detail` against it in the tool.
 */
export interface Scenario<TDetail extends TObject = TObject> {
  /** Name referenced by `task.scenario`. */
  name: string;
  /** Versioned format tag copied into `report.result.detailKind`, e.g. "code-review/v1". */
  detailKind: string;
  /**
   * System prompt for the agent (replaces pi's default prompt). Usually imported from
   * `prompts/<name>.md` in this folder; leading/trailing whitespace is trimmed.
   */
  systemPrompt: string;
  /** Built-in pi tool names to enable. `submit_result` is always added. */
  tools: string[];
  /** TypeBox schema for `result.detail` (an object). Its JSON Schema is shown to the model. */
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
   * their program is installed. The wrapper loads pi's built-in MCP support only for scenarios
   * with servers here.
   */
  mcpServers?: readonly McpPresetName[];
}

/**
 * Keeps the detail schema's type and trims the system prompt and rules (Markdown files end with a
 * newline). Throws on an invalid `externalSkills` (an empty or duplicate name) or empty rules.
 */
export function defineScenario<TDetail extends TObject>(scenario: Scenario<TDetail>): Scenario<TDetail> {
  validateExternalSkills(scenario.name, scenario.externalSkills);
  const rules = scenario.rules?.trim();
  if (rules === "") {
    throw new Error(`Scenario "${scenario.name}": rules must not be empty`);
  }
  return { ...scenario, systemPrompt: scenario.systemPrompt.trim(), ...(rules && { rules }) };
}
