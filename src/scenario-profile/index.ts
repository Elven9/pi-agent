import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillsFromDir, type ExtensionAPI, type ExtensionContext, type Skill } from "@earendil-works/pi-coding-agent";
import { abortSession } from "../shared/abort.ts";
import { externalSkillRoots, findExternalSkills } from "../shared/external-skills.ts";
import {
  ENTRY,
  PROJECT_CHANNEL,
  ROLE_CHANNEL,
  ROLE_FLAG,
  SCENARIO_CHANNEL,
  SCENARIO_FLAG,
  SKILLS_CHANNEL,
  type ProjectAnnounced,
  type RoleSelected,
  type ScenarioSelected,
  type SkillsAnnounced,
} from "../shared/protocol.ts";
import { decideMcpServers, mcpServerConfig, type McpEnv } from "../shared/mcp-servers.ts";
import {
  getRole,
  getScenario,
  profileNames,
  roleNames,
  scenarioNames,
  type ProfileBase,
  type Registry,
} from "../shared/profiles/index.ts";
import {
  ALLOW_SETUP_CHANGE_CHANNEL,
  ALLOW_SETUP_CHANGE_DESCRIPTION,
  ALLOW_SETUP_CHANGE_FLAG,
  decideSetup,
  type AllowSetupChange,
  sameEntry,
  ROLE_ENTRY_VERSION,
  SCENARIO_ENTRY_VERSION,
  sessionRoleEntry,
  sessionScenarioEntry,
  type RoleEntry,
  type ScenarioEntry,
} from "../shared/session-setup.ts";
import { SUBAGENT_ENV } from "../subagent/protocol.ts";
import { GLOBAL_RULES, GLOBAL_RULES_SECTION, globalRulesSection } from "./global-rules.ts";
import { scenarioActiveTools, scenarioRules, skillActive, withoutDisabled, type SkillRules } from "./profile.ts";

/** The registered profiles (src/shared/profiles). */
const REGISTRY: Registry = { scenarioNames, roleNames, profileNames, getScenario, getRole };

/** The error of `--role` at the top level. */
export const roleAtTopLevelError = (name: string) => `--role is for subagents: roles run under subagent_spawn (role: "${name}")`;
/** The error of `--scenario` in a subagent. */
export const scenarioInSubagentError = (name: string) => `A subagent runs a role, not a scenario (--scenario ${name})`;

/**
 * This package's skills folder. Bundled: dist/scenario-profile.js -> ../skills. From source
 * (tests): src/scenario-profile/index.ts -> ../../skills.
 */
function defaultSkillsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return basename(here) === "dist" ? join(here, "..", "skills") : join(here, "..", "..", "skills");
}

/** Real path, so symlinked package or skill folders still compare equal. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Scenario profile extension (package manifest: dist/scenario-profile.js; subagents load it
 * too). In every session it adds the global rules (GLOBAL_RULES,
 * `rules/global.md`, opened by a precedence line; none when empty) as a `<global_rules>` section, after `<rules>` (pi's own without a scenario,
 * the scenario's with one). Otherwise inert unless pi is started with a profile: `--scenario <name>`
 * at the top level, `--role <name>` in a subagent (PI_AGENT_SUBAGENT=1). The other flag is refused
 * in each (the session stops, like an unknown name). The session then gets that profile (a
 * scenario or a role, both applied the same way; "scenario" below means either):
 *
 * - system prompt: the scenario's prompt replaces pi's default preamble (`customPrompt`, as
 *   `--system-prompt` would); appended prompts, context files, skills, cwd and extension
 *   sections (project context) still follow it,
 * - rules: pi drops its `<rules>` section with a custom prompt; a `<rules>` section with the
 *   scenario's own `rules` (its `rules/<name>.md`, as is) first, then only the extension tools' `promptGuidelines` is added back, so extensions such
 *   as tool-ref can give guidance in every scenario. Built-in tool rules stay out, except
 *   codemode's; hidden tools' rules too (with `codemode.mode: "only"` they are in codemode's
 *   description),
 * - tools: built-in tools are exactly the scenario's; tools from extensions stay, except the
 *   scenario's `disabledTools`. Those are removed at session start and again in
 *   before_agent_start (before every run): extensions that load after this one may activate or
 *   register tools in their own session_start (e.g. project-state, a middle agent's subagent
 *   tools), and before_agent_start is the last point before the model sees the tools,
 * - skills: this package's shared skills and the profile's own folder stay; other profiles'
 *   skills (`skills/<other profile>/`) and external skills (not from this package, e.g.
 *   ~/.agents/skills or other pi packages) are left out unless selected by name: by the
 *   profile's allowlist (`allowedSkills`) and the project's `skills.include` (profile.ts,
 *   skillActive: a role gets its allowlist, narrowed to the project's skills when the project
 *   sets them; a scenario gets the project's skills, or its allowlist when the project sets
 *   none). Selected ones pi did not load (e.g. turned off in pi's settings) are added after
 *   pi's, looked up in this package's skills first, then the external roots; not installed
 *   ones are ignored. Added ones are in the prompt only; pi has no `/skill:<name>` command
 *   for them.
 * - project skills: a project with `skills.include` in project.yaml (announced on
 *   PROJECT_CHANNEL) decides the skills also without `--scenario`: then only its skills stay.
 *   Its names that are not installed are reported (`missing`).
 * - MCP servers: the scenario's `mcpServers` presets that apply to the workdir are registered
 *   (`pi.registerMcpServer`, codemode exposure); one whose program is missing is a warning
 *   (a notification, or stderr without a UI) and the session continues without it.
 * - announces the resulting skill names on SKILLS_CHANNEL at session start (and again when the
 *   project's skills arrive), for the activation hint.
 *
 * This extension owns the `--scenario` and `--role` flags and announces the profile on
 * SCENARIO_CHANNEL (top level) or ROLE_CHANNEL (subagent); the subagent child and the context view
 * listen. It records it as `pi-agent.scenario` or `pi-agent.role` with the same setup rules
 * (shared/session-setup.ts). A subagent session from before roles has only `pi-agent.scenario`:
 * that counts as its recorded role.
 *
 * Load order: this extension must load before the project extension, so `<rules>` is added
 * before the project's sections (block B) and stays in cache block A. Under `--scenario` the
 * order is checked at session start: handlers run in load order, so if the project extension
 * announces itself (PROJECT_CHANNEL, sent from its session_start) before this extension's
 * session_start ran, it loaded first. That is an error (entry + shutdown), like an unknown
 * scenario.
 */
/** Skills with these names, found with pi's own loader under `roots`; not installed ones are left out. */
function loadIncluded(names: readonly string[], roots: readonly string[]): Skill[] {
  return findExternalSkills(names, roots, (root) => {
    try {
      return loadSkillsFromDir({ dir: root, source: "user" }).skills;
    } catch {
      return [];
    }
  });
}

/** What a session runs: a scenario (top level) or a role (subagent), and how each is told and recorded. */
interface ProfileKind {
  what: "scenario" | "role";
  flag: string;
  channel: string;
  entryType: string;
  lookup: (name: string) => ProfileBase;
  /** The session's recorded entry of this kind (a role: an old subagent's pi-agent.scenario too). */
  recorded: (entries: Iterable<unknown>) => ScenarioEntry | RoleEntry | undefined;
  /** The session's last entry of this kind's own type. */
  own: (entries: Iterable<unknown>) => ScenarioEntry | RoleEntry | undefined;
  version: typeof SCENARIO_ENTRY_VERSION | typeof ROLE_ENTRY_VERSION;
}

function profileKind(subagent: boolean, registry: Registry): ProfileKind {
  return subagent
    ? {
        what: "role",
        flag: ROLE_FLAG,
        channel: ROLE_CHANNEL,
        entryType: ENTRY.role,
        lookup: (n) => registry.getRole(n),
        recorded: (e) => sessionRoleEntry(e),
        own: (e) => sessionRoleEntry(e, false),
        version: ROLE_ENTRY_VERSION,
      }
    : {
        what: "scenario",
        flag: SCENARIO_FLAG,
        channel: SCENARIO_CHANNEL,
        entryType: ENTRY.scenario,
        lookup: (n) => registry.getScenario(n),
        recorded: sessionScenarioEntry,
        own: sessionScenarioEntry,
        version: SCENARIO_ENTRY_VERSION,
      };
}

/** Appends the kind's entry (`pi-agent.scenario` / `pi-agent.role`) unless the session's last one already says the same. */
function recordProfileEntry(pi: ExtensionAPI, kind: ProfileKind, entries: Iterable<unknown>, name: string | null): void {
  const entry = { version: kind.version, name };
  const list = [...entries];
  // No entry already means none; an old subagent's pi-agent.scenario counts, so dropping it is recorded.
  // A name is recorded in the kind's own entry (an old subagent resumed with its role gets a pi-agent.role).
  if (name === null ? kind.recorded(list)?.name : !sameEntry(kind.own(list), entry)) pi.appendEntry(kind.entryType, entry);
}

export default function scenarioProfile(
  pi: ExtensionAPI,
  skillsDir: string = defaultSkillsDir(),
  externalRoots: readonly string[] = externalSkillRoots(),
  globalRules: string = GLOBAL_RULES,
  mcpEnv: McpEnv = {},
  deps: {
    /** The profiles (tests inject; default: the registered ones). */
    registry?: Registry;
    /** Tells a subagent (SUBAGENT_ENV=1) from a top-level session (default: process.env). */
    env?: NodeJS.ProcessEnv;
  } = {},
) {
  const registry = deps.registry ?? REGISTRY;
  const subagent = (deps.env ?? process.env)[SUBAGENT_ENV] === "1";
  const kind = profileKind(subagent, registry);
  pi.registerFlag(SCENARIO_FLAG, {
    type: "string",
    description: "pi-agent scenario: use its system prompt, tools and skills",
  });
  pi.registerFlag(ROLE_FLAG, {
    type: "string",
    description: "pi-agent role of a subagent (set by its leader; refused at the top level)",
  });
  // Owned here; the project extension gets its value on ALLOW_SETUP_CHANGE_CHANNEL.
  pi.registerFlag(ALLOW_SETUP_CHANGE_FLAG, { type: "boolean", description: ALLOW_SETUP_CHANGE_DESCRIPTION });
  /** A startup error in the TUI, printed on shutdown (the TUI would paint over it now). */
  let startupError: string | undefined;

  /** The session's profile: the scenario (`--scenario`, top level) or role (`--role`, subagent). */
  let scenario: ProfileBase | undefined;
  const root = real(skillsDir);
  /** Skill folder -> kept, for the current rules (cleared when they change). */
  const kept = new Map<string, boolean>();
  /** The profile's allowed skills that are installed (found at session start). */
  let included: Skill[] = [];
  let allowedNames = new Set<string>();
  /** The project's `skills.include` (PROJECT_CHANNEL); undefined: the project does not set it. */
  let projectInclude: string[] | undefined;
  /** The project's skills that are installed: this package's skills first, then the external roots. */
  let projectSkills: Skill[] = [];

  const recordProfile = (ctx: ExtensionContext, name: string | null) => recordProfileEntry(pi, kind, ctx.sessionManager.getEntries(), name);

  pi.on("session_shutdown", () => {
    if (startupError === undefined) return;
    console.error(`[pi-agent] ${startupError}`);
    startupError = undefined;
  });

  /** This extension's session_start has run (later project announcements are expected). */
  let started = false;
  /** The project extension announced itself before our session_start: it loaded first. */
  let projectLoadedFirst = false;

  const rules = (): SkillRules => ({
    skillsDir: root,
    ...(scenario && {
      scenario: { name: scenario.name, known: registry.profileNames(), role: kind.what === "role", allowed: allowedNames },
    }),
    ...(projectInclude && { project: new Set(projectInclude) }),
  });

  /** `base` (pi's skills) filtered by the rules, then the installed selected ones pi did not load. */
  const select = <S extends { name: string; baseDir: string }>(base: readonly S[], extra: readonly S[]): S[] => {
    const r = rules();
    const active = (s: S) => {
      let keep = kept.get(s.baseDir);
      if (keep === undefined) {
        keep = skillActive(r, s.name, real(s.baseDir));
        kept.set(s.baseDir, keep);
      }
      return keep;
    };
    const out = base.filter(active);
    const present = new Set(out.map((s) => s.name));
    for (const s of extra) {
      if (present.has(s.name) || !active(s)) continue;
      present.add(s.name);
      out.push(s);
    }
    return out;
  };

  /** Tell the activation hint which skills the prompts get (pi's loaded skills, as commands). */
  const announceSkills = () => {
    const base = pi
      .getCommands()
      .filter((c) => c.source === "skill")
      .map((c) => ({ name: c.name.replace(/^skill:/, ""), baseDir: dirname(c.sourceInfo.path), description: c.description ?? "" }));
    const selected = select(base, [...included, ...projectSkills]);
    const skills = selected.map((s) => s.name);
    // Not installed, not merely left out by a role's allowlist.
    const installed = new Set([...base, ...projectSkills].map((s) => s.name));
    const missing = (projectInclude ?? []).filter((n) => !installed.has(n));
    const descriptions = Object.fromEntries(selected.map((s) => [s.name, s.description]));
    pi.events.emit(SKILLS_CHANNEL, { skills, missing, descriptions } satisfies SkillsAnnounced);
  };

  /** Register the scenario's MCP servers that apply here; warn about missing programs, never fail. */
  const registerMcpServers = (s: ProfileBase, ctx: Pick<ExtensionContext, "cwd" | "hasUI" | "ui">) => {
    if (!s.mcpServers?.length) return;
    const warn = (message: string) => {
      if (ctx.hasUI) ctx.ui.notify(message, "warning");
      else console.error(`[pi-agent] warning: ${message}`);
    };
    for (const d of decideMcpServers(s.mcpServers, ctx.cwd, mcpEnv)) {
      if (d.status === "unavailable") warn(`MCP server ${d.name}: ${d.reason}`);
      if (d.status !== "registered") continue;
      try {
        pi.registerMcpServer(d.name, mcpServerConfig(d, ctx.cwd));
      } catch (err) {
        warn(`MCP server ${d.name} not registered: ${(err as Error).message}`);
      }
    }
  };

  pi.events.on(PROJECT_CHANNEL, (data) => {
    if (!started) projectLoadedFirst = true;
    // Announced at every session start and every prompt; the skills only change with the project.
    const next = (data as ProjectAnnounced).skills;
    if (JSON.stringify(next) === JSON.stringify(projectInclude)) return;
    projectInclude = next && [...next];
    projectSkills = loadIncluded(projectInclude ?? [], [skillsDir, ...externalRoots]);
    kept.clear();
    if (started) announceSkills();
  });

  // Flags are only parsed after extensions load, so everything happens from session_start on.
  pi.on("session_start", (event, ctx) => {
    started = true;
    const allowChange = pi.getFlag(ALLOW_SETUP_CHANGE_FLAG) === true;
    pi.events.emit(ALLOW_SETUP_CHANGE_CHANNEL, { allow: allowChange } satisfies AllowSetupChange);
    const fail = (message: string) => {
      // Startup entries are not streamed in --mode json, so also tell stderr; in the TUI once it stopped.
      if (ctx.mode === "tui") startupError = message;
      else console.error(`[pi-agent] ${message}`);
      abortSession(pi, ctx, message);
    };
    const flagValue = (flag: string) => {
      const v = pi.getFlag(flag);
      return typeof v === "string" && v !== "" ? v : undefined;
    };
    // Scenarios run at the top level, roles in subagents; the other flag stops the session.
    const misplaced = subagent ? flagValue(SCENARIO_FLAG) : flagValue(ROLE_FLAG);
    if (misplaced !== undefined) {
      fail(subagent ? scenarioInSubagentError(misplaced) : roleAtTopLevelError(misplaced));
      return;
    }
    // The session's setup is fixed (shared/session-setup.ts): recorded profile vs the flag.
    const current = flagValue(kind.flag);
    const entries = ctx.sessionManager.getEntries();
    const recorded = kind.recorded(entries)?.name ?? undefined;
    /** A recorded name that is no longer a profile of this kind: the lookup error, and how to go on. */
    const unknownRecorded = (): string | undefined => {
      if (recorded === undefined) return undefined;
      try {
        kind.lookup(recorded);
        return undefined;
      } catch (err) {
        return (
          `${(err as Error).message}. This session was recorded with it: pass --${ALLOW_SETUP_CHANGE_FLAG} ` +
          `to start it with another ${kind.what} or none.`
        );
      }
    };
    const decision = decideSetup({
      what: kind.what,
      reason: event.reason,
      recorded,
      current,
      key: (n) => n,
      label: (n) => n,
      allowChange,
    });
    if ("error" in decision) {
      fail(unknownRecorded() ?? decision.error);
      return;
    }
    const name = decision.use === "recorded" ? recorded : current;
    if (decision.use === "recorded" && recorded !== current && ctx.hasUI) {
      const label = kind.what === "role" ? "Role" : "Scenario";
      ctx.ui.notify(`[pi-agent] ${label} ${recorded}, as recorded in this session`, "info");
    }
    if (name === undefined) {
      recordProfile(ctx, null); // only after --allow-setup-change dropped a recorded one
      announceSkills();
      return;
    }
    if (projectLoadedFirst) {
      fail(
        "The scenario-profile extension must load before the project extension " +
          "(list it first in -e flags or the package manifest).",
      );
      return;
    }
    let profile: ProfileBase;
    try {
      profile = kind.lookup(name);
    } catch (err) {
      fail((name === recorded && unknownRecorded()) || (err as Error).message);
      return;
    }
    if (kind.what === "role") pi.events.emit(ROLE_CHANNEL, { name } satisfies RoleSelected);
    else pi.events.emit(SCENARIO_CHANNEL, { name } satisfies ScenarioSelected);
    recordProfile(ctx, name);
    applyProfile(profile, ctx);
  });

  /** Applies a scenario or a role the same way: tools, allowed skills, MCP servers, skills. */
  const applyProfile = (profile: ProfileBase, ctx: ExtensionContext) => {
    scenario = profile;
    included = loadIncluded(profile.allowedSkills ?? [], [skillsDir, ...externalRoots]);
    allowedNames = new Set(profile.allowedSkills ?? []);
    kept.clear();
    pi.setActiveTools(scenarioActiveTools(profile.tools, pi.getActiveTools(), pi.getAllTools(), profile.disabledTools));
    registerMcpServers(profile, ctx);
    announceSkills();
  };

  // pi rebuilds the options from its base for every prompt, so set them every time; they
  // never change within a session, so pi sees no delta.
  pi.on("before_agent_start", (event) => {
    const options = event.systemPromptOptions;
    // Custom sections render in insertion order after <cwd>: <rules> (with a scenario) first,
    // then <global_rules>, both before the project extension's sections (cache block A).
    const addGlobalRules = () => {
      const text = globalRulesSection(globalRules);
      if (text) options.sections[GLOBAL_RULES_SECTION] = text;
    };
    if (scenario || projectInclude) options.skills = select(options.skills, [...included, ...projectSkills]);
    if (!scenario) {
      addGlobalRules();
      return;
    }
    // Later extensions may have turned disabled tools on since session_start (see above).
    const next = withoutDisabled(pi.getActiveTools(), scenario.disabledTools);
    if (next) pi.setActiveTools(next);
    options.customPrompt = scenario.systemPrompt;
    // A custom section, so it follows <cwd>. Set before the project extension adds its
    // sections (it loads after this one), so it stays in cache block A.
    const sectionRules = scenarioRules(
      scenario.rules,
      pi.getActiveTools(),
      pi.getAllTools(),
      options.toolGuidelines,
      options.promptGuidelines,
      options.hiddenTools,
    );
    if (sectionRules) options.sections.rules = sectionRules;
    addGlobalRules();
  });
}
