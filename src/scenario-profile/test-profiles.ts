import { createRegistry, defineScenario, getRole, roleNames, type Registry } from "../shared/profiles/index.ts";

/**
 * Test-local scenarios, so tests of top-level sessions do not depend on which scenarios are
 * registered: `lead` (no rules, no own skills) and `ruled-lead` (with rules).
 */
export const LEAD = defineScenario({ name: "lead", systemPrompt: "You lead the work.", tools: ["codemode", "read", "bash"] });
export const RULED_LEAD = defineScenario({ name: "ruled-lead", systemPrompt: "You lead by the rules.", tools: ["read"], rules: "- Lead rule\n" });

/** The test scenarios plus the registered roles. */
export const TEST_REGISTRY: Registry = createRegistry([LEAD, RULED_LEAD], roleNames().map(getRole));

/** A subagent's environment (SUBAGENT_ENV). */
export const SUBAGENT = { PI_AGENT_SUBAGENT: "1" };
