import { createRequire as __piAgentCreateRequire } from "node:module";
const require = __piAgentCreateRequire(import.meta.url);

// src/agent-docs/index.ts
import { writeSync } from "node:fs";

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
var getScenario = (name) => registry.getScenario(name);
var getRole = (name) => registry.getRole(name);

// src/agent-docs/docs/overview.md
var overview_default = "# pi-agent docs\n\nThis pi install has the pi-agent package. It adds a few flags on top of stock pi.\n\n## Topics\n\nPrint one with `pi --pi-agent-docs <topic>`:\n\n- `project`: give the agent a project's rules, commands, workflows and docs (`--project`).\n- `project-state`: read and change a project folder's goals and plans (`project_state`, `project_update`, \u2026 tools).\n- `scenario`: run a top-level session as a leader scenario, with its own prompt, tools and skills (`--scenario`).\n- `subagent`: delegate tasks to background agents that each run a role, or a general pi agent (`subagent_*` tools, `/agent`).\n- `worktree`: create git worktrees and confine a session to one (`worktree_*` tools, `/worktree`).\n\n## Flags\n\n| Flag | Use it to |\n|---|---|\n| `--project <dir>` | Load the `project.yaml` in `<dir>` into the system prompt. |\n| `--project <repo-url>@<tag>[:<path>]` | Same, from a GitHub/GitLab repo pinned to a tag (https or ssh URL). |\n| `--scenario <name>` | Use that scenario's system prompt, tools and skills. |\n| `--tags <a,b>` | Tag the session (metadata only; the model never sees it). |\n| `--pi-agent-docs [topic]` | Print these docs and exit. |\n\n## Quick start\n\n```sh\npi --pi-agent-docs scenario                                   # pick a scenario\npi -p --scenario code-lead --project ./my-project \"Implement the design in plans/pi-agent/2027-01-north-kestrel\"\npi --scenario sculptor-lead --project ~/myplan                 # design with you, in the TUI\n```\n\n- Use `-p` (print mode) when you call pi from a script or another agent.\n- Load the scenario before the project. The package already does this; if you pass `-e`\n  flags yourself, list `scenario-profile` before `project`.\n- A startup error is printed to stderr as `[pi-agent] <message>` and pi exits.\n";

// src/agent-docs/docs/project.md
var project_default = '# Project context\n\nA project is a folder with a `project.yaml`. With a project, the agent gets the project\'s\ndescription, rules, commands, CLI tools and an index of its workflows and docs in its system\nprompt. It reads a workflow or doc file only when the task matches.\n\n## Use a project\n\n```sh\npi --project ./path/to/project-folder                              # this run only\npi --project https://github.com/org/repo@v1.2.0                    # a repo pinned to a tag\npi --project git@github.com:org/repo.git@v1.2.0:projects/billing   # ssh remote, project in a subfolder\npi --project gitlab:https://git.example.com/group/repo@v1.2.0      # host name says neither: give the provider\npi --scenario code-lead --project ./path/to/project-folder          # with a scenario\n```\n\n- Remote form: `[github:|gitlab:]<repo-url>@<tag>[:<path>]`. `<repo-url>` is https,\n  `ssh://user@host/path` or `user@host:path`; the tag is required; `:<path>` is the folder with\n  `project.yaml` (default: the repo root).\n- The provider comes from the host name (`github` / `gitlab` in it); otherwise prefix\n  `github:` or `gitlab:`.\n\nOr set it once in `settings.json` (`~/.pi/agent/settings.json` or `.pi/settings.json`):\n\n```json\n"project": { "type": "local", "dir": "/abs/path/to/project-folder" }\n"project": { "type": "github", "repo": "https://github.com/org/repo", "tag": "v1.2.0", "path": "projects/billing" }\n```\n\n- `--project` wins over the settings entry.\n- Optional `worktreeDir` (any type): where the worktree extension creates worktrees; see\n  `pi --pi-agent-docs worktree`.\n- A relative `dir` is resolved against the cwd pi runs in, not the settings file. `~` is not\n  expanded.\n- `repo` in settings may also be an ssh remote; it is read as its https URL.\n- A remote project (flag or `github` / `gitlab`) reads the repo at the tag through the logged-in `gh` / `glab` (nothing is\n  cloned). The agent then reads workflows and docs with the `project_read` tool.\n- With a project, pi\'s own AGENTS.md/CLAUDE.md discovery is turned off. The `AGENTS.md` files\n  of the cwd and every parent folder (up to `/`) are added instead, outermost first.\n\n## Write project.yaml\n\n```yaml\nversion: 1\nname: billing\ndescription: |\n  What the project is, in two or three lines.\nrules:                       # short, always on, in order\n  - Run `just check` before you finish.\ncli_tools:                   # executable -> what it is for (must be installed)\n  gh: GitHub issues and PRs\nworkflows:                   # step-by-step for one task each; read on demand\n  - path: workflows/release.md\n    when: Cutting a release.\ndocs:                        # reference material; read on demand\n  - path: docs/architecture.md\n    when: Before changing module boundaries.\nskills:                      # skills for this project, by skill name\n  include: [golang, agent-browser]\nrepos:                       # required; [] when the project has no repos\n  - name: billing-api        # unique; letters, digits, . _ -\n    url: git@github.com:org/billing-api.git\n    path: repos/billing-api  # optional, default repos/<name>\n    branch: main             # optional, default: the remote\'s default branch\nworktrees:\n  dir: .worktrees            # optional; folder for new worktrees\n```\n\n- Only these keys are allowed; any other key is an error.\n- Paths are relative to the project folder, and every listed file must exist.\n- Write `when` as the trigger for reading the file, not as a summary of it.\n- Keep rules short. Move detail into a workflow or doc. The whole project section is re-sent\n  every turn.\n\n## Repos and worktrees\n\nThe project folder holds the code repos the team works on, each cloned into it and git-ignored\nby the project repo.\n\n- `repos` is required. Each entry needs `name` and `url`. `path` (default `repos/<name>`)\n  is relative to the project folder. Names and paths must be unique.\n- `branch`: the branch to keep up to date. Without it, the remote\'s default branch.\n- `sync` (optional) replaces the default steps with your own shell commands:\n\n  ```yaml\n  sync:\n    clone: ["git clone --depth 1 \\"$PI_REPO_URL\\" \\"$PI_REPO_PATH\\""]  # in the project folder, when the path is missing\n    update: ["git pull --ff-only"]                                       # in the repo folder, when it exists\n  ```\n\n  Each command runs with `sh -c`. They get `PI_REPO_NAME`, `PI_REPO_URL`, `PI_REPO_PATH`\n  (absolute), `PI_REPO_BRANCH` (empty if unset) and `PI_PROJECT_DIR`.\n- `worktrees.dir`: where `worktree_add` creates worktrees, relative to the project folder\n  (`~` is expanded). See `pi --pi-agent-docs worktree` for the full order.\n- The worktree tools accept a repo name as `repo` (e.g. `repo: billing-api`), and\n  `worktree_list` includes the project\'s cloned repos.\n- The project repo should ignore the repos and the worktree folder, and have a committed `.ignore`\n  with `!/<repo path>/` per repo, so rg and fd search the repos (each repo\'s own `.gitignore`\n  still applies) but not the worktrees. At startup pi warns when a repo path or the worktree\n  folder is not git-ignored.\n\n### /project sync\n\nThe user runs `/project sync` (all repos) or `/project sync <name> ...` in the TUI. Local\nprojects only. Repo by repo; a failing repo is reported and the others go on:\n\n- Path missing: `git clone [--branch <branch>] <url> <path>` (or the `sync.clone` commands).\n- Path is a checkout: `git fetch --prune`, then a fast-forward (`git merge --ff-only @{u}`) only\n  if tracked files are unchanged, the current branch is `branch` (or the remote\'s default\n  branch) and the upstream is ahead, not diverged. Otherwise: "fetched; skipped fast-forward:\n  <reason>". With `sync.update`, its commands run instead.\n- Path exists but is no git checkout: an error for that repo.\n\nThen, if the project folder is in a git repo, missing lines are appended (never reordered or\nremoved) to `.gitignore` (`/<repo path>/` per repo, and `/<worktrees.dir>/` when it is inside\nthe project folder) and `.ignore` (`!/<repo path>/` per repo). Commit them yourself: sync never\ncommits. One summary lists each repo as cloned, updated, fetched or FAILED.\n\n### /project add\n\nThe user runs `/project add <remote> [--name <name>] [--branch <branch>] [--path <path>]` in the\nTUI to add a repo without editing `project.yaml` by hand. Local projects only.\n\n- `<remote>`: an ssh (`git@host:owner/repo.git`, `ssh://...`), https or `file://` URL, or a\n  local path (made absolute against the session\'s folder).\n- `--name`: default the remote\'s last path segment without `.git`. `--path`: default\n  `repos/<name>`, relative and inside the project folder. `--branch`: cloned and written as `branch`.\n- Refused, with nothing changed, when the name, path or url (compared without a trailing `.git`\n  and `/`) is already in `repos`, or the path exists and is not a checkout of that remote. A path\n  that already is a checkout whose `origin` is the remote is adopted (not cloned again).\n- Clones first (`git clone [--branch <branch>] <url> <path>`); a failed clone leaves\n  `project.yaml` untouched and shows git\'s error.\n- Then appends the entry to `repos` (only `name`, `url`, `path` when not the default, `branch`\n  when given). The rest of the file stays byte for byte: comments, quoting and key order. `[]`\n  becomes a block list; a list of flow maps gets a flow map. If the file no longer validates, it is\n  restored.\n- Then the repo\'s `.gitignore` / `.ignore` lines are added (as sync does). Commit\n  `project.yaml`, `.gitignore` and `.ignore` yourself: add never commits. The session picks up\n  the new repo at once (the worktree tools accept its name).\n\n### /project migrate\n\nThe user runs `/project migrate [--dry-run]` in the TUI to move a project folder\'s state from\nbullet headers into YAML front matter. Local projects only. Files that already have front matter\nare left alone, so a second run changes nothing.\n\n- `plans/<repo>/<codename>/design.md`: `- Codename:`, `- Status:`, `- Target:` and\n  `- Based on:` after the `# ` title become `codename`, `status`, `repo` (the folder name) and\n  `based_on` (split on `; `, notes kept). Target\'s text is dropped; other bullets stay.\n- `plan/<module>.md`: `role: code-writer` and `status`; the Codename, Status, Design and Main\n  design bullets go.\n- A status that is not draft, ready, implementing, implemented, blocked or dropped is reported and\n  the file skipped.\n- Per-plan READMEs (`plans/<repo>/<codename>/README.md`) are deleted; a table right under a\n  `## Milestones` heading in `plans/README.md` or `plans/<repo>/README.md` is dropped.\n- A `GOAL.md` without front matter gets `status` from `- Status:` and `repos` from its Projects\n  or Repos table (name, need, plan from a `plans/\u2026` link); `milestones` starts empty.\n- Then the generated blocks (`<!-- pi-agent:generated \u2026 -->`) of `goals/README.md`,\n  `plans/README.md`, `plans/<repo>/README.md` and each `GOAL.md` are written.\n\n`--dry-run` lists the same report and writes nothing. Review the changes and commit them\nyourself: migrate never commits.\n\n## Project state tools\n\nThe agent reads and changes goals and plans (their front matter) with the project state tools:\n`project_state`, `project_check`, `project_fix`, `project_update`, `goal_create`, `plan_create`,\nand `project_repo_add` / `project_sync` (`/project add` and `/project sync` as tools). They work\nwith a local project folder in git and commit their own changes. See\n`pi --pi-agent-docs project-state`.\n\n## Skills\n\n- `skills.include` lists skills by name (frontmatter `name`, else the folder name).\n- Without `--scenario`, only the listed skills are active.\n- With a scenario (the lead), they are added to the scenario\'s shared and own skills; its\n  allowlist (`allowedSkills`) then does not apply.\n- A role (subagent) gets only the listed skills its allowlist names, on top of the shared\n  skills and its own; e.g. `include: [golang, agent-browser, rex]` gives code-writer golang and\n  agent-browser, the debugger all three, the-sculptor none.\n- Without `skills.include`, scenarios and roles get their whole allowlist.\n- Names are looked up in pi-agent\'s own skills (any of them), then `~/.pi/agent/skills` and\n  `~/.agents/skills`. A name that is not installed is skipped with a warning.\n- Without the `skills` key the project does not change the skills; `include: []` means none.\n- The startup hint lists the active skills.\n\n## Commands\n\nCommands are `just` recipes, not `project.yaml` entries:\n\n- Put a `justfile` next to `project.yaml` and/or in the workspace root. If both have a recipe\n  with the same name, the workspace\'s wins.\n- The agent runs `just <recipe>` from any folder. Recipes always run in the workspace.\n- A recipe\'s doc comment (`# ...` above it) is shown to the agent, so write it as the usage.\n\n## Check it\n\n- In the TUI, run `/project` to see the sections that are sent and their sizes, and\n  `/project sync` to clone or update the repos, `/project add <url>` to add one, and\n  `/project migrate --dry-run` to see what moving plan headers into front matter would change.\n- If `project.yaml` is invalid or missing, or a justfile can\'t be read, pi prints\n  `[pi-agent] <message>` and stops.\n';

// src/agent-docs/docs/project-state.md
var project_state_default = "# Project state tools\n\nTools that read and change a project folder's goals and plans (the YAML front matter of\n`goals/<goal>/GOAL.md`, `goals/<goal>/design.md`, `plans/<repo>/<codename>/design.md` and\n`plan/<module>.md`). Local project folder only (`--project <dir>`); the write tools also need the\nfolder to be in a git repository, because they commit each change.\n\n## Tools\n\n| Tool | Params | Does |\n|---|---|---|\n| `project_state` | `goal?`, `repo?` | goals (status, milestones, repo rows), plans per repo (status, branch, modules with role), repos (cloned, branch, ahead/behind, dirty) |\n| `project_check` | \u2013 | drift findings grouped by kind, fixable ones marked; changes nothing |\n| `project_fix` | \u2013 | fixes the fixable findings (merged plan branch \u2192 design and open modules `implemented`; generated blocks and index files regenerated); commits `chore(project): fix drift` |\n| `project_update` | `target`, `status?`, `decision?`, `repo?`, or `updates[]` of those | validated state changes, one or a batch in one call; regenerates the blocks; one commit `goal(<slug>): \u2026`, `docs(<codename>): \u2026` or `chore(project): <n> state updates` |\n| `goal_create` | `slug`, `title`, `goal`, `done_when[]`, `repos?` | `goals/<YYYY-MM>-<slug>/GOAL.md` from the template, index row; commits |\n| `plan_create` | `repo`, `title`, `goal?`, `codename?`, `based_on?`, `modules[]` | `plans/<repo>/<codename>/design.md` and `plan/<module>.md` skeletons (status `draft`); commits |\n| `project_repo_add` | `remote`, `name?`, `branch?`, `path?` | `/project add` as a tool; commits `chore(project): add repo <name>` |\n| `project_sync` | `names?` | `/project sync` as a tool; commits new ignore lines (`chore(project): ignore repos`) |\n\n### project_check: merged plan branches\n\nA `ready` or `implementing` design is reported `status-merged` when its branch (`branch`, else\n`feat/<codename>`) is merged into the repo's default branch (local or `origin/`). The message says\nhow it was seen:\n\n- `branch merged`: the branch (local or `origin/`) still exists, its tip is in the default\n  branch and it has work of its own: a merge commit on the default branch's first-parent history\n  has the tip as a second parent, or the tip is on that history (fast-forward) and differs from\n  where the local branch was created (its reflog). A just-created branch without commits does not\n  count.\n- `merge commit <sha>`: the branch is gone (merged, then deleted) and a merge commit on the\n  default branch's first-parent history has the subject `Merge branch '<branch>'` (optionally\n  `\u2026 into <x>`), `Merge remote-tracking branch 'origin/<branch>'` or `Merge pull request #<n>\n  from <owner>/<branch>`. The name matches whole: `feat/x-2` is not `feat/x`.\n\n### project_update\n\n- One change: `target` with `status`, `decision` and/or `repo`. Several changes: `updates`, a\n  list (1\u201350) of `{target, status?, decision?, repo?}`, instead of those fields (both is an\n  error). Put every change you have now in one call: it makes one commit.\n- The items apply in order, each checked against the state the items before it left:\n  `[module implementing, module implemented]` works, and so does a design `implemented` after its\n  modules in the same call. All or nothing: when an item fails nothing is written and the error\n  names it (`updates[<index>]`).\n- Commit subject: one item as before (`docs(<codename>): module m implemented`); several items in\n  one goal or plan `goal(<slug>): <n> state updates` / `docs(<codename>): <n> state updates`;\n  several scopes `chore(project): <n> state updates`. The body lists each item (`- module m:\n  ready \u2192 implementing`; with several scopes prefixed by the slug or codename), the `Agent:`\n  trailer stays last.\n- `target`: `{goal}`, `{goal, milestone}`, `{plan: \"<repo>/<codename>\"}` or `{plan, module}`.\n- `status` follows the status lists: plan `draft \u2192 ready \u2192 implementing \u2192 implemented`, `blocked`\n  and back, `dropped`; milestone `planned \u2192 active \u2192 done`, `dropped`; goal `active \u2192 done |\n  dropped`. A design becomes `implemented` only when every module is `implemented` or `dropped`,\n  and a goal `done` only when every milestone is `done` or `dropped`: set those first.\n- `decision` (goal targets): appended as a bullet under `## Decisions` of `GOAL.md`.\n- `repo: {name, need?, plan?}` (goal targets): adds or updates the goal's `repos[]` row; a new row\n  needs `need`; `name` must be in `project.yaml`, `plan` must exist (a plan without a `goal`\n  gets this goal).\n\n### plan_create\n\n- `codename` default: `<YYYY-MM>-<adjective>-<noun>`, free across every `plans/<repo>/`.\n- `based_on` default: `<repo>@<HEAD of the clone>` (the repo must be cloned).\n- `modules[].role` default `code-writer`.\n- With `goal`, the goal's `repos[]` row of the repo gets the plan (a new row when every row of the\n  repo already has a plan).\n\n## Who gets them\n\n- No project, or a remote project: none of the tools.\n- A local project: `project_state` and `project_check` in every session (roles too).\n- The write tools (`project_fix`, `project_update`, `goal_create`, `plan_create`,\n  `project_repo_add`, `project_sync`) are opt-in: a scenario gets those in its `tools` list\n  (sculptor-lead: all; code-lead: `project_fix`, `project_update`, `project_sync`). Without\n  `--scenario` (a plain top-level session) all of them are on. Roles don't get them.\n\n## Commits\n\n- Only the paths the call wrote are staged and committed; anything else in the index stays out.\n- The message ends with the trailer `Agent: <scenario or role, else pi> <session id>`.\n- A held `index.lock` is retried 3 times (after 1s, 2s, 4s); after that the tool fails and the\n  files stay written: commit them yourself.\n- Nothing is pushed.\n";

// src/agent-docs/docs/scenario.md
var scenario_default = "# Scenarios\n\nA scenario is a fixed setup for a top-level session: the system prompt, the tools, the rules,\nthe skills and the roles it may spawn. Run one with `--scenario <name>`. Without `--scenario`,\npi behaves as usual.\n\nScenarios run only at the top level (the TUI, `-p`, an agent-core job). Roles (code-writer,\nthe-sculptor, debugger) run only as subagents, spawned by a leader: see\n`pi --pi-agent-docs subagent`. `--scenario` with a role name is refused.\n\n## Pick a scenario\n\n- `sculptor-lead`: design lead. Works with you on designs and on goals that span several\n  repos; keeps a `the-sculptor` resident per repo of the project and spawns `debugger` tasks; it does not\n  implement. Its skills are started by you only (`/skill:design-docs` for design docs and module\n  plans named by codename, kept in `plans/<repo>/<codename>/` of the project folder, with a goal's\n  project-wide design in `goals/<goal>/design.md`); it suggests one when it fits.\n  In the terminal it asks module- and detail-level questions with `ask_user`, a dialog where you\n  pick an option with the arrow keys, add a note to it or type your own answer.\n- `code-lead`: implements a finalized design (a plan folder `plans/<repo>/<codename>/` or an\n  issue URL) by leading `code-writer` tasks (or the role a plan's `Role:` names) on a feature branch in worktrees of the target repo, then reviews, tests and merges it, or opens a pull\n  request when asked (`pr`). It has no `ask_user` and reports obstacles instead, so it also runs\n  unattended.\n\nBoth follow the shared `project-folder` skill for the `--project` folder: its code repos are the\n`repos` entries of `project.yaml`, cloned into `repos/<name>/` (`/project sync`), and code is\ncommitted only there, never in the project repo. Goal and plan state (statuses, milestones, a\ngoal's repos) lives in front matter and changes only through the project state tools\n(`project_update`, `goal_create`, `plan_create`, `project_fix`), which regenerate the indexes and\ncommit. When the work is a goal (`goals/` of the project folder), a repo's row shows its plan's\nstatus; once sculptor-lead sets a design `ready`, you run `code-lead` on it, which marks its\nmodules and the design `implementing` and `implemented` as they merge.\n\n## Run\n\n```sh\npi --scenario sculptor-lead --project ~/myplan\npi -p --scenario code-lead --project ./my-project \"Implement the design in plans/pi-agent/2027-01-north-kestrel, open a pr\"\n```\n\n- An unknown name stops pi and lists the known names.\n- Built-in tools are exactly the scenario's (table below). Tools from other extensions (MCP,\n  personal) stay, except the ones its `disabledTools` turns off (they stay off even when their\n  extension turns them on later).\n- Skills: shared skills and the scenario's (or role's) own skills are always loaded. Other\n  skills (installed outside pi-agent, or in another profile's folder) come from the profile's\n  allowlist (`allowedSkills`) and the project's `skills.include`:\n  - a scenario gets every skill the project includes; its allowlist only when the project sets\n    no `skills.include` (or there is no project),\n  - a role gets its allowlist, narrowed to the project's skills when the project sets them;\n    a skill it does not allow never reaches it,\n  - an allowlisted skill follows these rules even in the profile's own folder; names that are\n    not installed are ignored.\n- Combine it with `--project` to add project rules and commands on top.\n- `code-lead` in a Go module (`go.mod`/`go.work` in the cwd or a parent) registers the gopls\n  MCP server for codemode scripts (`mcp__gopls__go_*`) when `gopls` is installed; without it you\n  get a warning and the session continues. Needs pi's MCP support (not `--no-mcp`).\n\n## Results\n\nA scenario only shapes the agent: there is no result tool. It talks to you, or writes its output\n(e.g. into a goal's `results/`). Result contracts (`detail`, `detailKind`) belong to roles.\n";

// src/agent-docs/docs/subagent.md
var subagent_default = "# Subagents\n\nThe subagent extension lets a pi session (the leader) hand self-contained tasks to subagents:\nseparate pi agents, each in its own process (`pi --mode rpc [--role <name>]`). With a role a\nsubagent gets that role's prompt, tools and result contract; without one it is a general pi agent\n(pi's own prompt, all built-in tools and pi's docs), shown as `general`.\nA subagent works in the background and reports once; its result lands in the leader's context.\n\n## Tools (leader)\n\n| Tool | Does |\n|---|---|\n| `subagent_spawn(task, role?, project?, cwd?, model?, thinking?)` | Starts a subagent and returns its ID (`a3`) at once. `role`: one of the roles this session may spawn (see Roles); left out: a general pi agent. The task must say everything: a subagent cannot ask questions. `cwd`: an existing folder it runs in, e.g. a worktree from `worktree_add` (absolute, `~`, or relative to the entered worktree, else the leader's cwd; default: the entered worktree, else the leader's cwd). `model`: exact `provider/id` of a model with credentials (default: the leader's); `thinking`: `off` \u2026 `max` (default: the leader's, clamped to the model). |\n| `subagent_kill(id)` | Kills a running subagent; it ends with a `killed` result. |\n| `subagent_restart(id)` | Runs a finished subagent's task again in a fresh subagent (new ID, same role, task, project, cwd, model and thinking level). |\n| `subagent_get(ids, lines?, maxChars?)` | Shows results by ID: task, summary and structured detail, numbered lines. |\n| `subagent_grep(pattern, ids?, context?)` | Finds results by regex, newest first. |\n\n- Results arrive by themselves as `[subagent a3] <role> \xB7 <status> \xB7 <duration> \xB7 <cost>` messages and\n  start a new turn when the leader is idle. Do not poll or wait for them. While you are busy, a\n  finished subagent's result is already shown by `subagent_get` (marked `not delivered yet`).\n- Statuses: `ok` and `error` from the subagent; `failed` (crashed or stopped without a result),\n  `killed` and `aborted` (the leader session ended) written by the leader. The header adds\n  `\xB7 restart of a2` and `\xB7 started by user` when they apply; a subagent the user starts is announced\n  with a `[subagent a5] started by user` message. A result that did not\n  finish by itself also repeats the task, for `subagent_restart`.\n- A subagent runs with the model it was given (else the leader's), its role's prompt and tools (pi's own plus\n  `codemode` without a role), and one extra tool: `send_to_leader`. With a role its `detail` must match\n  the role's schema and is tagged with the role's `detailKind`. Only a middle agent (see Roles) also\n  gets the task spawn tools.\n- Subagents are codemode-only whatever the user's `codemode.mode` setting: their other tools are\n  hidden from the model and called from codemode scripts; `send_to_leader` is called directly.\n\n## Roles\n\n- `role` must be in this session's allowlist; the `role` enum of `subagent_spawn` lists only those,\n  each with its description:\n  - a top-level session with a scenario (`--scenario`): the scenario's roles;\n  - a top-level session without a scenario: every registered role;\n  - a middle agent (a subagent that may spawn): its role's roles.\n  Any other role fails with `Role \"x\" is not spawnable here`. Passing `scenario` instead of `role`\n  fails with `Unknown parameter scenario: use role`.\n- A general agent (`role` left out) is always spawnable, whatever the allowlist.\n- General subagents never spawn: they run at depth 0 whatever the leader's depth. A subagent with a\n  role gets the task spawn tools only when its depth is at least 1 and its role lists roles.\n- The user (`/agent restart`), `subagent_restart` and a reviving resident use the recorded role\n  without the allowlist: it was allowed at spawn. A recorded role that no longer exists fails with\n  `Unknown role`.\n\n## For the user\n\n- A widget above the editor shows each running subagent's state and what it is doing (the\n  `// intent:` line of its codemode scripts, else the tool and its input); the end of the footer's\n  cwd line shows a count (`\u{1F916} 2 busy`). A finished subagent whose result waits for the leader\n  to be idle stays listed as `waiting`.\n- A result row shows the task (cut with `...` when long); `/agent a3` (or a click on the row in\n  fullscreen mode) opens the whole result.\n  Display only: never in the model's context or the session.\n- `/agent` pages through all subagents (newest first), `/agent a3` shows one, `/agent grep <regex>`\n  the matching results; `x` in the panel kills a running one. `/agent kill a3` and\n  `/agent restart a3` do the same without the panel.\n\n## Cost\n\n- A result records what the subagent's session cost in USD (`costUsd`), summed from its session\n  file when the result is made: model calls, tool results with usage, cache warming, compaction and\n  branch summaries. It is shown in the result header, `/agent` and `subagent_get`. Not recorded\n  when the leader has no session file (`--no-session`, so the subagent has none either) or for\n  older results.\n- The same usage is added to the leader's session as `usage` entries (`kind: \"subagent\"`, the\n  agent ID as `note`), one per model the subagent used, so pi's footer and `/session` totals\n  include subagents. A subagent's own session holds the same usage: add up a leader and not its\n  subagents' sessions.\n\n## Lifecycle\n\n- Ending the session (`/exit`, `/new`, `/resume`, `/fork`, `/reload`) stops every subagent. `/new`\n  and `/resume` ask first. Unfinished tasks get an `aborted` result in that session, written when\n  it is next opened (also after a crash).\n- Subagent sessions are saved in a `subagents/` folder next to the leader's session file. The\n  leader records each child's session ID at spawn (`childSessionId` in `subagent-start`), and each\n  child records its leader in a `pi-agent.parent` entry (`{ sessionId, agentId }`).\n";

// src/agent-docs/docs/worktree.md
var worktree_default = "# Git worktrees\n\nThe worktree extension creates git worktrees and can confine a session to one of them.\n\n## Tools and command\n\n| Tool | `/worktree` | Does |\n|---|---|---|\n| `worktree_list()` | `list` | Worktrees of every repo in the workspace (the cwd's repo, the repos in its direct subfolders and the local project's cloned `repos`). `*` marks the one the session works in: the entered worktree, else the checkout of the cwd. |\n| `worktree_add(branch, repo?, base?, enter?)` | `add <branch> [--repo <dir|name>] [--base <ref>] [--enter]` | Creates `<folder>/<repo>-wt/<branch, / as ->`. Checks out the local branch if it exists, else tracks `<remote>/<branch>`, else creates the branch from `base` (default: HEAD). |\n| `worktree_enter(branch, repo?)` | `enter <branch> [--repo <dir|name>]` | Enters the branch's worktree for the rest of the session. |\n| `worktree_remove(branch, repo?)` | `remove <branch> [--repo <dir|name>]` | Removes the worktree, keeps the branch. Fails with uncommitted changes, or while the session is in it. |\n| `worktree_exit()` | `exit` | Leaves the entered worktree: tools run in the session's cwd again. Does nothing outside a worktree. |\n\n- `repo` is a folder relative to the session's cwd (or absolute), or the `name` of one of the\n  project's `repos` (used when no folder of that name exists). Without it: the entered\n  worktree's repo, else the repo the cwd is in.\n- `worktree_add` also adds `/.pi/` to the repo's `.git/info/exclude`, and gives the worktree a\n  `.pi/settings.json` (a copy of the main checkout's, else this session's `project` entry) so\n  pi started there finds the project. An existing file is never replaced.\n\n## While a worktree is entered\n\n- Relative paths of `read`, `write`, `edit`, `ls`, `grep` and `find` (no path: the worktree)\n  and every `bash` command run in the worktree. Calls from codemode scripts too.\n- `write` and `edit` outside the worktree (and the temp folder) are blocked. Reads and bash are not.\n- The system prompt gets a `<worktree>` section saying so.\n- The footer shows `wt:<branch>` in front of the cwd, dimmed like it (`wt:feat/login ~/repo (main)`).\n- It is kept in the session: `/resume` and `/tree` restore it. A deleted worktree is left\n  with a warning.\n\n## Where worktrees go\n\nThe first that is set:\n\n1. `\"project\": { ..., \"worktreeDir\": \"...\" }` in the session's `settings.json`\n   (`~/.pi/agent/settings.json` or `.pi/settings.json`): relative to a local project's folder,\n   else to the cwd.\n2. `worktrees: { dir: .worktrees }` in the local project's `project.yaml`: relative to the project folder.\n3. `\"worktree\": { \"dir\": \"~/worktrees\" }` in the session's `settings.json`: relative to the cwd.\n4. `\"worktree\": { \"dir\": \"...\" }` in the target repo's own `<repo>/.pi/settings.json` (its main\n   checkout): relative to that repo. Read when a worktree is added.\n5. `.pi/worktree` in the local project's folder (next to `project.yaml`), else in the cwd.\n\n`~` is expanded. An invalid `worktree` entry in the session's settings stops pi with\n`[pi-agent] <message>`; an invalid one in the repo's settings fails `worktree_add`, naming the file.\n";

// src/agent-docs/index.ts
var DOCS_FLAG = "pi-agent-docs";
var TOPICS = {
  overview: () => overview_default,
  project: () => project_default,
  "project-state": () => project_state_default,
  scenario: () => `${scenario_default.trimEnd()}

${scenarioTable()}`,
  subagent: () => `${subagent_default.trimEnd()}

${roleTable()}`,
  worktree: () => worktree_default
};
var TOPIC_NAMES = Object.keys(TOPICS);
var codes = (names) => names?.length ? names.map((n) => `\`${n}\``).join(", ") : "none";
function scenarioTable() {
  const rows = scenarioNames().map((name) => {
    const s = getScenario(name);
    return `| \`${name}\` | ${s.tools.join(", ")} | ${codes(s.roles)} |`;
  });
  return ["## Registered scenarios", "", "| Name | Tools | Roles it may spawn |", "|---|---|---|", ...rows, ""].join("\n");
}
function roleTable() {
  const rows = roleNames().map((name) => {
    const r = getRole(name);
    return `| \`${name}\` | ${r.description} | \`${r.detailKind}\` |`;
  });
  return ["## Registered roles", "", "| Name | Description | detailKind |", "|---|---|---|", ...rows, ""].join("\n");
}
function docsRequest(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") return void 0;
    if (arg.startsWith(`--${DOCS_FLAG}=`)) return arg.slice(DOCS_FLAG.length + 3);
    if (arg === `--${DOCS_FLAG}`) {
      const next = argv[i + 1];
      return next !== void 0 && !next.startsWith("-") && !next.startsWith("@") ? next : true;
    }
  }
  return void 0;
}
function renderDocs(topic) {
  const name = topic === true || topic === "" ? "overview" : topic;
  const render = Object.hasOwn(TOPICS, name) ? TOPICS[name] : void 0;
  if (!render) return { error: `Unknown docs topic "${name}" (known: ${TOPIC_NAMES.join(", ")})` };
  const text = render().trimEnd();
  return { text: `${text}
` };
}
function writeAll(fd, text) {
  const buf = Buffer.from(text);
  for (let off = 0; off < buf.length; ) {
    try {
      off += writeSync(fd, buf, off);
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
    }
  }
}
var processIo = {
  out: (text) => writeAll(1, text),
  err: (text) => writeAll(2, text),
  exit: (code) => process.exit(code)
};
function agentDocs(pi, argv = process.argv.slice(2), io = processIo) {
  pi.registerFlag(DOCS_FLAG, {
    type: "string",
    description: `Print pi-agent usage docs and exit. Topics: ${TOPIC_NAMES.join(", ")}. Read before using --project or --scenario`
  });
  const topic = docsRequest(argv);
  if (topic === void 0) return;
  const docs = renderDocs(topic);
  if ("error" in docs) {
    io.err(`[pi-agent] ${docs.error}
`);
    io.exit(2);
    return;
  }
  io.out(docs.text);
  io.exit(0);
}
export {
  DOCS_FLAG,
  TOPIC_NAMES,
  agentDocs as default,
  docsRequest,
  renderDocs,
  roleTable,
  scenarioTable
};
//# sourceMappingURL=agent-docs.js.map
