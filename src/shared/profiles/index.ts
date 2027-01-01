import { codeWriter } from "./roles/code-writer.ts";
import { debuggerRole } from "./roles/debugger.ts";
import { theSculptor } from "./roles/the-sculptor.ts";
import { codeLead } from "./scenarios/code-lead.ts";
import { sculptorLead } from "./scenarios/sculptor-lead.ts";
import type { ProfileBase, Role, Scenario } from "./types.ts";

export type { ProfileBase, Role, Scenario } from "./types.ts";
export { defineRole, defineScenario } from "./types.ts";

/** Registered scenarios (`--scenario <name>`), each defined in `scenarios/<name>.ts`. */
const SCENARIOS: Scenario[] = [sculptorLead, codeLead];
/** Registered roles (spawned as subagents), each defined in `roles/<name>.ts`. */
const ROLES: Role[] = [codeWriter, theSculptor, debuggerRole];

const known = (names: readonly string[]) => (names.length ? names.join(", ") : "none");

/**
 * Checks the registry as a whole (each profile is checked by defineScenario/defineRole): names
 * unique across scenarios and roles (`skills/<name>/` is one folder per profile), every `roles`
 * entry a registered role (a scenario name there is an error too) and no role with roles to spawn
 * and `maxDepth: 0` (it could never spawn them). Throws on the first problem.
 */
export function checkRegistry(scenarios: readonly Scenario[], roles: readonly Role[]): void {
  const seen = new Set<string>();
  for (const p of [...scenarios, ...roles]) {
    if (seen.has(p.name)) {
      const both = scenarios.some((s) => s.name === p.name) && roles.some((r) => r.name === p.name);
      throw new Error(both ? `Profile name "${p.name}" is both a scenario and a role` : `Profile name "${p.name}" is registered twice`);
    }
    seen.add(p.name);
  }
  const roleNames = new Set(roles.map((r) => r.name));
  const scenarioNames = new Set(scenarios.map((s) => s.name));
  for (const p of [...scenarios, ...roles]) {
    for (const r of p.roles ?? []) {
      if (roleNames.has(r)) continue;
      const hint = scenarioNames.has(r) ? ` (${r} is a scenario)` : "";
      throw new Error(`Profile "${p.name}": roles lists unknown role "${r}"${hint}`);
    }
  }
  for (const r of roles) {
    if (r.maxDepth === 0 && (r.roles?.length ?? 0) > 0) {
      throw new Error(`Profile "${r.name}": maxDepth 0 with roles to spawn (it could never spawn them)`);
    }
  }
}

/** Lookups over one checked set of scenarios and roles. */
export interface Registry {
  scenarioNames(): string[];
  roleNames(): string[];
  /** Scenarios then roles: the profile folders of the skill layout (`skills/<profile>/`). */
  profileNames(): string[];
  /** Throws `Unknown scenario "x" (known: …)`, with a hint when x is a role. */
  getScenario(name: string): Scenario;
  /** Throws `Unknown role "x" (known: …)`, with a hint when x is a scenario. */
  getRole(name: string): Role;
}

/** A registry of `scenarios` and `roles`, checked first (checkRegistry). */
export function createRegistry(scenarios: readonly Scenario[], roles: readonly Role[]): Registry {
  checkRegistry(scenarios, roles);
  const byScenario = new Map(scenarios.map((s) => [s.name, s]));
  const byRole = new Map(roles.map((r) => [r.name, r]));
  return {
    scenarioNames: () => [...byScenario.keys()],
    roleNames: () => [...byRole.keys()],
    profileNames: () => [...byScenario.keys(), ...byRole.keys()],
    getScenario(name) {
      const s = byScenario.get(name);
      if (s) return s;
      const hint = byRole.has(name) ? `. ${name} is a role: spawn it with subagent_spawn role: "${name}"` : "";
      throw new Error(`Unknown scenario "${name}" (known: ${known([...byScenario.keys()])})${hint}`);
    },
    getRole(name) {
      const r = byRole.get(name);
      if (r) return r;
      const hint = byScenario.has(name) ? `. ${name} is a scenario: run it with --scenario ${name}` : "";
      throw new Error(`Unknown role "${name}" (known: ${known([...byRole.keys()])})${hint}`);
    },
  };
}

/** The registered profiles, checked at module load. */
const registry = createRegistry(SCENARIOS, ROLES);

/** Registered scenario names. */
export const scenarioNames = (): string[] => registry.scenarioNames();
/** Registered role names. */
export const roleNames = (): string[] => registry.roleNames();
/** Registered scenario then role names (also the profile skill folders, `skills/<profile>/`). */
export const profileNames = (): string[] => registry.profileNames();
export const getScenario = (name: string): Scenario => registry.getScenario(name);
export const getRole = (name: string): Role => registry.getRole(name);

/** Whether a profile is a role (it has a result contract). */
export const isRole = (p: ProfileBase): p is Role => "detailKind" in p;

/**
 * The scenario or role with this name (getScenario, else getRole): children are still started
 * with `--scenario <role>` and subagent_spawn still takes `scenario`. Throws like today's
 * scenario lookup: `Unknown scenario "x" (known: <every profile>)`.
 *
 * @deprecated transitional bridge: removed by the profile/subagent tasks of 2027-01-north-kestrel
 */
export function lookupProfile(name: string): Scenario | Role {
  if (scenarioNames().includes(name)) return getScenario(name);
  if (roleNames().includes(name)) return getRole(name);
  throw new Error(`Unknown scenario "${name}" (known: ${known(profileNames())})`);
}
