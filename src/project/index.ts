import { resolve } from "node:path";
import { truncateHead, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  ENTRY,
  PROJECT_CHANNEL,
  PROJECT_FLAG,
  PROJECT_READ,
  PROJECT_REPOS_CHANGED_CHANNEL,
  type ProjectAnnounced,
  type ProjectReposChanged,
} from "../shared/protocol.ts";
import {
  estimateTokens,
  loadProject,
  loadProjectFrom,
  projectRepos,
  projectWorktreesDir,
  readAgentsMdFiles,
  renderBlock,
  renderProjectSections,
  SECTION,
  type Project,
  type ProjectSections,
} from "../shared/project.ts";
import { loadJustCommands } from "../shared/just.ts";
import {
  execCli,
  parseProjectFlag,
  parseRepo,
  projectFolder,
  projectPath,
  projectSetting,
  remoteSource,
  settingSource,
  type CliRunner,
  type ProjectSetting,
} from "../shared/project-source.ts";
import { resolveFrom } from "../shared/worktree.ts";
import {
  ensureIgnoreEntries,
  execSyncCommand,
  formatSyncReport,
  ignoreTargets,
  notIgnored,
  syncRepos,
  type IgnoreOutcome,
  type SyncRunner,
} from "../shared/project-sync.ts";
import { addRepo, formatAddReport } from "../shared/project-add.ts";
import { formatMigrateReport, migrateProject } from "../shared/project-state/migrate.ts";
import { splitSystemPrompt } from "./cache-split.ts";
import { abortSession } from "../shared/abort.ts";
import {
  ALLOW_SETUP_CHANGE_CHANNEL,
  decideSetup,
  type AllowSetupChange,
  projectEntry,
  projectKey,
  projectLabel,
  PROJECT_ENTRY_VERSION,
  sameEntry,
  sessionProject,
  sessionProjectEntry,
  type ProjectEntry,
  type ProjectEntrySource,
  type ProjectIdentity,
} from "../shared/session-setup.ts";

/** A project setting's identity, without loading it. */
function settingIdentity(setting: ProjectSetting, cwd: string): ProjectIdentity {
  if (setting.type === "local") return { kind: "local", dir: resolve(cwd, setting.dir) };
  const path = projectFolder(setting);
  return { kind: "remote", provider: setting.type, repo: parseRepo(setting).repo, ...(path && { path }) };
}

/** A recorded source's identity. */
function sourceIdentity(s: ProjectEntrySource): ProjectIdentity {
  return s.kind === "local" ? s : { kind: "remote", provider: s.provider, repo: s.repo, ...(s.path && { path: s.path }) };
}

/** project_read output limits, like pi's read tool. */
const MAX_LINES = 2000;
const MAX_BYTES = 50 * 1024;

const READ_PARAMETERS = Type.Object({
  path: Type.String({ description: "File path relative to the project folder, as listed in the project sections" }),
  offset: Type.Optional(Type.Integer({ minimum: 1, description: "Line to start from (1-based)" })),
  limit: Type.Optional(Type.Integer({ minimum: 1, description: "Maximum number of lines" })),
});

export interface ProjectContextOptions {
  /** Runs gh/glab, just and the startup `git check-ignore` (tests replace it). */
  run?: CliRunner;
  /** Runs git and the custom commands of `/project sync` (tests replace it). */
  syncRun?: SyncRunner;
}

const PROJECT_USAGE = [
  "/project: show the project context and its size",
  "/project sync [name ...]: clone or update the project's repos",
  "/project add <remote> [--name <name>] [--branch <branch>] [--path <path>]: clone a repo and add it to project.yaml",
  "/project migrate [--dry-run]: move plan and goal bullet headers into front matter, turn hand-made module tables into generated blocks and regenerate the indexes (not committed)",
].join("\n");

const ADD_OPTIONS = ["--name", "--branch", "--path"] as const;

export type ProjectCommand =
  | { sub: "show" }
  | { sub: "sync"; names: string[] }
  | { sub: "add"; remote: string; name?: string; branch?: string; path?: string }
  | { sub: "migrate"; dryRun: boolean };

/**
 * `/project` arguments: no subcommand (the context), `sync` with repo names, `add` with a remote or
 * `migrate [--dry-run]`. Throws on anything else.
 */
export function parseProjectCommand(args: string): ProjectCommand {
  const words = args.trim().split(/\s+/).filter(Boolean);
  const sub = words.shift();
  if (sub === undefined) return { sub: "show" };
  if (sub === "sync") return { sub, names: [...new Set(words)] };
  if (sub === "migrate") {
    const unknown = words.filter((w) => w !== "--dry-run");
    if (unknown.length) throw new Error(`/project migrate takes only --dry-run, got ${unknown.join(" ")}`);
    return { sub, dryRun: words.length > 0 };
  }
  if (sub === "add") {
    const options: { name?: string; branch?: string; path?: string } = {};
    const remotes: string[] = [];
    for (let i = 0; i < words.length; i++) {
      const word = words[i]!;
      if (!word.startsWith("--")) {
        remotes.push(word);
        continue;
      }
      const eq = word.indexOf("=");
      const flag = eq === -1 ? word : word.slice(0, eq);
      if (!(ADD_OPTIONS as readonly string[]).includes(flag)) throw new Error(`Unknown option ${flag} for /project add`);
      const value = eq === -1 ? words[++i] : word.slice(eq + 1);
      if (value === undefined || value === "") throw new Error(`${flag} needs a value`);
      const key = flag.slice(2) as keyof typeof options;
      if (options[key] !== undefined) throw new Error(`${flag} is given twice`);
      options[key] = value;
    }
    if (remotes.length !== 1) throw new Error(remotes.length ? `/project add takes one remote, got ${remotes.join(" ")}` : "/project add needs a remote (a git URL or path)");
    return { sub, remote: remotes[0]!, ...options };
  }
  throw new Error(`Unknown subcommand "${sub}"`);
}

/**
 * Project context extension. Adds "block B" to the system
 * prompt: the project's sections from `project.yaml` and the `AGENTS.md` files of the workspace
 * and its parent folders, up to the filesystem root (readAgentsMdFiles).
 * Both are read once per session, so block B stays byte-identical for the whole session (and
 * across sessions while the files don't change).
 *
 * The project comes from `--project <dir>` (a local folder) or, without the flag, from the
 * `project` entry in pi's settings.json: `type` `local` (a folder; a relative `dir` is
 * resolved against the session cwd) or `github` / `gitlab` (a repository pinned to a tag, read
 * with the logged-in `gh` / `glab`). A remote project's workflows and docs are read with the
 * `project_read` tool, active only then.
 *
 * Commands: the recipes of the workspace's and the project's justfiles, each listed with the
 * full command that runs it in the workspace (shared/just.ts). No environment is changed.
 *
 * Repos (project.yaml `repos`, local projects only): `/project sync [name ...]` clones or
 * updates them and appends missing entries to the project repo's `.gitignore` / `.ignore`
 * (shared/project-sync.ts). At session start, when a repo path or project.yaml's worktree folder
 * (inside the project folder) is not git-ignored, a warning points to `/project sync`.
 * `/project add <remote> [--name] [--branch] [--path]` clones a repo, appends its entry to
 * project.yaml (comments and formatting kept), adds its ignore entries and updates the session's
 * repos (shared/project-add.ts).
 * `/project migrate [--dry-run]` converts a project folder's plan and goal bullet headers to front
 * matter and regenerates the indexes, reporting per file; it never commits (shared/project-state/migrate.ts).
 *
 * pi places extension sections after skills and `<cwd>`, which is where block B belongs.
 * Must load after the scenario-profile extension (its `<rules>` section belongs in block A);
 * scenario-profile checks this from the announcement sent at session start.
 *
 * Context files (pi's AGENTS.md/CLAUDE.md discovery, see `-nc`):
 * - With a project, pi's context files are dropped from every prompt (as if `-nc`): the
 *   project decides the context, and the AGENTS.md files (workspace and parents) are in block B instead.
 * - Without a project, if pi loaded context files, the extension leaves them to pi and adds no
 *   sections. Only the commands (the cwd's justfile recipes), if any, are appended to pi's
 *   context files, as one more file (the justfile's path, the commands section's text), so they
 *   render last in pi's `<project_context>`.
 * - Without a project and with no context files from pi (`-nc`), the
 *   AGENTS.md files (workspace and parents) alone are block B.
 */
export function createProjectContext(options: ProjectContextOptions = {}) {
  const run = options.run ?? execCli;
  const syncRun = options.syncRun ?? execSyncCommand;
  return function projectContext(pi: ExtensionAPI) {
    pi.registerFlag(PROJECT_FLAG, {
      type: "string",
      description:
        "Project to load: a folder with project.yaml, or a repository pinned to a tag, [github:|gitlab:]<repo-url>@<tag>[:<path>] " +
        "(https or ssh URL). Adds its rules, commands, CLI tools, workflows and docs to the system prompt",
    });
    /** --allow-setup-change, owned by the scenario-profile extension (sent before our session_start). */
    let allowSetupChange = false;
    pi.events.on(ALLOW_SETUP_CHANGE_CHANNEL, (data) => void (allowSetupChange = (data as AllowSetupChange).allow === true));

    /** A recorded project, as it was: a local folder, or the repository at the recorded commit. */
    const loadRecorded = async (s: ProjectEntrySource) => {
      if (s.kind === "local") return loadProject(s.dir);
      const setting = { type: s.provider, repo: s.repo, tag: s.tag, ...(s.path && { path: s.path }) };
      return loadProjectFrom(await remoteSource(setting, run, s.commit));
    };

    let project: Project | undefined;
    let sections: ProjectSections = {};
    let block = "";
    /** Whether the last prompt got block B (false: no project, pi loads its own context files). */
    let applied = false;
    /** Without a project: the commands, appended to pi's context files when block B is not used. */
    let commandsFile: { path: string; content: string } | undefined;
    /** A startup error in the TUI, printed on shutdown. */
    let startupError: string | undefined;
    /** `project.worktreeDir` from settings.json, resolved (for the worktree extension). */
    let worktreeDir: string | undefined;

    /** Block B goes into the prompt unless there is no project and pi loaded context files. */
    const usesBlock = (piContextFiles: number) => project !== undefined || piContextFiles === 0;
    const remote = () => (project?.source.kind === "remote" ? project.source : undefined);
    /** The project when it is a local folder. */
    const local = () => (project?.dir !== undefined ? { dir: project.dir, manifest: project.manifest } : undefined);

    /** Tell the context view (`/context`) what this extension adds. */
    const announce = () =>
      pi.events.emit(PROJECT_CHANNEL, {
        project: project && { name: project.manifest.name, dir: project.source.label },
        block: applied ? block : "",
        sections: Object.keys(sections),
        ...(project?.manifest.skills && { skills: [...project.manifest.skills.include] }),
        ...(project?.dir !== undefined && { folder: project.dir }),
        ...(worktreeDir !== undefined && { worktreeDir }),
        ...(local() && {
          ...(projectWorktreesDir(local()!) !== undefined && { worktreesDir: projectWorktreesDir(local()!) }),
          repos: projectRepos(local()!).map((r) => ({ name: r.name, path: r.path })),
        }),
      } satisfies ProjectAnnounced);

    /**
     * project_read exists only with a remote project. Then it is registered with "codemode"
     * exposure and activated: declared to the model as a direct tool and callable from codemode
     * scripts, also with codemode.mode "only" (which hides only active tools with "direct"
     * exposure). Otherwise it is "hidden": pi lets scripts call (and codemode lists) a "codemode"
     * tool whenever it is registered, active or not, so without a remote project it would show up
     * in every session and change codemode's description.
     */
    let exposure: "hidden" | "codemode" = "hidden";
    const updateTools = () => {
      const wanted = remote() ? "codemode" : "hidden";
      if (wanted !== exposure) {
        exposure = wanted;
        pi.registerTool({ ...readTool, exposure });
      }
      const active = pi.getActiveTools();
      if (active.includes(PROJECT_READ) === (wanted === "codemode")) return;
      const others = active.filter((name) => name !== PROJECT_READ);
      pi.setActiveTools(wanted === "codemode" ? [...others, PROJECT_READ] : others);
    };

    const readTool = {
      name: PROJECT_READ,
      label: "Project: read",
      description:
        "Read a file of the project (its workflows and docs) from the project repository, at the version pinned for this run. " +
        `Output is limited to ${MAX_LINES} lines or ${MAX_BYTES / 1024}KB; use offset/limit for more.`,
      parameters: READ_PARAMETERS,
      annotations: { readOnlyHint: true },
      async execute(_id: string, params: { path: string; offset?: number; limit?: number }) {
        const source = remote();
        if (!source) throw new Error("This session has no remote project.");
        const path = projectPath(params.path);
        if (path === undefined) throw new Error(`${params.path}: not a path inside the project`);
        const content = await source.read(path);
        if (content === undefined) throw new Error(`${path}: no such file in the project (${source.label})`);
        const lines = content.split("\n");
        const start = (params.offset ?? 1) - 1;
        if (start > 0 && start >= lines.length) throw new Error(`offset ${params.offset} is beyond the end of ${path} (${lines.length} lines)`);
        const selected = lines.slice(start, params.limit ? start + params.limit : undefined).join("\n");
        const t = truncateHead(selected, { maxLines: MAX_LINES, maxBytes: MAX_BYTES });
        const end = start + t.outputLines;
        let text = t.content;
        if (t.truncated) text += `\n\n[Showing lines ${start + 1}-${end} of ${lines.length}. Use offset=${end + 1} to continue.]`;
        else if (params.limit && start + params.limit < lines.length) {
          text += `\n\n[${lines.length - start - params.limit} more lines. Use offset=${start + params.limit + 1} to continue.]`;
        }
        return { content: [{ type: "text" as const, text }], details: { path, commit: source.remote!.commit } };
      },
    };
    pi.registerTool({ ...readTool, exposure });

    pi.on("session_start", async (event, ctx) => {
      const flag = pi.getFlag(PROJECT_FLAG);
      worktreeDir = undefined;
      try {
        // The process's project: the flag (a folder or a remote) wins; otherwise the project entry in settings.json, if any.
        const fromFlag = typeof flag === "string" && flag !== "" ? parseProjectFlag(flag) : undefined;
        const setting = fromFlag === undefined ? projectSetting(pi.getSettings()) : undefined;
        const chosen = fromFlag ?? setting;
        const current: ProjectIdentity | undefined = chosen && settingIdentity(chosen, ctx.cwd);
        // The session's setup is fixed (shared/session-setup.ts): recorded project vs the process's.
        const recordedEntry = sessionProject(ctx.sessionManager.getEntries());
        const recorded = recordedEntry && sourceIdentity(recordedEntry.source);
        const decision = decideSetup({
          what: "project",
          reason: event.reason,
          recorded,
          current,
          key: projectKey,
          label: projectLabel,
          allowChange: allowSetupChange,
        });
        if ("error" in decision) throw new Error(decision.error);
        const usesSetting = decision.use === "current" ? setting !== undefined : !!current && setting !== undefined && projectKey(current) === projectKey(recorded!);
        if (decision.use === "recorded") {
          project = await loadRecorded(recordedEntry!.source);
          if (ctx.hasUI && (!current || projectKey(current) !== projectKey(recorded!))) {
            ctx.ui.notify(`[pi-agent] Project ${recordedEntry!.name} (${projectLabel(recorded!)}), as recorded in this session`, "info");
          }
        } else {
          project = chosen ? await loadProjectFrom(await settingSource(chosen, ctx.cwd, run)) : undefined;
        }
        // Relative: against a local project's folder, else the cwd.
        if (usesSetting && setting?.worktreeDir) worktreeDir = resolveFrom(project?.dir ?? ctx.cwd, setting.worktreeDir);
        // Without just installed there are no commands: warn and go on.
        const warn = (message: string) =>
          ctx.mode === "tui" ? ctx.ui.notify(`[pi-agent] ${message}`, "warning") : console.error(`[pi-agent] warning: ${message}`);
        const just = await loadJustCommands({ cwd: ctx.cwd, project, run, warn });
        await warnNotIgnored(warn);
        sections = renderProjectSections({ cwd: ctx.cwd, project, agentsMd: await readAgentsMdFiles(ctx.cwd), just });
        block = renderBlock(sections);
        const commands = sections[SECTION.commands];
        commandsFile = !project && commands && just ? { path: just.sources[0]!.justfile, content: commands } : undefined;
        applied = false;
        updateTools();
        announce();
        const last = sessionProjectEntry(ctx.sessionManager.getEntries());
        if (project) {
          const entry = projectEntry(project);
          if (!sameEntry(last, entry)) pi.appendEntry<ProjectEntry>(ENTRY.project, entry);
        } else if (last && last.name !== null) {
          // Only after --allow-setup-change dropped a recorded project.
          pi.appendEntry<ProjectEntry>(ENTRY.project, { version: PROJECT_ENTRY_VERSION, name: null });
        }
      } catch (err) {
        project = undefined;
        updateTools();
        // Startup entries are not streamed in --mode json, so also tell stderr. The TUI would
        // paint over a line written now, so there it is printed once the TUI has stopped.
        const message = (err as Error).message;
        if (ctx.mode === "tui") startupError = message;
        else console.error(`[pi-agent] ${message}`);
        abortSession(pi, ctx, message);
      }
    });

    /** The ignore targets of the local project (its repos and project.yaml's worktree folder inside it). */
    const targets = (p: { dir: string; manifest: Project["manifest"] }) => ignoreTargets(p.dir, projectRepos(p), projectWorktreesDir(p));

    /** Warns when a repo path or the worktree folder is not git-ignored in the project repo; never fails. */
    const warnNotIgnored = async (warn: (message: string) => void) => {
      const p = local();
      if (!p) return;
      const missing = await notIgnored(run, p.dir, targets(p)).catch(() => undefined);
      if (!missing?.length) return;
      warn(
        `Not git-ignored in the project repo ${p.dir}: ${missing.join(", ")}. Run /project sync to add them to .gitignore (and the repos to .ignore), then commit.`,
      );
    };

    /** `/project sync`: clone or update the (named) repos, then the ignore entries; one summary at the end. */
    const sync = async (names: string[], ctx: { ui: { notify(message: string, level?: "info" | "warning" | "error"): void } }) => {
      if (!project) {
        ctx.ui.notify("No project: /project sync needs a local project folder (--project <dir>).", "error");
        return;
      }
      const p = local();
      if (!p) {
        ctx.ui.notify(`${project.source.label} is a remote project: /project sync works only with a local project folder.`, "warning");
        return;
      }
      const repos = projectRepos(p);
      const unknown = names.filter((n) => !repos.some((r) => r.name === n));
      if (unknown.length) {
        const known = repos.length ? `known: ${repos.map((r) => r.name).join(", ")}` : "the project has no repos";
        ctx.ui.notify(`Unknown repo${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")} (${known}).`, "error");
        return;
      }
      const selected = names.length ? repos.filter((r) => names.includes(r.name)) : repos;
      if (selected.length) ctx.ui.notify(`Syncing ${selected.length} repo${selected.length > 1 ? "s" : ""} of ${project.manifest.name}…`, "info");
      const results = await syncRepos(selected, p.dir, syncRun);
      let ignore: IgnoreOutcome;
      try {
        const inRepo = await syncRun("git", ["-C", p.dir, "rev-parse", "--is-inside-work-tree"]).then(
          () => true,
          () => false,
        );
        // Always every repo of the project, not only the synced ones.
        ignore = inRepo ? { kind: "done", ...(await ensureIgnoreEntries(p.dir, targets(p))) } : { kind: "not-a-repo" };
      } catch (err) {
        ignore = { kind: "failed", message: (err as Error).message };
      }
      const failed = results.some((r) => r.status === "failed") || ignore.kind === "failed";
      ctx.ui.notify(formatSyncReport(p.dir, results, ignore), failed ? "warning" : "info");
    };

    /**
     * `/project add`: clone (or adopt) the repo, append its project.yaml entry and ignore entries.
     * The session takes the new repo list (announced to the worktree extension); block B is
     * not rendered again, so the prompt stays the same.
     */
    const add = async (
      command: Extract<ProjectCommand, { sub: "add" }>,
      ctx: { cwd: string; ui: { notify(message: string, level?: "info" | "warning" | "error"): void } },
    ) => {
      if (!project) {
        ctx.ui.notify("No project: /project add needs a local project folder (--project <dir>).", "error");
        return;
      }
      const p = local();
      if (!p) {
        ctx.ui.notify(`${project.source.label} is a remote project: /project add works only with a local project folder.`, "warning");
        return;
      }
      const { sub: _, ...request } = command;
      try {
        const result = await addRepo(p.dir, { ...request, cwd: ctx.cwd }, syncRun);
        project = { ...project, manifest: { ...project.manifest, repos: result.project.manifest.repos } };
        announce();
        ctx.ui.notify(`${formatAddReport(p.dir, result)}\nThis session knows the new repo now.`, result.ignore.kind === "failed" ? "warning" : "info");
      } catch (err) {
        ctx.ui.notify(`/project add: ${(err as Error).message}`, "error");
      }
    };

    /** Another extension changed project.yaml's repos (project_repo_add): take the new list, as after /project add. */
    pi.events.on(PROJECT_REPOS_CHANGED_CHANNEL, (data) => {
      const changed = data as ProjectReposChanged;
      if (!project || local()?.dir !== changed.folder) return;
      project = { ...project, manifest: { ...project.manifest, repos: changed.repos } };
      announce();
    });

    /** `/project migrate`: bullet headers to front matter, per-plan READMEs removed, indexes generated; the user commits. */
    const migrate = async (dryRun: boolean, ctx: { ui: { notify(message: string, level?: "info" | "warning" | "error"): void } }) => {
      if (!project) {
        ctx.ui.notify("No project: /project migrate needs a local project folder (--project <dir>).", "error");
        return;
      }
      const p = local();
      if (!p) {
        ctx.ui.notify(`${project.source.label} is a remote project: /project migrate works only with a local project folder.`, "warning");
        return;
      }
      try {
        const result = await migrateProject(p.dir, projectRepos(p), { dryRun });
        ctx.ui.notify(formatMigrateReport(result), result.entries.some((e) => e.action === "skipped") ? "warning" : "info");
      } catch (err) {
        ctx.ui.notify(`/project migrate: ${(err as Error).message}`, "error");
      }
    };

    // Interactive quit stops the TUI before emitting session_shutdown.
    pi.on("session_shutdown", () => {
      if (startupError === undefined) return;
      console.error(`[pi-agent] ${startupError}`);
      startupError = undefined;
    });

    // Set on every prompt (pi rebuilds the options from its base each time); the content never
    // changes within a session, so pi sees no delta.
    pi.on("before_agent_start", (event) => {
      const options = event.systemPromptOptions;
      applied = usesBlock(options.contextFiles?.length ?? 0);
      announce();
      if (!applied) {
        if (commandsFile) options.contextFiles = [...(options.contextFiles ?? []), commandsFile];
        return;
      }
      if (project) options.contextFiles = [];
      Object.assign(options.sections, sections);
    });

    // Separate cache markers for A (shared by all projects) and B (this project).
    pi.on("before_provider_request", (event) =>
      applied ? splitSystemPrompt(event.payload, block) : undefined,
    );

    pi.registerCommand("project", {
      description:
        "Show the project context in the system prompt (block B) and its size; /project sync [name ...] clones or updates the project's repos; " +
        "/project add <remote> [--name <name>] [--branch <branch>] [--path <path>] clones a repo and adds it to project.yaml; " +
        "/project migrate [--dry-run] moves plan and goal bullet headers into front matter",
      getArgumentCompletions: (prefix) => {
        if (!prefix.includes(" ")) {
          const subs = ["sync", "add", "migrate"].filter((s) => s.startsWith(prefix)).map((s) => ({ value: `${s} `, label: s }));
          return subs.length ? subs : null;
        }
        const cut = prefix.lastIndexOf(" ");
        const head = prefix.slice(0, cut + 1);
        const word = prefix.slice(cut + 1);
        if (/^migrate\s/.test(prefix)) return "--dry-run".startsWith(word) && !head.includes("--dry-run") ? [{ value: `${head}--dry-run`, label: "--dry-run" }] : null;
        if (/^add\s/.test(prefix)) {
          if (!word.startsWith("-")) return null;
          const typed = head.trim().split(/\s+/);
          const items = ADD_OPTIONS.filter((o) => o.startsWith(word) && !typed.includes(o)).map((o) => ({ value: `${head}${o} `, label: o }));
          return items.length ? items : null;
        }
        if (!/^sync\s/.test(prefix)) return null;
        const typed = head.trim().split(/\s+/).slice(1);
        const p = local();
        const items = (p ? projectRepos(p) : [])
          .filter((r) => r.name.startsWith(word) && !typed.includes(r.name))
          .map((r) => ({ value: `${head}${r.name}`, label: r.name, description: r.relPath }));
        return items.length ? items : null;
      },
      handler: async (args, ctx) => {
        let parsed: ReturnType<typeof parseProjectCommand>;
        try {
          parsed = parseProjectCommand(args);
        } catch (err) {
          ctx.ui.notify(`${(err as Error).message}\n${PROJECT_USAGE}`, "error");
          return;
        }
        if (parsed.sub === "sync") {
          await sync(parsed.names, ctx);
          return;
        }
        if (parsed.sub === "add") {
          await add(parsed, ctx);
          return;
        }
        if (parsed.sub === "migrate") {
          await migrate(parsed.dryRun, ctx);
          return;
        }
        const piContextFiles = ctx.getSystemPromptOptions().contextFiles?.length ?? 0;
        if (!usesBlock(piContextFiles)) {
          const appended = commandsFile ? `; the commands (~${estimateTokens(commandsFile.content)} tokens) are appended to them as ${commandsFile.path}` : "";
          ctx.ui.notify(`No project context: no project, pi loads its own context files (${piContextFiles})${appended}.`, "info");
          return;
        }
        const names = Object.keys(sections);
        if (names.length === 0) {
          ctx.ui.notify("No project context: no project and no AGENTS.md in the workspace.", "info");
          return;
        }
        const r = remote()?.remote;
        const lines = [
          project
            ? `Project: ${project.manifest.name} (${project.source.label}${r ? ` = ${r.commit.slice(0, 12)}` : ""}); pi's context files are off`
            : "Project: none (AGENTS.md only)",
          ...names.map((name) => `  <${name}>  ~${estimateTokens(sections[name])} tokens`),
          `Block B total: ~${estimateTokens(block)} tokens`,
        ];
        ctx.ui.notify(lines.join("\n"), "info");
      },
    });
  };
}

export default createProjectContext();
