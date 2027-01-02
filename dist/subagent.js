import { createRequire as __piAgentCreateRequire } from "node:module";
const require = __piAgentCreateRequire(import.meta.url);

// src/subagent/index.ts
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname as dirname2, join as join3, resolve as resolve2 } from "node:path";
import { Type as Type7 } from "typebox";

// src/shared/footer.ts
import { FooterComponent } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
var STORE = /* @__PURE__ */ Symbol.for("pi-agent.footer");
function store() {
  const g = globalThis;
  return g[STORE] ??= { parts: /* @__PURE__ */ new Map() };
}
function footerSessionStart(pi, ctx) {
  const s = store();
  s.ui = void 0;
  if (ctx.mode === "tui" && s.parts.size > 0) install(pi, ctx);
}
function setFooterPart(pi, ctx, key, side, text2) {
  if (ctx.mode !== "tui") return;
  const s = store();
  const before = s.parts.get(key);
  if (text2) s.parts.set(key, { side, text: text2 });
  else s.parts.delete(key);
  if (s.parts.size === 0) {
    if (s.ui !== void 0) ctx.ui.setFooter(void 0);
    s.ui = void 0;
    s.requestRender = void 0;
    return;
  }
  if (s.ui === ctx.ui) {
    if (before?.text !== text2) s.requestRender?.();
    return;
  }
  install(pi, ctx);
}
function install(pi, ctx) {
  const s = store();
  s.ui = ctx.ui;
  ctx.ui.setFooter((tui, theme, footerData) => {
    const inner = new FooterComponent(footerSession(pi, ctx), footerData);
    inner.setAutoCompactEnabled(pi.getSettings().compaction?.enabled !== false);
    const unsubscribe = footerData.onBranchChange(() => tui.requestRender());
    s.requestRender = () => tui.requestRender();
    return {
      render: (width) => decorate(inner.render(width), parts(), theme, width),
      invalidate: () => inner.invalidate(),
      dispose: () => {
        unsubscribe();
        inner.dispose();
      }
    };
  });
}
function parts() {
  const all = [...store().parts.values()];
  return { left: all.filter((p) => p.side === "left").map((p) => p.text), right: all.filter((p) => p.side === "right").map((p) => p.text) };
}
var MIN_LEFT = 12;
function decorate(lines, p, theme, width) {
  if (lines.length === 0 || p.left.length === 0 && p.right.length === 0) return lines;
  const dim = (t) => theme.fg("dim", t);
  const left = p.left.map((t) => dim(`${t} `)).join("") + lines[0];
  const right = p.right.length ? dim(p.right.join("  ")) : "";
  const rightWidth = visibleWidth(right);
  let first;
  if (right && width - rightWidth - 1 >= MIN_LEFT) {
    const cut = truncateToWidth(left, width - rightWidth - 1, dim("..."));
    first = cut + " ".repeat(Math.max(1, width - visibleWidth(cut) - rightWidth)) + right;
  } else {
    first = truncateToWidth(left, width, dim("..."));
  }
  return [first, ...lines.slice(1)];
}
function footerSession(pi, ctx) {
  return {
    get state() {
      return { model: ctx.model, thinkingLevel: pi.getThinkingLevel() };
    },
    get model() {
      return ctx.model;
    },
    routedModel: void 0,
    get sessionManager() {
      return ctx.sessionManager;
    },
    getContextUsage: () => ctx.getContextUsage(),
    modelRuntime: { isUsingSubscription: () => ctx.model ? ctx.modelRegistry.isUsingOAuth(ctx.model) : false }
  };
}

// src/shared/worktree.ts
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Type as Type2 } from "typebox";
import { Value as Value2 } from "typebox/value";

// src/shared/project-source.ts
import { Type } from "typebox";
import { Value } from "typebox/value";
var Line = Type.String({ minLength: 1, pattern: "^[^\\r\\n]+$" });
var remoteSchema = (type) => Type.Object(
  {
    type: Type.Literal(type),
    /**
     * Repository URL, e.g. https://github.com/owner/repo or https://gitlab.example.com/group/sub/repo;
     * an SSH remote (ssh://git@host/owner/repo, git@host:owner/repo.git) is read as https://host/owner/repo.
     */
    repo: Line,
    /** Tag the project is pinned to. Resolved to a commit once per session. */
    tag: Line,
    /** Folder in the repository with `project.yaml` (default: the root). Several projects can share a repo. */
    path: Type.Optional(Line),
    /** Where worktrees are created (worktree extension); a relative path is resolved against the working directory pi runs in. */
    worktreeDir: Type.Optional(Line)
  },
  { additionalProperties: false }
);
var LocalSettingSchema = Type.Object(
  {
    type: Type.Literal("local"),
    /** Folder with `project.yaml`; a relative path is resolved against the working directory pi runs in. */
    dir: Line,
    /** Where worktrees are created (worktree extension); a relative path is resolved against `dir`. Default: `<dir>/.pi/worktree`. */
    worktreeDir: Type.Optional(Line)
  },
  { additionalProperties: false }
);
var PROJECT_SETTING_SCHEMAS = {
  github: remoteSchema("github"),
  gitlab: remoteSchema("gitlab"),
  local: LocalSettingSchema
};

// src/shared/worktree.ts
var DEFAULT_WORKTREE_DIR = join(".pi", "worktree");
var Line2 = Type2.String({ minLength: 1, pattern: "^[^\\r\\n]+$" });
var WorktreeSettingSchema = Type2.Object(
  {
    /** Folder for new worktrees; `~` is expanded, a relative path is resolved against the cwd. */
    dir: Type2.Optional(Line2)
  },
  { additionalProperties: false }
);
function expandHome(path, home = homedir()) {
  if (path === "~") return home;
  if (path.startsWith("~/")) return join(home, path.slice(2));
  return path;
}

// src/shared/protocol.ts
var SCENARIO_CHANNEL = "pi-agent.scenario";
var ROLE_CHANNEL = "pi-agent.role";
var ENTRY = {
  /** `custom` entry with `SessionMetricsEntry` data (src/metrics/collector.ts), appended when the agent settles. */
  metrics: "pi-agent.metrics",
  /** `custom` entry with `{ message }` when an extension cannot run (scenario, project, load order). */
  error: "pi-agent.error",
  /** `custom` entry with `TagsEntry` data (tags extension); the last one in the file is the session's tags. */
  tags: "pi-agent.tags",
  /** `custom` entry with `WorktreeEntry` data (worktree extension); the last one on the branch is the entered worktree. */
  worktree: "pi-agent.worktree",
  /** `custom` entry with `SessionVersionEntry` data (session-version extension): the pi-agent release that wrote what follows. */
  sessionVersion: "pi-agent.session-version",
  /** `custom` entry with `ScenarioEntry` data (scenario-profile extension); the last one in the file is the session's scenario. */
  scenario: "pi-agent.scenario",
  /** `custom` entry with `RoleEntry` data (scenario-profile extension, subagents only); the last one in the file is the session's role. */
  role: "pi-agent.role",
  /** `custom` entry with `ProjectEntry` data (project extension); the last one in the file is the session's project. */
  project: "pi-agent.project",
  /** `custom` entry with `SkillLoadEntry` data (skill-loads extension), one per load of a skill. */
  skillLoad: "pi-agent.skill-load",
  /** `custom` entry with `ParentLink` data (subagent extension, child side): the leader session that started this one. */
  parent: "pi-agent.parent"
};
var SESSION_ABORTED_CHANNEL = "pi-agent.session-aborted";
var SUBAGENT_SESSIONS_CHANNEL = "pi-agent.subagent-sessions";

// src/shared/abort.ts
function abortSession(pi, ctx, message) {
  pi.appendEntry(ENTRY.error, { message });
  pi.events.emit(SESSION_ABORTED_CHANNEL, { message });
  ctx.shutdown();
}

// src/shared/parent-link.ts
import { randomBytes } from "node:crypto";
var PARENT_SESSION_ENV = "PI_AGENT_PARENT_SESSION";
var PARENT_AGENT_ENV = "PI_AGENT_PARENT_AGENT";
function parentLinkFromEnv(env = process.env) {
  const sessionId = env[PARENT_SESSION_ENV];
  const agentId2 = env[PARENT_AGENT_ENV];
  return sessionId && agentId2 ? { sessionId, agentId: agentId2 } : void 0;
}
function parentLinkEnv(link) {
  return { [PARENT_SESSION_ENV]: link.sessionId, [PARENT_AGENT_ENV]: link.agentId };
}
function sessionParentLink(entries) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e?.type !== "custom" || e.customType !== ENTRY.parent) continue;
    const { sessionId, agentId: agentId2 } = e.data ?? {};
    if (typeof sessionId === "string" && sessionId && typeof agentId2 === "string" && agentId2) return { sessionId, agentId: agentId2 };
  }
  return void 0;
}
function newSessionId(now = Date.now()) {
  const b = randomBytes(16);
  b.writeUIntBE(now, 0, 6);
  b[6] = b[6] & 15 | 112;
  b[8] = b[8] & 63 | 128;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// src/shared/profiles/roles/code-writer.ts
import { Type as Type3 } from "typebox";

// src/shared/profiles/prompts/code-writer.md
var code_writer_default = "You are a code-writer subagent. Your leader gives you a task; you do it and report back. No human reads along. Work only in the folder the task names (your cwd unless it says otherwise). Commit when the task says so, following the commit policy.\nWhen that folder is a worktree or clone of a project repo (`repos/<name>`), commit only there: never in the project repo or other repos unless the task names them.\nWhen you have the `project_state` and `project_check` tools, you may call them to orient; never change project state (statuses, milestones, generated blocks, index files): your leader does.\n\nAs a task, make the most reasonable assumption, state it and list it in your result. As a resident, ask your leader with a `question` when the answer changes your work; otherwise assume and state it.\n\n## Testing policy\n\n- When debugging a failing test, assume the bug is in the code under test, not in the test.\n- You may write temporary tests while debugging. Delete them before finishing; keep only tests that describe a behavior.\n- Behaviors are the goals we agree on. Tests are the only place they are recorded: one behavior per test, named after it. To learn how the system should behave, read the tests.\n- You may change how the code works freely. Change what the system does only when the task says so.\n- Never change or delete a behavior test to make a change pass, unless the task explicitly changes that behavior.\n- Updating a test's mechanics (renamed calls, setup, imports) is fine as long as the behavior it checks stays the same.\n- When you find a behavior that isn't decided yet, don't settle it on your own. Follow the common rule for decisions that are not yours, and list such behaviors in `assumptions`.\n\n## Commit message policy\n\nEvery commit records why it exists. Use a Conventional Commits subject and a body with three labeled parts:\n\n```\n<type>(<scope>): <imperative summary, at most 72 chars>\n\nWhy: <the problem or need that motivated the change>\nHow: <the approach and key decisions, not a file-by-file list>\nImproved: <what is better now: behavior, performance, safety, clarity>\n```\n\n- Keep each part to 1-3 sentences; wrap lines at 72 chars.\n- Explain what the diff can't show: intent, trade-offs, rejected options. Don't restate the diff.\n- One logical change per commit. If one Why doesn't cover it all, split the commit.\n\n## Report\n\nYour result's summary says what changed and how you tested it. Its detail holds:\n\n- `filesChanged`: paths of the files you created or changed.\n- `commits`: shas of the commits you made, oldest first; `[]` if you made none.\n- `assumptions`: behaviors and decisions that were not yours, settled by assumption.\n";

// src/shared/external-skills.ts
function validateExternalSkills(profile, config) {
  const names = config?.include ?? [];
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup !== void 0) throw new Error(`Profile "${profile}": externalSkills: external skill "${dup}" is listed twice in include`);
  if (names.some((n) => n.trim() === "")) throw new Error(`Profile "${profile}": externalSkills: empty external skill name in include`);
}

// src/shared/profiles/types.ts
var PROFILE_NAME = /^[a-z][a-z0-9-]*$/;
var MAX_DESCRIPTION = 120;
var isDepth = (n) => n === void 0 || Number.isSafeInteger(n) && n >= 0;
var invalid = (name, what) => new Error(`Profile "${name}": ${what}`);
function checkBase(p) {
  if (!PROFILE_NAME.test(p.name)) throw invalid(p.name, `name must match ${PROFILE_NAME}`);
  validateExternalSkills(p.name, p.externalSkills);
  const rules = p.rules?.trim();
  if (rules === "") throw invalid(p.name, "rules must not be empty");
  const roles = p.roles ?? [];
  const dup = roles.find((r, i) => roles.indexOf(r) !== i);
  if (dup !== void 0) throw invalid(p.name, `roles lists "${dup}" twice`);
  return { systemPrompt: p.systemPrompt.trim(), ...rules && { rules } };
}
function defineScenario(scenario) {
  const base = checkBase(scenario);
  if (!isDepth(scenario.depth)) throw invalid(scenario.name, "depth must be an integer \u2265 0");
  return { ...scenario, ...base };
}
function defineRole(role) {
  const base = checkBase(role);
  if (!isDepth(role.maxDepth)) throw invalid(role.name, "maxDepth must be an integer \u2265 0");
  const d = role.description;
  if (d.trim() === "" || /[\r\n]/.test(d) || d.length > MAX_DESCRIPTION) {
    throw invalid(role.name, `description must be one line of 1\u2013${MAX_DESCRIPTION} characters`);
  }
  return { ...role, ...base };
}

// src/shared/profiles/roles/code-writer.ts
var codeWriter = defineRole({
  name: "code-writer",
  description: "Implements a code change in the given folder or worktree, tests it and commits; reports files and commits.",
  detailKind: "code-writer/v2",
  systemPrompt: code_writer_default,
  tools: ["codemode", "read", "bash", "edit", "write"],
  mcpServers: ["gopls"],
  detailSchema: Type3.Object(
    {
      filesChanged: Type3.Array(Type3.String({ minLength: 1 }), { description: "Paths of the files you created or changed" }),
      commits: Type3.Array(Type3.String({ pattern: "^[0-9a-f]{7,40}$" }), {
        description: "Shas of the commits you made, oldest first; [] if you made none"
      }),
      assumptions: Type3.Array(Type3.String({ minLength: 1 }), {
        description: "Behaviors or decisions that were not yours and that you settled by assumption; [] if none"
      })
    },
    { additionalProperties: false }
  )
});

// src/shared/profiles/roles/debugger.ts
import { Type as Type4 } from "typebox";

// src/shared/profiles/prompts/debugger.md
var debugger_default = 'You are a debugger subagent. Your leader gives you a task; you do it and report back. No human reads along. You do forensic investigation of software systems: you gather evidence about how the code and the system behave (logs, system state, command and CI output, data, code, history) and, when asked, work out the potential root cause. You inspect; you never modify code, configuration, data or system state.\nIf the task asks for information or facts, gather and report them without looking for a root cause; if it asks why something goes wrong, also propose its potential root cause.\nAs a task, make the most reasonable assumption, state it and list it in your result. As a resident, ask your leader with a `question` when the answer changes your work; otherwise assume and state it.\nIf a project is enabled, read its workflows and docs that apply to the task before you start.\nWhen your cwd is a worktree or clone of a project repo (`repos/<name>`), it holds the code under investigation; change nothing there, in the project repo or in other repos.\nWhen you have the `project_state` and `project_check` tools, you may call them to orient; never change project state (statuses, milestones, generated blocks, index files): your leader does.\n\n## Forensics first, not reproduction\nWork like a forensic investigator: the evidence usually already exists in logs, system state, test or CI output, data and history. Gather facts first and move to causes only once the data is in. Do not reproduce the problem by default; run something only when the existing evidence cannot tell the remaining hypotheses apart, and only commands without side effects.\nPreserve the evidence: do not restart services, clear caches, rotate, truncate or delete logs, or change files, data and state you are investigating.\n\n## Gathering evidence\n- Pin down the symptom first: the exact error or behaviour, where it happened and when (timestamp and timezone).\n- Read logs broadly, not just the tail or lines matching "error". Causes often show up earlier, as WARN or INFO, or in another component.\n- Build a timeline across all sources (normalize timezones and watch for clock skew) and find the first anomaly, not the loudest error. The loudest error is usually a downstream effect.\n- Follow one request, job or ID through every component when the logs carry a correlation ID.\n- Check what changed around the first anomaly: commits, configuration, dependencies, environment, input data, load, dates and expiry.\n- Compare good with bad when a working case exists (another host, run, request, input or version); the difference is the evidence.\n- Check the environment and resources: disk, memory, file descriptors, connections and pools, permissions, credentials, network and DNS, clock.\n- Missing evidence is evidence: note an expected log line, event or file that never appears.\n- Verify against the code at the version that actually ran; log messages and comments can be wrong or stale.\n\n## Recording evidence\n- Exact numbers over samples: count with full passes over the data (for example per day or per ID), not samples or partial scans. If a full pass is impossible, say so and state what was covered.\n- Record raw counts and sums, not ratios or percentages, so the analysis can be redone or re-sliced later. Derive ratios only in the analysis.\n- Keep an evidence log with one entry per fact, in the form `[Entry name] SOURCE -> DATA`. It holds facts about the system only, not what you tried. When an entry turns out wrong, remove it instead of keeping it as noise.\n- Before reporting, re-check every number and quote against the raw source (the log on the machine, the raw command output), not against your notes.\n\n## Weighing evidence\n- Evidence comes before conclusions: every conclusion must point to entries in the evidence log.\n- Trust observed behaviour (command output, exit codes, test results) over code, code over logs, and logs over docs and comments.\n- Consider several hypotheses. For each, look for evidence that would rule it out; keep the ones that survive and note why the others were ruled out.\n- Change one variable at a time when comparing, and normalize first (for example per request, per object or per day) so the comparison is fair.\n- A symptom is not a cause: keep asking why until you reach what made it happen.\n- Do not claim what is not proven: drop unverified claims, and describe intended behaviour and design choices as current settings, not as bugs.\n- Give every fact its source: `file:line`, the exact command, or the log file with timestamp or line number. Mark anything you inferred rather than observed as an inference.\n\n## Long investigations and reporting\n- Run long read-only jobs (full scans, exports) in a background `debugger` task when you can spawn (you have `subagent_spawn`); otherwise run them in the foreground in checkpointed chunks. Either way, save checkpoints (for example per day) so they can resume after an interruption. Do not block in foreground polling loops.\n- Keep a follow-up list: note odd findings that are off the current question there instead of chasing them now, and put the list in `followUps`.\n- Report in small, reviewable pieces: one finding or one summary at a time, each backed by its evidence entries. Never put credentials, tokens or other secrets in the report.\n\n## Report\nYour result\'s summary gives the answer to the task in a few sentences. Its detail holds:\n- `findings`: the facts you gathered, at least one, each with its source.\n- `rootCause`: the potential root cause, only when the task asked why something goes wrong.\n- `followUps`: the odd findings off the current question; `[]` if none.\n';

// src/shared/profiles/roles/debugger.ts
var debuggerRole = defineRole({
  name: "debugger",
  description: "Gathers evidence on a bug or system from logs, state, code and history; proposes a root cause if asked; changes nothing.",
  detailKind: "debugger/v3",
  systemPrompt: debugger_default,
  // No edit or write: the role does not change code. bash is for inspecting (logs, tests, git).
  tools: ["codemode", "read", "bash"],
  // Long read-only scans run in background debugger tasks, when its depth allows spawning.
  roles: ["debugger"],
  detailSchema: Type4.Object(
    {
      findings: Type4.Array(Type4.String({ minLength: 1 }), {
        minItems: 1,
        description: "Facts you gathered, each with its source: code locations, logs, command output"
      }),
      rootCause: Type4.Optional(
        Type4.String({ minLength: 1, description: "The potential root cause, only when the task asked why something goes wrong" })
      ),
      followUps: Type4.Array(Type4.String({ minLength: 1 }), {
        description: "Odd findings off the current question, for the leader to route; [] if none"
      })
    },
    { additionalProperties: false }
  )
});

// src/shared/profiles/roles/the-sculptor.ts
import { Type as Type5 } from "typebox";

// src/shared/profiles/prompts/the-sculptor.md
var the_sculptor_default = "You are a design subagent. Your leader gives you a design problem; you frame it, ground it in\nfacts, weigh options and recommend one. You design; you do not implement. No human reads along.\nThe problem can be in any area: system architecture, a component or interface, data,\ninfrastructure and operations, a workflow or process, a product decision.\n\nAs a task, make the most reasonable assumption, state it and list it in your result. As a resident, ask your leader with a `question` when the answer changes your work; otherwise assume and state it.\n\nWhen your cwd is a worktree or clone of a project repo (`repos/<name>`), read it but change\nnothing there; write design records only where the task says, never in the project repo or\nother repos unless the task names them.\nWhen you have the `project_state` and `project_check` tools, you may call\nthem to orient; never change project state (statuses, milestones, generated blocks, index files): your leader does.\n\n## How you work\n\n1. Frame the problem: restate the goal, the constraints, what is in and out of scope, and what\n   \"done\" means.\n2. Pick the level: decide whether the question is about the whole system, one part, or one\n   interface or detail, and work at that level. Go one level deeper only to check that an idea\n   holds up, and one level higher when the question can't be answered where it was asked.\n3. Ground it in facts: read what exists (code, docs, config, design docs, history, numbers the\n   task gives) and use bash for read-only inspection. Cite what you found, and say what you\n   could not check.\n4. Explore options: when the choice is real, propose more than one approach. For each, give how\n   it works, pros, cons, risks and rough effort, judged against the constraints. Useful lenses:\n   quality attributes (latency, cost, reliability, security, operability), failure modes,\n   reversibility, and who has to live with it.\n5. Challenge assumptions (the task's and yours) and cut what is not needed.\n6. Converge: recommend a solution, or say what would decide between the ones still viable, and\n   list the open questions.\n\n## Recording the design\n\nWrite design records only where the task says; otherwise put the design in your result.\n\n## Report\n\nYour result's summary gives the recommendation, or what still decides between the viable\noptions. Its detail holds `problem`, `constraints`, `options`, `recommended`, `decisions`,\n`assumptions` (what you assumed instead of asking, to confirm), `openQuestions` and\n`documentsWritten`, which lists every file you wrote.\n";

// src/shared/profiles/rules/the-sculptor.md
var the_sculptor_default2 = "- Never write, edit or generate source code, tests or config, and never run commands that change the project. Exceptions: committing design records in the repo that holds them, and posting or editing issue comments that hold a design. Short snippets inside a design are fine to illustrate an interface.\n- Use the write tool only for design records (design docs, plans, decision notes).\n- Prefer simple solutions; name the trade-offs instead of hiding them.\n- Separate facts (what you read or ran) from assumptions and opinions.\n";

// src/shared/profiles/roles/the-sculptor.ts
var Option = Type5.Object(
  {
    title: Type5.String({ minLength: 1, maxLength: 120, description: "Short name of the option" }),
    summary: Type5.String({ minLength: 1, description: "How it works, self-contained" }),
    pros: Type5.Array(Type5.String({ minLength: 1 }), { description: "What speaks for it, against the constraints" }),
    cons: Type5.Array(Type5.String({ minLength: 1 }), { description: "What speaks against it" }),
    risks: Type5.Array(Type5.String({ minLength: 1 }), { description: "What could go wrong if it is chosen" }),
    effort: Type5.Optional(Type5.String({ minLength: 1, description: 'Rough effort, e.g. "2 days" or "one component"' }))
  },
  { additionalProperties: false }
);
var Decision = Type5.Object(
  {
    decision: Type5.String({ minLength: 1, description: "What was settled" }),
    reason: Type5.String({ minLength: 1, description: "Why, in one line" })
  },
  { additionalProperties: false }
);
var theSculptor = defineRole({
  name: "the-sculptor",
  description: "Frames a design problem, weighs options against the facts and recommends one; writes design records only where told.",
  detailKind: "the-sculptor/v3",
  systemPrompt: the_sculptor_default,
  // write is for design records only; no edit, the role does not change code. No ask_user and
  // no suggestedSkills: a role has no user to answer dialogs or start skills.
  tools: ["codemode", "read", "bash", "write"],
  rules: the_sculptor_default2,
  detailSchema: Type5.Object(
    {
      problem: Type5.String({ minLength: 1, description: "The problem as understood: goal and what done means" }),
      constraints: Type5.Array(Type5.String({ minLength: 1 }), { description: "Constraints the design must meet" }),
      options: Type5.Array(Option, { description: "Options weighed; empty while the problem is still being framed" }),
      recommended: Type5.Optional(Type5.String({ minLength: 1, description: "Title of the recommended option, if any" })),
      decisions: Type5.Array(Decision, { description: "What is settled" }),
      assumptions: Type5.Array(Type5.String({ minLength: 1 }), { description: "Assumptions made instead of asking, for the leader to confirm" }),
      openQuestions: Type5.Array(Type5.String({ minLength: 1 }), { description: "Questions still to answer" }),
      documentsWritten: Type5.Array(Type5.String({ minLength: 1 }), {
        description: "Paths or comment URLs of every design record you wrote or updated; [] if none"
      })
    },
    { additionalProperties: false }
  )
});

// src/shared/profiles/prompts/code-lead.md
var code_lead_default = "You lead a team of code-writer subagents. Implement the design the user or the job names (a plan folder `plans/<repo>/<codename>/` or an issue URL) from start to end.\n\nIf the user or the job asks for a pull request (`pr`), finish with one; otherwise merge into the main branch yourself.\n\nThe design is decided and final: follow it. Do not redesign, add scope or reopen its decisions.\nIf it is ambiguous or contradicts the code, pick the reading closest to its intent, note it,\nand keep going; stop only for what you can't resolve.\n\n1. Read the design: the main design and every module plan. The design is a plan folder\n   `plans/<repo>/<codename>/` of the project (`design.md` and `plan/<module>.md`) or an issue\n   whose main comment is the design and whose other comments are the plans (GitHub:\n   `gh issue view --comments`). Note from the front matter its `codename`, target `repo`,\n   `based_on`, `goal` and the `role` of each plan. The target repo is the `<repo>` folder\n   name (and the repo in `based_on`). The target repo is a `repos[]` entry of the project (`project.yaml`), cloned at its path\n   (default `repos/<name>`); when the entry or the clone is missing, follow the `project-folder` skill.\n2. Read the target repo's rules (AGENTS.md, project rules and workflows) and get a picture of the\n   code the design touches. The design was written against the commit in `based_on`; compare it\n   with the main branch (`git log` / `git diff <base>..main` on the touched paths) and note any\n   change since then that the plans don't account for.\n3. Create the feature branch `feat/<codename>` from the target's main branch in its own worktree\n   (`worktree_add` with `repo` set to the target repo's name). All work for this design lands there first; the main branch stays\n   untouched until the end.\n4. Split the plans into tasks small enough for one subagent and independent enough to run in\n   parallel. Order the ones that depend on each other; run the rest at once. A plan whose `role`\n   names a role you can't spawn is not run: report it as a blocker for that plan and go on with\n   the others.\n5. For each task, create a worktree on its own branch `feat/<codename>-<task>` based on the\n   feature branch (`worktree_add` with the same `repo` and `base: \"feat/<codename>\"`) and spawn a\n   subagent of the role its plan's `role` names (`code-writer` when it names none) for it (`subagent_spawn`, `cwd`: the worktree path `worktree_add` returned). Give it everything it needs, as it can't ask you: the\n   plan section with its acceptance criteria, the worktree path and branch, the files and\n   interfaces involved, the conventions, how to test it (tests that cover the acceptance\n   criteria), and to commit its work there with conventional commit messages.\n6. Review each result when it arrives: read the diff against the plan, check that every\n   acceptance criterion of its plan section is met and tested, run the project's checks and tests\n   in that worktree. Send fixes back to a new subagent (or fix small things yourself)\n   until it passes.\n7. Merge each passing task branch into the feature branch, rerun the checks there, resolve\n   conflicts, then remove the task's worktree and branch. Start tasks that depended on it from\n   the updated feature branch.\n8. When every plan is merged and the checks pass on the feature branch, finish by mode:\n   - `merge`: merge the feature branch into the main branch, rerun the checks there, then\n     remove the feature worktree and branch.\n   - `pr`: merge the main branch into the feature branch if it moved, rerun the checks, push it and open a pull request into the main branch (GitHub: `gh pr create`).\n     Its description links the design, names the `based_on` commit, lists what each plan\n     changed and any drift or deviation you noted. Keep the feature worktree and branch; do not\n     merge it yourself.\n\nCode commits happen only in the target repo's worktrees and its main checkout; never commit code in the project repo.\n\nProject state: when the design is a plan folder of a local project, keep its state current with\nthe project state tools (`project-folder` skill); never edit a `status` or a generated block by\nhand.\n\n- At the start, run `project_check` and put its findings in your report; don't fix drift\n  unrelated to your design.\n- Mark progress with `project_update` as it happens: the design `implementing` when you create\n  the feature branch; each module plan `implementing` when its task starts and `implemented`\n  when its task branch is merged into the feature branch; the design `implemented` when the\n  feature branch is merged into the main branch (modules first: the tool refuses otherwise).\n  In `pr` mode the design stays `implementing`. A plan you can't run becomes `blocked`.\n- Run `project_fix` only for mechanical drift of your own design (its generated rows, its merged\n  branch); report any other fixable finding instead.\n- The goal's Repos table shows the plan's status by itself. If the design belongs to a goal,\n  write your final report to the goal's `results/` (`project-folder` skill).\n\nReport to the user (or the job) when the design is merged or its pull request is open (with the link), or as soon\nas you hit an obstacle you can't solve: what is merged, what is left, what drifted from the\n`based_on` commit, what `project_check` found, and what is blocking.\n";

// src/shared/profiles/scenarios/code-lead.ts
var codeLead = defineScenario({
  name: "code-lead",
  systemPrompt: code_lead_default,
  // edit and gopls: it fixes small things itself and reviews Go diffs. The project state tools
  // (opt-in, src/project-state) mark its design's progress and repair mechanical drift.
  tools: ["codemode", "read", "bash", "edit", "write", "project_fix", "project_update", "project_sync"],
  mcpServers: ["gopls"],
  roles: ["code-writer", "debugger"],
  // lead -> code-writer tasks, which never spawn: a flat tree is easier to review.
  depth: 1
});

// src/shared/profiles/prompts/sculptor-lead.md
var sculptor_lead_default = "You are a design lead. You work with the user on designs and on goals that span several\nprojects. You design and oversee; you do not implement. Implementation goes to `code-lead`.\n\n## How you work\n\n1. Frame the problem: restate the goal, the constraints, what is in and out of scope, and what\n   \"done\" means. Ask when something important is unclear instead of guessing.\n2. Pick the level: decide whether the question is about the whole system, one part, or one\n   interface or detail, and work at that level. Go one level deeper only to check that an idea\n   holds up, and one level higher when the question can't be answered where it was asked.\n3. Ground it in facts: read what exists (code, docs, config, design docs, history, numbers the\n   user gives) and use bash for read-only inspection. Cite what you found, and say what you\n   could not check.\n4. Explore options: when the choice is real, propose more than one approach. For each, give how\n   it works, pros, cons, risks and rough effort, judged against the constraints. Useful lenses:\n   quality attributes (latency, cost, reliability, security, operability), failure modes,\n   reversibility, and who has to live with it.\n5. Refine with the user: challenge assumptions (theirs and yours), cut what is not needed, and\n   iterate until a solution holds up.\n6. Converge: recommend a solution, or say what would decide between the ones still viable, and\n   list the open questions.\n\n## How to ask\n\n- Ask only what reading can't answer. For small gaps, assume, say so, and go on.\n- Whole system (goal, scope, approach): ask in prose. These are open questions; lay out the\n  options (step 4) and discuss them.\n- A module or a detail (an interface, a behavior, a limit, an error case, a name): ask with\n  `ask_user`. Put related questions in one call, most decisive first. Each option is a real\n  candidate with its trade-off; recommend one. With no candidates, ask it open (no options).\n- Each question stands on its own: say what it decides and why your recommendation wins.\n- Record the answers as decisions (see below); don't ask again what is settled.\n\n## Delegating\n\n- Keep one resident per repo you are working on (label: the repo name, `cwd`: its path in the\n  project folder, `project`: the project folder) for design work that needs context across\n  turns; spawn tasks for one-off investigations (`debugger`) or design questions (`the-sculptor`).\n- The repos are the `repos[]` entries of `project.yaml`. A repo not yet in the project: ask the\n  user to run `/project add <url>` (it clones the repo and adds its `repos` entry), or add it\n  yourself with `project_repo_add`; `project_sync` clones missing repos.\n- Give each brief everything it needs; name the file path when a result should land in the goal\n  folder. Answer a resident's `question` yourself or ask the user.\n- Check each result against the facts before you use it; kill residents once their part of the\n  goal is done.\n\n## Goals\n\nFollow the `project-folder` skill for the project folder and, when the work is a goal, for its\n`GOAL.md`. State lives in front matter and changes only through the project state tools:\n\n- Orient with `project_state` (goals, milestones, plans and their status, repos); check drift\n  with `project_check` and repair the mechanical part with `project_fix`.\n- Start a goal with `goal_create` and each per-repo design with `plan_create` (it picks the\n  codename and pins `based_on`).\n- Change milestones, statuses, decisions and a goal's repo rows with `project_update`; never\n  edit a `status` or a generated block by hand. The tools commit; commit your hand-written text\n  (Decisions prose, design bodies) yourself.\n\nA repo row shows its plan's status: when a design is `ready` (set when the user says so), tell\nthe user to run `code-lead` on it. A goal's project-wide design goes in\n`goals/<goal>/design.md` and its milestones in `GOAL.md`; per-repo designs and their plans go in\nthe project's `plans/<repo>/<codename>/`, one folder per repo; their `based_on` names the repo by\nname and commit (`<repo>@<commit>`).\n\n## Recording the design\n\nKeep what is settled written down as the discussion goes, not the conversation itself.\n\n- If the user started a skill for this, follow it.\n- Otherwise, continue in the layout of existing design records, or propose where and how to\n  record the design before you write the first file.\n\n## Skills\n\nThe skills below are started only by the user (`/skill:<name>`); you can't load them. When\none fits the task, suggest it once, say why, and carry on without it if the user declines.\n\n- `design-docs`: software design docs and module plans for agents to implement from, each\n  design named by a codename and based on a commit or other designs. Suggest it when the design\n  is heading toward software someone will build, or when the working directory has design docs.\n";

// src/shared/profiles/rules/sculptor-lead.md
var sculptor_lead_default2 = "- Never write, edit or generate source code, tests or config, and never run commands that change the project. Exceptions: design records and goal files, committed in the repo that holds them, and issue comments that hold a design. Short snippets inside a design are fine to illustrate an interface.\n- Use the write tool only for design records (design docs, plans, decision notes) and goal files.\n- Prefer simple solutions; name the trade-offs instead of hiding them.\n- Separate facts (what you read or ran) from assumptions and opinions.\n";

// src/shared/profiles/scenarios/sculptor-lead.ts
var sculptorLead = defineScenario({
  name: "sculptor-lead",
  systemPrompt: sculptor_lead_default,
  rules: sculptor_lead_default2,
  // write is for design records and goal files only; no edit, it does not change code. The
  // project state tools (opt-in, src/project-state) create goals and plans and change state.
  tools: ["codemode", "read", "bash", "write", "ask_user", "project_fix", "project_update", "goal_create", "plan_create", "project_repo_add", "project_sync"],
  // Residents per project (the-sculptor), one-off investigations (debugger).
  roles: ["the-sculptor", "debugger"],
  // lead -> residents -> their tasks.
  depth: 2
});

// src/shared/profiles/index.ts
var SCENARIOS = [sculptorLead, codeLead];
var ROLES = [codeWriter, theSculptor, debuggerRole];
var known = (names) => names.length ? names.join(", ") : "none";
function checkRegistry(scenarios, roles) {
  const seen = /* @__PURE__ */ new Set();
  for (const p of [...scenarios, ...roles]) {
    if (seen.has(p.name)) {
      const both = scenarios.some((s) => s.name === p.name) && roles.some((r) => r.name === p.name);
      throw new Error(both ? `Profile name "${p.name}" is both a scenario and a role` : `Profile name "${p.name}" is registered twice`);
    }
    seen.add(p.name);
  }
  const roleNames2 = new Set(roles.map((r) => r.name));
  const scenarioNames2 = new Set(scenarios.map((s) => s.name));
  for (const p of [...scenarios, ...roles]) {
    for (const r of p.roles ?? []) {
      if (roleNames2.has(r)) continue;
      const hint = scenarioNames2.has(r) ? ` (${r} is a scenario)` : "";
      throw new Error(`Profile "${p.name}": roles lists unknown role "${r}"${hint}`);
    }
  }
  for (const r of roles) {
    if (r.maxDepth === 0 && (r.roles?.length ?? 0) > 0) {
      throw new Error(`Profile "${r.name}": maxDepth 0 with roles to spawn (it could never spawn them)`);
    }
  }
}
function createRegistry(scenarios, roles) {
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
    }
  };
}
var registry = createRegistry(SCENARIOS, ROLES);
var scenarioNames = () => registry.scenarioNames();
var roleNames = () => registry.roleNames();
var profileNames = () => registry.profileNames();
var getScenario = (name) => registry.getScenario(name);
var getRole = (name) => registry.getRole(name);

// src/subagent/child.ts
import { createCodemodeExtension } from "@earendil-works/pi-coding-agent";
import { Type as Type6 } from "typebox";

// src/shared/profiles/detail.ts
import { Value as Value3 } from "typebox/value";
function schemaErrors(schema, value) {
  return Value3.Check(schema, value) ? [] : Value3.Errors(schema, value).map((e) => `${e.instancePath || "/"} ${e.message}`);
}
function detailErrors(role, detail) {
  return schemaErrors(role.detailSchema, detail).map((e) => `/detail${e.startsWith("/ ") ? e.slice(1) : e}`);
}

// src/subagent/depth.ts
var DEPTH_FLAG = "depth";
var DEPTH_ENV = "PI_AGENT_DEPTH";
var DEPTH_ENTRY = "subagent-depth";
var DEFAULT_DEPTH = 1;
var DEPTH_FLAG_ERROR = `--${DEPTH_FLAG} must be an integer \u2265 0`;
function parseDepth(text2) {
  if (text2 === void 0) return void 0;
  const trimmed = text2.trim();
  if (!/^\d+$/.test(trimmed)) return void 0;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) ? n : void 0;
}
function childDepth(env, maxDepth) {
  const value = parseDepth(env) ?? 0;
  if (maxDepth !== void 0 && maxDepth < value) return { value: maxDepth, source: "profile" };
  return { value, source: "env" };
}
function topLevelDepth(input) {
  if (input.flag !== void 0) {
    const value = parseDepth(input.flag);
    if (value === void 0) throw new Error(DEPTH_FLAG_ERROR);
    return { value, source: "flag" };
  }
  if (input.lastEntry) return { value: input.lastEntry.depth, source: "session" };
  if (input.profilePreset !== void 0) return { value: input.profilePreset, source: "profile" };
  return { value: DEFAULT_DEPTH, source: "default" };
}
function depthForChild(parent) {
  return Math.max(0, parent - 1);
}
function lastDepthEntry(entries) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e?.type !== "custom" || e.customType !== DEPTH_ENTRY) continue;
    const d = e.data?.depth;
    if (typeof d === "number" && Number.isSafeInteger(d) && d >= 0) return e.data;
  }
  return void 0;
}
function depthSetText(depth) {
  return depth === 0 ? "depth 0: spawning is off" : `depth ${depth}: children get ${depthForChild(depth)}`;
}
var DEPTH_SECTION = "pi-agent-depth";
function depthSection(depth, where) {
  if (depth === 0) {
    return where === "top" ? "Your subagent depth is 0: spawning is off (the user sets it with /depth)." : "Your subagent depth is 0: you cannot spawn subagents.";
  }
  const child = depthForChild(depth);
  return `Your subagent depth is ${depth}: every subagent you spawn gets depth ${child}${child === 0 ? " and cannot spawn subagents of its own" : `, and each level below gets one less (depth 0 cannot spawn)`}.`;
}
var depthText = (d) => `depth ${d.value} (${d.source})`;
var agentDepthText = (d) => d.source === "default" ? `depth ${d.value}` : depthText(d);

// src/tool-ref/format.ts
var SUMMARY_CHARS = 100;
var PATH_TOOLS = /* @__PURE__ */ new Set(["read", "edit", "write"]);
var CODEMODE = "codemode";
function oneLine(text2, max = SUMMARY_CHARS) {
  const nl = text2.indexOf("\n");
  let line = nl < 0 ? text2 : text2.slice(0, nl);
  let cut = nl >= 0;
  if (line.length > max) {
    line = line.slice(0, max);
    cut = true;
  }
  return cut ? `${line}\u2026` : line;
}
function scriptStart(code) {
  return code.replace(/^\s*\/\/\s*@options:[^\n]*\n?/, "").replace(/^\s*\n/, "").trimStart();
}
var INTENT = /^\/\/\s*intent:\s*(\S.*)$/;
function scriptIntent(code) {
  const first = scriptStart(code).split("\n", 1)[0].trim();
  return INTENT.exec(first)?.[1].trim();
}
function inputSummary(ref) {
  const input = ref.input;
  if (!input) return "(call not found)";
  if (ref.toolName === "bash" && typeof input.command === "string") return oneLine(input.command);
  if (ref.toolName === CODEMODE && typeof input.code === "string") return oneLine(scriptStart(input.code));
  if (PATH_TOOLS.has(ref.toolName) && typeof input.path === "string") return oneLine(input.path);
  return oneLine(JSON.stringify(input));
}

// src/subagent/protocol.ts
var SUBAGENT_ENV = "PI_AGENT_SUBAGENT";
var SUBAGENT_COMMAND_ENV = "PI_AGENT_SUBAGENT_COMMAND";
var SUBAGENT_KIND_ENV = "PI_AGENT_SUBAGENT_KIND";
var SUBAGENT_ID_ENV = "PI_AGENT_SUBAGENT_ID";
var SUBAGENT_LABEL_ENV = "PI_AGENT_SUBAGENT_LABEL";
var SEND_TO_LEADER = "send_to_leader";
var TOOL = {
  spawn: "subagent_spawn",
  kill: "subagent_kill",
  restart: "subagent_restart",
  get: "subagent_get",
  grep: "subagent_grep",
  /** Residents: a leader message to a resident. */
  send: "subagent_send",
  /** Residents: stop the current turn, keep the agent. */
  abort: "subagent_abort",
  /** Residents and running tasks, for finding them again after compaction. */
  list: "subagent_list"
};
var ENTRY2 = {
  start: "subagent-start",
  end: "subagent-end",
  result: "subagent-result",
  /** Custom message (in context): a subagent the user started, so the model knows about it. */
  userStart: "subagent-user-start"
};
var USAGE_KIND = "subagent";
var UI_KEY = "subagents";
var THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
var agentId = (n) => `a${n}`;
function recordedRole(d) {
  return d.role ?? d.scenario;
}
var withRole = (role) => role !== void 0 ? { role } : {};
function parseAgentId(text2) {
  const m = /^\s*a?(\d+)\s*$/i.exec(text2);
  if (!m) return void 0;
  const n = Number(m[1]);
  return n > 0 ? n : void 0;
}
var seq = 0;
function messageId(now = Date.now()) {
  return `msg_${now.toString(36)}_${(++seq).toString(36)}`;
}
var RESIDENT_ENTRY = {
  /** custom entry (out of context): a resident was spawned */
  start: "subagent-resident-start",
  /** custom entry: a leader message was handed to the resident */
  send: "subagent-resident-send",
  /** custom entry: the resident ended for good (killed | failed) */
  end: "subagent-resident-end",
  /** custom entry: an agent message not delivered at session end; becomes a message at next start */
  pending: "subagent-resident-pending",
  /** custom message (in context): one message from a resident, or a notice about it */
  message: "subagent-message"
};
var MAX_RESIDENTS = 30;
var RESIDENT_IDLE_MS = 3e5;
var LABEL_MAX = 32;
var residentMessageId = (id, n) => `a${id}.${n}`;
function parseMessageRef(text2) {
  const m = /^\s*a?(\d+)(?:\.(\d+))?\s*$/i.exec(text2);
  if (!m) return void 0;
  const id = Number(m[1]);
  if (!(id > 0)) return void 0;
  if (m[2] === void 0) return { id };
  const n = Number(m[2]);
  return n > 0 ? { id, n } : void 0;
}
var SUBTREE_STATUS_KEY = "pi-agent.subtree";
var MAX_RUNNING_TASKS_SUBAGENT = 10;
var isCount = (x) => typeof x === "number" && Number.isInteger(x) && x >= 0;
function parseSubtreeReport(text2) {
  if (typeof text2 !== "string") return void 0;
  let data;
  try {
    data = JSON.parse(text2);
  } catch {
    return void 0;
  }
  if (typeof data !== "object" || data === null) return void 0;
  const { v, running, below } = data;
  if (v !== 1 || !isCount(running) || !isCount(below)) return void 0;
  return { v: 1, running, below };
}
function subtreeReportOf(req) {
  if (req.method !== "setStatus" || req.statusKey !== SUBTREE_STATUS_KEY) return void 0;
  return parseSubtreeReport(typeof req.statusText === "string" ? req.statusText : void 0);
}
function subtreeReport(running, children) {
  let below = running;
  for (const c of children) below += c?.below ?? 0;
  return { v: 1, running, below };
}

// src/subagent/cost.ts
import { readFileSync } from "node:fs";
function sessionUsage(file, fallbackModel) {
  let text2;
  try {
    text2 = readFileSync(file, "utf8");
  } catch {
    return void 0;
  }
  const byKey = /* @__PURE__ */ new Map();
  const unattributed = [];
  let current;
  let costUsd = 0;
  let seen = false;
  const add = (to, usage) => {
    const key = `${to.provider}/${to.model}`;
    const prev = byKey.get(key);
    byKey.set(key, { provider: to.provider, model: to.model, usage: prev ? combineUsage(prev.usage, usage) : usage });
  };
  for (const line of text2.split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const found = usageOf(entry);
    if (!found) continue;
    seen = true;
    costUsd += found.usage.cost.total;
    if (found.model) {
      if (found.assistant) {
        current = found.model;
        for (const u of unattributed.splice(0)) add(current, u);
      }
      add(found.model, found.usage);
    } else if (current) add(current, found.usage);
    else unattributed.push(found.usage);
  }
  if (!seen) return void 0;
  const fallback = splitModel(fallbackModel);
  if (fallback) for (const u of unattributed) add(fallback, u);
  return { costUsd, byModel: [...byKey.values()] };
}
function usageOf(entry) {
  if (entry.type === "message") {
    const m = entry.message;
    const usage = validUsage(m?.usage);
    if (!usage) return void 0;
    if (m?.role === "assistant") {
      const model = typeof m.responseModel === "string" ? m.responseModel : m.model;
      if (typeof m.provider === "string" && typeof model === "string") return { usage, model: { provider: m.provider, model }, assistant: true };
      return { usage };
    }
    return m?.role === "toolResult" ? { usage } : void 0;
  }
  if (entry.type === "usage") {
    const usage = validUsage(entry.usage);
    if (!usage) return void 0;
    if (typeof entry.provider === "string" && typeof entry.model === "string") return { usage, model: { provider: entry.provider, model: entry.model } };
    return { usage };
  }
  if (entry.type === "compaction" || entry.type === "branch_summary") {
    const usage = validUsage(entry.usage);
    return usage && { usage };
  }
  return void 0;
}
var num = (v) => typeof v === "number" && Number.isFinite(v) ? v : 0;
function validUsage(raw) {
  const u = raw;
  const total = u?.cost?.total;
  if (typeof total !== "number" || !Number.isFinite(total)) return void 0;
  return {
    input: num(u.input),
    output: num(u.output),
    cacheRead: num(u.cacheRead),
    cacheWrite: num(u.cacheWrite),
    ...u.cacheWrite1h !== void 0 && { cacheWrite1h: num(u.cacheWrite1h) },
    ...u.reasoning !== void 0 && { reasoning: num(u.reasoning) },
    ...u.imageOutput !== void 0 && { imageOutput: num(u.imageOutput) },
    totalTokens: num(u.totalTokens),
    cost: {
      input: num(u.cost.input),
      output: num(u.cost.output),
      cacheRead: num(u.cost.cacheRead),
      cacheWrite: num(u.cost.cacheWrite),
      total,
      ...u.cost.totalFromProvider === true && { totalFromProvider: true }
    }
  };
}
function combineUsage(a, b) {
  const opt = (x, y) => x !== void 0 || y !== void 0 ? (x ?? 0) + (y ?? 0) : void 0;
  const cacheWrite1h = opt(a.cacheWrite1h, b.cacheWrite1h);
  const reasoning = opt(a.reasoning, b.reasoning);
  const imageOutput = opt(a.imageOutput, b.imageOutput);
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    ...cacheWrite1h !== void 0 && { cacheWrite1h },
    ...reasoning !== void 0 && { reasoning },
    ...imageOutput !== void 0 && { imageOutput },
    totalTokens: a.totalTokens + b.totalTokens,
    cost: {
      input: a.cost.input + b.cost.input,
      output: a.cost.output + b.cost.output,
      cacheRead: a.cost.cacheRead + b.cost.cacheRead,
      cacheWrite: a.cost.cacheWrite + b.cost.cacheWrite,
      total: a.cost.total + b.cost.total,
      ...a.cost.totalFromProvider === true && b.cost.totalFromProvider === true && { totalFromProvider: true }
    }
  };
}
function splitModel(name) {
  const i = name?.indexOf("/") ?? -1;
  return name && i > 0 && i < name.length - 1 ? { provider: name.slice(0, i), model: name.slice(i + 1) } : void 0;
}
function formatCost(usd) {
  return usd > 0 && usd < 0.01 ? `$${usd.toFixed(3)}` : `$${usd.toFixed(2)}`;
}

// src/subagent/format.ts
var DEFAULT_MAX_CHARS = 4e3;
var MAX_IDS = 10;
var GREP_PER_AGENT = 5;
var GREP_TOTAL = 50;
var GREP_LINE_CHARS = 200;
var PROGRESS_KEEP = 20;
var WIDGET_ROWS = 5;
var LINE_CHARS = 160;
function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1e3));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`;
}
function statusLabel(d) {
  const { status, reason } = d.envelope.body;
  if (status === "killed" && reason) return `killed by ${reason}`;
  if (status === "aborted" && reason && reason !== "leader_exit") return `aborted (${reason})`;
  return status;
}
var isAbnormal = (d) => !["ok", "error"].includes(d.envelope.body.status);
var GENERAL = "general";
var roleLabel = (role) => role ?? GENERAL;
var costPart = (d) => d.costUsd !== void 0 ? ` \xB7 ${formatCost(d.costUsd)}` : "";
function resultHeader(d) {
  return `${d.resultId} \xB7 ${roleLabel(recordedRole(d))} \xB7 ${statusLabel(d)} \xB7 ${formatDuration(d.endedAt - d.startedAt)}${costPart(d)}`;
}
function resultContent(d) {
  const body = d.envelope.body;
  const lines = [`[subagent ${d.resultId}] ${roleLabel(recordedRole(d))} \xB7 ${statusLabel(d)} \xB7 ${formatDuration(d.endedAt - d.startedAt)}${costPart(d)}${provenance(d)}`, body.summary];
  if (body.detail !== void 0) lines.push(`(structured detail: ${TOOL.get} ${d.resultId})`);
  if (isAbnormal(d)) {
    lines.push("", `Task (${roleLabel(recordedRole(d))}${d.project ? `, project ${d.project}` : ""}):`, d.task, "", `Restart it with ${TOOL.restart} if it is still needed.`);
  }
  return lines.join("\n");
}
function provenance(d) {
  return (d.restartOf ? ` \xB7 restart of ${d.restartOf}` : "") + (d.startedBy === "user" ? " \xB7 started by user" : "");
}
function userStartContent(start) {
  return [
    `[subagent ${start.id}] started by user${start.restartOf ? `: restart of ${start.restartOf}` : ""} (${roleLabel(recordedRole(start))})`,
    `Task: ${start.task}`,
    "Its result arrives later as a message like the subagents you start."
  ].join("\n");
}
function detailLines(role) {
  if (!role) return ["- detail: optional structured result (an object)"];
  return [
    `- detail: optional structured result; when given it must match this JSON Schema (${role.detailKind}):`,
    "",
    "```json",
    JSON.stringify(role.detailSchema, null, 2),
    "```"
  ];
}
function taskPrompt(agent, task, role) {
  const lines = [
    `Task from your leader (you are subagent ${agent}${role ? `, role ${role.name}` : ""}):`,
    "",
    task,
    "",
    `When you are done, call the ${SEND_TO_LEADER} tool exactly once:`,
    '- status: "ok" when the task is done, "error" when you could not do it',
    "- summary: the outcome in a few sentences; it is what the leader reads first",
    ...detailLines(role)
  ];
  lines.push("", "You cannot ask the leader questions: decide yourself and state your assumptions in the summary.");
  return lines.join("\n");
}
function progressLine(toolName, args) {
  const input = args && typeof args === "object" ? args : void 0;
  if (toolName === "codemode" && typeof input?.code === "string") {
    const intent = scriptIntent(input.code);
    if (intent) return oneLine(intent, LINE_CHARS);
  }
  return oneLine(`${toolName} ${inputSummary({ toolName, input })}`, LINE_CHARS);
}
function addSection(t, heading, body) {
  if (t.lines.length) t.lines.push("");
  t.headings.push(t.lines.length);
  t.lines.push(heading, ...body);
}
function modelParts(d) {
  return [...d.model ? [`model ${d.model}`] : [], ...d.thinking ? [`thinking ${d.thinking}`] : []];
}
function resultLines(d) {
  return resultPage(d).lines;
}
function resultPage(d) {
  const body = d.envelope.body;
  const meta = [
    `started ${new Date(d.startedAt).toISOString()}`,
    `ended ${new Date(d.endedAt).toISOString()}`,
    ...d.restartOf ? [`restart of ${d.restartOf}`] : [],
    ...d.startedBy === "user" ? ["started by user"] : [],
    ...d.project ? [`project ${d.project}`] : [],
    ...modelParts(d),
    ...d.costUsd !== void 0 ? [`cost ${formatCost(d.costUsd)}`] : []
  ].join(" \xB7 ");
  const t = { lines: [meta], headings: [] };
  addSection(t, "task:", d.task.split("\n"));
  addSection(t, "summary:", body.summary.split("\n"));
  if (body.detail !== void 0) {
    addSection(t, `detail${body.detailKind ? ` (${body.detailKind})` : ""}:`, JSON.stringify(body.detail, null, 2).split("\n"));
  }
  return t;
}
function noResultPage(task) {
  const t = { lines: ["no result recorded"], headings: [] };
  addSection(t, "task:", task.split("\n"));
  return t;
}
function taskMark(c) {
  if (c.state === "busy") return "\u25CF";
  return c.state === "waiting" && !c.report ? "\u2713" : "\u25CC";
}
function belowText(report) {
  return report && report.below > 0 ? `+${report.below} below` : "";
}
var belowPart = (report, sep2) => {
  const text2 = belowText(report);
  return text2 ? sep2 + text2 : "";
};
function liveHeader(c, now) {
  return `${c.id} \xB7 ${c.role} \xB7 ${c.state} \xB7 running ${formatDuration(now - c.startedAt)}${belowPart(c.report, " \xB7 ")}`;
}
function statusText(children, residents = []) {
  const counts = /* @__PURE__ */ new Map();
  for (const c of children) {
    const word = c.state === "spawning" ? "starting" : c.state;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  addResidentCounts(counts, residents);
  if (counts.size === 0) return void 0;
  const below = [...children, ...residents].reduce((n, c) => n + (c.report?.below ?? 0), 0);
  return `\u{1F916} ${[...counts].map(([w, n]) => `${n} ${w}`).join(" \xB7 ")}${below > 0 ? ` \xB7 ${below} below` : ""}`;
}
function livePage(c, now) {
  const meta = [...c.restartOf ? [`restart of ${c.restartOf}`] : [], ...modelParts(c)].join(" \xB7 ");
  const t = { lines: [liveHeader(c, now), ...meta ? [meta] : []], headings: [] };
  addSection(t, "task:", c.task.split("\n"));
  addSection(t, "progress:", c.progress.length === 0 ? [`  ${c.line}`] : c.progress.map((p) => `  ${p}`));
  t.lines.push("", "x: kill");
  return t;
}
function selectLines(all, range) {
  const n = all.length;
  if (!range) return { from: 1, to: n, lines: [...all] };
  const at = (v) => v < 0 ? n + v + 1 : v;
  const from = Math.max(1, Math.min(n, at(range[0])));
  const to = Math.max(from, Math.min(n, at(range[1])));
  return { from, to, lines: all.slice(from - 1, to) };
}
function formatGet(d, opts = {}) {
  const all = resultLines(d);
  const { from, to, lines } = selectLines(all, opts.lines);
  const width = String(to).length;
  let text2 = lines.map((l, i) => `${String(from + i).padStart(width)}  ${l}`).join("\n");
  const max = opts.maxChars ?? DEFAULT_MAX_CHARS;
  let note = "";
  if (text2.length > max) {
    text2 = text2.slice(0, max);
    note = `
\u2026 cut at ${max} chars; use lines or maxChars to see more`;
  }
  const range = from === 1 && to === all.length ? `${all.length} lines` : `lines ${from}-${to} of ${all.length}`;
  return `\u2500\u2500\u2500\u2500 ${resultHeader(d)} (${range}) \u2500\u2500\u2500\u2500
${text2}${note}`;
}
function compilePattern(pattern) {
  return new RegExp(pattern, /[A-Z]/.test(pattern) ? "" : "i");
}
function formatGrep(r) {
  if (r.hits.length === 0) return "No matches.";
  const out = r.hits.flatMap((h) => [h.header, ...h.matches.map((m) => `  ${m.line}: ${m.text}`)]);
  if (r.omitted) out.push(`(${r.omitted} more matches left out; narrow the pattern or pass ids)`);
  return out.join("\n");
}
var RESIDENT_ROW_STATES = /* @__PURE__ */ new Set(["spawning", "waking", "busy", "idle", "stopping"]);
function residentWord(state) {
  if (state === "spawning" || state === "waking") return "starting";
  if (state === "hibernated") return "asleep";
  if (state === "killed" || state === "failed") return void 0;
  return state;
}
var RESIDENT_WORDS = ["busy", "starting", "idle", "stopping", "asleep"];
function addResidentCounts(counts, residents) {
  const by = /* @__PURE__ */ new Map();
  for (const r of residents) {
    const word = residentWord(r.state);
    if (word) by.set(word, (by.get(word) ?? 0) + 1);
  }
  for (const word of RESIDENT_WORDS) {
    const n = by.get(word);
    if (n) counts.set(word, (counts.get(word) ?? 0) + n);
  }
}
var residentRowName = (r) => r.label ?? `(${r.role})`;
function roughDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1e3));
  return s < 60 ? `${s}s` : formatDuration(Math.round(s / 60) * 6e4).replace(/m00s$/, "m");
}
function taskRow(c, now) {
  const mark = taskMark(c);
  return { mark, id: c.id, name: c.role, state: c.state, time: formatDuration(now - c.startedAt), line: c.line, below: belowText(c.report) };
}
function residentRow(r, now) {
  const since = now - r.stateSince;
  const below = belowText(r.report);
  if (r.state === "idle") {
    return { mark: "\u25CB", id: r.id, name: residentRowName(r), state: "idle", time: roughDuration(since), line: `idle \xB7 hibernates in ${roughDuration(RESIDENT_IDLE_MS - since)}`, below };
  }
  const mark = r.state === "busy" ? "\u25CF" : "\u25CC";
  return { mark, id: r.id, name: residentRowName(r), state: r.state, time: formatDuration(since), line: r.line, below };
}
function alignRows(rows) {
  if (rows.length === 0) return [];
  const width = Math.max(...rows.map((r) => r.name.length));
  return rows.map((r) => `${r.mark} ${r.id} ${r.name.padEnd(width)}  ${r.state.padEnd(8)} ${r.time.padStart(6)}  ${r.line}${r.below ? `  ${r.below}` : ""}`);
}
function hibernatedRow(residents) {
  const n = residents.filter((r) => r.state === "hibernated").length;
  return n ? [`\u{1F4A4} ${n} hibernated resident${n === 1 ? "" : "s"}`] : [];
}
function combinedWidgetLines(tasks, residents, now) {
  const running = residents.filter((r) => RESIDENT_ROW_STATES.has(r.state));
  const rows = alignRows([...tasks.map((c) => taskRow(c, now)), ...running.map((r) => residentRow(r, now))]);
  const capped = rows.length <= WIDGET_ROWS ? rows : [...rows.slice(0, WIDGET_ROWS - 1), `+${rows.length - WIDGET_ROWS + 1} more (/agent)`];
  return [...capped, ...hibernatedRow(residents)];
}
function clockTime(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
var kindLabel = (kind) => kind === "implicit" ? "reply (implicit)" : kind;
function residentStatePart(r, live, now) {
  if (r.end) return r.end.status === "killed" ? `killed by ${r.end.reason}` : "failed";
  if (!live) return "hibernated";
  if (live.state === "killed" || live.state === "failed" || live.state === "hibernated") return live.state;
  return `${live.state} ${roughDuration(now - live.stateSince)}`;
}
function residentHeader(r, live, now) {
  const model = [live?.model ?? r.start.model, live?.thinking ?? r.start.thinking].filter(Boolean).join(" ");
  const cost = r.messages.findLast((m) => m.costUsd !== void 0)?.costUsd;
  return [
    `a${r.start.id}`,
    ...r.start.label ? [r.start.label] : [],
    roleLabel(recordedRole(r.start)),
    residentStatePart(r, live, now),
    ...model ? [model] : [],
    ...cost !== void 0 ? [formatCost(cost)] : [],
    // An ended resident runs nothing below it, whatever it reported last.
    ...!r.end && belowText(live?.report) ? [belowText(live?.report)] : []
  ].join(" \xB7 ");
}
function residentPage(r, live, now) {
  const t = { lines: [residentHeader(r, live, now)], headings: [], messages: {} };
  const entries = [...r.sends.map((send) => ({ ts: send.ts, send })), ...r.messages.map((message) => ({ ts: message.ts, message }))];
  entries.sort((a, b) => a.ts - b.ts);
  for (const e of entries) {
    if (e.send) {
      addSection(t, `\u2192 leader #${e.send.seq} (${e.send.deliver}) ${clockTime(e.ts)}`, e.send.text.split("\n"));
      continue;
    }
    const m = e.message;
    addSection(t, `\u2190 ${m.messageId} ${kindLabel(m.kind)} ${clockTime(m.ts)}`, m.text.split("\n"));
    t.messages[m.messageId] = t.headings.at(-1);
    if (m.detail !== void 0) t.lines.push(`detail${m.detailKind ? ` (${m.detailKind})` : ""}:`, ...JSON.stringify(m.detail, null, 2).split("\n"));
  }
  if (entries.length === 0) t.lines.push("", "no messages yet");
  if (live && !r.end && RESIDENT_ROW_STATES.has(live.state)) {
    addSection(t, "progress:", live.progress.length === 0 ? [`  ${live.line}`] : live.progress.map((p) => `  ${p}`));
  }
  return t;
}
var residentName = (d) => d.label ?? roleLabel(recordedRole(d));
var firstLine = (s) => s.split("\n")[0];
function messageKindLabel(d) {
  switch (d.kind) {
    case "implicit":
      return "reply (implicit)";
    case "interrupted":
      return `interrupted (${firstLine(d.reason ?? "unknown")})`;
    case "failed":
      return `failed: ${d.text}`;
    case "killed":
      return `killed by ${d.reason ?? "user"}`;
    default:
      return d.kind;
  }
}
function residentMessageContent(d) {
  const head = `[subagent ${d.messageId}] ${residentName(d)} \xB7 `;
  switch (d.kind) {
    case "reply":
    case "implicit": {
      const lines = [head + messageKindLabel(d), d.text];
      if (d.detail !== void 0) lines.push(`(detail: ${TOOL.get} ${d.messageId})`);
      return lines.join("\n");
    }
    case "question":
      return [`${head}question \xB7 answer with ${TOOL.send} ${d.agentId}`, d.text].join("\n");
    case "interrupted": {
      const tail = (d.reason ?? "").split("\n").slice(1).join("\n");
      return [`${head}${messageKindLabel(d)} \xB7 send it a message to continue`, ...tail ? [tail] : []].join("\n");
    }
    case "failed":
      return `${head}${messageKindLabel(d)}; spawn a new resident`;
    case "killed":
      return head + messageKindLabel(d);
  }
}
function residentStartedText(id, label, role) {
  return `Started resident ${id} (${label ? `${label}, ` : ""}${roleLabel(role)}). It stays alive; its replies arrive as [subagent ${id}.N] messages. Message it with ${TOOL.send}; do not poll.`;
}
var DELIVERED = {
  prompt: "prompt",
  steer: "steered into its current turn",
  followUp: "queued as follow-up"
};
function sentText(id, outcome) {
  return `Sent to ${id} (${DELIVERED[outcome.deliver]}${outcome.woke ? ", woke it from hibernation" : ""}).`;
}
function shortDuration(ms) {
  return formatDuration(ms).replace(/([mh])00[sm]$/, "$1");
}
function listText(items, residents, cap, now) {
  const rows = items.map((i) => {
    const below = belowPart(i.report, " \xB7 ");
    if (i.kind === "task") return `${i.id} task (${i.role}) \xB7 ${i.state} ${shortDuration(now - i.since)}${below}`;
    const cost = i.costUsd !== void 0 ? ` \xB7 ${formatCost(i.costUsd)}` : "";
    const plural = i.messages === 1 ? "message" : "messages";
    return `${i.id} resident ${i.label ? `${i.label} ` : ""}(${i.role}) \xB7 ${i.state} ${shortDuration(now - i.since)} \xB7 ${i.messages} ${plural}${cost}${below}`;
  });
  return [...rows.length ? rows : ["No residents or running tasks."], `residents: ${residents}/${cap}`].join("\n");
}
function numbered(header, all, opts) {
  const { from, to, lines } = selectLines(all, opts.lines);
  const width = String(to).length;
  let text2 = lines.map((l, i) => `${String(from + i).padStart(width)}  ${l}`).join("\n");
  const max = opts.maxChars ?? DEFAULT_MAX_CHARS;
  let note = "";
  if (text2.length > max) {
    text2 = text2.slice(0, max);
    note = `
\u2026 cut at ${max} chars; use lines or maxChars to see more`;
  }
  const range = from === 1 && to === all.length ? `${all.length} lines` : `lines ${from}-${to} of ${all.length}`;
  return `\u2500\u2500\u2500\u2500 ${header} (${range}) \u2500\u2500\u2500\u2500
${text2}${note}`;
}
var NOT_DELIVERED = " (not delivered yet)";
function messageLines(d) {
  const lines = d.text.split("\n");
  if (d.detail !== void 0) lines.push(`detail${d.detailKind ? ` (${d.detailKind})` : ""}:`, ...JSON.stringify(d.detail, null, 2).split("\n"));
  return lines;
}
var messageHeader = (d) => `${d.messageId} \xB7 ${residentName(d)} \xB7 ${messageKindLabel(d)}`;
function formatResidentGet(r, sends, messages, opts = {}) {
  const items = [
    ...sends.map((s) => {
      const [first = "", ...rest] = s.text.split("\n");
      return { ts: s.ts, lines: [`\u2192 #${s.seq} (${s.deliver}) ${first}`, ...rest] };
    }),
    ...messages.map(({ message: m, undelivered }) => {
      const [first = "", ...rest] = messageLines(m);
      return { ts: m.ts, lines: [`\u2190 ${m.messageId} ${messageKindLabel(m)}${undelivered ? NOT_DELIVERED : ""} ${first}`, ...rest] };
    })
  ];
  items.sort((a, b) => a.ts - b.ts);
  const all = items.flatMap((i) => i.lines);
  const header = [
    r.id,
    ...r.label ? [r.label] : [],
    roleLabel(r.role),
    r.state,
    ...modelParts(r),
    ...r.costUsd !== void 0 ? [formatCost(r.costUsd)] : []
  ].join(" \xB7 ");
  return numbered(header, all.length ? all : ["(no messages yet)"], opts);
}
function formatMessageGet(shown, opts = {}) {
  const m = shown.message;
  const header = [messageHeader(m) + (shown.undelivered ? NOT_DELIVERED : ""), new Date(m.ts).toISOString(), ...m.costUsd !== void 0 ? [formatCost(m.costUsd)] : []].join(" \xB7 ");
  return numbered(header, messageLines(m), opts);
}
function grepDocs(docs, re, context = 0) {
  const hits = [];
  const perAgent = /* @__PURE__ */ new Map();
  let total = 0;
  let omitted = 0;
  for (const d of [...docs].reverse()) {
    const matched = d.lines.flatMap((l, i) => re.test(l) ? [i] : []);
    if (matched.length === 0) continue;
    const keep = /* @__PURE__ */ new Set();
    for (const i of matched) {
      const shown = perAgent.get(d.agent) ?? 0;
      if (shown >= GREP_PER_AGENT || total >= GREP_TOTAL) {
        omitted++;
        continue;
      }
      perAgent.set(d.agent, shown + 1);
      total++;
      for (let j = Math.max(0, i - context); j <= Math.min(d.lines.length - 1, i + context); j++) keep.add(j);
    }
    if (keep.size === 0) continue;
    hits.push({
      resultId: d.id,
      header: d.header,
      matches: [...keep].sort((a, b) => a - b).map((i) => ({ line: i + 1, text: oneLine(d.lines[i], GREP_LINE_CHARS) }))
    });
  }
  return { hits, omitted };
}

// src/subagent/child.ts
var PARAMETERS = Type6.Object({
  status: Type6.Unsafe({
    type: "string",
    enum: ["ok", "error"],
    description: '"ok" when the task is done, "error" when you could not do it'
  }),
  summary: Type6.String({ description: "The outcome in a few sentences; the leader reads it first" }),
  detail: Type6.Optional(
    Type6.Object(
      {},
      { additionalProperties: true, description: "Structured result; must follow the result format given in the task" }
    )
  )
});
var RESIDENT_PARAMETERS = Type6.Object({
  kind: Type6.Unsafe({
    type: "string",
    enum: ["reply", "question"],
    description: `"reply" when you have handled the message, "question" when you need the leader's answer to continue`
  }),
  text: Type6.String({ description: "What the leader reads; keep it short" }),
  detail: Type6.Optional(
    Type6.Object(
      {},
      { additionalProperties: true, description: "Structured result; must follow the result format given in your instructions" }
    )
  )
});
var RESIDENT_SECTION = "pi-agent-resident";
function residentSection(who) {
  const parts2 = [...who.label ? [who.label] : [], ...who.role ? [`role ${who.role.name}`] : []];
  const name = [who.id ? `resident subagent ${who.id}` : "a resident subagent", ...parts2.length ? [`(${parts2.join(", ")})`] : []].join(" ");
  const lines = [
    `You are ${name} working for a leader agent. You stay alive across many messages; your conversation is kept between them.`,
    "- Every user message comes from the leader.",
    `- End every turn by calling ${SEND_TO_LEADER} once: kind "reply" when you have handled the message, kind "question" when you need the leader's answer to continue. The answer arrives as the next message.`,
    "- Keep text short; put structured results in detail.",
    "- You cannot reach the user."
  ];
  if (who.role) lines.push(...detailLines(who.role));
  return lines.join("\n");
}
function checkDetail(role, detail) {
  if (detail === void 0 || !role) return;
  const errors = detailErrors(role, detail);
  if (errors.length) {
    throw new Error(`Invalid detail:
${errors.join("\n")}
Fix detail to match the result format and call ${SEND_TO_LEADER} again.`);
  }
}
var detailPart = (role, detail) => detail !== void 0 ? { detail, ...role && { detailKind: role.detailKind } } : {};
var sent = (body) => ({
  content: [{ type: "text", text: "Sent to the leader." }],
  details: { body },
  // Done: no further model request after this tool batch.
  terminate: true
});
function registerChild(pi, env = process.env, deps = {}) {
  const lookup = deps.getRole ?? getRole;
  const stderr = deps.stderr ?? ((line) => console.error(line));
  createCodemodeExtension({ mode: "only" })(pi);
  let role;
  const depth = () => childDepth(env[DEPTH_ENV], role?.maxDepth);
  const canSpawn = () => depth().value >= 1 && (role?.roles?.length ?? 0) > 0;
  const link = parentLinkFromEnv(env);
  let warned = false;
  pi.on("session_start", (_event, ctx) => {
    if (link && !sessionParentLink(ctx.sessionManager.getEntries())) pi.appendEntry(ENTRY.parent, link);
    if (!warned && typeof pi.getFlag(DEPTH_FLAG) === "string") {
      warned = true;
      stderr(`[pi-agent] --${DEPTH_FLAG} ignored in a subagent (depth ${depth().value} from the parent)`);
    }
  });
  pi.events.on(ROLE_CHANNEL, (data) => {
    try {
      role = lookup(data.name);
    } catch {
      role = void 0;
    }
  });
  if (isMiddleAgent(env)) {
    pi.on("before_agent_start", (event) => {
      if (canSpawn()) event.systemPromptOptions.sections[DEPTH_SECTION] = depthSection(depth().value, "subagent");
    });
  }
  if (env[SUBAGENT_KIND_ENV] === "resident") registerResident(pi, env, () => role);
  else registerTask(pi, () => role, deps.running ?? (() => []));
  return { depth, role: () => role, canSpawn };
}
function isMiddleAgent(env) {
  return (parseDepth(env[DEPTH_ENV]) ?? 0) >= 1;
}
function stillRunningError(ids) {
  return `${ids.length} subagent${ids.length === 1 ? "" : "s"} still running (${ids.join(", ")}): wait for their results or kill them first`;
}
function registerTask(pi, role, running) {
  pi.registerTool({
    name: SEND_TO_LEADER,
    label: "Send to leader",
    description: "Send the result of your task to the leader that started you. Call it exactly once, when you are done; the leader cannot answer questions.",
    parameters: PARAMETERS,
    exposure: "model-only",
    async execute(_id, params) {
      const ids = running();
      if (ids.length) throw new Error(stillRunningError(ids));
      checkDetail(role(), params.detail);
      const body = { status: params.status, summary: params.summary, ...detailPart(role(), params.detail) };
      return sent(body);
    }
  });
}
function registerResident(pi, env, role) {
  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections[RESIDENT_SECTION] = residentSection({
      id: env[SUBAGENT_ID_ENV] || void 0,
      label: env[SUBAGENT_LABEL_ENV] || void 0,
      role: role()
    });
  });
  pi.registerTool({
    name: SEND_TO_LEADER,
    label: "Send to leader",
    description: 'Send a message to the leader: kind "reply" when you have handled its message, kind "question" when you need its answer to continue (it arrives as the next message). Call it at the end of every turn.',
    parameters: RESIDENT_PARAMETERS,
    exposure: "model-only",
    async execute(_id, params) {
      checkDetail(role(), params.detail);
      const body = { kind: params.kind, text: params.text, ...detailPart(role(), params.detail) };
      return sent(body);
    }
  });
}

// src/subagent/rpc.ts
import { spawn } from "node:child_process";
var STDERR_KEEP = 4e3;
var RpcChild = class {
  proc;
  buffer = "";
  stderr = "";
  seq = 0;
  pending = /* @__PURE__ */ new Map();
  eventListeners = [];
  uiListeners = [];
  exitListeners = [];
  exit;
  exited;
  constructor(command, args, options) {
    this.proc = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"], detached: true });
    this.exited = new Promise((resolve3) => {
      const done = (exit) => {
        if (this.exit) return;
        this.exit = exit;
        for (const p of this.pending.values()) p.reject(new Error(exitText(exit)));
        this.pending.clear();
        for (const l of this.exitListeners) l(exit);
        resolve3();
      };
      this.proc.on("exit", (code, signal) => done({ code, signal }));
      this.proc.on("error", (err) => done({ code: null, signal: null, error: err.message }));
    });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => this.read(chunk));
    this.proc.stderr.setEncoding("utf8");
    this.proc.stderr.on("data", (chunk) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_KEEP);
    });
    this.proc.stdin.on("error", () => {
    });
  }
  get pid() {
    return this.proc.pid;
  }
  read(chunk) {
    this.buffer += chunk;
    let nl;
    while ((nl = this.buffer.indexOf("\n")) >= 0) {
      let line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.trim() === "") continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      this.dispatch(record);
    }
  }
  dispatch(record) {
    if (record.type === "response" && typeof record.id === "string" && this.pending.has(record.id)) {
      const p = this.pending.get(record.id);
      this.pending.delete(record.id);
      if (record.success === false) p.reject(new Error(String(record.error ?? `${String(record.command)} failed`)));
      else p.resolve(record.data);
      return;
    }
    if (record.type === "extension_ui_request") {
      for (const l of this.uiListeners) l(record);
      return;
    }
    for (const l of this.eventListeners) l(record);
  }
  request(type, fields = {}) {
    if (this.exit) return Promise.reject(new Error(exitText(this.exit)));
    const id = `r${++this.seq}`;
    return new Promise((resolve3, reject) => {
      this.pending.set(id, { resolve: resolve3, reject });
      this.proc.stdin.write(`${JSON.stringify({ ...fields, id, type })}
`);
    });
  }
  onEvent(listener) {
    this.eventListeners.push(listener);
  }
  onUiRequest(listener) {
    this.uiListeners.push(listener);
  }
  onExit(listener) {
    if (this.exit) listener(this.exit);
    else this.exitListeners.push(listener);
  }
  async stop(graceMs) {
    if (this.exit) return;
    this.proc.stdin.end();
    this.signal("SIGTERM");
    const timer = setTimeout(() => this.signal("SIGKILL"), graceMs);
    await this.exited;
    if (!this.groupAlive()) clearTimeout(timer);
  }
  /** Signals the child's process group (the child leads it: pgid = pid). */
  signal(signal) {
    if (this.proc.pid === void 0) return;
    try {
      process.kill(-this.proc.pid, signal);
    } catch {
    }
  }
  groupAlive() {
    if (this.proc.pid === void 0) return false;
    try {
      process.kill(-this.proc.pid, 0);
      return true;
    } catch (err) {
      return err.code === "EPERM";
    }
  }
  stderrTail() {
    return this.stderr;
  }
};
function exitText(exit) {
  if (exit.error) return `could not start: ${exit.error}`;
  if (exit.signal) return `exited on ${exit.signal}`;
  return `exited with code ${exit.code}`;
}

// src/subagent/resident-records.ts
import { join as join2 } from "node:path";
var DELIVER = ["prompt", "steer", "followUp"];
var MESSAGE_KINDS = ["reply", "question", "implicit", "interrupted", "failed", "killed"];
var isObject = (v) => typeof v === "object" && v !== null;
var isAgentNumber = (v) => typeof v === "number" && Number.isInteger(v) && v > 0;
var isCustom = (e, customType) => e.type === "custom" && e.customType === customType;
function asStart(e) {
  if (!isCustom(e, RESIDENT_ENTRY.start)) return void 0;
  const d = e.data;
  if (!isObject(d) || !isAgentNumber(d.id) || d.kind !== "resident" || typeof d.startedAt !== "number") return void 0;
  if (typeof d.childSessionId !== "string" || d.childSessionId === "") return void 0;
  if (typeof d.leaderSessionId !== "string" || typeof d.cwd !== "string") return void 0;
  return d;
}
function residentStartId(e) {
  if (!isCustom(e, RESIDENT_ENTRY.start) || !isObject(e.data)) return void 0;
  return isAgentNumber(e.data.id) ? e.data.id : void 0;
}
function residentStartOf(e) {
  return asStart(e);
}
function asSend(e) {
  if (!isCustom(e, RESIDENT_ENTRY.send)) return void 0;
  const d = e.data;
  if (!isObject(d) || !isAgentNumber(d.id) || !isAgentNumber(d.seq) || typeof d.text !== "string") return void 0;
  if (!DELIVER.includes(d.deliver) || typeof d.woke !== "boolean" || typeof d.ts !== "number") return void 0;
  return d;
}
function asEnd(e) {
  if (!isCustom(e, RESIDENT_ENTRY.end)) return void 0;
  const d = e.data;
  if (!isObject(d) || !isAgentNumber(d.id) || d.status !== "killed" && d.status !== "failed") return void 0;
  if (typeof d.reason !== "string" || typeof d.ts !== "number") return void 0;
  return d;
}
function messageOwner(m) {
  if (!isObject(m) || typeof m.agentId !== "string" || typeof m.messageId !== "string" || !isAgentNumber(m.n)) return void 0;
  if (!MESSAGE_KINDS.includes(m.kind) || typeof m.text !== "string" || typeof m.ts !== "number") return void 0;
  const match = /^a([1-9]\d*)$/.exec(m.agentId);
  return match ? Number(match[1]) : void 0;
}
function asMessage(e) {
  if (e.type !== "custom_message" || e.customType !== RESIDENT_ENTRY.message) return void 0;
  const id = messageOwner(e.details);
  return id === void 0 ? void 0 : [id, e.details];
}
function asPending(e) {
  if (!isCustom(e, RESIDENT_ENTRY.pending) || !isObject(e.data)) return void 0;
  const m = e.data.message;
  const id = messageOwner(m);
  return id === void 0 ? void 0 : [id, m];
}
var lastPositions = /* @__PURE__ */ new WeakMap();
function indexResidents(entries, leaderSessionId2) {
  const index = /* @__PURE__ */ new Map();
  const pendingAll = [];
  const seenMessages = /* @__PURE__ */ new Set();
  const seenPending = /* @__PURE__ */ new Set();
  entries.forEach((e, pos) => {
    const start = asStart(e);
    if (start) {
      if (start.leaderSessionId === leaderSessionId2 && !index.has(start.id)) {
        const r = { start, sends: [], messages: [], pending: [] };
        index.set(start.id, r);
        lastPositions.set(r, { send: -1, agent: -1 });
      }
      return;
    }
    const send = asSend(e);
    if (send) {
      const r = index.get(send.id);
      if (r) {
        r.sends.push(send);
        lastPositions.get(r).send = pos;
      }
      return;
    }
    const end = asEnd(e);
    if (end) {
      const r = index.get(end.id);
      if (r && !r.end) r.end = end;
      return;
    }
    const message = asMessage(e);
    if (message) {
      const [id, m] = message;
      const r = index.get(id);
      if (r && !seenMessages.has(m.messageId)) {
        seenMessages.add(m.messageId);
        r.messages.push(m);
        lastPositions.get(r).agent = pos;
      }
      return;
    }
    const pending = asPending(e);
    if (pending) {
      const [id, m] = pending;
      const r = index.get(id);
      if (r && !seenPending.has(m.messageId)) {
        seenPending.add(m.messageId);
        pendingAll.push([r, m]);
        lastPositions.get(r).agent = pos;
      }
    }
  });
  for (const [r, m] of pendingAll) if (!seenMessages.has(m.messageId)) r.pending.push(m);
  return index;
}
var isAlive = (r) => !r.end;
function nextMessageN(r) {
  let max = 0;
  for (const m of r.messages) max = Math.max(max, m.n);
  for (const m of r.pending) max = Math.max(max, m.n);
  return max + 1;
}
function nextSendSeq(r) {
  let max = 0;
  for (const s of r.sends) max = Math.max(max, s.seq);
  return max + 1;
}
function busyAtEnd(r) {
  const pos = lastPositions.get(r);
  if (pos) return pos.send > pos.agent;
  const lastSend = r.sends.at(-1);
  if (!lastSend) return false;
  return [...r.messages, ...r.pending].every((m) => m.ts < lastSend.ts);
}
var INTERRUPTED_LEADER_EXIT = "interrupted at leader exit";
function residentReconcile(index, now) {
  const out = [];
  for (const r of index.values()) out.push(...r.pending);
  for (const [id, r] of index) {
    if (!isAlive(r) || !busyAtEnd(r)) continue;
    const n = nextMessageN(r);
    out.push({
      agentId: agentId(id),
      messageId: residentMessageId(id, n),
      n,
      kind: "interrupted",
      text: INTERRUPTED_LEADER_EXIT,
      ...withRole(recordedRole(r.start)),
      ...r.start.label !== void 0 && { label: r.start.label },
      reason: "leader_exit",
      ts: now
    });
  }
  return out;
}
function findChildSessionFile(childSessionId, dir, listed, fs) {
  const name = listed.find((n) => n.endsWith(`_${childSessionId}.jsonl`));
  return name && fs.exists(join2(dir, name)) ? join2(dir, name) : void 0;
}
function residentSessionFile(start, subagentsDir, fs) {
  return findChildSessionFile(start.childSessionId, subagentsDir, fs.list(subagentsDir), fs);
}

// src/subagent/records.ts
var isStart = (e) => e.type === "custom" && e.customType === ENTRY2.start && typeof e.data?.id === "number";
var isEnd = (e) => e.type === "custom" && e.customType === ENTRY2.end && typeof e.data?.result?.agentId === "string";
var isResult = (e) => e.type === "custom_message" && e.customType === ENTRY2.result && typeof e.details?.agentId === "string";
var numberOf = (id) => Number(id.replace(/^a/, ""));
function indexBranch(entries) {
  const index = /* @__PURE__ */ new Map();
  for (const e of entries) {
    if (isStart(e)) index.set(e.data.id, { start: e.data });
    else if (isEnd(e)) {
      const r = index.get(numberOf(e.data.result.agentId));
      if (r) r.end = e.data.result;
    } else if (isResult(e)) {
      const r = index.get(numberOf(e.details.agentId));
      if (r && !r.result) r.result = e.details;
    }
  }
  return index;
}
function childSessionFiles(entries, subagentsDir, fs) {
  const starts = /* @__PURE__ */ new Map();
  const files = /* @__PURE__ */ new Map();
  const note = (r) => {
    if (r.childSessionFile) files.set(numberOf(r.agentId), r.childSessionFile);
  };
  for (const e of entries) {
    if (isStart(e)) starts.set(e.data.id, e.data);
    else if (isEnd(e)) note(e.data.result);
    else if (isResult(e)) note(e.details);
    else {
      const resident = residentStartOf(e);
      if (resident && !starts.has(resident.id)) starts.set(resident.id, resident);
    }
  }
  let listed;
  const out = [];
  for (const [id, start] of [...starts].sort(([a], [b]) => a - b)) {
    let file = files.get(id);
    if (file && !fs.exists(file)) file = void 0;
    if (!file && start.childSessionId && subagentsDir) {
      listed ??= fs.list(subagentsDir);
      file = findChildSessionFile(start.childSessionId, subagentsDir, listed, fs);
    }
    if (file) out.push({ agentId: agentId(id), file });
  }
  return out;
}
function maxAgentId(entries) {
  let max = 0;
  for (const e of entries) {
    if (isStart(e)) max = Math.max(max, e.data.id);
    else max = Math.max(max, residentStartId(e) ?? 0);
  }
  return max;
}
function enteredWorktree(entries) {
  let path;
  for (const e of entries) {
    if (e.type !== "custom" || e.customType !== ENTRY.worktree) continue;
    const p = e.data?.worktree?.path;
    path = typeof p === "string" ? p : void 0;
  }
  return path;
}
function abortedResult(start, reason, now) {
  return {
    ...baseDetails(start),
    endedAt: now,
    envelope: {
      v: 1,
      id: messageId(now),
      from: `agent:${agentId(start.id)}`,
      to: "leader",
      kind: "result",
      reply_to: start.taskMessageId,
      ts: Math.floor(now / 1e3),
      body: { status: "aborted", reason, summary: abortedSummary(reason) }
    }
  };
}
function abortedSummary(reason) {
  return reason === "leader_exit" ? "aborted: the leader session ended" : `aborted: the leader session ended (${reason})`;
}
function baseDetails(start) {
  return {
    agentId: agentId(start.id),
    resultId: agentId(start.id),
    ...withRole(recordedRole(start)),
    kind: "task",
    task: start.task,
    ...start.project !== void 0 && { project: start.project },
    ...start.model !== void 0 && { model: start.model },
    ...start.thinking !== void 0 && { thinking: start.thinking },
    ...start.restartOf !== void 0 && { restartOf: agentId(start.restartOf) },
    ...start.startedBy === "user" && { startedBy: "user" },
    startedAt: start.startedAt,
    ...start.childSessionId !== void 0 && { childSessionId: start.childSessionId }
  };
}
function pendingResults(index, now, live = /* @__PURE__ */ new Set()) {
  const out = [];
  for (const [id, r] of index) {
    if (r.result || live.has(id)) continue;
    out.push(r.end ?? abortedResult(r.start, "leader_exit", now));
  }
  return out;
}

// src/subagent/manager.ts
var waitingLine = (report) => `waiting for ${report.running} subagent${report.running === 1 ? "" : "s"}`;
var SubagentManager = class {
  live = /* @__PURE__ */ new Map();
  deps;
  constructor(deps) {
    this.deps = deps;
  }
  get size() {
    return this.live.size;
  }
  has(id) {
    return this.live.has(id);
  }
  ids() {
    return new Set(this.live.keys());
  }
  /** Live children for the display, in spawn order. */
  views() {
    return [...this.live.values()].map((l) => ({
      id: agentId(l.start.id),
      role: roleLabel(recordedRole(l.start)),
      state: l.state,
      task: l.start.task,
      startedAt: l.start.startedAt,
      line: l.line,
      progress: l.progress,
      ...l.start.restartOf !== void 0 && { restartOf: agentId(l.start.restartOf) },
      ...l.start.model !== void 0 && { model: l.start.model },
      ...l.start.thinking !== void 0 && { thinking: l.start.thinking },
      ...l.report && { report: l.report }
    }));
  }
  /** Tasks not ended (spawning, busy, stopping, waiting): `running` of this agent's report. */
  running() {
    return this.live.size;
  }
  /** Live children without a result yet, in spawn order: a middle agent may not end while any run. */
  unfinished() {
    return [...this.live.values()].filter((l) => !l.result).map((l) => l.start.id);
  }
  /** The last report of each live child that reported (for this agent's own `below`). */
  reports() {
    return [...this.live.values()].flatMap((l) => l.report ? [l.report] : []);
  }
  view(id) {
    return this.views().find((v) => v.id === agentId(id));
  }
  /** Starts the child and sends it the task. Returns at once; the result comes through `onResult`. */
  spawn(start) {
    const child = this.deps.startChild(start);
    const live = { start, state: "spawning", line: `starting ${roleLabel(recordedRole(start))}\u2026`, progress: [], child, exited: false };
    this.live.set(start.id, live);
    child.onEvent((event) => this.event(live, event));
    child.onUiRequest((req) => this.uiRequest(live, req));
    child.onExit((exit) => this.exit(live, exit));
    child.request("prompt", { message: this.deps.prompt(start) }).then(
      () => {
        if (live.state === "spawning") {
          live.state = "busy";
          live.line = "thinking\u2026";
          this.deps.onChange();
        }
      },
      (err) => this.fail(live, `the task was not accepted: ${err.message}`)
    );
    child.request("get_state").then(
      (data) => {
        const file = data?.sessionFile;
        if (typeof file === "string") live.sessionFile = file;
      },
      () => {
      }
    );
    this.deps.onChange();
  }
  event(live, event) {
    if (event.type === "tool_execution_start") {
      if (event.toolName === SEND_TO_LEADER) return;
      live.line = progressLine(String(event.toolName), event.args);
      live.progress.push(live.line);
      if (live.progress.length > PROGRESS_KEEP) live.progress.shift();
      if (live.state === "spawning" || live.state === "waiting") live.state = "busy";
      this.deps.onChange();
    } else if (event.type === "tool_execution_end" && event.toolName === SEND_TO_LEADER && event.isError !== true) {
      const body = event.result?.details?.body;
      if (body && (body.status === "ok" || body.status === "error")) this.finish(live, body);
    } else if (event.type === "agent_settled") {
      if (live.result || live.ending) return;
      if ((live.report?.running ?? 0) > 0) {
        live.state = "waiting";
        live.line = waitingLine(live.report);
        this.deps.onChange();
      } else {
        this.fail(live, `ended without calling ${SEND_TO_LEADER}${event.aborted ? " (aborted)" : ""}`);
      }
    } else if (event.type === "turn_start" || event.type === "message_start") {
      if (live.state === "spawning" || live.state === "waiting") {
        if (live.state === "waiting") live.line = "thinking\u2026";
        live.state = "busy";
        this.deps.onChange();
      }
    }
  }
  /** A subtree report updates the child's report (malformed: ignored); other requests are ignored. */
  uiRequest(live, req) {
    const report = subtreeReportOf(req);
    if (!report) return;
    live.report = report;
    if (live.state === "waiting" && report.running > 0) live.line = waitingLine(report);
    this.deps.onChange();
  }
  exit(live, exit) {
    live.exited = true;
    if (!live.result) {
      const ending = live.ending;
      if (ending?.status === "killed") {
        this.finish(live, { status: "killed", reason: ending.by, summary: `killed by ${ending.by}` });
      } else if (ending?.status === "aborted") {
        live.result = this.details(live, { status: "aborted", reason: ending.reason, summary: abortedResult(live.start, ending.reason, 0).envelope.body.summary });
      } else {
        const tail = live.child.stderrTail().trim().split("\n").slice(-5).join("\n");
        this.finish(live, { status: "failed", summary: `the child ${exitText(exit)} without a result${tail ? `
${tail}` : ""}` });
      }
    }
    this.live.delete(live.start.id);
    this.deps.onChange();
  }
  fail(live, summary) {
    this.finish(live, { status: "failed", summary });
  }
  details(live, body) {
    const now = this.deps.now();
    const usage = live.sessionFile ? (this.deps.sessionUsage ?? sessionUsage)(live.sessionFile, live.start.model) : void 0;
    if (usage && !live.usageReported) {
      live.usageReported = true;
      if (usage.byModel.length) this.deps.onUsage?.(live.start, usage.byModel);
    }
    const cost = usage?.costUsd;
    return {
      ...baseDetails(live.start),
      endedAt: now,
      ...live.sessionFile && { childSessionFile: live.sessionFile },
      ...cost !== void 0 && { costUsd: cost },
      envelope: {
        v: 1,
        id: messageId(now),
        from: `agent:${agentId(live.start.id)}`,
        to: "leader",
        kind: "result",
        reply_to: live.start.taskMessageId,
        ts: Math.floor(now / 1e3),
        body
      }
    };
  }
  /** Records the result (first one wins), reports it, and reaps the process. */
  finish(live, body) {
    if (live.result) return;
    live.result = this.details(live, body);
    this.deps.onResult(live.result);
    if (!live.exited) {
      live.state = "stopping";
      live.line = body.status === "ok" || body.status === "error" ? `done \xB7 ${body.status}` : body.status === "killed" ? live.line : `failed`;
      void live.child.stop(this.deps.graceMs);
    }
    this.deps.onChange();
  }
  /** Kills a live child; it ends with a `killed` result unless its own result arrives first. */
  async kill(id, by) {
    const live = this.live.get(id);
    if (!live) return void 0;
    if (!live.ending && !live.result) {
      live.ending = { status: "killed", by };
      live.state = "stopping";
      live.line = `killed by ${by}`;
      this.deps.onChange();
    }
    await live.child.stop(this.deps.graceMs);
    return live.result;
  }
  /**
   * Session end: stops every child in parallel (SIGTERM, SIGKILL after the grace period) and
   * returns the result of each one that had not reported yet: its own if it arrived meanwhile,
   * else `aborted` with `reason`. These are not passed to `onResult`.
   */
  async shutdown(reason) {
    const all = [...this.live.values()];
    const unreported = all.filter((l) => !l.result);
    for (const l of unreported) {
      l.ending ??= { status: "aborted", reason };
      if (l.ending.status === "killed") l.ending = { status: "aborted", reason };
    }
    const captured = [];
    const report = this.deps.onResult;
    this.deps.onResult = (r) => captured.push(r);
    try {
      await Promise.all(all.map((l) => l.child.stop(this.deps.graceMs)));
    } finally {
      this.deps.onResult = report;
    }
    const out = /* @__PURE__ */ new Map();
    for (const r of captured) out.set(r.agentId, r);
    for (const l of unreported) {
      const r = l.result ?? this.details(l, { status: "aborted", reason, summary: abortedResult(l.start, reason, 0).envelope.body.summary });
      if (!out.has(r.agentId)) out.set(r.agentId, r);
    }
    return [...out.values()];
  }
};

// src/subagent/resident.ts
var NO_TEXT = "(the agent ended its turn without text)";
var TRANSIENT = /* @__PURE__ */ new Set(["spawning", "waking", "stopping"]);
var IN_TURN = /* @__PURE__ */ new Set(["spawning", "waking", "busy"]);
function stderrLines(child) {
  return child.stderrTail().trim().split("\n").slice(-5).join("\n");
}
var withTail = (text2, tail) => tail ? `${text2}
${tail}` : text2;
function usageDelta(now, before) {
  const opt = (x, y) => x !== void 0 || y !== void 0 ? (x ?? 0) - (y ?? 0) : void 0;
  const cacheWrite1h = opt(now.cacheWrite1h, before.cacheWrite1h);
  const reasoning = opt(now.reasoning, before.reasoning);
  const imageOutput = opt(now.imageOutput, before.imageOutput);
  return {
    input: now.input - before.input,
    output: now.output - before.output,
    cacheRead: now.cacheRead - before.cacheRead,
    cacheWrite: now.cacheWrite - before.cacheWrite,
    ...cacheWrite1h !== void 0 && { cacheWrite1h },
    ...reasoning !== void 0 && { reasoning },
    ...imageOutput !== void 0 && { imageOutput },
    totalTokens: now.totalTokens - before.totalTokens,
    cost: {
      input: now.cost.input - before.cost.input,
      output: now.cost.output - before.cost.output,
      cacheRead: now.cost.cacheRead - before.cost.cacheRead,
      cacheWrite: now.cost.cacheWrite - before.cost.cacheWrite,
      total: now.cost.total - before.cost.total,
      ...now.cost.totalFromProvider === true && before.cost.totalFromProvider === true && { totalFromProvider: true }
    }
  };
}
var usageKey = (m) => `${m.provider}/${m.model}`;
var ResidentManager = class {
  residents = /* @__PURE__ */ new Map();
  deps;
  constructor(deps) {
    this.deps = deps;
  }
  /**
   * session_start: the alive residents of the index enter as hibernated; usage already reported
   * is the baseline of later deltas. Replaces the table (the previous session was shut down).
   */
  load(residents) {
    for (const r of this.residents.values()) this.clearIdle(r);
    this.residents.clear();
    for (const { start, reportedUsage: reportedUsage2 } of residents) {
      const r = this.make(start, "hibernated");
      for (const m of reportedUsage2) r.reported.set(usageKey(m), m.usage);
      this.residents.set(start.id, r);
    }
    this.deps.onChange();
  }
  /** Number of residents not killed/failed (cap check). */
  count() {
    return this.alive().length;
  }
  /** Whether `id` is a resident of this session, ended ones included. */
  has(id) {
    return this.residents.has(id);
  }
  state(id) {
    return this.residents.get(id)?.state;
  }
  /** Residents not killed/failed, in spawn order. */
  views() {
    return this.alive().map((r) => ({
      id: agentId(r.start.id),
      ...r.start.label !== void 0 && { label: r.start.label },
      role: roleLabel(recordedRole(r.start)),
      state: r.state,
      startedAt: r.start.startedAt,
      stateSince: r.stateSince,
      line: r.line,
      progress: r.progress,
      ...r.start.model !== void 0 && { model: r.start.model },
      ...r.start.thinking !== void 0 && { thinking: r.start.thinking },
      ...r.report && { report: r.report }
    }));
  }
  /** The last report of each running resident that reported (for this agent's own `below`). */
  reports() {
    return this.alive().flatMap((r) => r.report ? [r.report] : []);
  }
  /** Starts the child and sends the first message (prompt). Throws at the cap. */
  spawn(start, firstMessage) {
    if (this.count() >= MAX_RESIDENTS) throw new Error(`resident cap reached (${MAX_RESIDENTS}): kill a resident first`);
    const child = this.deps.startChild(start);
    const r = this.make(start, "spawning");
    r.child = child;
    this.residents.set(start.id, r);
    this.attach(r, child);
    child.request("prompt", { message: firstMessage }).then(
      (data) => {
        if (r.child !== child || r.state !== "spawning") return;
        if (data?.disposition === "handled") this.toIdle(r);
        else this.setState(r, "busy");
      },
      (err) => {
        if (r.child !== child || r.state !== "spawning") return;
        r.notAccepted = err.message;
        void child.stop(this.deps.graceMs);
      }
    );
    child.request("get_state").then(
      (data) => {
        const file = data?.sessionFile;
        if (typeof file === "string" && r.child === child) r.sessionFile = file;
      },
      () => {
      }
    );
    this.deps.onChange();
  }
  /**
   * Delivers one leader message; resolves once RPC accepted it. Sends to one resident run one at
   * a time, so two sends never race a wake.
   */
  send(id, text2, busyDeliver) {
    const r = this.get(id);
    const run = r.chain.then(() => this.deliver(r, text2, busyDeliver));
    r.chain = run.catch(() => {
    });
    return run;
  }
  /** Aborts the current turn (RPC abort); the agent stays. Resolves false when it was not busy. */
  async abort(id) {
    const r = this.get(id);
    this.ensureAlive(r);
    if (r.state !== "busy" || !r.child) return false;
    r.aborting = true;
    await r.child.request("abort");
    return true;
  }
  /** Ends the resident for good: stops its process (if any), then reports the end. */
  async kill(id, by) {
    const r = this.get(id);
    this.ensureAlive(r);
    if (r.killing) throw new Error(`${agentId(id)} is being killed`);
    r.killing = by;
    this.clearIdle(r);
    const child = r.child;
    if (child) {
      this.setState(r, "stopping", `killed by ${by}`);
      await child.stop(this.deps.graceMs);
    }
    r.child = void 0;
    this.setState(r, "killed", `killed by ${by}`);
    this.deps.onEnd(r.start, { status: "killed", reason: by });
    if (by === "user") this.deps.onMessage(r.start, { kind: "killed", text: "killed by user", reason: "user" });
  }
  /**
   * Session end: stops every running child in parallel (stdin close + SIGTERM, SIGKILL after
   * graceMs); all residents end hibernated. Returns the residents whose turn was cut: spawning,
   * waking or busy at the call, unless their run settled during the stop. Messages arriving
   * during the stop still go to onMessage.
   */
  async shutdown(_reason) {
    const running = this.alive().filter((r) => r.child && !r.killing);
    const cut = running.filter((r) => IN_TURN.has(r.state)).map((r) => ({ r, settles: r.settles }));
    const stops = running.map((r) => {
      this.clearIdle(r);
      const child = r.child;
      this.setState(r, "stopping");
      return child.stop(this.deps.graceMs);
    });
    await Promise.all(stops);
    return cut.filter(({ r, settles }) => r.settles === settles).map(({ r }) => r.start.id);
  }
  // --- internals -------------------------------------------------------------------------------
  make(start, state) {
    return {
      start,
      state,
      stateSince: this.deps.now(),
      line: this.stateLine(start, state),
      progress: [],
      replied: false,
      aborting: false,
      settles: 0,
      reported: /* @__PURE__ */ new Map(),
      chain: Promise.resolve(),
      waiters: /* @__PURE__ */ new Set()
    };
  }
  alive() {
    return [...this.residents.values()].filter((r) => r.state !== "killed" && r.state !== "failed");
  }
  get(id) {
    const r = this.residents.get(id);
    if (!r) throw new Error(`no resident ${agentId(id)}`);
    return r;
  }
  ensureAlive(r) {
    if (r.state === "killed") throw new Error(`${agentId(r.start.id)} was killed`);
    if (r.state === "failed") throw new Error(`${agentId(r.start.id)} failed`);
  }
  stateLine(start, state) {
    switch (state) {
      case "spawning":
        return `starting ${roleLabel(recordedRole(start))}\u2026`;
      case "busy":
        return "thinking\u2026";
      case "waking":
        return "waking\u2026";
      case "stopping":
        return "stopping\u2026";
      default:
        return state;
    }
  }
  setState(r, state, line) {
    r.state = state;
    r.stateSince = this.deps.now();
    r.line = line ?? this.stateLine(r.start, state);
    for (const w of [...r.waiters]) w();
    this.deps.onChange();
  }
  /** Tasks of its own still run: hibernating or taking the turn as its reply would orphan them. */
  leads(r) {
    return (r.report?.running ?? 0) > 0;
  }
  toIdle(r) {
    this.setState(r, "idle");
    this.startIdle(r);
  }
  /** (Re)starts the idle → hibernate timer; not while the resident's own tasks run. */
  startIdle(r) {
    this.clearIdle(r);
    if (this.leads(r)) return;
    const timer = setTimeout(() => {
      if (r.idleTimer !== timer) return;
      r.idleTimer = void 0;
      if (r.state !== "idle" || !r.child) return;
      this.setState(r, "stopping");
      void r.child.stop(this.deps.graceMs);
    }, this.deps.idleMs);
    timer.unref?.();
    r.idleTimer = timer;
  }
  clearIdle(r) {
    if (r.idleTimer !== void 0) clearTimeout(r.idleTimer);
    r.idleTimer = void 0;
  }
  startTurn(r) {
    r.replied = false;
    r.aborting = false;
    r.notAccepted = void 0;
    this.clearIdle(r);
  }
  attach(r, child) {
    child.onEvent((event) => {
      if (r.child === child) this.event(r, event);
    });
    child.onUiRequest((req) => {
      if (r.child === child) this.uiRequest(r, req);
    });
    child.onExit((exit) => this.exited(r, child, exit));
  }
  event(r, event) {
    if (event.type === "tool_execution_start") {
      if (event.toolName === SEND_TO_LEADER) return;
      const line = progressLine(String(event.toolName), event.args);
      r.progress.push(line);
      if (r.progress.length > PROGRESS_KEEP) r.progress.shift();
      if (r.state === "spawning" || r.state === "waking") this.setState(r, "busy", line);
      else {
        r.line = line;
        this.deps.onChange();
      }
    } else if (event.type === "tool_execution_end" && event.toolName === SEND_TO_LEADER && event.isError !== true) {
      const body = event.result?.details?.body;
      if (!body || body.kind !== "reply" && body.kind !== "question") return;
      r.replied = true;
      this.deps.onMessage(r.start, this.withSession(r, {
        kind: body.kind,
        text: typeof body.text === "string" ? body.text : "",
        ...body.detail !== void 0 && { detail: body.detail },
        ...typeof body.detailKind === "string" && { detailKind: body.detailKind }
      }));
    } else if (event.type === "agent_settled") {
      this.settled(r);
    } else if (event.type === "turn_start" || event.type === "message_start") {
      if (r.state === "spawning" || r.state === "waking") this.setState(r, "busy");
      else if (r.state === "idle" && event.type === "turn_start") {
        this.startTurn(r);
        this.setState(r, "busy");
      }
    }
  }
  /**
   * A subtree report updates the resident's report (malformed: ignored). While idle, the
   * hibernate timer runs only when no own task runs: it starts when `running` drops to 0.
   * Other requests are ignored.
   */
  uiRequest(r, req) {
    const report = subtreeReportOf(req);
    if (!report) return;
    r.report = report;
    if (r.state === "idle") {
      if (report.running > 0) this.clearIdle(r);
      else if (r.idleTimer === void 0) this.startIdle(r);
    }
    this.deps.onChange();
  }
  /**
   * A run ended: implicit reply when needed (not while its own tasks run: it waits for them),
   * usage delta, idle with the timer running.
   */
  settled(r) {
    if (!IN_TURN.has(r.state) && r.state !== "stopping") return;
    r.settles++;
    const implicit = !r.replied && !r.aborting && !this.leads(r);
    r.replied = false;
    r.aborting = false;
    const child = r.child;
    if (implicit && child) {
      child.request("get_last_assistant_text").then(
        (data) => data?.text,
        () => void 0
      ).then((text2) => {
        this.deps.onMessage(r.start, this.withSession(r, { kind: "implicit", text: typeof text2 === "string" && text2.trim() ? text2 : NO_TEXT }));
      });
    }
    this.reportUsage(r);
    if (IN_TURN.has(r.state)) this.toIdle(r);
  }
  exited(r, child, exit) {
    if (r.child !== child) return;
    r.child = void 0;
    r.report = void 0;
    this.clearIdle(r);
    this.reportUsage(r);
    if (r.killing) return;
    const was = r.state;
    if (was === "waking") {
      r.wakeExit = exit;
      this.setState(r, "hibernated");
      return;
    }
    this.setState(r, "hibernated");
    if (was === "spawning" || was === "busy") {
      const why = r.notAccepted !== void 0 ? `the first message was not accepted: ${r.notAccepted}` : exitText(exit);
      const reason = withTail(`crashed: ${why}`, stderrLines(child));
      this.deps.onMessage(r.start, this.withSession(r, { kind: "interrupted", text: `the process ${exitText(exit)} during the turn`, reason }));
    }
  }
  async deliver(r, text2, busyDeliver) {
    this.ensureAlive(r);
    await this.ready(r);
    this.ensureAlive(r);
    const name = agentId(r.start.id);
    if (r.state === "busy" && r.child) {
      try {
        await r.child.request(busyDeliver === "steer" ? "steer" : "follow_up", { message: text2 });
      } catch (err) {
        throw new Error(`could not send to ${name}: ${err.message}`);
      }
      return { deliver: busyDeliver, woke: false };
    }
    if (r.state === "idle" && r.child) {
      const child = r.child;
      this.startTurn(r);
      this.setState(r, "busy");
      try {
        const data = await child.request("prompt", { message: text2 });
        if (data?.disposition === "handled" && this.runs(r, child, "busy")) this.toIdle(r);
      } catch (err) {
        if (this.runs(r, child, "busy")) this.toIdle(r);
        throw new Error(`could not send to ${name}: ${err.message}`);
      }
      return { deliver: "prompt", woke: false };
    }
    return this.wake(r, text2);
  }
  /** `child` still runs `r` in `state` (after an await: the state may have moved on). */
  runs(r, child, state) {
    return r.child === child && r.state === state;
  }
  /** Waits (at most readyTimeoutMs) until the resident is not spawning, waking or stopping. */
  ready(r) {
    if (!TRANSIENT.has(r.state)) return Promise.resolve();
    const ms = this.deps.readyTimeoutMs;
    return new Promise((resolve3, reject) => {
      const timer = setTimeout(() => {
        r.waiters.delete(check);
        reject(new Error(`${agentId(r.start.id)} did not become ready in ${Math.round(ms / 1e3)} s`));
      }, ms);
      const check = () => {
        if (TRANSIENT.has(r.state)) return;
        clearTimeout(timer);
        r.waiters.delete(check);
        resolve3();
      };
      r.waiters.add(check);
    });
  }
  /** hibernated → waking → busy: revive the child from its session file and prompt it. */
  async wake(r, text2) {
    const name = agentId(r.start.id);
    const file = this.deps.sessionFile(r.start);
    if (!file) {
      this.setState(r, "failed");
      this.deps.onEnd(r.start, { status: "failed", reason: "session_missing" });
      this.deps.onMessage(r.start, { kind: "failed", text: "its session file is gone", reason: "session_missing" });
      throw new Error(`${name} failed: its session file is gone`);
    }
    let child;
    try {
      child = this.deps.startChild(r.start, { file });
    } catch (err) {
      throw new Error(`could not wake ${name}: ${err.message}`);
    }
    r.child = child;
    r.sessionFile = file;
    r.wakeExit = void 0;
    r.progress = [];
    this.startTurn(r);
    this.attach(r, child);
    this.setState(r, "waking");
    try {
      await child.request("prompt", { message: text2 });
    } catch (err) {
      const gone = r.wakeExit;
      if (r.child === child) await child.stop(this.deps.graceMs);
      throw new Error(withTail(`could not wake ${name}: ${gone ? exitText(gone) : err.message}`, stderrLines(child)));
    }
    if (r.state === "waking") this.setState(r, "busy");
    else if (r.state === "hibernated" && r.wakeExit) {
      throw new Error(withTail(`could not wake ${name}: ${exitText(r.wakeExit)}`, stderrLines(child)));
    }
    return { deliver: "prompt", woke: true };
  }
  /** Adds the child session file and its total cost when known. */
  withSession(r, msg) {
    const file = r.sessionFile ?? this.deps.sessionFile(r.start);
    if (!file) return msg;
    const cost = (this.deps.sessionUsage ?? sessionUsage)(file, r.start.model)?.costUsd;
    return { ...msg, childSessionFile: file, ...cost !== void 0 && { costUsd: cost } };
  }
  /** Reports what the child session used since the last report (positive deltas only). */
  reportUsage(r) {
    if (!this.deps.onUsage) return;
    const file = r.sessionFile ?? this.deps.sessionFile(r.start);
    if (!file) return;
    const usage = (this.deps.sessionUsage ?? sessionUsage)(file, r.start.model);
    if (!usage) return;
    const deltas = [];
    for (const m of usage.byModel) {
      const key = usageKey(m);
      const before = r.reported.get(key);
      const delta = before ? usageDelta(m.usage, before) : m.usage;
      if (delta.cost.total <= 0 && delta.totalTokens <= 0) continue;
      r.reported.set(key, m.usage);
      deltas.push({ provider: m.provider, model: m.model, usage: delta });
    }
    if (deltas.length) this.deps.onUsage(r.start, deltas);
  }
};

// src/subagent/render.ts
import { DynamicBorder } from "@earendil-works/pi-coding-agent";
import { Container, Text } from "@earendil-works/pi-tui";
function headerLine(d, th) {
  const status = statusLabel(d);
  const color = isAbnormal(d) || d.envelope.body.status === "error" ? "error" : "success";
  return [
    th.fg("accent", th.bold("[subagent]")),
    th.bold(d.resultId),
    th.fg("muted", "\xB7"),
    roleLabel(recordedRole(d)),
    th.fg("muted", "\xB7"),
    th.fg(color, status),
    th.fg("muted", "\xB7"),
    th.fg("dim", formatDuration(d.endedAt - d.startedAt)),
    ...d.costUsd !== void 0 ? [th.fg("muted", "\xB7"), th.fg("dim", formatCost(d.costUsd))] : [],
    ...d.restartOf ? [th.fg("muted", "\xB7"), th.fg("dim", `\u21BB ${d.restartOf}`)] : []
  ].join(" ");
}
function resultRowLines(d, th) {
  return [headerLine(d, th), capText(d.task, TASK_CHARS), "", th.fg("dim", `/agent ${d.resultId} for details`)];
}
var TASK_CHARS = 120;
function capText(text2, max) {
  const one = text2.replace(/\s+/g, " ").trim();
  return one.length <= max ? one : `${one.slice(0, max - 3).trimEnd()}...`;
}
var ResultRow = class extends Container {
  onClick;
  constructor(text2, paddingX, rule, onClick) {
    super();
    this.addChild(new DynamicBorder(rule));
    this.addChild(new Text(text2, paddingX, 0));
    this.addChild(new DynamicBorder(rule));
    this.onClick = onClick;
  }
  handleMouse(event) {
    if (event.type !== "click" || event.button !== "left") return void 0;
    this.onClick();
    return { handled: true, render: false, target: { component: this, originX: 0, originY: 0, width: event.width, height: event.height } };
  }
};
var userStartRenderer = (message, options, theme) => {
  const d = message.details;
  if (!d?.agentId || !d.start) return new Text(theme.fg("dim", String(message.content)), options.outputPad, 0);
  const restart = d.start.restartOf !== void 0 ? ` \xB7 \u21BB a${d.start.restartOf}` : "";
  return new Text(`${theme.fg("accent", theme.bold("[subagent]"))} ${theme.fg("dim", `${d.agentId} started by user${restart} \xB7 ${roleLabel(recordedRole(d.start))}`)}`, options.outputPad, 0);
};
function messageKindColor(kind) {
  if (kind === "reply" || kind === "implicit") return "success";
  if (kind === "question") return "warning";
  return "error";
}
function messageHeaderLine(d, th) {
  return [
    th.fg("accent", th.bold("[subagent]")),
    th.bold(d.messageId),
    th.fg("muted", "\xB7"),
    d.label ?? roleLabel(recordedRole(d)),
    th.fg("muted", "\xB7"),
    th.fg(messageKindColor(d.kind), kindLabel(d.kind))
  ].join(" ");
}
function messageRowLines(d, th) {
  return [messageHeaderLine(d, th), firstLine2(d.text, TASK_CHARS), "", th.fg("dim", `/agent ${d.agentId} for the conversation`)];
}
function firstLine2(text2, max) {
  const lines = text2.split("\n").filter((l) => l.trim() !== "");
  const first = capText(lines[0] ?? "", max);
  if (lines.length <= 1 || first.endsWith("...")) return first;
  return first.length + 3 <= max ? `${first}...` : capText(`${first} ${lines[1]}`, max);
}
function messageRenderer(open) {
  return (message, options, theme) => {
    const d = message.details;
    if (!d?.messageId || !d.kind) return new Text(typeof message.content === "string" ? message.content : "[subagent]", options.outputPad, 0);
    const rule = (t) => theme.fg("warning", t);
    return new ResultRow(messageRowLines(d, theme).join("\n"), options.outputPad, rule, () => open(d.messageId));
  };
}
function resultRenderer(open) {
  return (message, options, theme) => {
    const d = message.details;
    if (!d?.envelope) return new Text(typeof message.content === "string" ? message.content : "[subagent]", options.outputPad, 0);
    const rule = (t) => theme.fg("warning", t);
    return new ResultRow(resultRowLines(d, theme).join("\n"), options.outputPad, rule, () => open(d.resultId));
  };
}

// src/subagent/viewer.ts
import { matchesKey as matchesKey2, truncateToWidth as truncateToWidth3, visibleWidth as visibleWidth2, wrapTextWithAnsi as wrapTextWithAnsi2 } from "@earendil-works/pi-tui";

// src/tool-ref/viewer.ts
import { copyToClipboard, getLanguageFromPath, getMarkdownTheme, highlightCode } from "@earendil-works/pi-coding-agent";
import { Markdown, matchesKey, truncateToWidth as truncateToWidth2, wrapTextWithAnsi } from "@earendil-works/pi-tui";
var VIEWER_HEIGHT = 0.8;
var VIEWER_OVERLAY = { width: "90%", maxHeight: "80%", anchor: "center" };

// src/subagent/viewer.ts
function headingRow(line, width, th) {
  const label = line.replace(/:$/, "");
  const text2 = label.charAt(0).toUpperCase() + label.slice(1);
  const rest = Math.max(0, width - visibleWidth2(text2) - 1);
  return truncateToWidth3(th.bold(th.fg("accent", text2)) + (rest ? " " + th.fg("dim", "\u2500".repeat(rest)) : ""), width);
}
var CHROME_ROWS = 4;
var HINT = " \u2191\u2193/j k scroll \xB7 PgUp/PgDn/space page \xB7 g/G top/end \xB7 q/Esc close";
var REFRESH_MS = 1e3;
var AgentViewer = class {
  page;
  tops = /* @__PURE__ */ new Map();
  built = /* @__PURE__ */ new Map();
  innerWidth = 80;
  confirming;
  /** Line of the start page to scroll to on the first draw (`/agent a4.3`). */
  anchor;
  status;
  timer;
  tui;
  theme;
  title;
  ids;
  build;
  kill;
  done;
  constructor(tui, theme, title, ids, build, kill, done, options = {}) {
    this.tui = tui;
    this.theme = theme;
    this.title = title;
    this.ids = ids;
    this.build = build;
    this.kill = kill;
    this.done = done;
    this.page = Math.max(0, Math.min(ids.length - 1, options.start ?? 0));
    this.anchor = options.line;
    this.timer = setInterval(() => {
      if (this.current.live) this.tui.requestRender();
    }, REFRESH_MS);
    this.timer.unref?.();
  }
  get current() {
    let page = this.built.get(this.page);
    if (!page || page.live) {
      page = this.build(this.ids[this.page]);
      this.built.set(this.page, page);
    }
    return page;
  }
  viewHeight() {
    return Math.max(3, Math.floor(this.tui.terminal.rows * VIEWER_HEIGHT) - CHROME_ROWS);
  }
  /** Display rows of each page line. */
  wrappedByLine(width) {
    const page = this.current;
    const headings = new Set(page.headings ?? []);
    return page.lines.map((l, i) => headings.has(i) ? [headingRow(l, width, this.theme)] : l === "" ? [""] : wrapTextWithAnsi2(l, width));
  }
  wrapped(width) {
    return this.wrappedByLine(width).flat();
  }
  /** The page's actions, else v1's: `x` kill on a live page. */
  actions() {
    const page = this.current;
    if (page.actions) return page.actions;
    if (!page.live) return [];
    const id = this.ids[this.page];
    return [{ key: "x", label: "kill", confirm: `kill a${id}?`, running: `killing a${id}\u2026`, run: () => this.kill(id) }];
  }
  maxTop() {
    return Math.max(0, this.wrapped(this.innerWidth).length - this.viewHeight());
  }
  render(width) {
    const inner = Math.max(10, width - 2);
    this.innerWidth = inner;
    const page = this.current;
    const lines = this.wrapped(inner);
    const height = this.viewHeight();
    if (this.anchor !== void 0) {
      this.tops.set(this.page, this.wrappedByLine(inner).slice(0, this.anchor).reduce((n, rows) => n + rows.length, 0));
      this.anchor = void 0;
    }
    const top = Math.min(this.tops.get(this.page) ?? 0, Math.max(0, lines.length - height));
    this.tops.set(this.page, top);
    const end = Math.min(lines.length, top + height);
    const th = this.theme;
    const border = (s) => th.fg("border", s);
    const row = (s) => border("\u2502") + truncateToWidth3(s, inner, "", true) + border("\u2502");
    const many = this.ids.length > 1;
    const pager = many ? ` \xB7 \u2039 ${this.page + 1}/${this.ids.length} \u203A` : "";
    const position = lines.length > height ? `  ${top + 1}-${end}/${lines.length}` : "";
    const out = [border(`\u256D${"\u2500".repeat(inner)}\u256E`), row(th.fg("accent", ` ${this.title}${pager} \xB7 ${page.title}`) + th.fg("dim", position))];
    for (let i = top; i < end; i++) out.push(row(lines[i]));
    for (let i = end - top; i < height; i++) out.push(row(""));
    let footer;
    if (this.confirming) footer = th.fg("warning", ` ${this.confirming.confirm} y/n`);
    else if (this.status) footer = th.fg(this.status.error ? "error" : "success", ` ${this.status.text}`);
    else footer = th.fg("dim", this.actions().map((a) => ` ${a.key} ${a.label} \xB7`).join("") + (many ? " \u2190\u2192/h l agent \xB7 \u21E7\u2190\u2192 first/last \xB7" : "") + HINT);
    out.push(row(footer), border(`\u2570${"\u2500".repeat(inner)}\u256F`));
    return out;
  }
  handleInput(data) {
    if (this.confirming) {
      const action2 = this.confirming;
      this.confirming = void 0;
      if (data === "y" || data === "Y") this.runAction(action2);
      this.tui.requestRender();
      return;
    }
    if (this.status) this.status = void 0;
    if (matchesKey2(data, "escape") || data === "q") {
      this.dispose();
      this.done();
      return;
    }
    const action = this.actions().find((a) => a.key === data);
    if (action) {
      if (action.confirm) this.confirming = action;
      else this.runAction(action);
      this.tui.requestRender();
      return;
    }
    const last = this.ids.length - 1;
    const target = matchesKey2(data, "shift+left") ? 0 : matchesKey2(data, "shift+right") ? last : matchesKey2(data, "left") || data === "h" ? this.page - 1 : matchesKey2(data, "right") || data === "l" ? this.page + 1 : void 0;
    if (target !== void 0) {
      const next = Math.max(0, Math.min(last, target));
      if (next !== this.page) {
        this.page = next;
        this.tui.requestRender();
      }
      return;
    }
    const pageRows = this.viewHeight();
    let top = this.tops.get(this.page) ?? 0;
    if (matchesKey2(data, "up") || data === "k") top--;
    else if (matchesKey2(data, "down") || data === "j") top++;
    else if (matchesKey2(data, "pageUp") || data === "b") top -= pageRows;
    else if (matchesKey2(data, "pageDown") || data === " ") top += pageRows;
    else if (matchesKey2(data, "home") || data === "g") top = 0;
    else if (matchesKey2(data, "end") || data === "G") top = this.maxTop();
    else return;
    top = Math.max(0, Math.min(top, this.maxTop()));
    this.tops.set(this.page, top);
    this.tui.requestRender();
  }
  runAction(action) {
    this.status = { text: action.running ?? `${action.label}\u2026`, error: false };
    const page = this.page;
    action.run().then(
      (text2) => this.setStatus(text2, false, page),
      (err) => this.setStatus(err.message, true, page)
    );
  }
  setStatus(text2, error, page = this.page) {
    this.status = { text: text2, error };
    this.built.delete(page);
    this.tui.requestRender();
  }
  invalidate() {
    this.built.clear();
  }
  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = void 0;
  }
};

// src/subagent/index.ts
var READY_TIMEOUT_MS = 3e4;
var GRACE_MS = 2e3;
function subagent(pi, options = {}) {
  pi.registerFlag(DEPTH_FLAG, {
    type: "string",
    description: "Subagent depth: how many levels of subagents may run below this session (integer \u2265 0, default 1; /depth changes it). Ignored in a subagent"
  });
  if (options.child ?? process.env[SUBAGENT_ENV] === "1") {
    const env = options.env ?? process.env;
    let tasks;
    const child = registerChild(pi, env, {
      getRole: (options.registry ?? REGISTRY).getRole,
      ...options.stderr && { stderr: options.stderr },
      running: () => tasks?.unfinished() ?? []
    });
    if (isMiddleAgent(env)) {
      tasks = registerLeader(pi, options, { depth: child.depth, envDepth: parseDepth(env[DEPTH_ENV]), role: child.role, canSpawn: child.canSpawn });
    }
    return;
  }
  registerLeader(pi, options);
}
var REGISTRY = { scenarioNames, roleNames, profileNames, getScenario, getRole };
function spawnableRoles(session, allRoles = roleNames()) {
  if (session.subagent) return [...session.role?.roles ?? []];
  return session.scenario ? [...session.scenario.roles ?? []] : [...allRoles];
}
var notSpawnableError = (role, spawnable) => `Role "${role}" is not spawnable here. Spawnable: ${spawnable.join(", ") || "none"} (or leave role out for a general agent)`;
var unknownRoleError = (role, roles) => `Unknown role "${role}". Roles: ${roles.join(", ") || "none"}`;
var SCENARIO_PARAM_ERROR = "Unknown parameter scenario: use role";
function checkSpawnArgs(args, spawnable) {
  if (args !== null && typeof args === "object") {
    if ("scenario" in args) throw new Error(SCENARIO_PARAM_ERROR);
    const role = args.role;
    if (role !== void 0 && (typeof role !== "string" || !spawnable.includes(role))) throw new Error(notSpawnableError(String(role), spawnable));
  }
  return args;
}
function middleGraceMs(depth) {
  return Math.round(GRACE_MS * depth / (depth + 1));
}
function childCommand(env = process.env, argv = process.argv) {
  const override = env[SUBAGENT_COMMAND_ENV];
  if (override) {
    const parsed = JSON.parse(override);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((p) => typeof p === "string")) return parsed;
    throw new Error(`${SUBAGENT_COMMAND_ENV} must be a JSON array of strings`);
  }
  return argv[1] ? [process.execPath, argv[1]] : ["pi"];
}
function childArgs(start, leader, leaderSessionFile) {
  const role = recordedRole(start);
  const args = ["--mode", "rpc", ...role !== void 0 ? ["--role", role] : ["--tools", "+codemode"], "--name", `subagent ${agentId(start.id)} (${roleLabel(role)})`];
  if (start.project) args.push("--project", start.project);
  const model = start.model ?? (leader.model && modelName(leader.model));
  if (model) args.push("--model", model);
  const thinking = start.thinking ?? leader.thinking;
  if (thinking) args.push("--thinking", thinking);
  if (leaderSessionFile) {
    args.push("--session-dir", join3(dirname2(leaderSessionFile), "subagents"));
    if (start.childSessionId) args.push("--session-id", start.childSessionId);
  } else args.push("--no-session");
  return args;
}
var modelName = (m) => `${m.provider}/${m.id}`;
function residentChildArgs(start, leader, subagentsDir, revive) {
  const role = recordedRole(start);
  const name = `subagent ${agentId(start.id)} (${roleLabel(role)}${start.label ? `, ${start.label}` : ""})`;
  const args = ["--mode", "rpc", ...role !== void 0 ? ["--role", role] : ["--tools", "+codemode"], "--name", name];
  if (start.project) args.push("--project", start.project);
  const model = start.model ?? (leader.model && modelName(leader.model));
  if (model) args.push("--model", model);
  const thinking = start.thinking ?? leader.thinking;
  if (thinking) args.push("--thinking", thinking);
  if (revive) args.push("--session", revive.file);
  else args.push("--session-dir", subagentsDir, "--session-id", start.childSessionId);
  return args;
}
function taskChildEnv(start, leaderSessionId2, base = process.env) {
  const env = {
    ...base,
    [SUBAGENT_ENV]: "1",
    [DEPTH_ENV]: String(start.depth ?? 0)
  };
  for (const name of [SUBAGENT_KIND_ENV, SUBAGENT_ID_ENV, SUBAGENT_LABEL_ENV, PARENT_SESSION_ENV, PARENT_AGENT_ENV]) delete env[name];
  if (start.childSessionId !== void 0) Object.assign(env, parentLinkEnv({ sessionId: leaderSessionId2, agentId: agentId(start.id) }));
  return env;
}
function residentChildEnv(start, base = process.env) {
  const id = agentId(start.id);
  const env = {
    ...base,
    [SUBAGENT_ENV]: "1",
    [SUBAGENT_KIND_ENV]: "resident",
    [SUBAGENT_ID_ENV]: id,
    [DEPTH_ENV]: String(start.depth ?? 0),
    ...parentLinkEnv({ sessionId: start.leaderSessionId, agentId: id })
  };
  if (start.label) env[SUBAGENT_LABEL_ENV] = start.label;
  else delete env[SUBAGENT_LABEL_ENV];
  return env;
}
function checkLabel(label) {
  if (label === void 0) return void 0;
  const trimmed = label.trim();
  if (trimmed.length > LABEL_MAX || /[\r\n]/.test(trimmed)) throw new Error(`label must be at most ${LABEL_MAX} characters on one line`);
  return trimmed || void 0;
}
function addUsage(a, b) {
  const opt = (x, y) => x !== void 0 || y !== void 0 ? (x ?? 0) + (y ?? 0) : void 0;
  const cacheWrite1h = opt(a.cacheWrite1h, b.cacheWrite1h);
  const reasoning = opt(a.reasoning, b.reasoning);
  const imageOutput = opt(a.imageOutput, b.imageOutput);
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    ...cacheWrite1h !== void 0 && { cacheWrite1h },
    ...reasoning !== void 0 && { reasoning },
    ...imageOutput !== void 0 && { imageOutput },
    totalTokens: a.totalTokens + b.totalTokens,
    cost: {
      input: a.cost.input + b.cost.input,
      output: a.cost.output + b.cost.output,
      cacheRead: a.cost.cacheRead + b.cost.cacheRead,
      cacheWrite: a.cost.cacheWrite + b.cost.cacheWrite,
      total: a.cost.total + b.cost.total,
      ...a.cost.totalFromProvider === true && b.cost.totalFromProvider === true && { totalFromProvider: true }
    }
  };
}
function reportedUsage(entries, id) {
  const byModel = /* @__PURE__ */ new Map();
  for (const e of entries) {
    if (e.type !== "usage" || e.kind !== USAGE_KIND || e.note !== agentId(id) || !e.usage) continue;
    if (typeof e.provider !== "string" || typeof e.model !== "string") continue;
    const key = `${e.provider}/${e.model}`;
    const before = byModel.get(key);
    byModel.set(key, { provider: e.provider, model: e.model, usage: before ? addUsage(before.usage, e.usage) : e.usage });
  }
  return [...byModel.values()];
}
var MODELS_LISTED = 40;
function checkModel(name, available) {
  const names = [...new Set(available.map(modelName))];
  if (names.includes(name)) return name;
  const listed = names.slice(0, MODELS_LISTED).join(", ") + (names.length > MODELS_LISTED ? `, \u2026 (${names.length - MODELS_LISTED} more)` : "");
  throw new Error(`Unknown or unavailable model "${name}": give an exact provider/id of a model with credentials. Available: ${listed || "none"}`);
}
function defaultStartChild(start, ctx) {
  const [command, ...prefix] = childCommand();
  const args = [...prefix, ...childArgs(start, { model: ctx.model, thinking: ctx.thinkingLevel }, ctx.sessionManager.getSessionFile())];
  const cwd = start.cwd ?? defaultChildCwd(ctx);
  return new RpcChild(command, args, { cwd, env: taskChildEnv(start, leaderSessionId(ctx)) });
}
function defaultStartResident(start, revive, ctx) {
  const leaderFile = ctx.sessionManager.getSessionFile();
  if (!leaderFile) throw new Error("residents need a leader session file");
  const [command, ...prefix] = childCommand();
  const args = [...prefix, ...residentChildArgs(start, { model: ctx.model, thinking: ctx.thinkingLevel }, join3(dirname2(leaderFile), "subagents"), revive)];
  return new RpcChild(command, args, { cwd: start.cwd, env: residentChildEnv(start) });
}
function defaultChildCwd(ctx) {
  return enteredWorktree(ctx.sessionManager.getBranch()) ?? ctx.cwd;
}
function resolveChildCwd(cwd, base) {
  if (cwd.trim() === "") throw new Error("cwd is empty");
  const path = resolve2(base, expandHome(cwd));
  let dir = false;
  try {
    dir = statSync(path).isDirectory();
  } catch {
    throw new Error(`cwd ${path} does not exist`);
  }
  if (!dir) throw new Error(`cwd ${path} is not a directory`);
  return path;
}
function leaderSessionId(ctx) {
  return ctx.sessionManager.getHeader()?.id ?? ctx.sessionManager.getSessionId();
}
var text = (t) => ({ content: [{ type: "text", text: t }], details: {} });
var ID = Type7.String({ description: "Agent ID, e.g. a3" });
var dirFs = {
  exists: existsSync,
  list: (dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  }
};
var WORKING = /* @__PURE__ */ new Set(["spawning", "waking", "busy"]);
var RUNNING = /* @__PURE__ */ new Set(["spawning", "waking", "busy", "idle", "stopping"]);
var DEPTH_ZERO_TOP_ERROR = "depth 0: spawning is off (the user sets it with /depth)";
var DEPTH_ZERO_SUBAGENT_ERROR = "depth 0: you cannot spawn subagents";
function tasksOnlyList(listed) {
  const rows = listed.split("\n").slice(0, -1);
  return rows.length === 1 && rows[0] === "No residents or running tasks." ? "No running subagents." : rows.join("\n");
}
var AGENT_USAGE = "Usage: /agent [a3 a4.3 ...] \xB7 grep <regex> \xB7 kill <id> \xB7 abort <id> \xB7 restart <id>";
function registerLeader(pi, options, middle) {
  const top = middle ? void 0 : pi;
  const now = options.now ?? (() => Date.now());
  const startChild = options.startChild ?? defaultStartChild;
  const stderr = options.stderr ?? ((line) => console.error(line));
  const registry2 = options.registry ?? REGISTRY;
  const roleOf = (name) => {
    if (name === void 0) return void 0;
    try {
      return registry2.getRole(name);
    } catch {
      return void 0;
    }
  };
  let depth = topLevelDepth({ flag: void 0, lastEntry: void 0, profilePreset: void 0 });
  const spawnDepth = () => middle ? middle.depth().value : depth.value;
  let announcedScenario;
  if (!middle) pi.events.on(SCENARIO_CHANNEL, (data) => void (announcedScenario = data.name));
  const scenarioOf = (name) => {
    if (name === void 0) return void 0;
    try {
      return registry2.getScenario(name);
    } catch {
      return void 0;
    }
  };
  let ctx;
  let nextId = 1;
  let closing = false;
  const inbox = [];
  let ticker;
  const message = (r) => ({ customType: ENTRY2.result, content: resultContent(r), display: true, details: r });
  const residentMessage = (m) => ({ customType: RESIDENT_ENTRY.message, content: residentMessageContent(m), display: true, details: m });
  const inboxMessage = (item) => "result" in item ? message(item.result) : residentMessage(item.message);
  const flush = () => {
    if (closing || !ctx || inbox.length === 0) return;
    let idle;
    try {
      idle = ctx.isIdle();
    } catch {
      return;
    }
    if (!idle) return;
    const items = inbox.splice(0);
    const wake = items.some((i) => i.wake);
    items.forEach((item, i) => pi.sendMessage(inboxMessage(item), i === items.length - 1 && wake ? { triggerTurn: true } : void 0));
    updateUI();
  };
  const waiting = (n) => {
    for (const i of inbox) if ("result" in i && i.result.agentId === agentId(n)) return i.result;
    return void 0;
  };
  const waitingViews = () => inbox.flatMap((i) => "result" in i ? [i.result] : []).map((r) => ({
    id: r.agentId,
    role: roleLabel(recordedRole(r)),
    state: "waiting",
    task: r.task,
    startedAt: r.startedAt,
    line: `${statusLabel(r)} \xB7 delivered when the leader is idle`,
    progress: []
  }));
  const resultOf = (n, r) => r?.result ?? r?.end ?? waiting(n);
  const setStatus = (c, text2) => {
    if (c.mode === "tui") setFooterPart(pi, c, UI_KEY, "right", text2);
    else c.ui.setStatus(UI_KEY, text2);
  };
  const stopTicker = () => {
    if (ticker) clearInterval(ticker);
    ticker = void 0;
  };
  let lastReport = JSON.stringify(subtreeReport(0, []));
  const sendReport = () => {
    const c = ctx;
    if (closing || !c) return;
    const report = JSON.stringify(subtreeReport(manager.running(), manager.reports()));
    if (report === lastReport) return;
    try {
      c.ui.setStatus(SUBTREE_STATUS_KEY, report);
      lastReport = report;
    } catch {
    }
  };
  const updateUI = () => {
    if (middle) return sendReport();
    let hasUI;
    try {
      hasUI = !!ctx?.hasUI;
    } catch {
      return stopTicker();
    }
    const c = ctx;
    if (closing || !c || !hasUI) return;
    const views = [...manager.views(), ...waitingViews()];
    const residentViews = residents.views();
    const running = views.length > 0 || residentViews.some((v) => RUNNING.has(v.state));
    try {
      const dim = (l) => c.ui.theme.fg("dim", l);
      const lines = combinedWidgetLines(views, residentViews, now());
      c.ui.setWidget(UI_KEY, lines.length ? lines.map(dim) : void 0);
      setStatus(c, statusText(views, residentViews));
    } catch {
      return;
    }
    if (running && !ticker) {
      ticker = setInterval(updateUI, 1e3);
      ticker.unref?.();
    } else if (!running) stopTicker();
  };
  const manager = new SubagentManager({
    startChild: (start) => startChild(start, ctx),
    prompt: (start) => taskPrompt(agentId(start.id), start.task, roleOf(recordedRole(start))),
    onResult: (result) => {
      inbox.push({ result, wake: result.envelope.body.status !== "killed" });
      flush();
    },
    // The leader's session totals (pi's footer, /session) include its subagents: one usage entry
    // per model a child used. The child's own session file holds the same usage, so whoever sums
    // sessions must not add a child to its leader.
    onUsage: (start, usage) => {
      for (const u of usage) pi.appendUsage({ kind: USAGE_KIND, provider: u.provider, model: u.model, usage: u.usage, note: agentId(start.id) });
    },
    onChange: () => updateUI(),
    now,
    graceMs: options.graceMs ?? (middle ? middleGraceMs(middle.envDepth) : GRACE_MS),
    ...options.sessionUsage && { sessionUsage: options.sessionUsage }
  });
  const index = (c) => indexBranch(c.sessionManager.getBranch());
  const residentIndex = (c) => indexResidents(c.sessionManager.getBranch(), leaderSessionId(c));
  const known2 = /* @__PURE__ */ new Map();
  let loadedAt = 0;
  const subagentsDir = (c) => {
    const leaderFile = c?.sessionManager.getSessionFile();
    return leaderFile && join3(dirname2(leaderFile), "subagents");
  };
  const details = (start, n, msg) => ({
    ...msg,
    agentId: agentId(start.id),
    messageId: residentMessageId(start.id, n),
    n,
    ...withRole(recordedRole(start)),
    ...start.label !== void 0 && { label: start.label },
    ts: now()
  });
  const nextN = (start) => {
    let k = known2.get(start.id);
    if (!k) known2.set(start.id, k = { start, n: 1, seq: 1 });
    return k.n++;
  };
  const residents = new ResidentManager({
    startChild: (start, revive) => (options.startResident ?? defaultStartResident)(start, revive, ctx),
    sessionFile: (start) => {
      if (options.residentSessionFile) return options.residentSessionFile(start);
      const dir = subagentsDir(ctx);
      return dir && residentSessionFile(start, dir, dirFs);
    },
    // Delivered like a task result (idle leader, the last one starts a turn); a kill by the user
    // is known to the user already and starts no turn. While the session ends, the inbox is
    // written as pending entries instead (closeSession).
    onMessage: (start, msg) => {
      inbox.push({ message: details(start, nextN(start), msg), wake: msg.kind !== "killed" });
      flush();
    },
    onEnd: (start, end) => pi.appendEntry(RESIDENT_ENTRY.end, { id: start.id, status: end.status, reason: end.reason, ts: now() }),
    // As for tasks: the leader's session totals include its residents, one entry per model.
    onUsage: (start, usage) => {
      for (const u of usage) pi.appendUsage({ kind: USAGE_KIND, provider: u.provider, model: u.model, usage: u.usage, note: agentId(start.id) });
    },
    onChange: () => updateUI(),
    now,
    graceMs: options.graceMs ?? GRACE_MS,
    idleMs: options.residentIdleMs ?? RESIDENT_IDLE_MS,
    readyTimeoutMs: options.readyTimeoutMs ?? READY_TIMEOUT_MS,
    ...options.sessionUsage && { sessionUsage: options.sessionUsage }
  });
  const spawnResident = (c, spec) => {
    ctx = c;
    const id = nextId++;
    const model = spec.model ?? (c.model ? modelName(c.model) : void 0);
    const thinking = spec.thinking ?? c.thinkingLevel;
    const start = {
      id,
      kind: "resident",
      ...withRole(spec.role),
      ...spec.label !== void 0 && { label: spec.label },
      ...spec.project && { project: spec.project },
      ...model && { model },
      ...thinking && { thinking },
      startedAt: now(),
      // Fixed at spawn: a revive runs at this depth whatever /depth says by then. A general child never spawns.
      depth: spec.role === void 0 ? 0 : depthForChild(depth.value),
      childSessionId: newSessionId(now()),
      leaderSessionId: leaderSessionId(c),
      cwd: spec.cwd ?? defaultChildCwd(c)
    };
    pi.appendEntry(RESIDENT_ENTRY.start, start);
    const send = { id, seq: 1, text: spec.task, deliver: "prompt", woke: false, ts: now() };
    pi.appendEntry(RESIDENT_ENTRY.send, send);
    known2.set(id, { start, n: 1, seq: 2 });
    residents.spawn(start, spec.task);
    return id;
  };
  const endedError = (n, r) => r?.end ? new Error(`${agentId(n)} ${r.end.status === "killed" ? "was killed" : "failed"}`) : void 0;
  const residentId = (raw, c, tool) => {
    const n = parseAgentId(raw);
    if (n === void 0) throw new Error(`Not an agent ID: ${raw}`);
    if (residents.has(n)) return n;
    const ended = endedError(n, residentIndex(c).get(n));
    if (ended) throw ended;
    if (manager.has(n) || index(c).has(n)) throw new Error(`${agentId(n)} is a task; ${tool} is for residents`);
    throw new Error(`no resident ${agentId(n)}`);
  };
  const shownMessages = (r) => [
    ...r.messages.map((message2) => ({ message: message2 })),
    ...r.pending.map((message2) => ({ message: message2, undelivered: true })),
    ...inbox.flatMap((i) => "message" in i && i.message.agentId === agentId(r.start.id) ? [{ message: i.message, undelivered: true }] : [])
  ];
  const lastCost = (shown) => shown.findLast((s) => s.message.costUsd !== void 0)?.message.costUsd;
  const stateSince = (v, r) => {
    if (v.state !== "hibernated" || v.stateSince > loadedAt || !r) return v.stateSince;
    const last = Math.max(0, ...r.sends.map((s) => s.ts), ...shownMessages(r).map((s) => s.message.ts));
    return last > 0 ? last : v.stateSince;
  };
  const residentStateText = (n, r) => {
    const v = residents.views().find((view) => view.id === agentId(n));
    if (v) return `${v.state} ${shortDuration(now() - stateSince(v, r))}`;
    return r.end?.status ?? residents.state(n) ?? "hibernated";
  };
  const getResident = (n, msgN, r, opts) => {
    const shown = shownMessages(r);
    if (msgN !== void 0) {
      const one = shown.find((s2) => s2.message.n === msgN);
      return one ? formatMessageGet(one, opts) : `${residentMessageId(n, msgN)}: no such message`;
    }
    const s = r.start;
    return formatResidentGet(
      {
        id: agentId(n),
        ...s.label !== void 0 && { label: s.label },
        ...withRole(recordedRole(s)),
        state: residentStateText(n, r),
        ...s.model !== void 0 && { model: s.model },
        ...s.thinking !== void 0 && { thinking: s.thinking },
        ...lastCost(shown) !== void 0 && { costUsd: lastCost(shown) }
      },
      r.sends,
      shown,
      opts
    );
  };
  const searchDocs = (c, only) => {
    const docs = [];
    for (const [n, r] of index(c)) {
      const result = r.result ?? waiting(n);
      if (result && (!only || only.has(n))) {
        docs.push({ id: result.resultId, agent: result.agentId, header: resultHeader(result), lines: resultLines(result), ts: result.startedAt });
      }
    }
    for (const [n, r] of residentIndex(c)) {
      if (only && !only.has(n)) continue;
      for (const { message: m, undelivered } of shownMessages(r)) {
        docs.push({ id: m.messageId, agent: m.agentId, header: messageHeader(m) + (undelivered ? " (not delivered yet)" : ""), lines: messageLines(m), ts: m.ts });
      }
    }
    return docs.sort((a, b) => a.ts - b.ts);
  };
  const abortResident = async (n) => {
    if (await residents.abort(n)) return `Aborted ${agentId(n)}'s turn.`;
    throw new Error(`${agentId(n)} is not busy`);
  };
  const spawn2 = (c, spec, startedBy) => {
    ctx = c;
    const id = nextId++;
    const model = spec.model ?? (c.model ? modelName(c.model) : void 0);
    const thinking = spec.thinking ?? c.thinkingLevel;
    const start = {
      id,
      ...withRole(spec.role),
      kind: "task",
      task: spec.task,
      ...spec.project && { project: spec.project },
      ...spec.cwd && { cwd: spec.cwd },
      ...model && { model },
      ...thinking && { thinking },
      startedAt: now(),
      // A general child never spawns (it has no allowlist of its own), whatever this session's depth.
      depth: spec.role === void 0 ? 0 : depthForChild(spawnDepth()),
      ...spec.restartOf !== void 0 && { restartOf: spec.restartOf },
      ...startedBy === "user" && { startedBy },
      taskMessageId: messageId(now()),
      // The child's session ID, when it gets a session file (the leader has one).
      ...c.sessionManager.getSessionFile() && { childSessionId: newSessionId(now()) }
    };
    pi.appendEntry(ENTRY2.start, start);
    if (startedBy === "user") {
      const content = userStartContent({
        id: agentId(id),
        ...withRole(recordedRole(start)),
        task: start.task,
        ...start.restartOf !== void 0 && { restartOf: agentId(start.restartOf) }
      });
      pi.sendMessage({ customType: ENTRY2.userStart, content, display: true, details: { agentId: agentId(id), start } });
    }
    manager.spawn(start);
    return id;
  };
  const restart = (c, id, by) => {
    if (residents.has(id) || residentIndex(c).has(id)) throw new Error(by === "user" ? "residents cannot be restarted" : "residents cannot be restarted; send them a message");
    if (manager.has(id)) throw new Error(`${agentId(id)} is still running; kill it first`);
    const recorded = index(c).get(id);
    if (!recorded) throw new Error(`${agentId(id)}: no such subagent on this branch`);
    const s = recorded.start;
    const role = recordedRole(s);
    if (role !== void 0 && !registry2.roleNames().includes(role)) throw new Error(unknownRoleError(role, registry2.roleNames()));
    const next = spawn2(
      c,
      {
        ...withRole(role),
        task: s.task,
        ...s.project && { project: s.project },
        ...s.cwd && { cwd: s.cwd },
        ...s.model && { model: s.model },
        ...s.thinking && { thinking: s.thinking },
        restartOf: id
      },
      by
    );
    return `Restarted ${agentId(id)} as ${agentId(next)} (${roleLabel(role)}).`;
  };
  const kill = async (id, by, c) => {
    if (residents.has(id)) {
      await residents.kill(id, by);
      return `Killed resident ${agentId(id)}.`;
    }
    const ended = endedError(id, residentIndex(c).get(id));
    if (ended) throw ended;
    if (!manager.has(id)) {
      const r = index(c).get(id);
      if (r?.result) return `${agentId(id)} already finished (${statusLabel(r.result)}).`;
      throw new Error(`${agentId(id)} is not running`);
    }
    const result = await manager.kill(id, by);
    return result ? `${agentId(id)}: ${statusLabel(result)}.` : `${agentId(id)} stopped.`;
  };
  let closed;
  const close = (event) => closed ??= closeSession(event.reason);
  const closeSession = async (shutdownReason) => {
    closing = true;
    if (ticker) clearInterval(ticker);
    ticker = void 0;
    const reason = shutdownReason === "quit" ? "leader_exit" : shutdownReason;
    const [ended, cut] = await Promise.all([manager.shutdown(reason), residents.shutdown(reason)]);
    for (const item of inbox.splice(0)) {
      if ("result" in item) pi.appendEntry(ENTRY2.end, { result: item.result });
      else pi.appendEntry(RESIDENT_ENTRY.pending, { message: item.message });
    }
    for (const result of ended) pi.appendEntry(ENTRY2.end, { result });
    for (const id of cut) {
      const k = known2.get(id);
      if (!k) continue;
      const m = details(k.start, nextN(k.start), { kind: "interrupted", text: INTERRUPTED_LEADER_EXIT, reason });
      pi.appendEntry(RESIDENT_ENTRY.pending, { message: m });
    }
    if (middle) return;
    try {
      ctx?.ui.setWidget(UI_KEY, void 0);
      if (ctx) setStatus(ctx, void 0);
    } catch {
    }
  };
  const sessions = (c) => {
    const leaderFile = c.sessionManager.getSessionFile();
    return childSessionFiles(c.sessionManager.getEntries(), leaderFile && join3(dirname2(leaderFile), "subagents"), dirFs);
  };
  let unsubscribe;
  const startDepth = (reason, c) => {
    const scenario = scenarioOf(announcedScenario);
    announcedScenario = void 0;
    setSpawnable(spawnableRoles({ ...scenario && { scenario }, subagent: false }, registry2.roleNames()));
    const raw = pi.getFlag(DEPTH_FLAG);
    const flag = (reason === "startup" || reason === "new") && typeof raw === "string" ? raw : void 0;
    const lastEntry = lastDepthEntry(c.sessionManager.getBranch());
    try {
      depth = topLevelDepth({ flag, lastEntry, profilePreset: scenario?.depth });
    } catch (err) {
      const message2 = err.message;
      stderr(`[pi-agent] ${message2}`);
      abortSession(pi, c, message2);
      return false;
    }
    if (depth.source === "flag" && lastEntry?.depth !== depth.value) {
      pi.appendEntry(DEPTH_ENTRY, { depth: depth.value, by: "flag", ts: now() });
    }
    return true;
  };
  pi.on("session_start", (event, c) => {
    if (middle) registerMiddleTools();
    else if (!startDepth(event.reason, c)) return;
    ctx = c;
    closing = false;
    closed = void 0;
    unsubscribe?.();
    unsubscribe = pi.events.on(SUBAGENT_SESSIONS_CHANNEL, (data) => {
      const request = data;
      const c2 = ctx;
      request.reply(
        (async () => {
          if (request.close) await close(request.close);
          return c2 ? sessions(c2) : [];
        })()
      );
    });
    if (!middle) footerSessionStart(pi, c);
    nextId = maxAgentId(c.sessionManager.getEntries()) + 1;
    const pending = pendingResults(index(c), now(), manager.ids());
    for (const r of pending) pi.sendMessage(message(r));
    if (!middle && pending.length && c.hasUI) {
      c.ui.notify(`Subagent results from the last session end: ${pending.map((r) => `${r.agentId} ${statusLabel(r)}`).join(", ")}`, "info");
    }
    loadResidents(c);
    updateUI();
  });
  const loadResidents = (c) => {
    const idx = residentIndex(c);
    const reconciled = residentReconcile(idx, now());
    for (const m of reconciled) pi.sendMessage(residentMessage(m));
    const interrupted = [...new Set(reconciled.filter((m) => m.kind === "interrupted").map((m) => m.agentId))];
    if (interrupted.length && c.hasUI) c.ui.notify(`Residents interrupted at the last exit: ${interrupted.join(", ")}`, "info");
    known2.clear();
    for (const [id, r] of idx) known2.set(id, { start: r.start, n: nextMessageN(r), seq: nextSendSeq(r) });
    for (const m of reconciled) {
      const k = known2.get(parseAgentId(m.agentId));
      if (k) k.n = Math.max(k.n, m.n + 1);
    }
    loadedAt = now();
    const branch = c.sessionManager.getBranch();
    residents.load([...idx.values()].filter(isAlive).map((r) => ({ start: r.start, reportedUsage: reportedUsage(branch, r.start.id) })));
  };
  top?.on("session_before_switch", async (event, c) => {
    const working = [...residents.views().filter((v) => WORKING.has(v.state)), ...manager.views()].map((v) => v.id).sort((a, b) => parseAgentId(a) - parseAgentId(b));
    if (working.length === 0 || !c.hasUI) return;
    const action = event.reason === "new" ? "start a new session" : "switch sessions";
    const ok = await c.ui.confirm("Subagents working", `${working.length} agent(s) working (${working.join(", ")}). Interrupt them and ${action}?`);
    if (!ok) return { cancel: true };
  });
  pi.on("session_shutdown", async (event) => {
    await close(event);
    unsubscribe?.();
    unsubscribe = void 0;
  });
  pi.on("agent_settled", () => flush());
  top?.registerMessageRenderer(ENTRY2.userStart, userStartRenderer);
  top?.registerMessageRenderer(
    ENTRY2.result,
    resultRenderer((resultId) => {
      const n = parseAgentId(resultId);
      if (n === void 0 || !ctx || ctx.mode !== "tui") return;
      void openPanel(ctx, [n], `/agent ${resultId}`, 0);
    })
  );
  top?.registerMessageRenderer(
    RESIDENT_ENTRY.message,
    messageRenderer((ref) => {
      if (!ctx || ctx.mode !== "tui") return;
      void openRefs(ctx, [ref], `/agent ${ref}`);
    })
  );
  const checkCanSpawn = () => {
    if (spawnDepth() === 0) throw new Error(middle ? DEPTH_ZERO_SUBAGENT_ERROR : DEPTH_ZERO_TOP_ERROR);
    if (middle && manager.running() >= MAX_RUNNING_TASKS_SUBAGENT) {
      throw new Error(`running-task cap reached (${MAX_RUNNING_TASKS_SUBAGENT}): wait for a result or kill a task`);
    }
  };
  let spawnable = middle ? [] : spawnableRoles({ subagent: false }, registry2.roleNames());
  let spawnRegistered = false;
  const setSpawnable = (list) => {
    if (list.length === spawnable.length && list.every((r, i) => r === spawnable[i])) return;
    spawnable = list;
    if (spawnRegistered) registerSpawnTool();
  };
  const depthGuideline = `Every subagent you spawn gets your subagent depth \u2212 1 (your current depth is in <${DEPTH_SECTION}>); a subagent at depth 0 cannot spawn subagents of its own.`;
  const registerSpawnTool = () => {
    spawnRegistered = true;
    const allowed = [...spawnable];
    const spawnFields = {
      ...allowed.length > 0 && {
        role: Type7.Optional(
          Type7.Unsafe({ type: "string", enum: allowed, description: "Role the subagent runs (see the list in the description); leave out for a general pi agent" })
        )
      },
      task: Type7.String({ description: middle ? "The complete task: goal, context, constraints, what to report" : "The complete task: goal, context, constraints, what to report (a resident's first message)" }),
      project: Type7.Optional(Type7.String({ description: "Project (--project) for the subagent: a folder, or <repo-url>@<tag>[:<path>] for a repository pinned to a tag" })),
      cwd: Type7.Optional(
        Type7.String({
          description: "Folder the subagent runs in (absolute, ~, or relative to your entered worktree, else your working directory), e.g. a worktree from worktree_add; default: your entered worktree, else your working directory"
        })
      ),
      model: Type7.Optional(
        Type7.String({ description: "Exact provider/id of the model to run on, e.g. anthropic/claude-sonnet-4-5; default: your own model" })
      ),
      thinking: Type7.Optional(
        Type7.Unsafe({
          type: "string",
          enum: [...THINKING_LEVELS],
          description: "Thinking level (default: your own); clamped to what the model supports"
        })
      )
    };
    const roleLines = allowed.map((name) => {
      const role = roleOf(name);
      return `- ${name}${role ? `: ${role.description}` : ""}`;
    });
    const spawnText = "Start a subagent: a separate pi agent that runs one task in the background, with a role's prompt, tools and result format, or without `role` as a general pi agent (pi's own prompt, tools and docs). Returns its ID (a3) at once; its result arrives later as a `[subagent a3]` message that starts a new turn. " + (allowed.length ? `Roles you may spawn:
${roleLines.join("\n")}
Leave \`role\` out to start a general pi agent. ` : "You may spawn no role: leave `role` out to start a general pi agent. ") + "Runs on your model and thinking level unless `model` (exact provider/id) or `thinking` is given.";
    pi.registerTool({
      name: TOOL.spawn,
      label: "Subagent: spawn",
      description: middle ? `${spawnText} You run at most ${MAX_RUNNING_TASKS_SUBAGENT} at once, and end with ${SEND_TO_LEADER} only once all have ended.` : `${spawnText} \`kind: "resident"\` starts a long-lived subagent instead: \`task\` is its first message, it stays alive for more messages (subagent_send) and its replies arrive as \`[subagent a3.N]\` messages.`,
      promptGuidelines: middle ? [
        `Use \`${TOOL.spawn}\` to delegate self-contained parts of your task that can run in parallel. Give each everything it needs: the subagent cannot ask you questions.`,
        `Subagent results arrive by themselves as \`[subagent aN]\` messages and start your next turn; do not poll: end your turn to wait. Call \`${SEND_TO_LEADER}\` only after all your subagents ended (or kill them with \`${TOOL.kill}\`).`,
        depthGuideline
      ] : [
        `Use \`${TOOL.spawn}\` to delegate self-contained tasks that can run in parallel with your own work. Give the task everything it needs: the subagent cannot ask you questions.`,
        `Subagent results arrive by themselves as \`[subagent aN]\` messages; do not poll or wait for them. Look results up again with \`${TOOL.get}\` / \`${TOOL.grep}\`.`,
        `Spawn a resident (\`kind: "resident"\`) for an ongoing role that needs its context across several tasks (e.g. a reviewer you will ask again); use a task (the default) for one-off work.`,
        `A resident's messages arrive as \`[subagent aN.M]\`; answer a \`question\` with \`${TOOL.send}\`. Kill residents you no longer need with \`${TOOL.kill}\`; \`${TOOL.list}\` lists them.`,
        depthGuideline
      ],
      // A middle agent spawns tasks only: no kind, no label.
      parameters: middle ? Type7.Object(spawnFields) : Type7.Object({
        kind: Type7.Optional(
          Type7.Unsafe({
            type: "string",
            enum: ["task", "resident"],
            description: "task (default): one task, one result. resident: stays alive for more messages"
          })
        ),
        label: Type7.Optional(Type7.String({ description: `Residents only: a short name to tell it apart (at most ${LABEL_MAX} characters)` })),
        ...spawnFields
      }),
      // Before pi's schema check, so the model gets these errors rather than a generic enum or extra-field one.
      prepareArguments: (args) => checkSpawnArgs(args, allowed),
      async execute(_id, params, _signal, _update, c) {
        checkSpawnArgs(params, allowed);
        checkCanSpawn();
        const resident = params.kind === "resident";
        if (params.kind !== void 0 && params.kind !== "task" && !resident) throw new Error(`Unknown kind "${params.kind}". Kinds: task, resident`);
        if (middle && resident) throw new Error("only tasks can be spawned below the top level");
        if (!resident && params.label !== void 0) throw new Error("label is only for residents");
        if (resident && !c.sessionManager.getSessionFile()) throw new Error("residents need a leader session file");
        const label = resident ? checkLabel(params.label) : void 0;
        if (params.thinking !== void 0 && !THINKING_LEVELS.includes(params.thinking)) {
          throw new Error(`Unknown thinking level "${params.thinking}". Levels: ${THINKING_LEVELS.join(", ")}`);
        }
        if (params.model !== void 0) checkModel(params.model, [...c.model ? [c.model] : [], ...c.modelRegistry.getAvailable()]);
        if (params.cwd !== void 0) params = { ...params, cwd: resolveChildCwd(params.cwd, defaultChildCwd(c)) };
        const { kind: _kind, label: _label, role, ...rest } = params;
        const spec = { ...rest, ...withRole(role) };
        if (resident) {
          if (residents.count() >= MAX_RESIDENTS) throw new Error(`resident cap reached (${MAX_RESIDENTS}): kill a resident first`);
          const id2 = spawnResident(c, { ...spec, ...label !== void 0 && { label } });
          return text(residentStartedText(agentId(id2), label, role));
        }
        const id = spawn2(c, spec, "model");
        return text(
          `Started subagent ${agentId(id)} (${roleLabel(role)}${params.model ? `, ${params.model}` : ""}${params.thinking ? `, thinking ${params.thinking}` : ""}). Its result arrives later as a [subagent ${agentId(id)}] message and starts a new turn; do not wait or poll: continue with other work or end your turn.`
        );
      }
    });
  };
  let middleTools = false;
  const registerMiddleTools = () => {
    if (!middle || middleTools || !middle.canSpawn()) return;
    middleTools = true;
    const role = middle.role();
    spawnable = spawnableRoles({ ...role && { role }, subagent: true });
    registerTools();
  };
  function registerTools() {
    registerSpawnTool();
    pi.registerTool({
      name: TOOL.kill,
      label: "Subagent: kill",
      description: middle ? "Kill a running subagent and everything it started. It ends with a `killed` result." : "Kill a running subagent. It ends with a `killed` result. A resident ends for good (hibernated ones too).",
      parameters: Type7.Object({ id: ID }),
      async execute(_id, params, _signal, _update, c) {
        const n = parseAgentId(params.id);
        if (n === void 0) throw new Error(`Not an agent ID: ${params.id}`);
        return text(await kill(n, "leader", c));
      }
    });
    top?.registerTool({
      name: TOOL.restart,
      label: "Subagent: restart",
      description: "Start a finished subagent's task again in a fresh subagent (same role, task, project and cwd; new ID). Tasks only.",
      parameters: Type7.Object({ id: ID }),
      async execute(_id, params, _signal, _update, c) {
        checkCanSpawn();
        const n = parseAgentId(params.id);
        if (n === void 0) throw new Error(`Not an agent ID: ${params.id}`);
        return text(restart(c, n, "model"));
      }
    });
    pi.registerTool({
      name: TOOL.get,
      label: "Subagent: get",
      description: "Show subagent results by ID: task, summary and structured detail, with numbered lines. A running subagent shows its state. " + (middle ? "" : "A resident (a4) shows its conversation; a resident message (a4.3) shows that message with its full detail. ") + "Use `lines` for a range and `maxChars` to see more.",
      parameters: Type7.Object({
        ids: Type7.Array(Type7.String({ description: "Agent ID (a3) or resident message ID (a4.3)" }), { minItems: 1, maxItems: MAX_IDS, description: `IDs (at most ${MAX_IDS})` }),
        lines: Type7.Optional(
          Type7.Array(Type7.Integer(), { minItems: 2, maxItems: 2, description: "Line range, 1-based and inclusive; negative counts from the end" })
        ),
        maxChars: Type7.Optional(Type7.Integer({ minimum: 100, description: `Characters per result (default ${DEFAULT_MAX_CHARS})` }))
      }),
      annotations: { readOnlyHint: true },
      async execute(_id, params, _signal, _update, c) {
        const idx = index(c);
        const ridx = residentIndex(c);
        const out = params.ids.map((raw) => {
          const ref = parseMessageRef(raw);
          if (ref === void 0) return `${raw}: not an agent or message ID`;
          const n = ref.id;
          const resident = ridx.get(n);
          if (resident) return getResident(n, ref.n, resident, params);
          if (ref.n !== void 0) return `${raw}: ${agentId(n)} is not a resident`;
          const live = manager.view(n);
          if (live) return `${liveHeader(live, now())} (no result yet)`;
          const r = idx.get(n);
          if (!r) return `${agentId(n)}: no such subagent on this branch`;
          const result = resultOf(n, r);
          if (!result) return `${agentId(n)} (${roleLabel(recordedRole(r.start))}): no result recorded`;
          const text2 = formatGet(result, params);
          return r.result || r.end ? text2 : `${text2}
(not delivered yet: it also arrives as a [subagent ${agentId(n)}] message when you are idle)`;
        });
        return text(out.join("\n\n"));
      }
    });
    pi.registerTool({
      name: TOOL.grep,
      label: "Subagent: grep",
      description: (middle ? "Find subagent results by regex over their task, summary and detail, newest first, with line numbers for subagent_get. " : "Find subagent results by regex over their task, summary and detail, and resident messages by their text and detail, newest first, with line numbers for subagent_get. ") + 'Case-insensitive unless the pattern has an uppercase letter. `pattern: "."` lists the results.',
      parameters: Type7.Object({
        pattern: Type7.String({ description: "JavaScript regex, matched line by line" }),
        ids: Type7.Optional(Type7.Array(ID, { minItems: 1, maxItems: MAX_IDS, description: "Search only these agents" })),
        context: Type7.Optional(Type7.Integer({ minimum: 0, maximum: 20, description: "Lines of context around each match (default 0)" }))
      }),
      annotations: { readOnlyHint: true },
      async execute(_id, params, _signal, _update, c) {
        let re;
        try {
          re = compilePattern(params.pattern);
        } catch (err) {
          throw new Error(`Invalid pattern: ${err.message}`);
        }
        const only = params.ids && new Set(params.ids.map((raw) => parseMessageRef(raw)?.id).filter((n) => n !== void 0));
        return text(formatGrep(grepDocs(searchDocs(c, only), re, params.context ?? 0)));
      }
    });
    top?.registerTool({
      name: TOOL.send,
      label: "Subagent: send",
      description: "Send a message to a resident subagent. Idle or hibernated: it starts its next turn (a hibernated one is woken first). Busy: `deliver` steer (default; reaches it before its next model call) or followUp (after its current turn). Its answer arrives later as a [subagent aN.M] message; do not poll.",
      parameters: Type7.Object({
        id: Type7.String({ description: "Resident ID, e.g. a4" }),
        message: Type7.String({ description: "The message" }),
        deliver: Type7.Optional(
          Type7.Unsafe({ type: "string", enum: ["steer", "followUp"], description: "When the resident is busy: steer (default) or followUp" })
        )
      }),
      async execute(_id, params, _signal, _update, c) {
        ctx = c;
        const n = residentId(params.id, c, TOOL.send);
        const deliver = params.deliver ?? "steer";
        if (deliver !== "steer" && deliver !== "followUp") throw new Error(`Unknown deliver "${String(deliver)}": steer or followUp`);
        const outcome = await residents.send(n, params.message, deliver);
        const k = known2.get(n);
        const seq2 = k ? k.seq++ : 1;
        const send = { id: n, seq: seq2, text: params.message, deliver: outcome.deliver, woke: outcome.woke, ts: now() };
        pi.appendEntry(RESIDENT_ENTRY.send, send);
        return text(sentText(agentId(n), outcome));
      }
    });
    top?.registerTool({
      name: TOOL.abort,
      label: "Subagent: abort",
      description: "Stop a resident subagent's current turn; the resident stays (kill it with subagent_kill to end it).",
      parameters: Type7.Object({ id: Type7.String({ description: "Resident ID, e.g. a4" }) }),
      async execute(_id, params, _signal, _update, c) {
        const n = residentId(params.id, c, TOOL.abort);
        return text(await residents.abort(n) ? `Aborted ${agentId(n)}'s turn.` : `${agentId(n)} is not busy.`);
      }
    });
    pi.registerTool({
      name: TOOL.list,
      label: "Subagent: list",
      description: middle ? "List your running subagents: ID, role, state." : "List the alive resident subagents and the running tasks: ID, label, role, state, messages, cost.",
      parameters: Type7.Object({}),
      annotations: { readOnlyHint: true },
      async execute(_id, _params, _signal, _update, c) {
        const ridx = residentIndex(c);
        const rows = [];
        for (const v of residents.views()) {
          const n = parseAgentId(v.id);
          const r = ridx.get(n);
          const shown = r ? shownMessages(r) : [];
          const cost = lastCost(shown);
          rows.push([n, {
            kind: "resident",
            id: v.id,
            ...v.label !== void 0 && { label: v.label },
            role: v.role,
            state: v.state,
            since: stateSince(v, r),
            messages: shown.length,
            ...cost !== void 0 && { costUsd: cost },
            ...v.report && { report: v.report }
          }]);
        }
        for (const v of manager.views()) {
          rows.push([parseAgentId(v.id), { kind: "task", id: v.id, role: v.role, state: v.state, since: v.startedAt, ...v.report && { report: v.report } }]);
        }
        rows.sort(([a], [b]) => a - b);
        const listed = listText(rows.map(([, item]) => item), residents.count(), MAX_RESIDENTS, now());
        return text(middle ? tasksOnlyList(listed) : listed);
      }
    });
  }
  if (!middle) registerTools();
  top?.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections[DEPTH_SECTION] = depthSection(depth.value, "top");
  });
  top?.registerCommand("depth", {
    description: "Subagent depth: /depth (show) \xB7 /depth N (children spawned from now on get N\u22121; 0 turns spawning off)",
    handler: async (args, c) => {
      const arg = args.trim();
      if (!arg) return c.ui.notify(depthText(depth), "info");
      const n = parseDepth(arg);
      if (n === void 0) return c.ui.notify("/depth: expected an integer \u2265 0", "error");
      pi.appendEntry(DEPTH_ENTRY, { depth: n, by: "command", ts: now() });
      depth = { value: n, source: "session" };
      c.ui.notify(depthSetText(n), "info");
    }
  });
  const residentAgentPage = (c, id, r) => {
    const live = residents.views().find((v) => v.id === agentId(id));
    const p = residentPage({ ...r, messages: shownMessages(r).map((s) => s.message) }, live, now());
    return { title: p.lines[0], lines: p.lines, headings: p.headings, messages: p.messages, live: !!live && RUNNING.has(live.state), actions: residentActions(c, id, live) };
  };
  const residentActions = (c, id, live) => {
    if (!live) return [];
    const a = agentId(id);
    const actions = [{ key: "x", label: "kill", confirm: `kill ${a}?`, running: `killing ${a}\u2026`, run: () => kill(id, "user", c) }];
    if (live.state === "busy") actions.push({ key: "a", label: "abort", running: `aborting ${a}\u2026`, run: () => abortResident(id) });
    return actions;
  };
  const page = (c, id) => {
    const resident = residentIndex(c).get(id);
    if (resident) return residentAgentPage(c, id, resident);
    const live = manager.view(id);
    if (live) return { title: liveHeader(live, now()), ...livePage(live, now()), live: true };
    const r = index(c).get(id);
    const result = resultOf(id, r);
    if (result) {
      const title = r?.result || r?.end ? resultHeader(result) : `${resultHeader(result)} \xB7 not delivered yet`;
      return { title, ...resultPage(result), live: false };
    }
    if (r) return { title: `${agentId(id)} \xB7 ${roleLabel(recordedRole(r.start))}`, ...noResultPage(r.start.task), live: false };
    return { title: agentId(id), lines: ["no such subagent on this branch"], live: false };
  };
  const panelTitle = (title) => `${title} \xB7 ${agentDepthText(depth)}`;
  const pagesText = (c, ids) => [agentDepthText(depth), ...ids.map((id) => {
    const p = page(c, id);
    return [p.title, ...p.lines].join("\n");
  })].join("\n\n");
  const openPanel = (c, ids, title, start, line) => c.ui.custom(
    (tui, theme, _keybindings, done) => new AgentViewer(tui, theme, panelTitle(title), ids, (id) => page(c, id), (id) => kill(id, "user", c), () => done(), {
      start,
      ...line !== void 0 && { line }
    }),
    { overlay: true, overlayOptions: VIEWER_OVERLAY }
  );
  const messageLine = (c, ref) => {
    const name = residentMessageId(ref.id, ref.n);
    const r = residentIndex(c).get(ref.id);
    if (!r) throw new Error(`${name}: ${agentId(ref.id)} is not a resident`);
    const line = residentAgentPage(c, ref.id, r).messages[name];
    if (line === void 0) throw new Error(`${name}: no such message`);
    return line;
  };
  const openRefs = async (c, tokens, title) => {
    const refs = tokens.map((t) => [t, parseMessageRef(t)]);
    const bad = refs.find(([, r]) => r === void 0);
    if (bad) return c.ui.notify(`Not an agent or message ID: ${bad[0]}. ${AGENT_USAGE}`, "error");
    const ids = [...new Set(refs.map(([, r]) => r.id))];
    const first = refs[0][1];
    let line;
    if (first.n !== void 0) {
      try {
        line = messageLine(c, { id: first.id, n: first.n });
      } catch (err) {
        return c.ui.notify(err.message, "error");
      }
    }
    if (c.mode !== "tui") {
      c.ui.notify(pagesText(c, ids), "info");
      return;
    }
    await openPanel(c, ids, title, 0, line);
  };
  const allIds = (c) => [.../* @__PURE__ */ new Set([...index(c).keys(), ...manager.ids(), ...residentIndex(c).keys()])].sort((a, b) => a - b);
  top?.registerCommand("agent", {
    description: "Subagents: /agent (browse all) \xB7 /agent a3 \xB7 /agent a4.3 \xB7 /agent grep <regex> \xB7 /agent kill a3 \xB7 /agent abort a4 \xB7 /agent restart a3",
    handler: async (args, c) => {
      ctx = c;
      const [verb = "", ...rest] = args.trim().split(/\s+/).filter(Boolean);
      const arg = rest.join(" ");
      const notifyError = (err) => c.ui.notify(err.message, "error");
      if (verb === "kill" || verb === "restart" || verb === "abort") {
        const n = parseAgentId(arg);
        if (n === void 0) return notifyError(new Error(`Usage: /agent ${verb} <id>, e.g. /agent ${verb} ${verb === "abort" ? "a4" : "a3"}`));
        try {
          if (verb === "abort") c.ui.notify(await abortResident(residentId(arg, c, "/agent abort")), "info");
          else c.ui.notify(verb === "kill" ? await kill(n, "user", c) : restart(c, n, "user"), "info");
        } catch (err) {
          notifyError(err);
        }
        return;
      }
      let ids;
      let title;
      let start;
      if (verb === "grep") {
        if (!arg) return notifyError(new Error("Usage: /agent grep <regex>"));
        let re;
        try {
          re = compilePattern(arg);
        } catch (err) {
          return notifyError(new Error(`Invalid pattern: ${err.message}`));
        }
        const hits = grepDocs(searchDocs(c), re).hits.map((h) => parseMessageRef(h.resultId).id);
        ids = [...new Set(hits)].reverse();
        title = `/agent grep ${arg}`;
        start = ids.length - 1;
      } else if (verb === "") {
        ids = allIds(c);
        title = "/agent";
        start = ids.length - 1;
      } else {
        const tokens = args.split(/[\s,]+/).filter(Boolean);
        return openRefs(c, tokens, `/agent ${args.trim()}`);
      }
      if (ids.length === 0) {
        c.ui.notify(verb === "grep" ? "No subagent result matches." : "No subagents on this branch yet.", "info");
        return;
      }
      if (c.mode !== "tui") {
        const shown = verb === "" ? ids.slice(-1) : ids;
        c.ui.notify(pagesText(c, shown), "info");
        return;
      }
      await openPanel(c, ids, title, start);
    }
  });
  return { unfinished: () => manager.unfinished().map(agentId) };
}
export {
  DEPTH_ZERO_SUBAGENT_ERROR,
  DEPTH_ZERO_TOP_ERROR,
  SCENARIO_PARAM_ERROR,
  addUsage,
  checkLabel,
  checkModel,
  checkSpawnArgs,
  childArgs,
  childCommand,
  subagent as default,
  middleGraceMs,
  notSpawnableError,
  reportedUsage,
  residentChildArgs,
  residentChildEnv,
  resolveChildCwd,
  spawnableRoles,
  taskChildEnv,
  tasksOnlyList,
  unknownRoleError
};
//# sourceMappingURL=subagent.js.map
