import type { ProjectManifest } from "./project.ts";

/**
 * Names shared by the extensions: CLI flags, `pi.events` channels and the custom entry types
 * they write to the session file.
 */

/**
 * Extension CLI flag selecting the scenario (`pi --scenario <name>`). Registered by the scenario
 * profile extension only (pi rejects a flag registered by two extensions); it announces the
 * scenario on SCENARIO_CHANNEL.
 */
export const SCENARIO_FLAG = "scenario";

/**
 * `pi.events` channel: the scenario profile extension emits `ScenarioSelected` at every session
 * start with a valid `--scenario` (the subagent child and context view listen).
 */
export const SCENARIO_CHANNEL = "pi-agent.scenario";

export interface ScenarioSelected {
  name: string;
}

/**
 * Extension CLI flag selecting a subagent's role (`pi --role <name>`), accepted only in a
 * subagent (PI_AGENT_SUBAGENT=1): the leader starts its child with it. Registered by the scenario
 * profile extension, which announces the role on ROLE_CHANNEL.
 */
export const ROLE_FLAG = "role";

/**
 * `pi.events` channel: the scenario profile extension emits `RoleSelected` at every session start
 * with a valid `--role` (the subagent child and context view listen).
 */
export const ROLE_CHANNEL = "pi-agent.role";

export interface RoleSelected {
  name: string;
}

/**
 * Project extension CLI flag: folder with `project.yaml` (`pi --project <dir>`) or a repository
 * pinned to a tag (`pi --project <repo-url>@<tag>[:<path>]`, see `parseProjectFlag` in
 * project-source.ts). Wins over the project entry in settings.json (`project`).
 */
export const PROJECT_FLAG = "project";

/**
 * Tool the project extension registers to read a remote project's files (workflows, docs).
 * Active only with a remote project.
 */
export const PROJECT_READ = "project_read";

/**
 * `pi.events` channel: the project extension emits `ProjectAnnounced` at session start (after
 * loading) and on every prompt (once it knows whether block B is used). Read by the context view
 * extension (`/context`).
 */
export const PROJECT_CHANNEL = "pi-agent.project";

export interface ProjectAnnounced {
  /** The project manifest, if any. `dir`: its folder, or `<repo>@<tag>` for a remote project. */
  project?: { name: string; dir: string };
  /** Block B as it is in the system prompt; "" when not (yet) applied. */
  block: string;
  /**
   * Names of the prompt sections block B is made of (keys of pi's `SystemMessage.sections`),
   * announced also before a prompt applied them, so a recorded prompt (resumed session) can be
   * split. Optional: older announcements have none.
   */
  sections?: string[];
  /**
   * The project's `skills.include` from project.yaml; undefined without a project or without
   * that key (then the project does not change the skills). Read by the scenario profile
   * extension, which selects the skills.
   */
  skills?: string[];
  /** A local project's folder (absolute); undefined for a remote project or none. Read by the worktree extension. */
  folder?: string;
  /** The project setting's `worktreeDir`, resolved to an absolute path; undefined when not set. Read by the worktree extension. */
  worktreeDir?: string;
  /** A local project's `worktrees.dir` from project.yaml, resolved to an absolute path; undefined when not set. Read by the worktree extension. */
  worktreesDir?: string;
  /** A local project's `repos` (absolute paths, cloned or not); undefined for a remote project or none. Read by the worktree extension. */
  repos?: Array<{ name: string; path: string }>;
}

/**
 * `pi.events` channel: another extension (project-state's `project_repo_add`) changed the local
 * project's project.yaml repos. The project extension takes the new list and announces it
 * (PROJECT_CHANNEL), as after `/project add`. Data: `ProjectReposChanged`.
 */
export const PROJECT_REPOS_CHANGED_CHANNEL = "pi-agent.project.repos-changed";

export interface ProjectReposChanged {
  /** The local project folder whose project.yaml changed. */
  folder: string;
  /** project.yaml's repos as loaded after the change. */
  repos: ProjectManifest["repos"];
}

/**
 * `pi.events` channel: the scenario profile extension emits `SkillsAnnounced` at session start
 * (and again once the project's skills are known): the skills the session's prompts get, after
 * the scenario's and the project's selection. Read by the activation hint.
 */
export const SKILLS_CHANNEL = "pi-agent.skills";

export interface SkillsAnnounced {
  /** Skill names, in prompt order. */
  skills: string[];
  /** Names in the project's `skills.include` that are not installed (skipped). */
  missing: string[];
  /** Skill name -> its description (frontmatter), for display. */
  descriptions?: Record<string, string>;
}

/**
 * `pi.events` channel: every pi-agent extension with a `message_end` handler that replaces
 * `toolResult` messages emits `ToolResultRewriterAnnounced` from its session_start. Such a
 * handler can drop tool-ref's trailer, so tool-ref must load after it: tool-ref listens, and an
 * announcement after its own session_start ran means that extension loaded later (error entry
 * and shutdown). No pi-agent extension rewrites tool results today; this guards future ones.
 */
export const TOOL_RESULT_REWRITER_CHANNEL = "pi-agent.tool-result-rewriter";

export interface ToolResultRewriterAnnounced {
  /** Extension name, for the error message. */
  name: string;
}

/** Custom entry/message types written by the extensions. */
export const ENTRY = {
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
  parent: "pi-agent.parent",
} as const;

/** `pi.events` channel: `{ message }`, an extension could not run and is shutting pi down (shared/abort.ts). */
export const SESSION_ABORTED_CHANNEL = "pi-agent.session-aborted";

/** `pi.events` channel: the metrics extension appends a `pi-agent.metrics` entry now (if changed). */
export const METRICS_FLUSH_CHANNEL = "pi-agent.metrics.flush";

/**
 * `pi.events` channel: the session-upload extension asks the subagent extension (leader side) for
 * the session files of this session's subagents, to upload them with the leader's. With `close`
 * the session is ending: the subagent extension first stops its running children and records their
 * results (as it does on session_shutdown, only once), so every child file and the leader's file
 * are complete. Without a listener (no subagent extension, or a child) nobody replies.
 */
export const SUBAGENT_SESSIONS_CHANNEL = "pi-agent.subagent-sessions";

export interface SubagentSessionsRequest {
  /** The session is ending (`session_shutdown` reason). */
  close?: { reason: string };
  /** Called synchronously by the listener. */
  reply(sessions: Promise<SubagentSession[]>): void;
}

/** A subagent's session file. */
export interface SubagentSession {
  /** Agent ID in the leader, e.g. `a3`. */
  agentId: string;
  file: string;
}
