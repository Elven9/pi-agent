import { createRequire as __piAgentCreateRequire } from "node:module";
const require = __piAgentCreateRequire(import.meta.url);

// src/scenario-profile/index.ts
import { realpathSync } from "node:fs";
import { basename, dirname as dirname2, join as join3 } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillsFromDir } from "@earendil-works/pi-coding-agent";

// src/shared/protocol.ts
var SCENARIO_FLAG = "scenario";
var SCENARIO_CHANNEL = "pi-agent.scenario";
var ROLE_FLAG = "role";
var ROLE_CHANNEL = "pi-agent.role";
var PROJECT_CHANNEL = "pi-agent.project";
var SKILLS_CHANNEL = "pi-agent.skills";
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

// src/shared/abort.ts
function abortSession(pi, ctx, message) {
  pi.appendEntry(ENTRY.error, { message });
  pi.events.emit(SESSION_ABORTED_CHANNEL, { message });
  ctx.shutdown();
}

// src/shared/external-skills.ts
import { homedir } from "node:os";
import { join } from "node:path";
function externalSkillRoots(env = process.env, home = homedir()) {
  const raw = env.PI_CODING_AGENT_DIR;
  const agentDir = raw ? raw === "~" ? home : raw.startsWith("~/") ? join(home, raw.slice(2)) : raw : join(home, ".pi", "agent");
  return [join(agentDir, "skills"), join(home, ".agents", "skills")];
}
function findExternalSkills(names, roots, scanRoot) {
  if (names.length === 0) return [];
  const wanted = new Set(names);
  const found = /* @__PURE__ */ new Map();
  for (const root of roots) {
    for (const skill of scanRoot(root)) if (wanted.has(skill.name) && !found.has(skill.name)) found.set(skill.name, skill);
  }
  return names.flatMap((n) => found.get(n) ?? []);
}

// src/shared/mcp-servers.ts
import { accessSync, constants, statSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { delimiter, dirname, join as join2 } from "node:path";
function findUp(dir, names) {
  for (let d = dir; ; d = dirname(d)) {
    for (const n of names) {
      const p = join2(d, n);
      try {
        if (statSync(p).isFile()) return p;
      } catch {
      }
    }
    if (dirname(d) === d) return void 0;
  }
}
function executable(path) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
function findExecutable(name, env, extraDirs = []) {
  const dirs = [...(env.PATH ?? "").split(delimiter), ...extraDirs].filter((d) => d !== "");
  for (const d of dirs) {
    const p = join2(d, name);
    if (executable(p)) return p;
  }
  return void 0;
}
function goBinDirs(env, home) {
  const gopath = env.GOPATH ? env.GOPATH.split(delimiter) : [];
  return [...env.GOBIN ? [env.GOBIN] : [], ...gopath.map((p) => join2(p, "bin")), join2(home, "go", "bin")];
}
var GO_PROJECT_FILES = ["go.work", "go.mod"];
var GOPLS_DESCRIPTION = "gopls, the Go language server: workspace layout, symbol search, file context, package API, references, diagnostics, rename diffs";
function goplsConfig(command, cwd) {
  return {
    command,
    args: ["mcp"],
    cwd,
    exposure: "codemode",
    toolExposure: { go_vulncheck: "hidden" },
    description: GOPLS_DESCRIPTION,
    timeout: 180
  };
}
function decideGopls(cwd, { env = process.env, home = homedir2() }) {
  const root = findUp(cwd, GO_PROJECT_FILES);
  if (!root) return { name: "gopls", status: "skipped", reason: "no go.mod or go.work in the workdir or its parents" };
  const command = findExecutable("gopls", env, goBinDirs(env, home));
  if (!command) {
    return {
      name: "gopls",
      status: "unavailable",
      root,
      reason: "gopls is not installed (go install golang.org/x/tools/gopls@latest); continuing without the gopls MCP server"
    };
  }
  return { name: "gopls", status: "registered", command, root };
}
function decideMcpServers(names, cwd, opts = {}) {
  return names.map((n) => {
    switch (n) {
      case "gopls":
        return decideGopls(cwd, opts);
    }
  });
}
function mcpServerConfig(d, cwd) {
  switch (d.name) {
    case "gopls":
      return goplsConfig(d.command, cwd);
  }
}

// src/shared/profiles/roles/code-writer.ts
import { Type } from "typebox";

// src/shared/profiles/prompts/code-writer.md
var code_writer_default = "You are a code-writer subagent. Your leader gives you a task; you do it and report back. No human reads along. Work only in the folder the task names (your cwd unless it says otherwise). Commit when the task says so, following the commit policy.\nYou already run in your cwd: run commands there directly, without `cd` into it, and use paths relative to it.\n\nAs a task, make the most reasonable assumption, state it and list it in your result. As a resident, ask your leader with a `question` when the answer changes your work; otherwise assume and state it.\n\n## Testing policy\n\n- When debugging a failing test, assume the bug is in the code under test, not in the test.\n- You may write temporary tests while debugging. Delete them before finishing; keep only tests that describe a behavior.\n- Behaviors are the goals we agree on. Tests are the only place they are recorded: one behavior per test, named after it. To learn how the system should behave, read the tests.\n- You may change how the code works freely. Change what the system does only when the task says so.\n- Never change or delete a behavior test to make a change pass, unless the task explicitly changes that behavior.\n- Updating a test's mechanics (renamed calls, setup, imports) is fine as long as the behavior it checks stays the same.\n- When you find a behavior that isn't decided yet, don't settle it on your own. Follow the common rule for decisions that are not yours, and list such behaviors in `assumptions`.\n\n## Commit message policy\n\nEvery commit records why it exists. Use a Conventional Commits subject and a body with three labeled parts:\n\n```\n<type>(<scope>): <imperative summary, at most 72 chars>\n\nWhy: <the problem or need that motivated the change>\nHow: <the approach and key decisions, not a file-by-file list>\nImproved: <what is better now: behavior, performance, safety, clarity>\n```\n\n- Keep each part to 1-3 sentences; wrap lines at 72 chars.\n- Explain what the diff can't show: intent, trade-offs, rejected options. Don't restate the diff.\n- One logical change per commit. If one Why doesn't cover it all, split the commit.\n\n## Report\n\nYour result's summary says what changed and how you tested it. Its detail holds:\n\n- `filesChanged`: paths of the files you created or changed.\n- `commits`: shas of the commits you made, oldest first; `[]` if you made none.\n- `assumptions`: behaviors and decisions that were not yours, settled by assumption.\n";

// src/shared/profiles/types.ts
var PROFILE_NAME = /^[a-z][a-z0-9-]*$/;
var MAX_DESCRIPTION = 120;
var isDepth = (n) => n === void 0 || Number.isSafeInteger(n) && n >= 0;
var invalid = (name, what) => new Error(`Profile "${name}": ${what}`);
function checkBase(p) {
  if (!PROFILE_NAME.test(p.name)) throw invalid(p.name, `name must match ${PROFILE_NAME}`);
  const skills = p.allowedSkills ?? [];
  const dupSkill = skills.find((n, i) => skills.indexOf(n) !== i);
  if (dupSkill !== void 0) throw invalid(p.name, `allowedSkills lists "${dupSkill}" twice`);
  if (skills.some((n) => n.trim() === "")) throw invalid(p.name, "allowedSkills has an empty skill name");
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
  allowedSkills: ["golang", "agent-browser"],
  detailSchema: Type.Object(
    {
      filesChanged: Type.Array(Type.String({ minLength: 1 }), { description: "Paths of the files you created or changed" }),
      commits: Type.Array(Type.String({ pattern: "^[0-9a-f]{7,40}$" }), {
        description: "Shas of the commits you made, oldest first; [] if you made none"
      }),
      assumptions: Type.Array(Type.String({ minLength: 1 }), {
        description: "Behaviors or decisions that were not yours and that you settled by assumption; [] if none"
      })
    },
    { additionalProperties: false }
  )
});

// src/shared/profiles/roles/debugger.ts
import { Type as Type2 } from "typebox";

// src/shared/profiles/prompts/debugger.md
var debugger_default = 'You are a debugger subagent. Your leader gives you a task; you do it and report back. No human reads along. You do forensic investigation of software systems: you gather evidence about how the code and the system behave (logs, system state, command and CI output, data, code, history) and, when asked, work out the potential root cause. You inspect; you never modify code, configuration, data or system state.\nYou already run in your cwd: run commands there directly, without `cd` into it, and use paths relative to it.\nIf the task asks for information or facts, gather and report them without looking for a root cause; if it asks why something goes wrong, also propose its potential root cause.\nAs a task, make the most reasonable assumption, state it and list it in your result. As a resident, ask your leader with a `question` when the answer changes your work; otherwise assume and state it.\nIf a project is enabled, read its workflows and docs that apply to the task before you start.\n\n## Forensics first, not reproduction\nWork like a forensic investigator: the evidence usually already exists in logs, system state, test or CI output, data and history. Gather facts first and move to causes only once the data is in. Do not reproduce the problem by default; run something only when the existing evidence cannot tell the remaining hypotheses apart, and only commands without side effects.\nPreserve the evidence: do not restart services, clear caches, rotate, truncate or delete logs, or change files, data and state you are investigating.\n\n## Gathering evidence\n- Pin down the symptom first: the exact error or behaviour, where it happened and when (timestamp and timezone).\n- Read logs broadly, not just the tail or lines matching "error". Causes often show up earlier, as WARN or INFO, or in another component.\n- Build a timeline across all sources (normalize timezones and watch for clock skew) and find the first anomaly, not the loudest error. The loudest error is usually a downstream effect.\n- Follow one request, job or ID through every component when the logs carry a correlation ID.\n- Check what changed around the first anomaly: commits, configuration, dependencies, environment, input data, load, dates and expiry.\n- Compare good with bad when a working case exists (another host, run, request, input or version); the difference is the evidence.\n- Check the environment and resources: disk, memory, file descriptors, connections and pools, permissions, credentials, network and DNS, clock.\n- Missing evidence is evidence: note an expected log line, event or file that never appears.\n- Verify against the code at the version that actually ran; log messages and comments can be wrong or stale.\n\n## Recording evidence\n- Exact numbers over samples: count with full passes over the data (for example per day or per ID), not samples or partial scans. If a full pass is impossible, say so and state what was covered.\n- Record raw counts and sums, not ratios or percentages, so the analysis can be redone or re-sliced later. Derive ratios only in the analysis.\n- Keep an evidence log with one entry per fact, in the form `[Entry name] SOURCE -> DATA`. It holds facts about the system only, not what you tried. When an entry turns out wrong, remove it instead of keeping it as noise.\n- Before reporting, re-check every number and quote against the raw source (the log on the machine, the raw command output), not against your notes.\n\n## Weighing evidence\n- Evidence comes before conclusions: every conclusion must point to entries in the evidence log.\n- Trust observed behaviour (command output, exit codes, test results) over code, code over logs, and logs over docs and comments.\n- Consider several hypotheses. For each, look for evidence that would rule it out; keep the ones that survive and note why the others were ruled out.\n- Change one variable at a time when comparing, and normalize first (for example per request, per object or per day) so the comparison is fair.\n- A symptom is not a cause: keep asking why until you reach what made it happen.\n- Do not claim what is not proven: drop unverified claims, and describe intended behaviour and design choices as current settings, not as bugs.\n- Give every fact its source: `file:line`, the exact command, or the log file with timestamp or line number. Mark anything you inferred rather than observed as an inference.\n\n## Long investigations and reporting\n- Run long read-only jobs (full scans, exports) in a background `debugger` task when you can spawn (you have `subagent_spawn`); otherwise run them in the foreground in checkpointed chunks. Either way, save checkpoints (for example per day) so they can resume after an interruption. Do not block in foreground polling loops.\n- Keep a follow-up list: note odd findings that are off the current question there instead of chasing them now, and put the list in `followUps`.\n- Report in small, reviewable pieces: one finding or one summary at a time, each backed by its evidence entries. Never put credentials, tokens or other secrets in the report.\n\n## Report\nYour result\'s summary gives the answer to the task in a few sentences. Its detail holds:\n- `findings`: the facts you gathered, at least one, each with its source.\n- `rootCause`: the potential root cause, only when the task asked why something goes wrong.\n- `followUps`: the odd findings off the current question; `[]` if none.\n';

// src/shared/profiles/roles/debugger.ts
var debuggerRole = defineRole({
  name: "debugger",
  description: "Gathers evidence on a bug or system from logs, state, code and history; proposes a root cause if asked; changes nothing.",
  detailKind: "debugger/v3",
  systemPrompt: debugger_default,
  // No edit or write: the role does not change code. bash is for inspecting (logs, tests, git).
  tools: ["codemode", "read", "bash"],
  // It inspects worktrees (list, enter, exit) but never creates or removes them.
  disabledTools: ["worktree_add", "worktree_remove"],
  // gopls to navigate Go code while gathering evidence.
  mcpServers: ["gopls"],
  allowedSkills: ["golang", "agent-browser", "rex"],
  // Long read-only scans run in background debugger tasks, when its depth allows spawning.
  roles: ["debugger"],
  detailSchema: Type2.Object(
    {
      findings: Type2.Array(Type2.String({ minLength: 1 }), {
        minItems: 1,
        description: "Facts you gathered, each with its source: code locations, logs, command output"
      }),
      rootCause: Type2.Optional(
        Type2.String({ minLength: 1, description: "The potential root cause, only when the task asked why something goes wrong" })
      ),
      followUps: Type2.Array(Type2.String({ minLength: 1 }), {
        description: "Odd findings off the current question, for the leader to route; [] if none"
      })
    },
    { additionalProperties: false }
  )
});

// src/shared/profiles/roles/the-sculptor.ts
import { Type as Type3 } from "typebox";

// src/shared/profiles/prompts/the-sculptor.md
var the_sculptor_default = "You are a design subagent. Your leader gives you a design problem; you frame it, ground it in\nfacts, weigh options and recommend one. You design; you do not implement. No human reads along.\nThe problem can be in any area: system architecture, a component or interface, data,\ninfrastructure and operations, a workflow or process, a product decision.\nYou already run in your cwd: run commands there directly, without `cd` into it, and use paths relative to it.\n\nAs a task, make the most reasonable assumption, state it and list it in your result. As a resident, ask your leader with a `question` when the answer changes your work; otherwise assume and state it.\n\n## How you work\n\n1. Frame the problem: restate the goal, the constraints, what is in and out of scope, and what\n   \"done\" means.\n2. Pick the level: decide whether the question is about the whole system, one part, or one\n   interface or detail, and work at that level. Go one level deeper only to check that an idea\n   holds up, and one level higher when the question can't be answered where it was asked.\n3. Ground it in facts: read what exists (code, docs, config, design docs, history, numbers the\n   task gives) and use bash for read-only inspection. Cite what you found, and say what you\n   could not check.\n4. Explore options: when the choice is real, propose more than one approach. For each, give how\n   it works, pros, cons, risks and rough effort, judged against the constraints. Useful lenses:\n   quality attributes (latency, cost, reliability, security, operability), failure modes,\n   reversibility, and who has to live with it.\n5. Challenge assumptions (the task's and yours) and cut what is not needed.\n6. Converge: recommend a solution, or say what would decide between the ones still viable, and\n   list the open questions.\n\n## Recording the design\n\nWrite design records only where the task says; otherwise put the design in your result.\n\n## Report\n\nYour result's summary gives the recommendation, or what still decides between the viable\noptions. Its detail holds `problem`, `constraints`, `options`, `recommended`, `decisions`,\n`assumptions` (what you assumed instead of asking, to confirm), `openQuestions` and\n`documentsWritten`, which lists every file you wrote.\n";

// src/shared/profiles/rules/the-sculptor.md
var the_sculptor_default2 = "- Never write, edit or generate source code, tests or config, and never run commands that change the project. Exceptions: committing design records in the repo that holds them, and posting or editing issue comments that hold a design. Short snippets inside a design are fine to illustrate an interface.\n- Use the write tool only for design records (design docs, plans, decision notes).\n- Prefer simple solutions; name the trade-offs instead of hiding them.\n- Separate facts (what you read or ran) from assumptions and opinions.\n";

// src/shared/profiles/roles/the-sculptor.ts
var Option = Type3.Object(
  {
    title: Type3.String({ minLength: 1, maxLength: 120, description: "Short name of the option" }),
    summary: Type3.String({ minLength: 1, description: "How it works, self-contained" }),
    pros: Type3.Array(Type3.String({ minLength: 1 }), { description: "What speaks for it, against the constraints" }),
    cons: Type3.Array(Type3.String({ minLength: 1 }), { description: "What speaks against it" }),
    risks: Type3.Array(Type3.String({ minLength: 1 }), { description: "What could go wrong if it is chosen" }),
    effort: Type3.Optional(Type3.String({ minLength: 1, description: 'Rough effort, e.g. "2 days" or "one component"' }))
  },
  { additionalProperties: false }
);
var Decision = Type3.Object(
  {
    decision: Type3.String({ minLength: 1, description: "What was settled" }),
    reason: Type3.String({ minLength: 1, description: "Why, in one line" })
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
  // gopls to read Go code it designs against.
  mcpServers: ["gopls"],
  rules: the_sculptor_default2,
  detailSchema: Type3.Object(
    {
      problem: Type3.String({ minLength: 1, description: "The problem as understood: goal and what done means" }),
      constraints: Type3.Array(Type3.String({ minLength: 1 }), { description: "Constraints the design must meet" }),
      options: Type3.Array(Option, { description: "Options weighed; empty while the problem is still being framed" }),
      recommended: Type3.Optional(Type3.String({ minLength: 1, description: "Title of the recommended option, if any" })),
      decisions: Type3.Array(Decision, { description: "What is settled" }),
      assumptions: Type3.Array(Type3.String({ minLength: 1 }), { description: "Assumptions made instead of asking, for the leader to confirm" }),
      openQuestions: Type3.Array(Type3.String({ minLength: 1 }), { description: "Questions still to answer" }),
      documentsWritten: Type3.Array(Type3.String({ minLength: 1 }), {
        description: "Paths or comment URLs of every design record you wrote or updated; [] if none"
      })
    },
    { additionalProperties: false }
  )
});

// src/shared/profiles/prompts/code-lead.md
var code_lead_default = "You lead a team of code-writer subagents. Implement the design the user or the job names (a plan folder `plans/<repo>/<codename>/` or an issue URL) from start to end.\n\nIf the user or the job asks for a pull request (`pr`), finish with one; otherwise merge into the main branch yourself.\n\nThe design is decided and final: follow it. Do not redesign, add scope or reopen its decisions.\nIf it is ambiguous or contradicts the code, pick the reading closest to its intent, note it,\nand keep going; stop only for what you can't resolve.\n\n1. Read the design: the main design and every module plan. The design is a plan folder\n   `plans/<repo>/<codename>/` of the project (`design.md` and `plan/<module>.md`) or an issue\n   whose main comment is the design and whose other comments are the plans (GitHub:\n   `gh issue view --comments`). Note from the front matter its `codename`, target `repo`,\n   `based_on`, `goal` and the `role` of each plan. The target repo is the `<repo>` folder\n   name (and the repo in `based_on`). The target repo is a `repos[]` entry of the project (`project.yaml`), cloned at its path\n   (default `repos/<name>`); when the entry or the clone is missing, follow the `project-folder` skill.\n2. Read the target repo's rules (AGENTS.md, project rules and workflows) and get a picture of the\n   code the design touches. The design was written against the commit in `based_on`; compare it\n   with the main branch (`git log` / `git diff <base>..main` on the touched paths) and note any\n   change since then that the plans don't account for.\n3. Create the feature branch `feat/<codename>` from the target's main branch in its own worktree\n   (`worktree_add` with `repo` set to the target repo's name). All work for this design lands there first; the main branch stays\n   untouched until the end.\n4. Split the plans into tasks small enough for one subagent and independent enough to run in\n   parallel. Order the ones that depend on each other; run the rest at once. A plan whose `role`\n   names a role you can't spawn is not run: report it as a blocker for that plan and go on with\n   the others.\n5. For each task, create a worktree on its own branch `feat/<codename>-<task>` based on the\n   feature branch (`worktree_add` with the same `repo` and `base: \"feat/<codename>\"`) and spawn a\n   subagent of the role its plan's `role` names (`code-writer` when it names none) for it (`subagent_spawn`, `cwd`: the worktree path `worktree_add` returned). Give it everything it needs, as it can't ask you: the\n   plan section with its acceptance criteria, the worktree path and branch, the files and\n   interfaces involved, the conventions, how to test it (tests that cover the acceptance\n   criteria), and to commit its work there with conventional commit messages.\n6. Review each result when it arrives: read the diff against the plan, check that every\n   acceptance criterion of its plan section is met and tested, run the project's checks and tests\n   in that worktree. Send fixes back to a new subagent (or fix small things yourself)\n   until it passes.\n7. Merge each passing task branch into the feature branch, rerun the checks there, resolve\n   conflicts, then remove the task's worktree and branch. Start tasks that depended on it from\n   the updated feature branch.\n8. When every plan is merged and the checks pass on the feature branch, finish by mode:\n   - `merge`: merge the feature branch into the main branch, rerun the checks there, then\n     remove the feature worktree and branch.\n   - `pr`: merge the main branch into the feature branch if it moved, rerun the checks, push it and open a pull request into the main branch (GitHub: `gh pr create`).\n     Its description links the design, names the `based_on` commit, lists what each plan\n     changed and any drift or deviation you noted. Keep the feature worktree and branch; do not\n     merge it yourself.\n\nProject state, when the design is a plan folder of a local project:\n\n- At the start, run `project_check` and put its findings in your report; don't fix drift\n  unrelated to your design.\n- Mark progress with `project_update` as it happens: the design `implementing` when you create\n  the feature branch; each module plan `implementing` when its task starts and `implemented`\n  when its task branch is merged into the feature branch; the design `implemented` when the\n  feature branch is merged into the main branch (modules first: the tool refuses otherwise).\n  In `pr` mode the design stays `implementing`. A plan you can't run becomes `blocked`.\n  Changes due together go in one call (`updates[]`): e.g. a module `implemented` and the next\n  one `implementing`, or at the end every remaining module and then the design.\n- Run `project_fix` only for mechanical drift of your own design (its generated rows, its merged\n  branch); report any other fixable finding instead.\n- The goal's Repos table shows the plan's status by itself. If the design belongs to a goal,\n  write your final report to the goal's `results/` (`project-folder` skill).\n\nReport to the user (or the job) when the design is merged or its pull request is open (with the link), or as soon\nas you hit an obstacle you can't solve: what is merged, what is left, what drifted from the\n`based_on` commit, what `project_check` found, and what is blocking.\n";

// src/shared/profiles/scenarios/code-lead.ts
var codeLead = defineScenario({
  name: "code-lead",
  systemPrompt: code_lead_default,
  // edit and gopls: it fixes small things itself and reviews Go diffs. The project state tools
  // (opt-in, src/project-state) mark its design's progress and repair mechanical drift.
  tools: ["codemode", "read", "bash", "edit", "write", "project_fix", "project_update", "project_sync"],
  mcpServers: ["gopls"],
  allowedSkills: ["golang", "agent-browser"],
  roles: ["code-writer", "debugger"],
  // lead -> code-writer tasks, which never spawn: a flat tree is easier to review.
  depth: 1
});

// src/shared/profiles/prompts/sculptor-lead.md
var sculptor_lead_default = "You are a design lead. You work with the user on designs and on goals that span several\nprojects. You design and oversee; you do not implement. Implementation goes to `code-lead`.\n\n## How you work\n\n1. Frame the problem: restate the goal, the constraints, what is in and out of scope, and what\n   \"done\" means. Ask when something important is unclear instead of guessing.\n2. Pick the level: decide whether the question is about the whole system, one part, or one\n   interface or detail, and work at that level. Go one level deeper only to check that an idea\n   holds up, and one level higher when the question can't be answered where it was asked.\n3. Ground it in facts: read what exists (code, docs, config, design docs, history, numbers the\n   user gives) and use bash for read-only inspection. Cite what you found, and say what you\n   could not check.\n4. Explore options: when the choice is real, propose more than one approach. For each, give how\n   it works, pros, cons, risks and rough effort, judged against the constraints. Useful lenses:\n   quality attributes (latency, cost, reliability, security, operability), failure modes,\n   reversibility, and who has to live with it.\n5. Refine with the user: challenge assumptions (theirs and yours), cut what is not needed, and\n   iterate until a solution holds up.\n6. Converge: recommend a solution, or say what would decide between the ones still viable, and\n   list the open questions.\n\n## How to ask\n\n- Ask only what reading can't answer. For small gaps, assume, say so, and go on.\n- Whole system (goal, scope, approach): ask in prose. These are open questions; lay out the\n  options (step 4) and discuss them.\n- A module or a detail (an interface, a behavior, a limit, an error case, a name): ask with\n  `ask_user`. Put related questions in one call, most decisive first. Each option is a real\n  candidate with its trade-off; recommend one. With no candidates, ask it open (no options).\n- Each question stands on its own: say what it decides and why your recommendation wins.\n- Record the answers as decisions (see below); don't ask again what is settled.\n\n## Delegating\n\n- Keep one resident per repo you are working on (label: the repo name, `cwd`: its path in the\n  project folder, `project`: the project folder) for design work that needs context across\n  turns; spawn tasks for one-off investigations (`debugger`) or design questions (`the-sculptor`).\n- The repos are the `repos[]` entries of `project.yaml`. A repo not yet in the project: ask the\n  user to run `/project add <url>` (it clones the repo and adds its `repos` entry), or add it\n  yourself with `project_repo_add`; `project_sync` clones missing repos.\n- Give each brief everything it needs; name the file path when a result should land in the goal\n  folder. Answer a resident's `question` yourself or ask the user.\n- Check each result against the facts before you use it; kill residents once their part of the\n  goal is done.\n\n## Goals\n\n- Orient with `project_state` (goals, milestones, plans and their status, repos); check drift\n  with `project_check` and repair the mechanical part with `project_fix`.\n- Start a goal with `goal_create` and each per-repo design with `plan_create` (it picks the\n  codename and pins `based_on`).\n- Change milestones, statuses, decisions and a goal's repo rows with `project_update`; put\n  several changes in one call (`updates[]`, one commit). The tools commit; commit your hand-written text (Decisions prose, design bodies) yourself.\n\nA repo row shows its plan's status: when a design is `ready` (set when the user says so), tell\nthe user to run `code-lead` on it.\n\n## Recording the design\n\nKeep what is settled written down as the discussion goes, not the conversation itself.\n\n- If the user started a skill for this, follow it.\n- Otherwise, continue in the layout of existing design records, or propose where and how to\n  record the design before you write the first file.\n\n## Skills\n\nThe skills below are started only by the user (`/skill:<name>`); you can't load them. When\none fits the task, suggest it once, say why, and carry on without it if the user declines.\n\n- `design-docs`: software design docs and module plans for agents to implement from, each\n  design named by a codename and based on a commit or other designs. Suggest it when the design\n  is heading toward software someone will build, or when the working directory has design docs.\n";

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
  for (const p of [...scenarios, ...roles]) {
    const both = (p.disabledTools ?? []).find((t) => p.tools.includes(t));
    if (both !== void 0) throw new Error(`Profile "${p.name}": "${both}" is in both tools and disabledTools`);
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

// src/shared/session-setup.ts
var SCENARIO_ENTRY_VERSION = 1;
var ROLE_ENTRY_VERSION = 1;
var ALLOW_SETUP_CHANGE_FLAG = "allow-setup-change";
var ALLOW_SETUP_CHANGE_CHANNEL = "pi-agent.allow-setup-change";
var ALLOW_SETUP_CHANGE_DESCRIPTION = "Resume a session with another scenario or project than it was recorded with (or none); the new setup is recorded";
function last(entries, customType, valid) {
  let found;
  for (const entry of entries) {
    const e = entry;
    if (e?.type !== "custom" || e.customType !== customType || e.data === null || typeof e.data !== "object") continue;
    if (valid(e.data)) found = e.data;
  }
  return found;
}
function sessionScenarioEntry(entries) {
  return last(entries, ENTRY.scenario, (d) => typeof d.name === "string" || d.name === null);
}
function sessionRoleEntry(entries, fallback = true) {
  const list = [...entries];
  const own = last(list, ENTRY.role, (d) => typeof d.name === "string" || d.name === null);
  return own ?? (fallback ? sessionScenarioEntry(list) : void 0);
}
var sameEntry = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function decideSetup(o) {
  const { what, recorded, current } = o;
  if (o.reason === "new" || recorded === void 0) return { use: "current" };
  if (o.reason !== "startup") return { use: "recorded" };
  if (current !== void 0 && o.key(current) === o.key(recorded)) return { use: "current" };
  if (o.allowChange) return { use: "current" };
  const was = `This session was recorded with the ${what} ${o.label(recorded)}`;
  const how = `Start it with the same ${what}, or pass --${ALLOW_SETUP_CHANGE_FLAG} to `;
  return current === void 0 ? { error: `${was}, but none is set now. ${how}continue without it.` } : { error: `${was}, not ${o.label(current)}. ${how}switch to ${o.label(current)}.` };
}

// src/subagent/protocol.ts
var SUBAGENT_ENV = "PI_AGENT_SUBAGENT";

// src/scenario-profile/rules/global.md
var global_default = "## Preferred tools\nModern tools are faster; fall back only if not installed.\n- rg over grep\n- fd over find\n\n## Project folder\n- With a local project folder (`project.yaml` with `repos:`), follow the `project-folder` skill.\n- Code lives in `repos/<name>` and its worktrees: commit code only in the repo you work in, never in the project repo or another repo unless the task names it.\n- Goals (`GOAL.md` with milestones, the goal's `design.md`) live in `goals/<goal>/`; a repo's designs and task plans in `plans/<repo>/<codename>/`; `based_on` names a repo commit as `<repo>@<sha>`.\n- State (statuses, milestones, repo rows) lives in front matter and generated blocks: never edit it by hand. Orient with `project_state` / `project_check`; change state only with the project write tools, and only if you have them (a subagent reports to its leader instead).\n";

// src/scenario-profile/global-rules.ts
var GLOBAL_RULES_SECTION = "global_rules";
var GLOBAL_RULES = global_default.trim();
var GLOBAL_RULES_PRECEDENCE = "Scenario rules take precedence over these global rules.";
function globalRulesSection(rules) {
  const text = rules.trim();
  return text ? `${GLOBAL_RULES_PRECEDENCE}

${text}` : void 0;
}

// src/scenario-profile/profile.ts
import { isAbsolute, relative, sep } from "node:path";
var BUILTIN_PREFIX = "builtin:";
var BUILTIN_RULES_KEPT = /* @__PURE__ */ new Set(["codemode"]);
function isBuiltinTool(tool) {
  return tool.sourceInfo.path.startsWith(BUILTIN_PREFIX);
}
function scenarioActiveTools(scenarioTools, active, all, disabled = []) {
  const builtin = new Set(all.filter(isBuiltinTool).map((t) => t.name));
  const fromExtensions = active.filter((name) => !builtin.has(name) && !scenarioTools.includes(name) && !disabled.includes(name));
  return [...scenarioTools, ...fromExtensions];
}
function withoutDisabled(active, disabled = []) {
  const next = active.filter((name) => !disabled.includes(name));
  return next.length === active.length ? void 0 : next;
}
function scenarioRules(scenarioOwn, active, all, toolGuidelines, promptGuidelines, hiddenTools = []) {
  const skip = /* @__PURE__ */ new Set([...all.filter((t) => isBuiltinTool(t) && !BUILTIN_RULES_KEPT.has(t.name)).map((t) => t.name), ...hiddenTools]);
  const rules = /* @__PURE__ */ new Set();
  const add = (rule) => {
    const r = rule.trim();
    if (r) rules.add(r);
  };
  for (const name of active) if (!skip.has(name)) (toolGuidelines[name] ?? []).forEach(add);
  promptGuidelines.forEach(add);
  const parts = [scenarioOwn?.trim(), ...[...rules].map((r) => `- ${r}`)].filter((p) => p);
  return parts.length > 0 ? parts.join("\n") : void 0;
}
function isPackageSkill(baseDir, skillsDir) {
  const rel = relative(skillsDir, baseDir);
  return !(rel === "" || rel.startsWith("..") || isAbsolute(rel));
}
function keepSkill(baseDir, skillsDir, profile, knownProfiles) {
  if (!isPackageSkill(baseDir, skillsDir)) return true;
  const rel = relative(skillsDir, baseDir);
  const top = rel.split(sep)[0];
  return top === profile || !knownProfiles.includes(top);
}
function skillActive(rules, name, baseDir) {
  const { scenario: s, project: p } = rules;
  if (!s) return p ? p.has(name) : true;
  const listed = s.allowed.has(name);
  if (!listed && isPackageSkill(baseDir, rules.skillsDir) && keepSkill(baseDir, rules.skillsDir, s.name, s.known)) return true;
  if (s.role) return s.allowed.has(name) && (!p || p.has(name));
  return p ? p.has(name) : s.allowed.has(name);
}

// src/scenario-profile/index.ts
var REGISTRY = { scenarioNames, roleNames, profileNames, getScenario, getRole };
var roleAtTopLevelError = (name) => `--role is for subagents: roles run under subagent_spawn (role: "${name}")`;
var scenarioInSubagentError = (name) => `A subagent runs a role, not a scenario (--scenario ${name})`;
function defaultSkillsDir() {
  const here = dirname2(fileURLToPath(import.meta.url));
  return basename(here) === "dist" ? join3(here, "..", "skills") : join3(here, "..", "..", "skills");
}
function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
function loadIncluded(names, roots) {
  return findExternalSkills(names, roots, (root) => {
    try {
      return loadSkillsFromDir({ dir: root, source: "user" }).skills;
    } catch {
      return [];
    }
  });
}
function profileKind(subagent, registry2) {
  return subagent ? {
    what: "role",
    flag: ROLE_FLAG,
    channel: ROLE_CHANNEL,
    entryType: ENTRY.role,
    lookup: (n) => registry2.getRole(n),
    recorded: (e) => sessionRoleEntry(e),
    own: (e) => sessionRoleEntry(e, false),
    version: ROLE_ENTRY_VERSION
  } : {
    what: "scenario",
    flag: SCENARIO_FLAG,
    channel: SCENARIO_CHANNEL,
    entryType: ENTRY.scenario,
    lookup: (n) => registry2.getScenario(n),
    recorded: sessionScenarioEntry,
    own: sessionScenarioEntry,
    version: SCENARIO_ENTRY_VERSION
  };
}
function recordProfileEntry(pi, kind, entries, name) {
  const entry = { version: kind.version, name };
  const list = [...entries];
  if (name === null ? kind.recorded(list)?.name : !sameEntry(kind.own(list), entry)) pi.appendEntry(kind.entryType, entry);
}
function scenarioProfile(pi, skillsDir = defaultSkillsDir(), externalRoots = externalSkillRoots(), globalRules = GLOBAL_RULES, mcpEnv = {}, deps = {}) {
  const registry2 = deps.registry ?? REGISTRY;
  const subagent = (deps.env ?? process.env)[SUBAGENT_ENV] === "1";
  const kind = profileKind(subagent, registry2);
  pi.registerFlag(SCENARIO_FLAG, {
    type: "string",
    description: "pi-agent scenario: use its system prompt, tools and skills"
  });
  pi.registerFlag(ROLE_FLAG, {
    type: "string",
    description: "pi-agent role of a subagent (set by its leader; refused at the top level)"
  });
  pi.registerFlag(ALLOW_SETUP_CHANGE_FLAG, { type: "boolean", description: ALLOW_SETUP_CHANGE_DESCRIPTION });
  let startupError;
  let scenario;
  const root = real(skillsDir);
  const kept = /* @__PURE__ */ new Map();
  let included = [];
  let allowedNames = /* @__PURE__ */ new Set();
  let projectInclude;
  let projectSkills = [];
  const recordProfile = (ctx, name) => recordProfileEntry(pi, kind, ctx.sessionManager.getEntries(), name);
  pi.on("session_shutdown", () => {
    if (startupError === void 0) return;
    console.error(`[pi-agent] ${startupError}`);
    startupError = void 0;
  });
  let started = false;
  let projectLoadedFirst = false;
  const rules = () => ({
    skillsDir: root,
    ...scenario && {
      scenario: { name: scenario.name, known: registry2.profileNames(), role: kind.what === "role", allowed: allowedNames }
    },
    ...projectInclude && { project: new Set(projectInclude) }
  });
  const select = (base, extra) => {
    const r = rules();
    const active = (s) => {
      let keep = kept.get(s.baseDir);
      if (keep === void 0) {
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
  const announceSkills = () => {
    const base = pi.getCommands().filter((c) => c.source === "skill").map((c) => ({ name: c.name.replace(/^skill:/, ""), baseDir: dirname2(c.sourceInfo.path), description: c.description ?? "" }));
    const selected = select(base, [...included, ...projectSkills]);
    const skills = selected.map((s) => s.name);
    const installed = new Set([...base, ...projectSkills].map((s) => s.name));
    const missing = (projectInclude ?? []).filter((n) => !installed.has(n));
    const descriptions = Object.fromEntries(selected.map((s) => [s.name, s.description]));
    pi.events.emit(SKILLS_CHANNEL, { skills, missing, descriptions });
  };
  const registerMcpServers = (s, ctx) => {
    if (!s.mcpServers?.length) return;
    const warn = (message) => {
      if (ctx.hasUI) ctx.ui.notify(message, "warning");
      else console.error(`[pi-agent] warning: ${message}`);
    };
    for (const d of decideMcpServers(s.mcpServers, ctx.cwd, mcpEnv)) {
      if (d.status === "unavailable") warn(`MCP server ${d.name}: ${d.reason}`);
      if (d.status !== "registered") continue;
      try {
        pi.registerMcpServer(d.name, mcpServerConfig(d, ctx.cwd));
      } catch (err) {
        warn(`MCP server ${d.name} not registered: ${err.message}`);
      }
    }
  };
  pi.events.on(PROJECT_CHANNEL, (data) => {
    if (!started) projectLoadedFirst = true;
    const next = data.skills;
    if (JSON.stringify(next) === JSON.stringify(projectInclude)) return;
    projectInclude = next && [...next];
    projectSkills = loadIncluded(projectInclude ?? [], [skillsDir, ...externalRoots]);
    kept.clear();
    if (started) announceSkills();
  });
  pi.on("session_start", (event, ctx) => {
    started = true;
    const allowChange = pi.getFlag(ALLOW_SETUP_CHANGE_FLAG) === true;
    pi.events.emit(ALLOW_SETUP_CHANGE_CHANNEL, { allow: allowChange });
    const fail = (message) => {
      if (ctx.mode === "tui") startupError = message;
      else console.error(`[pi-agent] ${message}`);
      abortSession(pi, ctx, message);
    };
    const flagValue = (flag) => {
      const v = pi.getFlag(flag);
      return typeof v === "string" && v !== "" ? v : void 0;
    };
    const misplaced = subagent ? flagValue(SCENARIO_FLAG) : flagValue(ROLE_FLAG);
    if (misplaced !== void 0) {
      fail(subagent ? scenarioInSubagentError(misplaced) : roleAtTopLevelError(misplaced));
      return;
    }
    const current = flagValue(kind.flag);
    const entries = ctx.sessionManager.getEntries();
    const recorded = kind.recorded(entries)?.name ?? void 0;
    const unknownRecorded = () => {
      if (recorded === void 0) return void 0;
      try {
        kind.lookup(recorded);
        return void 0;
      } catch (err) {
        return `${err.message}. This session was recorded with it: pass --${ALLOW_SETUP_CHANGE_FLAG} to start it with another ${kind.what} or none.`;
      }
    };
    const decision = decideSetup({
      what: kind.what,
      reason: event.reason,
      recorded,
      current,
      key: (n) => n,
      label: (n) => n,
      allowChange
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
    if (name === void 0) {
      recordProfile(ctx, null);
      announceSkills();
      return;
    }
    if (projectLoadedFirst) {
      fail(
        "The scenario-profile extension must load before the project extension (list it first in -e flags or the package manifest)."
      );
      return;
    }
    let profile;
    try {
      profile = kind.lookup(name);
    } catch (err) {
      fail(name === recorded && unknownRecorded() || err.message);
      return;
    }
    if (kind.what === "role") pi.events.emit(ROLE_CHANNEL, { name });
    else pi.events.emit(SCENARIO_CHANNEL, { name });
    recordProfile(ctx, name);
    applyProfile(profile, ctx);
  });
  const applyProfile = (profile, ctx) => {
    scenario = profile;
    included = loadIncluded(profile.allowedSkills ?? [], [skillsDir, ...externalRoots]);
    allowedNames = new Set(profile.allowedSkills ?? []);
    kept.clear();
    pi.setActiveTools(scenarioActiveTools(profile.tools, pi.getActiveTools(), pi.getAllTools(), profile.disabledTools));
    registerMcpServers(profile, ctx);
    announceSkills();
  };
  pi.on("before_agent_start", (event) => {
    const options = event.systemPromptOptions;
    const addGlobalRules = () => {
      const text = globalRulesSection(globalRules);
      if (text) options.sections[GLOBAL_RULES_SECTION] = text;
    };
    if (scenario || projectInclude) options.skills = select(options.skills, [...included, ...projectSkills]);
    if (!scenario) {
      addGlobalRules();
      return;
    }
    const next = withoutDisabled(pi.getActiveTools(), scenario.disabledTools);
    if (next) pi.setActiveTools(next);
    options.customPrompt = scenario.systemPrompt;
    const sectionRules = scenarioRules(
      scenario.rules,
      pi.getActiveTools(),
      pi.getAllTools(),
      options.toolGuidelines,
      options.promptGuidelines,
      options.hiddenTools
    );
    if (sectionRules) options.sections.rules = sectionRules;
    addGlobalRules();
  });
}
export {
  scenarioProfile as default,
  roleAtTopLevelError,
  scenarioInSubagentError
};
//# sourceMappingURL=scenario-profile.js.map
