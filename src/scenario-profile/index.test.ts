import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import scenarioProfile from "./index.ts";
import { keepSkill, scenarioActiveTools, scenarioRules, skillActive } from "./profile.ts";
import { GLOBAL_RULES, GLOBAL_RULES_PRECEDENCE, globalRulesSection } from "./global-rules.ts";
import { ENTRY, PROJECT_CHANNEL, ROLE_CHANNEL, SCENARIO_CHANNEL, SKILLS_CHANNEL } from "../shared/protocol.ts";
import { createRegistry, defineScenario, getRole, getScenario, profileNames, roleNames, scenarioNames, type Registry } from "../shared/profiles/index.ts";
import { LEAD, RULED_LEAD, SUBAGENT, TEST_REGISTRY } from "./test-profiles.ts";
import { chmod } from "node:fs/promises";
import type { McpEnv } from "../shared/mcp-servers.ts";

const SKILLS = "/pkg/skills";
const builtin = (name: string) => ({ name, sourceInfo: { path: `builtin:${name}` } });
const fromExt = (name: string) => ({ name, sourceInfo: { path: "/ext/index.js" } });
const skill = (baseDir: string) => ({ name: baseDir.split("/").pop(), baseDir });

/** Minimal stand-in for the parts of ExtensionAPI the extension uses. */
interface FakeOptions {
  cwd?: string;
  hasUI?: boolean;
  mcpEnv?: McpEnv;
  /** registerMcpServer throws this message. */
  registerError?: string;
  /** Default: TEST_REGISTRY (test scenarios, registered roles). */
  registry?: Registry;
  /** Process environment; default {} (top level), SUBAGENT for a subagent. */
  env?: NodeJS.ProcessEnv;
  /** Extension tools registered (and active) besides my_tool. */
  extTools?: string[];
}

function fakePi(flags: Record<string, string | undefined>, externalRoots: string[] = [], globalRules = "", skillsDir = SKILLS, o: FakeOptions = {}) {
  const mcp: Array<{ name: string; config: unknown }> = [];
  const notes: Array<{ message: string; type: string }> = [];
  const handlers = new Map<string, (event: any, ctx: any) => any>();
  const listeners = new Map<string, Array<(data: unknown) => void>>();
  const entries: Array<{ customType: string; data: unknown }> = [];
  let active = ["read", "bash", "edit", "write", "my_tool", ...(o.extTools ?? [])];
  let shutdown = false;
  const announced: unknown[] = [];
  /** Descriptions from the last SKILLS_CHANNEL announcement (kept out of `announced`). */
  let descriptions: Record<string, string> | undefined;
  const pi = {
    events: {
      emit: (channel: string, data: any) => {
        if (channel === "pi-agent.allow-setup-change") return; // for the project extension, not checked here
        if (channel === SKILLS_CHANNEL) {
          const { descriptions: d, ...rest } = data;
          descriptions = d;
          data = rest;
        }
        announced.push({ channel, data });
      },
      on: (channel: string, l: (data: unknown) => void) => void listeners.set(channel, [...(listeners.get(channel) ?? []), l]),
    },
    // pi's loaded skills as commands, like promptOptions().skills.
    getCommands: () =>
      promptOptions().skills.map((s) => ({
        name: `skill:${s.name}`,
        description: `About ${s.name}`,
        source: "skill",
        sourceInfo: { path: join(s.baseDir, "SKILL.md") },
      })),
    registerFlag() {},
    getFlag: (name: string) => flags[name],
    on: (event: string, handler: (event: any, ctx: any) => any) => void handlers.set(event, handler),
    getActiveTools: () => active,
    getAllTools: () => [...["read", "bash", "edit", "write", "grep"].map(builtin), ...["my_tool", ...(o.extTools ?? [])].map(fromExt)],
    setActiveTools: (names: string[]) => void (active = names),
    appendEntry: (customType: string, data: unknown) => void entries.push({ customType, data }),
    registerMcpServer: (name: string, config: unknown) => {
      if (o.registerError) throw new Error(o.registerError);
      mcp.push({ name, config });
    },
  } as unknown as ExtensionAPI;
  scenarioProfile(pi, skillsDir, externalRoots, globalRules, o.mcpEnv ?? { env: { PATH: "" }, home: "/nonexistent" }, {
    registry: o.registry ?? TEST_REGISTRY,
    env: o.env ?? {},
  });
  const ctx = {
    shutdown: () => (shutdown = true),
    cwd: o.cwd ?? "/nonexistent",
    hasUI: o.hasUI ?? false,
    ui: { notify: (message: string, type: string) => void notes.push({ message, type }) },
    sessionManager: { getEntries: () => entries.map((e) => ({ type: "custom", ...e })) },
  };
  return {
    entries,
    mcp,
    notes,
    announced,
    get active() {
      return active;
    },
    /** Another extension turning tools on (e.g. in its own, later session_start). */
    activate: (names: string[]) => void (active = [...active, ...names.filter((n) => !active.includes(n))]),
    get shutdown() {
      return shutdown;
    },
    emit: (name: string, event: object = {}) => handlers.get(name)?.({ type: name, ...event }, ctx),
    /** Another extension's announcement (the project extension's). */
    hear: (channel: string, data: unknown) => listeners.get(channel)?.forEach((l) => l(data)),
    get descriptions() {
      return descriptions;
    },
    /** Skill names from the last SKILLS_CHANNEL announcement. */
    get skills() {
      return (announced.filter((a: any) => a.channel === SKILLS_CHANNEL).at(-1) as any)?.data;
    },
  };
}

const ALL = ["shared", "synology-nas", "writer-only", "debugger-only", "personal"];

function promptOptions() {
  return {
    customPrompt: undefined as string | undefined,
    toolGuidelines: { read: ["Use read to examine files"], my_tool: ["Use my_tool for X"] } as Record<string, string[]>,
    promptGuidelines: [] as string[],
    sections: {} as Record<string, string>,
    skills: [
      skill(join(SKILLS, "shared")),
      skill(join(SKILLS, "synology", "synology-nas")),
      skill(join(SKILLS, "code-writer", "writer-only")),
      skill(join(SKILLS, "debugger", "debugger-only")),
      skill("/Users/me/.agents/skills/personal"),
    ],
  };
}

test("is inert without --scenario (only announces pi's skills)", () => {
  const pi = fakePi({});
  pi.emit("session_start");
  assert.deepEqual(pi.announced, [{ channel: SKILLS_CHANNEL, data: { skills: ALL, missing: [] } }]);
  // A project without `skills` changes nothing.
  pi.hear(PROJECT_CHANNEL, { project: { name: "p", dir: "/p" }, block: "" });
  assert.equal(pi.announced.length, 1);
  assert.deepEqual(pi.active, ["read", "bash", "edit", "write", "my_tool"]);
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.deepEqual(options, promptOptions());
});

test("global rules without --scenario: only a <global_rules> section, precedence line then the rules (trimmed)", () => {
  const pi = fakePi({}, [], "\n- Global 1\n\n## More\n- Global 2\n");
  pi.emit("session_start");
  for (let i = 0; i < 2; i++) {
    const options = promptOptions();
    pi.emit("before_agent_start", { systemPromptOptions: options });
    assert.deepEqual(options.sections, { global_rules: `${GLOBAL_RULES_PRECEDENCE}\n\n- Global 1\n\n## More\n- Global 2` });
    assert.deepEqual({ ...options, sections: {} }, promptOptions());
  }
});

test("global rules with --scenario: <global_rules> after the scenario's <rules>, not in it", () => {
  const pi = fakePi({ scenario: "lead" }, [], "- Global 1");
  pi.emit("session_start");
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.deepEqual(Object.entries(options.sections), [
    ["rules", "- Use my_tool for X"],
    ["global_rules", `${GLOBAL_RULES_PRECEDENCE}\n\n- Global 1`],
  ]);
});

test("globalRulesSection: precedence line only with rules", () => {
  assert.equal(globalRulesSection(" \n "), undefined);
  assert.equal(globalRulesSection("\n- a\n"), `${GLOBAL_RULES_PRECEDENCE}\n\n- a`);
  // Empty rules file: no <global_rules> section, even with a scenario.
  const pi = fakePi({ scenario: "lead" }, [], " \n");
  pi.emit("session_start");
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.equal("global_rules" in options.sections, false);
});

test("GLOBAL_RULES: rules/global.md, trimmed, without the precedence line", () => {
  assert.ok(!GLOBAL_RULES.includes(GLOBAL_RULES_PRECEDENCE));
  assert.ok(GLOBAL_RULES !== "" && GLOBAL_RULES === GLOBAL_RULES.trim());
  assert.match(GLOBAL_RULES, /## Preferred tools\n.*\n- rg over grep\n- fd over find/);
});

test("GLOBAL_RULES: a Project folder section with the skill, commit, layout and state rules", () => {
  const section = GLOBAL_RULES.slice(GLOBAL_RULES.indexOf("## Project folder"));
  assert.ok(GLOBAL_RULES.indexOf("## Preferred tools") < GLOBAL_RULES.indexOf("## Project folder"));
  assert.match(section, /follow the `project-folder` skill/);
  assert.match(section, /Code lives in `repos\/<name>` and its worktrees: commit code only in the repo you work in, never in the project repo or another repo unless the task names it\./);
  assert.match(section, /`goals\/<goal>\/`/);
  assert.match(section, /`plans\/<repo>\/<codename>\/`/);
  assert.match(section, /`based_on` names a repo commit as `<repo>@<sha>`/);
  assert.match(section, /never edit it by hand/);
  assert.match(section, /Orient with `project_state` \/ `project_check`/);
  assert.match(section, /a subagent reports to its leader instead/);
});

const REAL_REGISTRY: Registry = { scenarioNames, roleNames, profileNames, getScenario, getRole };
const REAL_GLOBAL_RULES = globalRulesSection(GLOBAL_RULES);

test("the real global rules reach a session without a scenario", () => {
  const pi = fakePi({}, [], GLOBAL_RULES, SKILLS, { registry: REAL_REGISTRY });
  pi.emit("session_start");
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.equal(options.sections.global_rules, REAL_GLOBAL_RULES);
  assert.match(options.sections.global_rules, /## Project folder/);
});

test("the real global rules reach every scenario", () => {
  assert.ok(scenarioNames().length > 0);
  for (const name of scenarioNames()) {
    const pi = fakePi({ scenario: name }, [], GLOBAL_RULES, SKILLS, { registry: REAL_REGISTRY });
    pi.emit("session_start");
    assert.equal(pi.shutdown, false, name);
    const options = promptOptions();
    pi.emit("before_agent_start", { systemPromptOptions: options });
    assert.equal(options.customPrompt, getScenario(name).systemPrompt, name);
    assert.equal(options.sections.global_rules, REAL_GLOBAL_RULES, name);
    assert.match(options.sections.global_rules, /## Project folder/, name);
  }
});

test("the real global rules reach every role of a subagent", () => {
  assert.ok(roleNames().length > 0);
  for (const name of roleNames()) {
    const pi = fakePi({ role: name }, [], GLOBAL_RULES, SKILLS, { registry: REAL_REGISTRY, env: SUBAGENT });
    pi.emit("session_start");
    assert.equal(pi.shutdown, false, name);
    const options = promptOptions();
    pi.emit("before_agent_start", { systemPromptOptions: options });
    assert.equal(options.customPrompt, getRole(name).systemPrompt, name);
    assert.equal(options.sections.global_rules, REAL_GLOBAL_RULES, name);
    assert.match(options.sections.global_rules, /## Project folder/, name);
  }
});

test("unknown scenario: records an error entry and shuts down", () => {
  const pi = fakePi({ scenario: "nope" });
  pi.emit("session_start");
  assert.equal(pi.shutdown, true);
  // Only the abort (the session-upload extension then skips its upload).
  assert.deepEqual(pi.announced.map((a: any) => a.channel), ["pi-agent.session-aborted"]);
  assert.equal(pi.entries[0].customType, ENTRY.error);
  assert.match((pi.entries[0].data as { message: string }).message, /Unknown scenario/);
});

test("applies the scenario's prompt, tools and skills", () => {
  const pi = fakePi({ scenario: "lead" });
  pi.emit("session_start");
  assert.deepEqual(pi.announced, [
    { channel: SCENARIO_CHANNEL, data: { name: "lead" } },
    // Roles' folders are other profiles' skills.
    { channel: SKILLS_CHANNEL, data: { skills: ["shared", "synology-nas"], missing: [] } },
  ]);
  assert.deepEqual(pi.active, ["codemode", "read", "bash", "my_tool"]);

  // Twice: pi rebuilds the options for every prompt.
  for (let i = 0; i < 2; i++) {
    const options = promptOptions();
    pi.emit("before_agent_start", { systemPromptOptions: options });
    assert.equal(options.customPrompt, LEAD.systemPrompt);
    assert.deepEqual(
      options.skills.map((s) => s.name),
      // "personal" is an external skill the scenario does not include.
      ["shared", "synology-nas"],
    );
    // Only the extension tool's guideline; read's (built-in) stays out.
    assert.deepEqual(options.sections, { rules: "- Use my_tool for X" });
  }
});

test("allowedSkills: only allowed external skills stay; installed missing ones are added once", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-ext-"));
  for (const name of ["agent-browser", "extra"]) {
    await mkdir(join(root, name));
    await writeFile(join(root, name, "SKILL.md"), `---\nname: ${name}\ndescription: The ${name} skill\n---\n`);
  }
  const saved = LEAD.allowedSkills;
  LEAD.allowedSkills = ["agent-browser", "not-installed", "extra", "shared"];
  try {
    const pi = fakePi({ scenario: "lead" }, [root]);
    pi.emit("session_start");
    for (let i = 0; i < 2; i++) {
      const options = promptOptions();
      // pi already loaded agent-browser (e.g. from ~/.agents/skills): kept, not added twice.
      options.skills.push(skill(join(root, "agent-browser")));
      pi.emit("before_agent_start", { systemPromptOptions: options });
      assert.deepEqual(
        options.skills.map((s) => s.name),
        // "shared" is this package's skill (kept as is); "personal" is not allowed; "extra" is added.
        ["shared", "synology-nas", "agent-browser", "extra"],
      );
      assert.equal((options.skills.at(-1) as { baseDir: string }).baseDir, join(root, "extra"));
    }
  } finally {
    LEAD.allowedSkills = saved;
  }
});

/** A package skills dir with a scenario skill pi did not load (e.g. one left out by pi -ns), plus an external root. */
async function installed() {
  const pkg = await mkdtemp(join(tmpdir(), "pi-agent-pkg-"));
  const ext = await mkdtemp(join(tmpdir(), "pi-agent-ext-"));
  const write = async (dir: string, name: string) => {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: The ${name} skill\n---\n`);
  };
  await write(join(pkg, "code-writer", "golang"), "golang");
  await write(join(ext, "agent-browser"), "agent-browser");
  return { pkg, ext };
}

test("project skills without a scenario: only the project's, missing ones added, not installed reported", async () => {
  const { pkg, ext } = await installed();
  const pi = fakePi({}, [ext], "", pkg);
  pi.emit("session_start");
  pi.hear(PROJECT_CHANNEL, { project: { name: "p", dir: "/p" }, block: "", skills: ["personal", "golang", "agent-browser", "nope"] });
  // Announced again once the project's skills are known.
  assert.deepEqual(pi.skills, { skills: ["personal", "golang", "agent-browser"], missing: ["nope"] });
  // pi's (from its commands) and the added ones' (from SKILL.md).
  assert.deepEqual(pi.descriptions, { personal: "About personal", golang: "The golang skill", "agent-browser": "The agent-browser skill" });
  for (let i = 0; i < 2; i++) {
    const options = promptOptions();
    pi.emit("before_agent_start", { systemPromptOptions: options });
    assert.deepEqual(options.skills.map((s) => s.name), ["personal", "golang", "agent-browser"]);
  }
});

test("project skills with a scenario: added to the scenario's (also another scenario's skill)", async () => {
  const { ext } = await installed();
  const pi = fakePi({ scenario: "lead" }, [ext]);
  pi.emit("session_start");
  pi.hear(PROJECT_CHANNEL, { project: { name: "p", dir: "/p" }, block: "", skills: ["debugger-only", "personal"] });
  assert.deepEqual(pi.skills, { skills: ["shared", "synology-nas", "debugger-only", "personal"], missing: [] });
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.deepEqual(options.skills.map((s) => s.name), ["shared", "synology-nas", "debugger-only", "personal"]);
});

const REGISTERED = createRegistry(scenarioNames().map(getScenario), roleNames().map(getRole));
const GO_SKILLS = ["golang", "agent-browser", "rex"];

/**
 * Which of golang (this package's code-writer folder, loaded by pi like every package skill),
 * agent-browser and rex (installed externally) a registered profile gets, with the project's
 * `skills.include` (none: no project).
 */
async function goSkills(profile: { scenario: string } | { role: string }, project?: string[]) {
  const pkg = await mkdtemp(join(tmpdir(), "pi-agent-pkg-"));
  const ext = await mkdtemp(join(tmpdir(), "pi-agent-ext-"));
  const write = async (dir: string, name: string) => {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: The ${name} skill\n---\n`);
  };
  await write(join(pkg, "code-writer", "golang"), "golang");
  await write(join(ext, "agent-browser"), "agent-browser");
  await write(join(ext, "rex"), "rex");
  const pi = fakePi(profile, [ext], "", pkg, { registry: REGISTERED, env: "role" in profile ? SUBAGENT : {}, hasUI: true });
  pi.emit("session_start");
  if (project) pi.hear(PROJECT_CHANNEL, { project: { name: "p", dir: "/p" }, block: "", skills: project });
  const options = promptOptions();
  options.skills.push(skill(join(pkg, "code-writer", "golang")));
  pi.emit("before_agent_start", { systemPromptOptions: options });
  const names = options.skills.map((s) => s.name as string);
  assert.deepEqual(pi.skills.skills, names);
  return { skills: names.filter((n) => GO_SKILLS.includes(n)), missing: pi.skills.missing };
}

test("a project with golang, agent-browser and rex: roles get their allowed ones, leads all three", async () => {
  const project = GO_SKILLS;
  assert.deepEqual((await goSkills({ role: "code-writer" }, project)).skills, ["golang", "agent-browser"]);
  assert.deepEqual((await goSkills({ role: "debugger" }, project)).skills, GO_SKILLS);
  // Left out by its allowlist, not missing.
  assert.deepEqual(await goSkills({ role: "the-sculptor" }, project), { skills: [], missing: [] });
  assert.deepEqual((await goSkills({ scenario: "sculptor-lead" }, project)).skills, GO_SKILLS);
  assert.deepEqual((await goSkills({ scenario: "code-lead" }, project)).skills, GO_SKILLS);
});

test("a project with only agent-browser: code-writer gets agent-browser, not golang", async () => {
  assert.deepEqual((await goSkills({ role: "code-writer" }, ["agent-browser"])).skills, ["agent-browser"]);
});

test("no project: roles get their whole allowlist", async () => {
  assert.deepEqual((await goSkills({ role: "code-writer" })).skills, ["golang", "agent-browser"]);
  assert.deepEqual((await goSkills({ role: "debugger" })).skills, GO_SKILLS);
  // A project without skills.include counts as none.
  assert.deepEqual((await goSkills({ role: "code-writer" }, undefined)).skills, ["golang", "agent-browser"]);
});

test("golang never reaches the-sculptor, which does not allow it", async () => {
  assert.deepEqual((await goSkills({ role: "the-sculptor" })).skills, []);
  assert.deepEqual((await goSkills({ role: "the-sculptor" }, ["golang"])).skills, []);
});

test("project skills: an empty include leaves no skills", () => {
  const pi = fakePi({});
  pi.emit("session_start");
  pi.hear(PROJECT_CHANNEL, { block: "", skills: [] });
  assert.deepEqual(pi.skills, { skills: [], missing: [] });
});

test("skillActive: scenario rules, project includes, union", () => {
  const scenario = { name: "code-writer", known: ["code-writer", "debugger"], allowed: new Set(["ext-in"]) };
  const on = (rules: object, name: string, dir: string) => skillActive({ skillsDir: SKILLS, ...rules }, name, dir);
  assert.equal(on({}, "x", "/anywhere/x"), true);
  assert.equal(on({ scenario }, "t", join(SKILLS, "debugger", "t")), false);
  assert.equal(on({ scenario }, "ext", "/ext/ext"), false);
  assert.equal(on({ scenario }, "ext-in", "/ext/ext-in"), true);
  assert.equal(on({ scenario, project: new Set(["t"]) }, "t", join(SKILLS, "debugger", "t")), true);
  assert.equal(on({ project: new Set(["t"]) }, "shared", join(SKILLS, "shared")), false);
  assert.equal(on({ project: new Set(["t"]) }, "t", "/ext/t"), true);
});

test("skillActive: a role gets its allowlist, narrowed by the project's skills; a scenario's allowlist only without them", () => {
  const known = ["code-writer", "debugger"];
  const role = { name: "debugger", known, role: true, allowed: new Set(["golang", "ext-in"]) };
  const lead = { name: "lead", known, allowed: new Set(["golang", "ext-in"]) };
  const on = (rules: object, name: string, dir: string) => skillActive({ skillsDir: SKILLS, ...rules }, name, dir);
  const golang = join(SKILLS, "code-writer", "golang");
  // Another profile's package skill and an external one, by name.
  assert.equal(on({ scenario: role }, "golang", golang), true);
  assert.equal(on({ scenario: role }, "ext-in", "/ext/ext-in"), true);
  assert.equal(on({ scenario: role }, "ext", "/ext/ext"), false);
  // The project narrows a role's allowlist and adds nothing to it.
  assert.equal(on({ scenario: role, project: new Set(["ext-in", "ext"]) }, "golang", golang), false);
  assert.equal(on({ scenario: role, project: new Set(["ext-in", "ext"]) }, "ext-in", "/ext/ext-in"), true);
  assert.equal(on({ scenario: role, project: new Set(["ext-in", "ext"]) }, "ext", "/ext/ext"), false);
  // Shared and own skills stay either way, unless the allowlist names them: then the project decides.
  assert.equal(on({ scenario: { ...role, name: "code-writer" }, project: new Set(["ext-in"]) }, "golang", golang), false);
  assert.equal(on({ scenario: { ...role, name: "code-writer" } }, "golang", golang), true);
  assert.equal(on({ scenario: role, project: new Set() }, "shared", join(SKILLS, "shared")), true);
  assert.equal(on({ scenario: role, project: new Set() }, "own", join(SKILLS, "debugger", "own")), true);
  // A scenario: the project's skills replace its allowlist.
  assert.equal(on({ scenario: lead, project: new Set(["ext"]) }, "ext", "/ext/ext"), true);
  assert.equal(on({ scenario: lead, project: new Set(["ext"]) }, "golang", golang), false);
  assert.equal(on({ scenario: lead }, "golang", golang), true);
});

test("scenarioRules: extension tools' and global guidelines only, de-duplicated", () => {
  const all = [builtin("read"), builtin("bash"), fromExt("a"), fromExt("b"), fromExt("inactive")];
  const guidelines = { read: ["r"], bash: ["b"], a: [" A1 ", "shared"], b: ["shared", ""], inactive: ["x"] };
  assert.equal(scenarioRules(undefined, ["read", "bash", "b", "a"], all, guidelines, ["global", "A1"]), "- shared\n- A1\n- global");
  assert.equal(scenarioRules(undefined, ["read", "bash"], all, guidelines, []), undefined);
  assert.equal(scenarioRules(" \n", ["read", "bash"], all, guidelines, []), undefined);
});

test("scenarioRules: the scenario's own rules come first, as is (trimmed)", () => {
  const all = [builtin("read"), fromExt("a")];
  const guidelines = { read: ["r"], a: ["A"] };
  const own = "\n## Scenario\n- own 1\n  continued\n- own 2\n";
  assert.equal(scenarioRules(own, ["read", "a"], all, guidelines, ["global"]), "## Scenario\n- own 1\n  continued\n- own 2\n- A\n- global");
  assert.equal(scenarioRules("- own", ["read"], all, guidelines, []), "- own");
});

test("defineScenario trims rules and rejects empty ones", () => {
  const base = { name: "t", systemPrompt: "p", tools: [] };
  assert.equal(defineScenario({ ...base, rules: "\n- a\n- b\n" }).rules, "- a\n- b");
  assert.equal(defineScenario(base).rules, undefined);
  assert.throws(() => defineScenario({ ...base, rules: " \n " }), /rules must not be empty/);
});

test("the scenario's rules open its <rules> section", () => {
  const pi = fakePi({ scenario: "ruled-lead" });
  pi.emit("session_start");
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.equal(options.sections.rules, `${RULED_LEAD.rules}\n- Use my_tool for X`);
});

test("scenarioRules: codemode's guidelines stay; hidden tools' are left out (they are in codemode's description)", () => {
  const all = [builtin("codemode"), builtin("read"), fromExt("a"), fromExt("b")];
  const guidelines = { codemode: ["Use codemode"], read: ["r"], a: ["A"], b: ["B"] };
  assert.equal(scenarioRules(undefined, ["codemode", "read", "a", "b"], all, guidelines, [], ["read", "a"]), "- Use codemode\n- B");
});

test("scenarioActiveTools: built-ins are the scenario's, extension tools stay", () => {
  const all = [builtin("read"), builtin("bash"), builtin("grep"), fromExt("my_ext_tool")];
  assert.deepEqual(scenarioActiveTools(["grep", "read"], ["read", "bash", "my_ext_tool"], all), [
    "grep",
    "read",
    "my_ext_tool",
  ]);
});

test("scenarioActiveTools: disabled extension tools are left out; unknown disabled names are ignored", () => {
  const all = [builtin("read"), fromExt("worktree_add"), fromExt("worktree_list")];
  assert.deepEqual(scenarioActiveTools(["read"], ["read", "worktree_add", "worktree_list"], all, ["worktree_add", "not_loaded"]), [
    "read",
    "worktree_list",
  ]);
});

test("debugger: disabledTools are off at session start and stay off when an extension turns them on later", () => {
  const WT = ["worktree_add", "worktree_enter", "worktree_remove", "worktree_list", "worktree_exit"];
  const pi = fakePi({ role: "debugger" }, [], "", SKILLS, { env: SUBAGENT, extTools: WT });
  pi.emit("session_start");
  const kept = ["worktree_enter", "worktree_list", "worktree_exit"];
  assert.deepEqual(pi.active, [...getRole("debugger").tools, "my_tool", ...kept]);
  // A later extension's session_start (or a reload) activates them again.
  pi.activate(["worktree_add", "worktree_remove"]);
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.deepEqual(pi.active, [...getRole("debugger").tools, "my_tool", ...kept]);
});

test("a profile without disabledTools keeps every extension tool", () => {
  const WT = ["worktree_add", "worktree_remove"];
  const pi = fakePi({ role: "code-writer" }, [], "", SKILLS, { env: SUBAGENT, extTools: WT });
  pi.emit("session_start");
  pi.emit("before_agent_start", { systemPromptOptions: promptOptions() });
  assert.deepEqual(pi.active, [...getRole("code-writer").tools, "my_tool", ...WT]);
});

test("keepSkill drops only other scenarios' folders under the skills dir", () => {
  const known = ["code-writer", "debugger"];
  const keep = (dir: string) => keepSkill(dir, SKILLS, "code-writer", known);
  assert.equal(keep(join(SKILLS, "shared")), true);
  assert.equal(keep(join(SKILLS, "synology", "x")), true);
  assert.equal(keep(join(SKILLS, "code-writer", "x")), true);
  assert.equal(keep(join(SKILLS, "debugger", "x")), false);
  assert.equal(keep("/elsewhere/debugger/x"), true);
  assert.equal(keep(SKILLS), true);
});

/** A Go module dir and a bin dir with a fake gopls. */
async function goWorkdir() {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-go-"));
  await writeFile(join(root, "go.mod"), "module example.com/m\n");
  const bin = join(root, "bin");
  await mkdir(bin);
  await writeFile(join(bin, "gopls"), "#!/bin/sh\n");
  await chmod(join(bin, "gopls"), 0o755);
  return { root, bin };
}

test("code-writer in a Go module: registers gopls (codemode only, vulncheck hidden)", async () => {
  const { root, bin } = await goWorkdir();
  const pi = fakePi({ role: "code-writer" }, [], "", SKILLS, { env: SUBAGENT, cwd: root, mcpEnv: { env: { PATH: bin }, home: root } });
  pi.emit("session_start");
  assert.equal(pi.mcp.length, 1);
  const { name, config } = pi.mcp[0] as { name: string; config: any };
  assert.equal(name, "gopls");
  assert.equal(config.command, join(bin, "gopls"));
  assert.deepEqual(config.args, ["mcp"]);
  assert.equal(config.cwd, root);
  assert.equal(config.exposure, "codemode");
  assert.deepEqual(config.toolExposure, { go_vulncheck: "hidden" });
  assert.deepEqual(pi.notes, []);
});

test("code-writer outside a Go module, or another profile: no MCP server", async () => {
  const { root, bin } = await goWorkdir();
  const env = { env: { PATH: bin }, home: root };
  const notGo = await mkdtemp(join(tmpdir(), "pi-agent-nogo-"));
  const a = fakePi({ role: "code-writer" }, [], "", SKILLS, { env: SUBAGENT, cwd: notGo, mcpEnv: env });
  a.emit("session_start");
  // A profile without mcpServers (the test scenario lead).
  const b = fakePi({ scenario: LEAD.name }, [], "", SKILLS, { cwd: root, mcpEnv: env });
  b.emit("session_start");
  const c = fakePi({}, [], "", SKILLS, { cwd: root, mcpEnv: env });
  c.emit("session_start");
  for (const pi of [a, b, c]) {
    assert.deepEqual(pi.mcp, []);
    assert.deepEqual(pi.notes, []);
  }
});

test("code-writer in a Go module without gopls: warns (UI) and continues without it", async () => {
  const { root } = await goWorkdir();
  const pi = fakePi({ role: "code-writer" }, [], "", SKILLS, { env: SUBAGENT, cwd: root, hasUI: true, mcpEnv: { env: { PATH: "" }, home: root } });
  pi.emit("session_start");
  assert.deepEqual(pi.mcp, []);
  assert.equal(pi.shutdown, false);
  assert.equal(pi.notes.length, 1);
  assert.equal(pi.notes[0].type, "warning");
  assert.match(pi.notes[0].message, /gopls is not installed/);
  assert.deepEqual(pi.entries.filter((e) => e.customType === ENTRY.error), []);
  // The role still applies.
  assert.deepEqual(pi.announced[0], { channel: ROLE_CHANNEL, data: { name: "code-writer" } });
});

test("registerMcpServer failing (e.g. MCP replaced): a warning, not an error", async () => {
  const { root, bin } = await goWorkdir();
  const pi = fakePi({ role: "code-writer" }, [], "", SKILLS, {
    env: SUBAGENT,
    cwd: root,
    hasUI: true,
    mcpEnv: { env: { PATH: bin }, home: root },
    registerError: "boom",
  });
  pi.emit("session_start");
  assert.equal(pi.shutdown, false);
  assert.match(pi.notes[0].message, /gopls not registered: boom/);
});

test("pi-agent.scenario entry: once per scenario, none without one or for an unknown one", () => {
  const pi = fakePi({ scenario: "ruled-lead" });
  pi.emit("session_start");
  pi.emit("session_start", { reason: "resume" });
  assert.deepEqual(pi.entries.filter((e) => e.customType === ENTRY.scenario).map((e) => e.data), [{ version: 1, name: "ruled-lead" }]);
  const none = fakePi({});
  none.emit("session_start");
  assert.equal(none.entries.length, 0);
  const unknown = fakePi({ scenario: "nope" });
  const error = console.error;
  console.error = () => {};
  try {
    unknown.emit("session_start");
  } finally {
    console.error = error;
  }
  assert.deepEqual(unknown.entries.map((e) => e.customType), [ENTRY.error]);
});

test("setup rule: /resume switches to the recorded scenario; startup mismatch is an error unless overridden", () => {
  const recorded = { customType: ENTRY.scenario, data: { version: 1, name: "lead" } };
  const quiet = (f: () => void) => {
    const error = console.error;
    console.error = () => {};
    try {
      f();
    } finally {
      console.error = error;
    }
  };
  // /resume into a code-writer session from a process started with another scenario.
  const resumed = fakePi({ scenario: "ruled-lead" }, [], "", SKILLS, { hasUI: true });
  resumed.entries.push(recorded);
  resumed.emit("session_start", { reason: "resume" });
  assert.deepEqual(resumed.announced[0], { channel: SCENARIO_CHANNEL, data: { name: "lead" } });
  assert.match(resumed.notes[0]!.message, /Scenario lead, as recorded in this session/);
  assert.equal(resumed.entries.length, 1);

  // startup (pi -c / --session) with another scenario, or none: error and exit.
  for (const flags of [{ scenario: "ruled-lead" }, {}]) {
    const pi = fakePi(flags);
    pi.entries.push(recorded);
    quiet(() => pi.emit("session_start", { reason: "startup" }));
    assert.equal(pi.shutdown, true);
    assert.match((pi.entries[1]!.data as { message: string }).message, /recorded with the scenario lead/);
  }

  // --allow-setup-change: switch, or drop it (recorded as none).
  const switched = fakePi({ scenario: "ruled-lead", "allow-setup-change": true as unknown as string });
  switched.entries.push(recorded);
  switched.emit("session_start", { reason: "startup" });
  assert.equal(switched.shutdown, false);
  assert.deepEqual(switched.entries[1]!.data, { version: 1, name: "ruled-lead" });
  const dropped = fakePi({ "allow-setup-change": true as unknown as string });
  dropped.entries.push(recorded);
  dropped.emit("session_start", { reason: "startup" });
  assert.deepEqual(dropped.entries[1]!.data, { version: 1, name: null });
  assert.equal(dropped.announced.some((a: any) => a.channel === SCENARIO_CHANNEL), false);
});

/** Runs `f` with console.error silenced (startup errors also go to stderr outside the TUI). */
function quietly(f: () => void): void {
  const error = console.error;
  console.error = () => {};
  try {
    f();
  } finally {
    console.error = error;
  }
}

const errorOf = (pi: { entries: Array<{ customType: string; data: unknown }> }) =>
  (pi.entries.find((e) => e.customType === ENTRY.error)?.data as { message: string } | undefined)?.message;

test("--role at the top level stops the session: roles are for subagents", () => {
  const pi = fakePi({ role: "code-writer" });
  quietly(() => pi.emit("session_start"));
  assert.equal(pi.shutdown, true);
  assert.equal(errorOf(pi), '--role is for subagents: roles run under subagent_spawn (role: "code-writer")');
  assert.deepEqual(pi.announced.map((a: any) => a.channel), ["pi-agent.session-aborted"]);
  assert.deepEqual(pi.active, ["read", "bash", "edit", "write", "my_tool"]);
});

test("--scenario in a subagent stops the child: a subagent runs a role", () => {
  const pi = fakePi({ scenario: "sculptor-lead" }, [], "", SKILLS, { env: SUBAGENT });
  quietly(() => pi.emit("session_start"));
  assert.equal(pi.shutdown, true);
  assert.equal(errorOf(pi), "A subagent runs a role, not a scenario (--scenario sculptor-lead)");
  // Also with a valid --role next to it.
  const both = fakePi({ scenario: "lead", role: "code-writer" }, [], "", SKILLS, { env: SUBAGENT });
  quietly(() => both.emit("session_start"));
  assert.equal(errorOf(both), "A subagent runs a role, not a scenario (--scenario lead)");
});

test("--scenario at the top level is looked up as a scenario: a role name is unknown there", () => {
  const pi = fakePi({ scenario: "code-writer" });
  quietly(() => pi.emit("session_start"));
  assert.equal(pi.shutdown, true);
  assert.match(errorOf(pi)!, /^Unknown scenario "code-writer" \(known: lead, ruled-lead\)\. code-writer is a role/);
});

test("--role in a subagent is looked up as a role: a scenario name or an unknown one stops the child", () => {
  for (const [name, message] of [
    ["lead", /^Unknown role "lead" \(known: .*\)\. lead is a scenario/],
    ["nope", /^Unknown role "nope"/],
  ] as const) {
    const pi = fakePi({ role: name }, [], "", SKILLS, { env: SUBAGENT });
    quietly(() => pi.emit("session_start"));
    assert.equal(pi.shutdown, true);
    assert.match(errorOf(pi)!, message);
    assert.equal(pi.entries.some((e) => e.customType === ENTRY.role), false);
  }
});

test("a subagent with --role gets the role's prompt, rules, tools and own skills, announces it on the role channel and records pi-agent.role", () => {
  const role = getRole("debugger");
  const pi = fakePi({ role: "debugger" }, [], "- Global 1", SKILLS, { env: SUBAGENT });
  pi.emit("session_start");
  assert.equal(pi.shutdown, false);
  assert.deepEqual(pi.announced, [
    { channel: ROLE_CHANNEL, data: { name: "debugger" } },
    { channel: SKILLS_CHANNEL, data: { skills: ["shared", "synology-nas", "debugger-only"], missing: [] } },
  ]);
  assert.deepEqual(pi.entries, [{ customType: ENTRY.role, data: { version: 1, name: "debugger" } }]);
  assert.deepEqual(pi.active, [...role.tools, "my_tool"]);
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.equal(options.customPrompt, role.systemPrompt);
  assert.deepEqual(options.skills.map((s) => s.name), ["shared", "synology-nas", "debugger-only"]);
  assert.equal(options.sections.rules, [role.rules, "- Use my_tool for X"].filter(Boolean).join("\n"));
  assert.equal(options.sections.global_rules, `${GLOBAL_RULES_PRECEDENCE}\n\n- Global 1`);
});

test("a child with --role code-writer gets code-writer's prompt and tools and records pi-agent.role", () => {
  const role = getRole("code-writer");
  const pi = fakePi({ role: "code-writer" }, [], "", SKILLS, { env: SUBAGENT });
  pi.emit("session_start");
  pi.emit("session_start", { reason: "reload" });
  assert.deepEqual(pi.entries, [{ customType: ENTRY.role, data: { version: 1, name: "code-writer" } }]);
  assert.deepEqual(pi.active.slice(0, role.tools.length), role.tools);
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.equal(options.customPrompt, role.systemPrompt);
});

test("a subagent without --role is unchanged: pi's prompt and tools, no entry", () => {
  const pi = fakePi({}, [], "", SKILLS, { env: SUBAGENT });
  pi.emit("session_start");
  assert.deepEqual(pi.announced, [{ channel: SKILLS_CHANNEL, data: { skills: ALL, missing: [] } }]);
  assert.deepEqual(pi.entries, []);
  const options = promptOptions();
  pi.emit("before_agent_start", { systemPromptOptions: options });
  assert.deepEqual(options, promptOptions());
});

test("resuming an old child session with only pi-agent.scenario: code-writer with --role code-writer starts and records pi-agent.role", () => {
  const pi = fakePi({ role: "code-writer" }, [], "", SKILLS, { env: SUBAGENT });
  pi.entries.push({ customType: ENTRY.scenario, data: { version: 1, name: "code-writer" } });
  quietly(() => pi.emit("session_start", { reason: "startup" }));
  assert.equal(pi.shutdown, false);
  assert.deepEqual(pi.announced[0], { channel: ROLE_CHANNEL, data: { name: "code-writer" } });
  assert.deepEqual(pi.entries.at(-1), { customType: ENTRY.role, data: { version: 1, name: "code-writer" } });
  // That old scenario entry is its recorded role: another role at startup is a mismatch.
  const other = fakePi({ role: "debugger" }, [], "", SKILLS, { env: SUBAGENT });
  other.entries.push({ customType: ENTRY.scenario, data: { version: 1, name: "code-writer" } });
  quietly(() => other.emit("session_start", { reason: "startup" }));
  assert.equal(other.shutdown, true);
  assert.match(errorOf(other)!, /recorded with the role code-writer, not debugger/);
});

test("setup rule for roles: /resume uses the recorded role; a startup mismatch is an error unless --allow-setup-change", () => {
  const recorded = { customType: ENTRY.role, data: { version: 1, name: "code-writer" } };
  const resumed = fakePi({ role: "debugger" }, [], "", SKILLS, { env: SUBAGENT, hasUI: true });
  resumed.entries.push(recorded);
  resumed.emit("session_start", { reason: "resume" });
  assert.deepEqual(resumed.announced[0], { channel: ROLE_CHANNEL, data: { name: "code-writer" } });
  assert.match(resumed.notes[0]!.message, /Role code-writer, as recorded in this session/);
  assert.equal(resumed.entries.length, 1);

  for (const flags of [{ role: "debugger" }, {}]) {
    const pi = fakePi(flags, [], "", SKILLS, { env: SUBAGENT });
    pi.entries.push(recorded);
    quietly(() => pi.emit("session_start", { reason: "startup" }));
    assert.equal(pi.shutdown, true);
    assert.match(errorOf(pi)!, /recorded with the role code-writer.*--allow-setup-change/);
  }

  const allow = { "allow-setup-change": true as unknown as string };
  const switched = fakePi({ role: "debugger", ...allow }, [], "", SKILLS, { env: SUBAGENT });
  switched.entries.push(recorded);
  switched.emit("session_start", { reason: "startup" });
  assert.deepEqual(switched.entries.at(-1), { customType: ENTRY.role, data: { version: 1, name: "debugger" } });
  // Dropping an old child's scenario entry (its role) is recorded as no role.
  const dropped = fakePi(allow, [], "", SKILLS, { env: SUBAGENT });
  dropped.entries.push({ customType: ENTRY.scenario, data: { version: 1, name: "code-writer" } });
  dropped.emit("session_start", { reason: "startup" });
  assert.deepEqual(dropped.entries.at(-1), { customType: ENTRY.role, data: { version: 1, name: null } });
  assert.equal(dropped.announced.some((a: any) => a.channel === ROLE_CHANNEL), false);
});

test("resuming a top-level session recorded with a name that is now a role fails: Unknown scenario, naming --allow-setup-change", () => {
  const recorded = { customType: ENTRY.scenario, data: { version: 1, name: "the-sculptor" } };
  const starts: Array<[Record<string, string>, string]> = [
    [{}, "startup"],
    [{ scenario: "the-sculptor" }, "startup"],
    [{ scenario: "lead" }, "startup"],
    [{}, "resume"],
  ];
  for (const [flags, reason] of starts) {
    const pi = fakePi(flags);
    pi.entries.push(recorded);
    quietly(() => pi.emit("session_start", { reason }));
    assert.equal(pi.shutdown, true, JSON.stringify(flags));
    const message = errorOf(pi)!;
    assert.match(message, /^Unknown scenario "the-sculptor"/);
    assert.match(message, /--allow-setup-change/);
  }
  // With it, the session continues with the given scenario.
  const switched = fakePi({ scenario: "lead", "allow-setup-change": true as unknown as string });
  switched.entries.push(recorded);
  switched.emit("session_start", { reason: "startup" });
  assert.equal(switched.shutdown, false);
  assert.deepEqual(switched.entries.at(-1), { customType: ENTRY.scenario, data: { version: 1, name: "lead" } });
});
