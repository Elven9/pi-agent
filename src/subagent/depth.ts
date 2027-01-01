/**
 * Depth of a pi process (design 2026-12-ember-wren): the remaining spawn budget. An agent at depth
 * d may spawn children only when d ≥ 1, and each child starts at d − 1, like a depth-limited DFS.
 * Only the user sets it (`--depth`, `/depth` at the top level) or a profile preset sets it (a
 * scenario's start `depth`) or bounds it (a role's `maxDepth`);
 * an agent can never raise it. These are the pure rules; the extension wires them (index.ts,
 * child.ts).
 */

/** Extension flag (`pi --depth <n>`), type "string" so a bad value can be reported (parseDepth). Read only at the top level. */
export const DEPTH_FLAG = "depth";
/** Set by a parent in every child's environment: the child's depth. Inherited, so a `pi` an agent starts from bash is bounded too. */
export const DEPTH_ENV = "PI_AGENT_DEPTH";
/** Custom entry (not in context): a depth the user chose, so `/resume` restores it. */
export const DEPTH_ENTRY = "subagent-depth";
/**
 * Top-level depth without flag, entry or preset: one level of subagents, as before depths existed.
 * Also the documented default of `Scenario.depth`, so a scenario without `depth` needs no preset.
 */
export const DEFAULT_DEPTH = 1;

/** Data of a DEPTH_ENTRY entry. */
export interface DepthEntry {
  depth: number;
  /** `--depth` at start, or `/depth N`. */
  by: "flag" | "command";
  /** Epoch ms. */
  ts: number;
}

/**
 * Where a depth came from: the parent's environment (subagent), `--depth`, the session's last
 * entry, the profile preset (a scenario's `depth` at the top level, a role's `maxDepth` in a
 * subagent), or the default.
 */
export type DepthSource = "env" | "flag" | "session" | "profile" | "default";
export interface Depth {
  value: number;
  source: DepthSource;
}

/** Message of an invalid `--depth` at the top level (pi start fails). */
export const DEPTH_FLAG_ERROR = `--${DEPTH_FLAG} must be an integer ≥ 0`;

/** Non-negative integer from a string ("0", "3"); undefined for anything else ("-1", "1.5", "x", ""). */
export function parseDepth(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) ? n : undefined;
}

/**
 * Depth of a subagent: the env value, clamped by its role's `maxDepth` (the profile preset of a
 * subagent: a ceiling). A missing or invalid value means 0: an older parent that knew no depth
 * spawned it, so fail closed (no spawning).
 */
export function childDepth(env: string | undefined, maxDepth: number | undefined): Depth {
  const value = parseDepth(env) ?? 0;
  if (maxDepth !== undefined && maxDepth < value) return { value: maxDepth, source: "profile" };
  return { value, source: "env" };
}

/**
 * Depth of a top-level session at session_start, first that applies: a valid `--depth` (the
 * newest intent), the last DEPTH_ENTRY on the branch (resume keeps the last choice), the profile
 * preset (the scenario's start `depth`), DEFAULT_DEPTH. Throws DEPTH_FLAG_ERROR for an invalid flag.
 */
export function topLevelDepth(input: {
  flag: string | undefined;
  lastEntry: DepthEntry | undefined;
  profilePreset: number | undefined;
}): Depth {
  if (input.flag !== undefined) {
    const value = parseDepth(input.flag);
    if (value === undefined) throw new Error(DEPTH_FLAG_ERROR);
    return { value, source: "flag" };
  }
  if (input.lastEntry) return { value: input.lastEntry.depth, source: "session" };
  if (input.profilePreset !== undefined) return { value: input.profilePreset, source: "profile" };
  return { value: DEFAULT_DEPTH, source: "default" };
}

/** Depth a child of an agent at `parent` gets: parent − 1 (never below 0). */
export function depthForChild(parent: number): number {
  return Math.max(0, parent - 1);
}

/** The last valid DEPTH_ENTRY among `entries` (a branch, oldest first); invalid data is skipped. */
export function lastDepthEntry(entries: readonly unknown[]): DepthEntry | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i] as { type?: unknown; customType?: unknown; data?: Partial<DepthEntry> } | undefined;
    if (e?.type !== "custom" || e.customType !== DEPTH_ENTRY) continue;
    const d = e.data?.depth;
    if (typeof d === "number" && Number.isSafeInteger(d) && d >= 0) return e.data as DepthEntry;
  }
  return undefined;
}

/** `/depth N` feedback: what the user's choice means for the children spawned from now on. */
export function depthSetText(depth: number): string {
  return depth === 0 ? "depth 0: spawning is off" : `depth ${depth}: children get ${depthForChild(depth)}`;
}

/**
 * Name of the system prompt section stating the agent's depth (`systemPromptOptions.sections`): a
 * section, not the static tool guidelines, because `/depth` changes it during a session and pi
 * then patches only this section.
 */
export const DEPTH_SECTION = "pi-agent-depth";

/**
 * The depth section's text, so the model plans its tree: its depth and what its children get. At
 * 0 the top level is told the user turns spawning on with /depth; a subagent only that it cannot.
 */
export function depthSection(depth: number, where: "top" | "subagent"): string {
  if (depth === 0) {
    return where === "top"
      ? "Your subagent depth is 0: spawning is off (the user sets it with /depth)."
      : "Your subagent depth is 0: you cannot spawn subagents.";
  }
  const child = depthForChild(depth);
  return `Your subagent depth is ${depth}: every subagent you spawn gets depth ${child}${child === 0 ? " and cannot spawn subagents of its own" : `, and each level below gets one less (depth 0 cannot spawn)`}.`;
}

/** `/depth` without argument: `depth 2 (session)`. */
export const depthText = (d: Depth): string => `depth ${d.value} (${d.source})`;

/**
 * The /agent header's depth (plan ui): `depth 1` by default, else with its source (`depth 3 (flag)`),
 * so the user sees an unusual budget and where it came from next to the tree it allows.
 */
export const agentDepthText = (d: Depth): string => (d.source === "default" ? `depth ${d.value}` : depthText(d));
