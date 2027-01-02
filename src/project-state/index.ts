import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  PROJECT_CHANNEL,
  PROJECT_REPOS_CHANGED_CHANNEL,
  ROLE_CHANNEL,
  SCENARIO_CHANNEL,
  type ProjectAnnounced,
  type ProjectReposChanged,
  type RoleSelected,
  type ScenarioSelected,
} from "../shared/protocol.ts";
import { loadProject, PROJECT_FILE, projectRepos, projectWorktreesDir, type ProjectManifest } from "../shared/project.ts";
import { addRepo, formatAddReport } from "../shared/project-add.ts";
import {
  ensureIgnoreEntries,
  errorTail,
  execSyncCommand,
  formatSyncReport,
  ignoreTargets,
  syncRepos,
  type IgnoreOutcome,
  type SyncRunner,
} from "../shared/project-sync.ts";
import { fixProject } from "../shared/project-state/index.ts";
import { SUBAGENT_ENV } from "../subagent/protocol.ts";
import { commitPaths, requireGitRepo } from "./commit.ts";
import {
  checkFindings,
  createGoal,
  createPlan,
  formatFindings,
  formatState,
  stateSummary,
  MAX_UPDATES,
  updateState,
  type Project,
  type WriteResult,
} from "./ops.ts";

export const TOOL = {
  state: "project_state",
  check: "project_check",
  fix: "project_fix",
  update: "project_update",
  goalCreate: "goal_create",
  planCreate: "plan_create",
  repoAdd: "project_repo_add",
  sync: "project_sync",
} as const;

/** Active in every session with a local project. */
export const READ_TOOLS: readonly string[] = [TOOL.state, TOOL.check];
/** Opt-in: a scenario's tools list turns them on, or this extension when no scenario runs at the top level. */
export const WRITE_TOOLS: readonly string[] = [TOOL.fix, TOOL.update, TOOL.goalCreate, TOOL.planCreate, TOOL.repoAdd, TOOL.sync];
const ALL_TOOLS = [...READ_TOOLS, ...WRITE_TOOLS];

export interface ProjectStateOptions {
  /** Runs git and the sync commands (tests replace it). */
  run?: SyncRunner;
  /** Tells a subagent (SUBAGENT_ENV=1) from a top-level session (default: process.env). */
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** For the codename words. */
  random?: () => number;
  /** Waits between commit retries. */
  sleep?: (ms: number) => Promise<void>;
}

type Text = { content: Array<{ type: "text"; text: string }>; details: unknown };
const result = (text: string, details: unknown): Text => ({ content: [{ type: "text", text }], details });

const str = (description: string) => Type.String({ description });
const optStr = (description: string) => Type.Optional(Type.String({ description }));

const STATE_PARAMS = Type.Object({
  goal: optStr("Only this goal (its folder name, e.g. 2027-01-project-state-tools) and its plans"),
  repo: optStr("Only this repo (a repos[].name of project.yaml): its plans and clone"),
});
const NO_PARAMS = Type.Object({});
const UPDATE_TARGET = Type.Object(
  {
    goal: optStr("Goal folder name; alone: the goal itself"),
    milestone: optStr("Milestone id of the goal"),
    plan: optStr('Plan as "<repo>/<codename>"; alone: its design'),
    module: optStr("Module (plan/<module>.md) of the plan"),
  },
  { description: "What to change: {goal}, {goal, milestone}, {plan} or {plan, module}" },
);
const UPDATE_FIELDS = {
  status: optStr("New status (goal: active, done, dropped; milestone: planned, active, done, dropped; plan/module: draft, ready, implementing, implemented, blocked, dropped)"),
  decision: optStr("A decision (with its reason) appended under ## Decisions of the goal"),
  repo: Type.Optional(
    Type.Object(
      { name: str("repos[].name of project.yaml"), need: optStr("What the goal needs there (required for a new row)"), plan: optStr("Codename of its plan in plans/<name>/") },
      { description: "Adds or updates the goal's repos[] row for this repo" },
    ),
  ),
};
const UPDATE_PARAMS = Type.Object({
  target: Type.Optional(UPDATE_TARGET),
  ...UPDATE_FIELDS,
  updates: Type.Optional(
    Type.Array(Type.Object({ target: UPDATE_TARGET, ...UPDATE_FIELDS }), {
      minItems: 1,
      maxItems: MAX_UPDATES,
      description:
        "Several changes in one call and one commit, applied in order (each sees the ones before it, e.g. a module implementing then implemented, " +
        "or the modules then their design implemented); all or nothing. Instead of target/status/decision/repo, not with them.",
    }),
  ),
});
const GOAL_CREATE_PARAMS = Type.Object({
  slug: str("2-5 kebab-case words saying what the goal is; the folder becomes goals/<YYYY-MM>-<slug>/"),
  title: str("The goal's title (# heading)"),
  goal: str("What and why, 2-5 lines"),
  done_when: Type.Array(Type.String(), { minItems: 1, description: "Checkable criteria" }),
  repos: Type.Optional(Type.Array(Type.Object({ name: str("repos[].name of project.yaml"), need: str("What the goal needs there, one line") }))),
});
const PLAN_CREATE_PARAMS = Type.Object({
  repo: str("repos[].name of project.yaml the plan changes"),
  title: str("What the change is; the design's heading becomes <repo>: <title>"),
  goal: optStr("Goal folder name the plan belongs to; its repos[] row gets the plan"),
  codename: optStr("<YYYY-MM>-<adjective>-<noun>; default: a free one"),
  based_on: Type.Optional(Type.Array(Type.String(), { description: "based_on entries; default <repo>@<HEAD of the clone>" })),
  modules: Type.Array(
    Type.Object({
      name: str("Module name (plan/<name>.md)"),
      role: optStr("Role that executes it (default code-writer)"),
      summary: optStr("One line: what the module is or the question it answers (shown in the design's generated modules table)"),
    }),
  ),
});
const REPO_ADD_PARAMS = Type.Object({
  remote: str("Git remote: ssh, https or file URL, user@host:path, or a local path"),
  name: optStr("Repo name (default: the remote's last path segment without .git)"),
  branch: optStr("Branch to clone and keep up to date"),
  path: optStr("Path in the project folder (default repos/<name>)"),
});
const SYNC_PARAMS = Type.Object({
  names: Type.Optional(Type.Array(Type.String(), { description: "Repo names to sync (default: all)" })),
});

/**
 * Project state tools (plan tools.md of 2027-01-steady-ledger): read and change the project
 * folder's goals and plans through src/shared/project-state.
 *
 * The project comes from the project extension's announcement (PROJECT_CHANNEL; this extension
 * loads right after it); project.yaml is read again on every call, so repos added later count.
 *
 * Activation (pi's active tool set is what the model sees):
 * - no project, or a remote one: every tool is inactive (execute refuses too);
 * - a local project: `project_state` and `project_check` are active;
 * - write tools are registered inactive (`defaultActive: false`, like ask_user): a scenario that
 *   lists them turns them on (scenario-profile's session_start, before ours). At the top level
 *   without a scenario (a human is there) this extension turns them on; a subagent
 *   (SUBAGENT_ENV=1, running a role) never gets them unless its role lists them.
 * Write tools refuse a project folder that is not in git, and commit what they wrote (commit.ts).
 */
export function createProjectState(options: ProjectStateOptions = {}) {
  const run = options.run ?? execSyncCommand;
  const now = options.now ?? (() => new Date());
  return function projectState(pi: ExtensionAPI): void {
    const subagent = (options.env ?? process.env)[SUBAGENT_ENV] === "1";
    /** The last project announcement. */
    let announced: ProjectAnnounced | undefined;
    /** Profile announcements of the session start in progress (scenario-profile's session_start runs before ours). */
    let pendingScenario: string | undefined;
    let pendingRole: string | undefined;
    /** This session's scenario or role, for the commit trailer. */
    let profile: string | undefined;
    /** Turn the write tools on: no scenario, top level. */
    let auto = false;
    let started = false;
    let appliedKey: string | undefined;

    const projectKey = () => announced?.folder ?? (announced?.project ? "remote" : "none");

    const apply = () => {
      appliedKey = projectKey();
      const local = announced?.folder !== undefined;
      const active = pi.getActiveTools();
      const next = active.filter((n) => !ALL_TOOLS.includes(n) || (local && WRITE_TOOLS.includes(n)));
      if (local) for (const n of [...READ_TOOLS, ...(auto ? WRITE_TOOLS : [])]) if (!next.includes(n)) next.push(n);
      if (next.length !== active.length || next.some((n, i) => n !== active[i])) pi.setActiveTools(next);
    };

    pi.events.on(SCENARIO_CHANNEL, (data) => void (pendingScenario = (data as ScenarioSelected).name));
    pi.events.on(ROLE_CHANNEL, (data) => void (pendingRole = (data as RoleSelected).name));
    pi.events.on(PROJECT_CHANNEL, (data) => {
      announced = data as ProjectAnnounced;
      // Loaded before the project extension, or a project that changed: follow it.
      if (started && projectKey() !== appliedKey) apply();
    });

    pi.on("session_start", () => {
      profile = pendingScenario ?? pendingRole;
      auto = !subagent && pendingScenario === undefined;
      pendingScenario = pendingRole = undefined;
      started = true;
      apply();
    });

    /** The local project, read again from project.yaml. */
    const current = async (): Promise<Project & { manifest: ProjectManifest }> => {
      const dir = announced?.folder;
      if (dir === undefined) {
        throw new Error(
          announced?.project
            ? `${announced.project.dir} is a remote project: the project state tools work with a local project folder only.`
            : "No project: the project state tools need a local project folder (--project <dir>).",
        );
      }
      const p = (await loadProject(dir))!;
      return { dir, repos: projectRepos({ dir, manifest: p.manifest }), manifest: p.manifest };
    };

    /** Commits a write's paths; a failed commit throws, saying the files stay written. */
    const commit = async (ctx: ExtensionContext, dir: string, paths: readonly string[], message: string, body?: readonly string[]) => {
      try {
        return await commitPaths({ dir, paths, message, ...(body && { body }), agent: profile ?? "pi", sessionId: ctx.sessionManager.getSessionId() }, { run, ...(options.sleep && { sleep: options.sleep }) });
      } catch (err) {
        throw new Error(`The files are written but not committed (${paths.join(", ")}): ${errorTail(err)}`);
      }
    };

    const written = async (ctx: ExtensionContext, dir: string, w: WriteResult, extra: object = {}) => {
      const sha = await commit(ctx, dir, w.paths, w.message, w.body);
      const tail = sha ? [`Committed ${sha.slice(0, 12)} "${w.message}":`, ...w.paths.map((p) => `  ${p}`)] : ["The files match the last commit: nothing committed."];
      return result([...w.summary, ...tail].join("\n"), { ...extra, paths: w.paths, ...(sha && { commit: sha }), message: w.message });
    };

    pi.registerTool({
      name: TOOL.state,
      label: "Project: state",
      description:
        "Show the project state: goals with milestones and repo rows, plans per repo with status and module roles, and the repos' clones " +
        "(branch, ahead/behind, dirty). Local project folder only.",
      parameters: STATE_PARAMS,
      defaultActive: false,
      annotations: { readOnlyHint: true },
      async execute(_id, params) {
        const p = await current();
        const summary = await stateSummary(p, params, run);
        return result(formatState(p.dir, summary), summary);
      },
    });

    pi.registerTool({
      name: TOOL.check,
      label: "Project: check",
      description:
        "Check the project state for drift (front matter, stale generated blocks, merged plan branches, status mismatches, goal repo rows, " +
        "based_on commits, broken links); changes nothing. Fixable findings can be repaired with project_fix.",
      parameters: NO_PARAMS,
      defaultActive: false,
      annotations: { readOnlyHint: true },
      async execute() {
        const p = await current();
        const { findings } = await checkFindings(p, run);
        return result(formatFindings(findings), { findings });
      },
    });

    pi.registerTool({
      name: TOOL.fix,
      label: "Project: fix",
      description:
        "Fix the mechanical drift only: a design whose branch is merged becomes implemented (with its open modules), generated blocks and " +
        "index files are regenerated. Commits the changed files (chore(project): fix drift).",
      parameters: NO_PARAMS,
      defaultActive: false,
      async execute(_id, _params, _signal, _onUpdate, ctx) {
        const p = await current();
        await requireGitRepo(p.dir, run);
        const { state, findings } = await checkFindings(p, run);
        const left = findings.filter((f) => !f.fixable);
        const rest = left.length ? `\n${left.length} finding${left.length === 1 ? "" : "s"} need${left.length === 1 ? "s" : ""} a hand (see project_check).` : "";
        if (!findings.some((f) => f.fixable)) return result(`Nothing to fix: no fixable findings; nothing committed.${rest}`, { paths: [], findings });
        const { changed } = await fixProject(p.dir, state, findings);
        if (changed.length === 0) return result(`Nothing changed; nothing committed.${rest}`, { paths: [], findings });
        const out = await written(ctx, p.dir, { paths: changed, message: "chore(project): fix drift", summary: [`Fixed ${changed.length} file${changed.length === 1 ? "" : "s"}.`] }, { findings: left });
        out.content[0]!.text += rest;
        return out;
      },
    });

    pi.registerTool({
      name: TOOL.update,
      label: "Project: update",
      description:
        "Make validated state changes and commit them: a goal, milestone, plan design or module status, a decision appended to a goal, " +
        "or a goal's repos[] row (name, need, plan). One change: target with status/decision/repo; several changes: updates[] (up to " +
        `${MAX_UPDATES}), applied in order and all or nothing, in one commit - put every change you have now in one call. ` +
        "Regenerates the generated blocks. A design becomes implemented only after its modules (earlier items of the same call count).",
      parameters: UPDATE_PARAMS,
      defaultActive: false,
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const p = await current();
        await requireGitRepo(p.dir, run);
        const w = await updateState(p, params);
        return written(ctx, p.dir, w, { items: w.items });
      },
    });

    pi.registerTool({
      name: TOOL.goalCreate,
      label: "Project: create goal",
      description:
        "Create goals/<YYYY-MM>-<slug>/GOAL.md from the template (front matter status active, the given repos rows), add its index row, and commit.",
      parameters: GOAL_CREATE_PARAMS,
      defaultActive: false,
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const p = await current();
        await requireGitRepo(p.dir, run);
        const w = await createGoal(p, params, now());
        return written(ctx, p.dir, w, { goal: w.folder });
      },
    });

    pi.registerTool({
      name: TOOL.planCreate,
      label: "Project: create plan",
      description:
        "Create plans/<repo>/<codename>/ with design.md and plan/<module>.md skeletons (front matter, status draft, summary when given), a free codename and " +
        "based_on pinned to the clone's HEAD by default; design.md gets the generated modules table (Module | Summary | Role | Status); " +
        "adds the plan to the goal's repos[] when goal is given; commits.",
      parameters: PLAN_CREATE_PARAMS,
      defaultActive: false,
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const p = await current();
        await requireGitRepo(p.dir, run);
        const w = await createPlan(p, params, { now: now(), run, ...(options.random && { random: options.random }) });
        return written(ctx, p.dir, w, { codename: w.codename });
      },
    });

    /** Paths the ignore step changed. */
    const ignorePaths = (ignore: IgnoreOutcome) =>
      ignore.kind !== "done" ? [] : [...(ignore.gitignore.length ? [".gitignore"] : []), ...(ignore.ignore.length ? [".ignore"] : [])];
    /** A report without its "commit them yourself" line. */
    const withoutCommitHint = (text: string) =>
      text
        .split("\n")
        .filter((l) => !/^Commit .* in the project repo/.test(l))
        .join("\n");

    pi.registerTool({
      name: TOOL.repoAdd,
      label: "Project: add repo",
      description:
        "/project add as a tool: clone a repo (or adopt an existing checkout of it), append it to project.yaml's repos, add its .gitignore/.ignore " +
        "lines, and commit them (chore(project): add repo <name>).",
      parameters: REPO_ADD_PARAMS,
      defaultActive: false,
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const p = await current();
        await requireGitRepo(p.dir, run);
        const r = await addRepo(p.dir, { ...params, cwd: ctx.cwd }, run);
        pi.events.emit(PROJECT_REPOS_CHANGED_CHANNEL, { folder: p.dir, repos: r.project.manifest.repos } satisfies ProjectReposChanged);
        const report = withoutCommitHint(formatAddReport(p.dir, r));
        const paths = [PROJECT_FILE, ...ignorePaths(r.ignore)];
        const out = await written(ctx, p.dir, { paths, message: `chore(project): add repo ${r.repo.name}`, summary: [report] }, { repo: r.entry, action: r.action });
        return out;
      },
    });

    pi.registerTool({
      name: TOOL.sync,
      label: "Project: sync repos",
      description:
        "/project sync as a tool: clone missing repos and update existing ones (fetch, fast-forward when safe), then add missing .gitignore/.ignore " +
        "lines and commit them (chore(project): ignore repos). names: only these repos.",
      parameters: SYNC_PARAMS,
      defaultActive: false,
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const p = await current();
        await requireGitRepo(p.dir, run);
        const names = [...new Set(params.names ?? [])];
        const unknown = names.filter((n) => !p.repos.some((r) => r.name === n));
        if (unknown.length) {
          const known = p.repos.length ? `known: ${p.repos.map((r) => r.name).join(", ")}` : "the project has no repos";
          throw new Error(`Unknown repo${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")} (${known}).`);
        }
        const selected = names.length ? p.repos.filter((r) => names.includes(r.name)) : p.repos;
        const results = await syncRepos(selected, p.dir, run);
        let ignore: IgnoreOutcome;
        try {
          ignore = { kind: "done", ...(await ensureIgnoreEntries(p.dir, ignoreTargets(p.dir, p.repos, projectWorktreesDir(p)))) };
        } catch (err) {
          ignore = { kind: "failed", message: (err as Error).message };
        }
        const report = withoutCommitHint(formatSyncReport(p.dir, results, ignore));
        const details = { results, ignore };
        const paths = ignorePaths(ignore);
        if (paths.length === 0) return result(report, { ...details, paths: [] });
        return written(ctx, p.dir, { paths, message: "chore(project): ignore repos", summary: [report] }, details);
      },
    });
  };
}

export default createProjectState();
