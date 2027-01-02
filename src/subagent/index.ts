import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Usage } from "@earendil-works/pi-ai";
import { Type, type TSchema } from "typebox";
import { footerSessionStart, setFooterPart } from "../shared/footer.ts";
import { expandHome } from "../shared/worktree.ts";
import { abortSession } from "../shared/abort.ts";
import { SCENARIO_CHANNEL, type ScenarioSelected, SUBAGENT_SESSIONS_CHANNEL, type SubagentSession, type SubagentSessionsRequest } from "../shared/protocol.ts";
import { newSessionId, PARENT_AGENT_ENV, PARENT_SESSION_ENV, parentLinkEnv } from "../shared/parent-link.ts";
import { getRole, getScenario, profileNames, roleNames, scenarioNames, type Registry, type Role, type Scenario } from "../shared/profiles/index.ts";
import { isMiddleAgent, registerChild } from "./child.ts";
import {
  type Depth,
  DEPTH_ENTRY,
  DEPTH_ENV,
  DEPTH_FLAG,
  DEPTH_SECTION,
  type DepthEntry,
  agentDepthText,
  depthForChild,
  depthSection,
  depthSetText,
  depthText,
  lastDepthEntry,
  parseDepth,
  topLevelDepth,
} from "./depth.ts";
import {
  combinedWidgetLines,
  compilePattern,
  DEFAULT_MAX_CHARS,
  formatGet,
  formatGrep,
  formatMessageGet,
  formatResidentGet,
  type GrepDoc,
  grepDocs,
  type ListItem,
  listText,
  messageHeader,
  messageLines,
  residentMessageContent,
  residentStartedText,
  resultLines,
  sentText,
  shortDuration,
  type ShownMessage,
  liveHeader,
  livePage,
  type LiveView,
  noResultPage,
  MAX_IDS,
  resultContent,
  resultHeader,
  resultPage,
  residentPage,
  roleLabel,
  statusLabel,
  statusText,
  taskPrompt,
  userStartContent,
} from "./format.ts";
import { type ManagerDeps, SubagentManager } from "./manager.ts";
import {
  agentId,
  ENTRY,
  LABEL_MAX,
  MAX_RESIDENTS,
  type MessageDetails,
  messageId,
  parseAgentId,
  recordedRole,
  parseMessageRef,
  RESIDENT_ENTRY,
  RESIDENT_IDLE_MS,
  type ResidentSendRecord,
  type ResidentStartRecord,
  residentMessageId,
  SUBAGENT_ID_ENV,
  SUBAGENT_KIND_ENV,
  SUBAGENT_LABEL_ENV,
  type ResultDetails,
  MAX_RUNNING_TASKS_SUBAGENT,
  SEND_TO_LEADER,
  type StartRecord,
  type StartedBy,
  SUBTREE_STATUS_KEY,
  subtreeReport,
  SUBAGENT_COMMAND_ENV,
  SUBAGENT_ENV,
  THINKING_LEVELS,
  type ThinkingLevel,
  TOOL,
  UI_KEY,
  USAGE_KIND,
  withRole,
} from "./protocol.ts";
import {
  childSessionFiles,
  type EntryLike,
  enteredWorktree,
  indexBranch,
  maxAgentId,
  pendingResults,
  type SubagentIndex,
} from "./records.ts";
import {
  INTERRUPTED_LEADER_EXIT,
  indexResidents,
  isAlive,
  nextMessageN,
  nextSendSeq,
  type ResidentIndex,
  type ResidentRecorded,
  residentReconcile,
  residentSessionFile,
} from "./resident-records.ts";
import { type AgentMessage, ResidentManager, type ResidentState, type ResidentView } from "./resident.ts";
import type { ModelUsage } from "./cost.ts";
import { messageRenderer, resultRenderer, userStartRenderer } from "./render.ts";
import { type ChildHandle, RpcChild } from "./rpc.ts";
import { type AgentPage, AgentViewer, type PageAction, VIEWER_OVERLAY } from "./viewer.ts";

/**
 * Subagent extension. A leader session spawns one-shot task children,
 * each `pi --mode rpc [--role <name>]` in its own process (without one: a general pi agent); a child reports once with
 * `send_to_leader`, and the result becomes a `subagent-result` custom message in the leader's
 * context. In a child (PI_AGENT_SUBAGENT=1) `send_to_leader` is registered (child.ts); a child
 * at depth 0 has nothing else, so it cannot spawn.
 *
 * Leader: tools `subagent_spawn`, `subagent_kill`, `subagent_restart`, `subagent_get`,
 * `subagent_grep`; command `/agent`; a progress widget and footer status (display only);
 * a renderer for result rows. Session end stops every child (SIGTERM, SIGKILL after the grace
 * period) and records what is missing as `subagent-end` entries; every session start turns
 * those, and tasks with no record at all (crash), into result messages.
 *
 * Residents (design 2026-12-tidal-badger): `subagent_spawn` with `kind: "resident"` starts a
 * long-lived child run by a ResidentManager; `subagent_send` / `subagent_abort` / `subagent_list`
 * talk to and find them. Each agent message becomes a `subagent-message` (`[subagent a4.3]`),
 * delivered like a task result. Session end hibernates them all (cut turns and undelivered
 * messages are recorded as pending); session start writes those and loads the alive residents
 * of this leader session (a fork has none).
 *
 * Depth (design 2026-12-ember-wren, depth.ts): the remaining spawn budget. The leader decides it
 * at session start (`--depth` > its last `subagent-depth` entry > its scenario's `depth` > 1), the
 * user changes it with `/depth`, and every role child gets depth − 1 in PI_AGENT_DEPTH and its
 * start record, fixed at spawn (a resident revives with its recorded depth); a general child gets
 * 0. At depth 0 the spawn tools stay registered and refuse.
 *
 * Roles (design 2027-01-north-kestrel, plan subagent): `subagent_spawn`'s `role` is limited to the
 * session's spawnable roles (spawnableRoles); leaving it out starts a general pi agent.
 *
 * Middle agents (design 2026-12-ember-wren, plan middle-agent): a subagent with depth ≥ 1 whose
 * role lists roles to spawn also gets the task tools (registerLeader with a MiddleAgent),
 * registered at session start once its role is known: it spawns tasks only (at most
 * MAX_RUNNING_TASKS_SUBAGENT at once), waits for their results like a leader, may not end its
 * task while they run, and reports its subtree to its parent (SUBTREE_STATUS_KEY) instead of
 * drawing a widget or footer.
 */

export interface SubagentOptions {
  /** Child side; default: PI_AGENT_SUBAGENT=1 in the environment. */
  child?: boolean;
  /** Child side: environment with the parent link (default: process.env). */
  env?: NodeJS.ProcessEnv;
  /** Starts a child process (tests inject fakes). */
  startChild?: (start: StartRecord, ctx: ExtensionContext) => ChildHandle;
  /** SIGTERM → SIGKILL grace period (default 2 s). */
  graceMs?: number;
  now?: () => number;
  /** Reads a child's session usage (tests inject fakes; default: its session file). */
  sessionUsage?: ManagerDeps["sessionUsage"];
  /** Starts a resident child, new or revived from its session file (tests inject fakes). */
  startResident?: (start: ResidentStartRecord, revive: { file: string } | undefined, ctx: ExtensionContext) => ChildHandle;
  /** A resident's child session file (tests inject; default: looked up in <leader session dir>/subagents). */
  residentSessionFile?: (start: ResidentStartRecord) => string | undefined;
  /** Idle time before a resident hibernates (default RESIDENT_IDLE_MS). */
  residentIdleMs?: number;
  /** Longest wait of a send for a starting, waking or stopping resident (default 30 s). */
  readyTimeoutMs?: number;
  /** The profiles: a scenario's depth and roles, a child's role (tests inject; default: the registered ones). */
  registry?: Registry;
  /** Writes one line to stderr (tests inject; default: console.error). */
  stderr?: (line: string) => void;
}

/** A send waits this long for a resident that is starting, waking or stopping. */
const READY_TIMEOUT_MS = 30_000;

const GRACE_MS = 2000;

export default function subagent(pi: ExtensionAPI, options: SubagentOptions = {}): void {
  // In a subagent too: pi fails on an unknown flag, and a `pi --depth` an agent starts must still run (it is ignored there).
  pi.registerFlag(DEPTH_FLAG, {
    type: "string",
    description: "Subagent depth: how many levels of subagents may run below this session (integer ≥ 0, default 1; /depth changes it). Ignored in a subagent",
  });
  if (options.child ?? process.env[SUBAGENT_ENV] === "1") {
    const env = options.env ?? process.env;
    let tasks: LeaderTasks | undefined;
    const child = registerChild(pi, env, {
      getRole: (options.registry ?? REGISTRY).getRole,
      ...(options.stderr && { stderr: options.stderr }),
      running: () => tasks?.unfinished() ?? [],
    });
    // The parent's depth allows it; the role (known at session start) decides whether its task tools are registered.
    if (isMiddleAgent(env)) {
      tasks = registerLeader(pi, options, { depth: child.depth, envDepth: parseDepth(env[DEPTH_ENV])!, role: child.role, canSpawn: child.canSpawn });
    }
    return;
  }
  registerLeader(pi, options);
}

/** The registered profiles (src/shared/profiles). */
const REGISTRY: Registry = { scenarioNames, roleNames, profileNames, getScenario, getRole };

/**
 * Roles this session's model may spawn: a top-level session without a scenario any registered role
 * (`allRoles`), with one its scenario's `roles`; a subagent with a role that role's `roles`. A
 * general subagent is never asked: it has no spawn tools. A general agent (no role) is always
 * spawnable and not listed.
 */
export function spawnableRoles(session: { scenario?: Scenario; role?: Role; subagent: boolean }, allRoles: readonly string[] = roleNames()): string[] {
  if (session.subagent) return [...(session.role?.roles ?? [])];
  return session.scenario ? [...(session.scenario.roles ?? [])] : [...allRoles];
}

/** The error of a model's spawn with a role outside its allowlist. */
export const notSpawnableError = (role: string, spawnable: readonly string[]): string =>
  `Role "${role}" is not spawnable here. Spawnable: ${spawnable.join(", ") || "none"} (or leave role out for a general agent)`;

/** The error of a restart (or user spawn) whose role is not registered. */
export const unknownRoleError = (role: string, roles: readonly string[]): string => `Unknown role "${role}". Roles: ${roles.join(", ") || "none"}`;

/** The error of a spawn that passes the removed `scenario` parameter (no alias). */
export const SCENARIO_PARAM_ERROR = "Unknown parameter scenario: use role";

/**
 * Checks a model's spawn arguments before pi validates them (prepareArguments; execute checks
 * again): no `scenario`, and `role`, when given, in the allowlist. Returns them unchanged.
 */
export function checkSpawnArgs<T>(args: T, spawnable: readonly string[]): T {
  if (args !== null && typeof args === "object") {
    if ("scenario" in args) throw new Error(SCENARIO_PARAM_ERROR);
    const role = (args as { role?: unknown }).role;
    if (role !== undefined && (typeof role !== "string" || !spawnable.includes(role))) throw new Error(notSpawnableError(String(role), spawnable));
  }
  return args;
}

/**
 * The SIGTERM → SIGKILL grace period a middle agent at (parent-given) depth `depth` ≥ 1 gives its
 * own tasks: GRACE_MS · d/(d+1), shorter than its parent's (the top level's GRACE_MS, a middle
 * parent's at d+1). A stopped middle agent stops its tasks within its own grace period, so its
 * SIGKILL to a stubborn task's group goes out before its parent's SIGKILL ends it.
 */
export function middleGraceMs(depth: number): number {
  return Math.round((GRACE_MS * depth) / (depth + 1));
}

/** The command that starts a pi child: SUBAGENT_COMMAND_ENV, else this process's own pi. */
export function childCommand(env: NodeJS.ProcessEnv = process.env, argv: readonly string[] = process.argv): string[] {
  const override = env[SUBAGENT_COMMAND_ENV];
  if (override) {
    const parsed = JSON.parse(override) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((p) => typeof p === "string")) return parsed;
    throw new Error(`${SUBAGENT_COMMAND_ENV} must be a JSON array of strings`);
  }
  return argv[1] ? [process.execPath, argv[1]] : ["pi"];
}

/**
 * CLI arguments of a child: RPC mode, its role (`--role`), project, its model and thinking level
 * (recorded, else the leader's current ones), its session folder and ID.
 */
export function childArgs(
  start: StartRecord,
  leader: { model?: { provider: string; id: string }; thinking?: ThinkingLevel },
  leaderSessionFile: string | undefined,
): string[] {
  // A role sets its own tools; a general child gets pi's defaults plus codemode (children are codemode-only, see registerChild).
  const role = recordedRole(start);
  const args = ["--mode", "rpc", ...(role !== undefined ? ["--role", role] : ["--tools", "+codemode"]), "--name", `subagent ${agentId(start.id)} (${roleLabel(role)})`];
  if (start.project) args.push("--project", start.project);
  const model = start.model ?? (leader.model && modelName(leader.model));
  if (model) args.push("--model", model);
  const thinking = start.thinking ?? leader.thinking;
  if (thinking) args.push("--thinking", thinking);
  // Child sessions next to the leader's, in their own folder (kept out of the leader's /resume list).
  if (leaderSessionFile) {
    args.push("--session-dir", join(dirname(leaderSessionFile), "subagents"));
    // Chosen by the leader and recorded at spawn, so the link does not depend on the child reporting.
    if (start.childSessionId) args.push("--session-id", start.childSessionId);
  } else args.push("--no-session");
  return args;
}

const modelName = (m: { provider: string; id: string }): string => `${m.provider}/${m.id}`;

/**
 * CLI arguments of a resident child. New: in `subagentsDir` with the recorded session ID, like a
 * task. Revive: `--session <file>`, because pi looks a session ID up per cwd and would silently
 * start a second session from another folder (design spike). Model and thinking come from the
 * start record (the leader's at spawn), else the leader's current ones.
 */
export function residentChildArgs(
  start: ResidentStartRecord,
  leader: { model?: { provider: string; id: string }; thinking?: ThinkingLevel },
  subagentsDir: string,
  revive?: { file: string },
): string[] {
  const role = recordedRole(start);
  const name = `subagent ${agentId(start.id)} (${roleLabel(role)}${start.label ? `, ${start.label}` : ""})`;
  const args = ["--mode", "rpc", ...(role !== undefined ? ["--role", role] : ["--tools", "+codemode"]), "--name", name];
  if (start.project) args.push("--project", start.project);
  const model = start.model ?? (leader.model && modelName(leader.model));
  if (model) args.push("--model", model);
  const thinking = start.thinking ?? leader.thinking;
  if (thinking) args.push("--thinking", thinking);
  if (revive) args.push("--session", revive.file);
  else args.push("--session-dir", subagentsDir, "--session-id", start.childSessionId);
  return args;
}

/**
 * Environment of a task child: the child marker, its depth (recorded at spawn; older records: 0)
 * and, when the child gets a session file, the parent link to the leader session.
 *
 * A middle agent's environment is its own child environment: a resident's kind, ID and label and
 * the link to its own parent are dropped, so its task is a task and never links to the wrong
 * session.
 */
export function taskChildEnv(start: StartRecord, leaderSessionId: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...base,
    [SUBAGENT_ENV]: "1",
    [DEPTH_ENV]: String(start.depth ?? 0),
  };
  for (const name of [SUBAGENT_KIND_ENV, SUBAGENT_ID_ENV, SUBAGENT_LABEL_ENV, PARENT_SESSION_ENV, PARENT_AGENT_ENV]) delete env[name];
  // The child records the leader's session as its parent (child.ts); only when both have sessions.
  if (start.childSessionId !== undefined) Object.assign(env, parentLinkEnv({ sessionId: leaderSessionId, agentId: agentId(start.id) }));
  return env;
}

/**
 * Environment of a resident child: the child marker, the resident kind, its ID and label (the
 * child's system prompt section names them), its depth recorded at spawn (a revived resident
 * keeps it; records without one: 0) and the v1 parent link to the leader session.
 */
export function residentChildEnv(start: ResidentStartRecord, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const id = agentId(start.id);
  const env: NodeJS.ProcessEnv = {
    ...base,
    [SUBAGENT_ENV]: "1",
    [SUBAGENT_KIND_ENV]: "resident",
    [SUBAGENT_ID_ENV]: id,
    [DEPTH_ENV]: String(start.depth ?? 0),
    ...parentLinkEnv({ sessionId: start.leaderSessionId, agentId: id }),
  };
  if (start.label) env[SUBAGENT_LABEL_ENV] = start.label;
  else delete env[SUBAGENT_LABEL_ENV];
  return env;
}

/** A spawn's label: trimmed, at most LABEL_MAX characters on one line; empty means none. */
export function checkLabel(label: string | undefined): string | undefined {
  if (label === undefined) return undefined;
  const trimmed = label.trim();
  if (trimmed.length > LABEL_MAX || /[\r\n]/.test(trimmed)) throw new Error(`label must be at most ${LABEL_MAX} characters on one line`);
  return trimmed || undefined;
}

/** Sum of two usages, field by field (the inverse of usageDelta). */
export function addUsage(a: Usage, b: Usage): Usage {
  const opt = (x: number | undefined, y: number | undefined) => (x !== undefined || y !== undefined ? (x ?? 0) + (y ?? 0) : undefined);
  const cacheWrite1h = opt(a.cacheWrite1h, b.cacheWrite1h);
  const reasoning = opt(a.reasoning, b.reasoning);
  const imageOutput = opt(a.imageOutput, b.imageOutput);
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    ...(cacheWrite1h !== undefined && { cacheWrite1h }),
    ...(reasoning !== undefined && { reasoning }),
    ...(imageOutput !== undefined && { imageOutput }),
    totalTokens: a.totalTokens + b.totalTokens,
    cost: {
      input: a.cost.input + b.cost.input,
      output: a.cost.output + b.cost.output,
      cacheRead: a.cost.cacheRead + b.cost.cacheRead,
      cacheWrite: a.cost.cacheWrite + b.cost.cacheWrite,
      total: a.cost.total + b.cost.total,
      ...(a.cost.totalFromProvider === true && b.cost.totalFromProvider === true && { totalFromProvider: true }),
    },
  };
}

/**
 * What the leader already counted of agent `id`'s usage: its `usage` entries (kind USAGE_KIND,
 * note `aN`) summed per model. A loaded resident reports only what its session used beyond this,
 * so a restart does not count its earlier turns twice.
 */
export function reportedUsage(entries: readonly unknown[], id: number): ModelUsage[] {
  const byModel = new Map<string, ModelUsage>();
  for (const e of entries as Array<{ type?: unknown; kind?: unknown; note?: unknown; provider?: unknown; model?: unknown; usage?: Usage }>) {
    if (e.type !== "usage" || e.kind !== USAGE_KIND || e.note !== agentId(id) || !e.usage) continue;
    if (typeof e.provider !== "string" || typeof e.model !== "string") continue;
    const key = `${e.provider}/${e.model}`;
    const before = byModel.get(key);
    byModel.set(key, { provider: e.provider, model: e.model, usage: before ? addUsage(before.usage, e.usage) : e.usage });
  }
  return [...byModel.values()];
}

/** Most models listed in an unknown-model error. */
const MODELS_LISTED = 40;

/**
 * Checks a spawn's `model`: an exact `provider/id` of a model with credentials (`available`).
 * Throws with the available models listed.
 */
export function checkModel(name: string, available: readonly { provider: string; id: string }[]): string {
  const names = [...new Set(available.map(modelName))];
  if (names.includes(name)) return name;
  const listed = names.slice(0, MODELS_LISTED).join(", ") + (names.length > MODELS_LISTED ? `, … (${names.length - MODELS_LISTED} more)` : "");
  throw new Error(`Unknown or unavailable model "${name}": give an exact provider/id of a model with credentials. Available: ${listed || "none"}`);
}

function defaultStartChild(start: StartRecord, ctx: ExtensionContext): ChildHandle {
  const [command, ...prefix] = childCommand();
  const args = [...prefix, ...childArgs(start, { model: ctx.model, thinking: ctx.thinkingLevel }, ctx.sessionManager.getSessionFile())];
  // The chosen folder, else the leader's entered worktree, if any (the worktree extension keeps ctx.cwd unchanged).
  const cwd = start.cwd ?? defaultChildCwd(ctx);
  return new RpcChild(command!, args, { cwd, env: taskChildEnv(start, leaderSessionId(ctx)) });
}

function defaultStartResident(start: ResidentStartRecord, revive: { file: string } | undefined, ctx: ExtensionContext): ChildHandle {
  const leaderFile = ctx.sessionManager.getSessionFile();
  if (!leaderFile) throw new Error("residents need a leader session file");
  const [command, ...prefix] = childCommand();
  const args = [...prefix, ...residentChildArgs(start, { model: ctx.model, thinking: ctx.thinkingLevel }, join(dirname(leaderFile), "subagents"), revive)];
  // The recorded cwd, also on revive: the resident keeps working where it started.
  return new RpcChild(command!, args, { cwd: start.cwd, env: residentChildEnv(start) });
}

/** Where a child runs without a chosen `cwd`: the leader's entered worktree, else its cwd. */
function defaultChildCwd(ctx: ExtensionContext): string {
  return enteredWorktree(ctx.sessionManager.getBranch() as unknown as EntryLike[]) ?? ctx.cwd;
}

/**
 * The absolute folder for a spawn's `cwd` (`~` expanded, relative to where the child would run
 * without it). Throws unless it is an existing directory.
 */
export function resolveChildCwd(cwd: string, base: string): string {
  if (cwd.trim() === "") throw new Error("cwd is empty");
  const path = resolve(base, expandHome(cwd));
  let dir = false;
  try {
    dir = statSync(path).isDirectory();
  } catch {
    throw new Error(`cwd ${path} does not exist`);
  }
  if (!dir) throw new Error(`cwd ${path} is not a directory`);
  return path;
}

/** The leader's session ID: its header's, as session-upload uses. */
function leaderSessionId(ctx: ExtensionContext): string {
  return ctx.sessionManager.getHeader()?.id ?? ctx.sessionManager.getSessionId();
}

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }], details: {} });

const ID = Type.String({ description: "Agent ID, e.g. a3" });

/** A task result or a resident message waiting for the leader to be idle. `wake`: start a turn for it. */
type InboxItem = { result: ResultDetails; wake: boolean } | { message: MessageDetails; wake: boolean };

/** The file system the child session lookups use. */
const dirFs = {
  exists: existsSync,
  list: (dir: string): string[] => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
};

/** Resident states in which a session switch interrupts work (confirm first). */
const WORKING: ReadonlySet<ResidentState> = new Set(["spawning", "waking", "busy"]);

/** Resident states with a process: a widget row, a live /agent page, and the ticker runs. */
const RUNNING: ReadonlySet<ResidentState> = new Set(["spawning", "waking", "busy", "idle", "stopping"]);

/** A top-level spawn by the model at depth 0. */
export const DEPTH_ZERO_TOP_ERROR = "depth 0: spawning is off (the user sets it with /depth)";
/** A middle agent's spawn at depth 0 (defensive: its task tools are registered only when it may spawn). */
export const DEPTH_ZERO_SUBAGENT_ERROR = "depth 0: you cannot spawn subagents";

/**
 * subagent_list in a middle agent: listText without the residents line (a middle agent has no
 * residents), so the shared row format stays in one place.
 */
export function tasksOnlyList(listed: string): string {
  const rows = listed.split("\n").slice(0, -1);
  return rows.length === 1 && rows[0] === "No residents or running tasks." ? "No running subagents." : rows.join("\n");
}

/** What `/agent` takes, shown with a bad argument. */
const AGENT_USAGE = "Usage: /agent [a3 a4.3 ...] · grep <regex> · kill <id> · abort <id> · restart <id>";

/** What a middle agent's send_to_leader needs from its task tools. */
interface LeaderTasks {
  /** Own tasks without a result yet (`a2`), in spawn order. */
  unfinished(): string[];
}

/**
 * A subagent leading tasks (design 2026-12-ember-wren): its depth, the depth its parent gave it,
 * its role (announced at session start) and whether it may spawn (depth ≥ 1 and a role with roles).
 */
interface MiddleAgent {
  depth: () => Depth;
  envDepth: number;
  role: () => Role | undefined;
  canSpawn: () => boolean;
}

/**
 * Leader side: the top-level session, or (`middle`) a subagent with depth ≥ 1 leading tasks of its
 * own. A middle agent shares the task machinery (manager, records, inbox and delivery, session end)
 * but has only `subagent_spawn` (tasks), `subagent_get`, `subagent_grep`, `subagent_kill` and
 * `subagent_list`: no residents, restart, `/agent`, `/depth`, renderers, widget or footer (nobody
 * watches an RPC child). Instead of drawing, it reports its subtree to its parent (sendReport);
 * its depth is the child's (child.ts), and it runs at most MAX_RUNNING_TASKS_SUBAGENT tasks.
 */
function registerLeader(pi: ExtensionAPI, options: SubagentOptions, middle?: MiddleAgent): LeaderTasks {
  /** Registrations only the top level has (`undefined` in a middle agent). */
  const top: ExtensionAPI | undefined = middle ? undefined : pi;
  const now = options.now ?? (() => Date.now());
  const startChild = options.startChild ?? defaultStartChild;
  const stderr = options.stderr ?? ((line: string) => console.error(line));
  const registry = options.registry ?? REGISTRY;
  /** The role a child runs, or nothing (general, or no longer registered). */
  const roleOf = (name: string | undefined): Role | undefined => {
    if (name === undefined) return undefined;
    try {
      return registry.getRole(name);
    } catch {
      return undefined;
    }
  };

  /**
   * This session's depth (design 2026-12-ember-wren), decided at session_start and changed by
   * /depth. Every role child spawned gets depthForChild of it, fixed at spawn; a general child 0.
   */
  let depth: Depth = topLevelDepth({ flag: undefined, lastEntry: undefined, profilePreset: undefined });
  /** The depth spawns follow: the top level's, or a middle agent's own (fixed by its parent, clamped by its role's maxDepth). */
  const spawnDepth = (): number => (middle ? middle.depth().value : depth.value);
  /**
   * The scenario announced for the session starting (the scenario profile extension loads first
   * and announces it in its session_start, before ours). Taken once per session start, so a later
   * announcement does not change the depth.
   */
  let announcedScenario: string | undefined;
  if (!middle) pi.events.on(SCENARIO_CHANNEL, (data) => void (announcedScenario = (data as ScenarioSelected).name));
  /** The announced scenario, if registered (an unknown one stops the session in the profile extension). */
  const scenarioOf = (name: string | undefined): Scenario | undefined => {
    if (name === undefined) return undefined;
    try {
      return registry.getScenario(name);
    } catch {
      return undefined;
    }
  };

  /** Latest context: session_start's, or the tool/command call that spawns. */
  let ctx: ExtensionContext | undefined;
  let nextId = 1;
  /** The session is ending: results go to `subagent-end` entries, not messages. */
  let closing = false;
  /** Task results and resident messages waiting for the leader to be idle. `wake`: start a turn for them. */
  const inbox: InboxItem[] = [];
  let ticker: ReturnType<typeof setInterval> | undefined;

  const message = (r: ResultDetails) => ({ customType: ENTRY.result, content: resultContent(r), display: true, details: r });
  const residentMessage = (m: MessageDetails) => ({ customType: RESIDENT_ENTRY.message, content: residentMessageContent(m), display: true, details: m });
  const inboxMessage = (item: InboxItem): { customType: string; content: string; display: boolean; details: ResultDetails | MessageDetails } =>
    "result" in item ? message(item.result) : residentMessage(item.message);

  /** Delivers waiting results when the leader is idle: one message each, the last one starts a turn. */
  const flush = () => {
    if (closing || !ctx || inbox.length === 0) return;
    let idle: boolean;
    try {
      idle = ctx.isIdle();
    } catch {
      return;
    }
    if (!idle) return;
    const items = inbox.splice(0);
    const wake = items.some((i) => i.wake);
    items.forEach((item, i) => pi.sendMessage(inboxMessage(item), i === items.length - 1 && wake ? { triggerTurn: true } : undefined));
    updateUI();
  };

  /**
   * A result in the inbox: the child is gone but its result is not a message yet (the leader is
   * busy, e.g. retrying a failed request). Lookups and the display show it meanwhile.
   */
  const waiting = (n: number): ResultDetails | undefined => {
    for (const i of inbox) if ("result" in i && i.result.agentId === agentId(n)) return i.result;
    return undefined;
  };

  /** Inbox results as display rows (state `waiting`). */
  const waitingViews = (): LiveView[] =>
    inbox.flatMap((i) => ("result" in i ? [i.result] : [])).map((r) => ({
      id: r.agentId,
      role: roleLabel(recordedRole(r)),
      state: "waiting",
      task: r.task,
      startedAt: r.startedAt,
      line: `${statusLabel(r)} · delivered when the leader is idle`,
      progress: [],
    }));

  /** A recorded result, else one waiting in the inbox. */
  const resultOf = (n: number, r: { result?: ResultDetails; end?: ResultDetails } | undefined): ResultDetails | undefined =>
    r?.result ?? r?.end ?? waiting(n);

  /** The count at the right end of the footer's cwd line (TUI), else a status. */
  const setStatus = (c: ExtensionContext, text: string | undefined) => {
    if (c.mode === "tui") setFooterPart(pi, c, UI_KEY, "right", text);
    else c.ui.setStatus(UI_KEY, text);
  };

  /**
   * Widget rows and the footer count of the tasks and residents (hibernated ones as one summary
   * row); both cleared when nothing runs or sleeps. The ticker keeps running times and the
   * hibernation countdown fresh while anything runs; sleeping residents alone do not change.
   */
  const stopTicker = () => {
    if (ticker) clearInterval(ticker);
    ticker = undefined;
  };

  /**
   * A middle agent's subtree report to its parent (SUBTREE_STATUS_KEY), sent whenever it changes:
   * at spawn (inside subagent_spawn, so before the turn's agent_settled), at each task end and
   * each change of a child's report. Identical consecutive reports are not sent; nothing is sent
   * before the first task (a parent takes no report as nothing below), nor while the session ends.
   */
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
      // The session was replaced: its UI is gone.
    }
  };

  const updateUI = () => {
    if (middle) return sendReport();
    let hasUI: boolean;
    try {
      hasUI = !!ctx?.hasUI;
    } catch {
      // The session was replaced without a shutdown reaching us: its UI is gone.
      return stopTicker();
    }
    const c = ctx;
    if (closing || !c || !hasUI) return;
    const views = [...manager.views(), ...waitingViews()];
    const residentViews = residents.views();
    const running = views.length > 0 || residentViews.some((v) => RUNNING.has(v.state));
    try {
      // Grey like the footer.
      const dim = (l: string) => c.ui.theme.fg("dim", l);
      const lines = combinedWidgetLines(views, residentViews, now());
      c.ui.setWidget(UI_KEY, lines.length ? lines.map(dim) : undefined);
      setStatus(c, statusText(views, residentViews));
    } catch {
      return;
    }
    if (running && !ticker) {
      ticker = setInterval(updateUI, 1000);
      ticker.unref?.();
    } else if (!running) stopTicker();
  };

  const manager = new SubagentManager({
    startChild: (start) => startChild(start, ctx!),
    prompt: (start) => taskPrompt(agentId(start.id), start.task, roleOf(recordedRole(start))),
    onResult: (result) => {
      // A kill is already known to whoever did it: recorded without starting a turn.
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
    ...(options.sessionUsage && { sessionUsage: options.sessionUsage }),
  });

  const index = (c: ExtensionContext): SubagentIndex => indexBranch(c.sessionManager.getBranch() as unknown as EntryLike[]);

  // ── residents ──

  /** The branch's residents of this leader session (a fork's copied records are not its own). */
  const residentIndex = (c: ExtensionContext): ResidentIndex =>
    indexResidents(c.sessionManager.getBranch() as unknown as EntryLike[], leaderSessionId(c));

  /**
   * Residents of this session with the leader's counters: the next message number and send seq
   * (from the records at session start, then in memory, so numbers never repeat).
   */
  const known = new Map<number, { start: ResidentStartRecord; n: number; seq: number }>();
  /** When session_start loaded the residents: a hibernated state since then is from an earlier run. */
  let loadedAt = 0;

  /** The child session folder next to the leader's session file. */
  const subagentsDir = (c: ExtensionContext | undefined): string | undefined => {
    const leaderFile = c?.sessionManager.getSessionFile();
    return leaderFile && join(dirname(leaderFile), "subagents");
  };

  const details = (start: ResidentStartRecord, n: number, msg: AgentMessage): MessageDetails => ({
    ...msg,
    agentId: agentId(start.id),
    messageId: residentMessageId(start.id, n),
    n,
    ...withRole(recordedRole(start)),
    ...(start.label !== undefined && { label: start.label }),
    ts: now(),
  });

  const nextN = (start: ResidentStartRecord): number => {
    let k = known.get(start.id);
    if (!k) known.set(start.id, (k = { start, n: 1, seq: 1 }));
    return k.n++;
  };

  const residents = new ResidentManager({
    startChild: (start, revive) => (options.startResident ?? defaultStartResident)(start, revive, ctx!),
    sessionFile: (start) => {
      if (options.residentSessionFile) return options.residentSessionFile(start);
      const dir = subagentsDir(ctx);
      // A missing folder is a missing file: the resident cannot be revived.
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
    ...(options.sessionUsage && { sessionUsage: options.sessionUsage }),
  });

  /** Records and starts a resident; its first message is recorded as send #1 (`prompt`). */
  const spawnResident = (
    c: ExtensionContext,
    spec: { role?: string; task: string; label?: string; project?: string; cwd?: string; model?: string; thinking?: ThinkingLevel },
  ): number => {
    ctx = c;
    const id = nextId++;
    const model = spec.model ?? (c.model ? modelName(c.model) : undefined);
    const thinking = spec.thinking ?? c.thinkingLevel;
    const start: ResidentStartRecord = {
      id,
      kind: "resident",
      ...withRole(spec.role),
      ...(spec.label !== undefined && { label: spec.label }),
      ...(spec.project && { project: spec.project }),
      ...(model && { model }),
      ...(thinking && { thinking }),
      startedAt: now(),
      // Fixed at spawn: a revive runs at this depth whatever /depth says by then. A general child never spawns.
      depth: spec.role === undefined ? 0 : depthForChild(depth.value),
      childSessionId: newSessionId(now()),
      leaderSessionId: leaderSessionId(c),
      cwd: spec.cwd ?? defaultChildCwd(c),
    };
    pi.appendEntry(RESIDENT_ENTRY.start, start);
    const send: ResidentSendRecord = { id, seq: 1, text: spec.task, deliver: "prompt", woke: false, ts: now() };
    pi.appendEntry(RESIDENT_ENTRY.send, send);
    known.set(id, { start, n: 1, seq: 2 });
    residents.spawn(start, spec.task);
    return id;
  };

  /** `aN was killed` / `aN failed` for a resident ended in an earlier run (the manager knows only this run's). */
  const endedError = (n: number, r: ResidentRecorded | undefined): Error | undefined =>
    r?.end ? new Error(`${agentId(n)} ${r.end.status === "killed" ? "was killed" : "failed"}`) : undefined;

  /** The agent number of a resident for a resident-only tool, else the error saying what it is. */
  const residentId = (raw: string, c: ExtensionContext, tool: string): number => {
    const n = parseAgentId(raw);
    if (n === undefined) throw new Error(`Not an agent ID: ${raw}`);
    if (residents.has(n)) return n;
    const ended = endedError(n, residentIndex(c).get(n));
    if (ended) throw ended;
    if (manager.has(n) || index(c).has(n)) throw new Error(`${agentId(n)} is a task; ${tool} is for residents`);
    throw new Error(`no resident ${agentId(n)}`);
  };

  /** A resident's messages: recorded on the branch, then pending and inbox ones (not delivered yet). */
  const shownMessages = (r: ResidentRecorded): ShownMessage[] => [
    ...r.messages.map((message) => ({ message })),
    ...r.pending.map((message) => ({ message, undelivered: true })),
    ...inbox.flatMap((i) => ("message" in i && i.message.agentId === agentId(r.start.id) ? [{ message: i.message, undelivered: true }] : [])),
  ];

  const lastCost = (shown: readonly ShownMessage[]): number | undefined => shown.findLast((s) => s.message.costUsd !== undefined)?.message.costUsd;

  /**
   * Since when a resident is in its state. A resident loaded hibernated has slept since its last
   * record, not since this session started.
   */
  const stateSince = (v: ResidentView, r: ResidentRecorded | undefined): number => {
    if (v.state !== "hibernated" || v.stateSince > loadedAt || !r) return v.stateSince;
    const last = Math.max(0, ...r.sends.map((s) => s.ts), ...shownMessages(r).map((s) => s.message.ts));
    return last > 0 ? last : v.stateSince;
  };

  /** `idle 2m`, `hibernated 3h`, `killed`: a resident's state for subagent_get. */
  const residentStateText = (n: number, r: ResidentRecorded): string => {
    const v = residents.views().find((view) => view.id === agentId(n));
    if (v) return `${v.state} ${shortDuration(now() - stateSince(v, r))}`;
    return r.end?.status ?? residents.state(n) ?? "hibernated";
  };

  /** `subagent_get` of a resident (`a4`) or one of its messages (`a4.3`). */
  const getResident = (n: number, msgN: number | undefined, r: ResidentRecorded, opts: { lines?: [number, number]; maxChars?: number }): string => {
    const shown = shownMessages(r);
    if (msgN !== undefined) {
      const one = shown.find((s) => s.message.n === msgN);
      return one ? formatMessageGet(one, opts) : `${residentMessageId(n, msgN)}: no such message`;
    }
    const s = r.start;
    return formatResidentGet(
      {
        id: agentId(n),
        ...(s.label !== undefined && { label: s.label }),
        ...withRole(recordedRole(s)),
        state: residentStateText(n, r),
        ...(s.model !== undefined && { model: s.model }),
        ...(s.thinking !== undefined && { thinking: s.thinking }),
        ...(lastCost(shown) !== undefined && { costUsd: lastCost(shown) }),
      },
      r.sends,
      shown,
      opts,
    );
  };

  /**
   * What subagent_grep and /agent grep search, oldest first: task results (recorded or waiting)
   * and resident messages (recorded, pending or in the inbox); `only` narrows to some agents.
   */
  const searchDocs = (c: ExtensionContext, only?: ReadonlySet<number>): GrepDoc[] => {
    const docs: Array<GrepDoc & { ts: number }> = [];
    for (const [n, r] of index(c)) {
      const result = r.result ?? waiting(n);
      // Ordered by start: task results keep the v1 order (spawn order).
      if (result && (!only || only.has(n))) {
        docs.push({ id: result.resultId, agent: result.agentId, header: resultHeader(result), lines: resultLines(result), ts: result.startedAt });
      }
    }
    // Agent messages only: the leader's sends are its own words (as v1 searches results, not tasks sent).
    for (const [n, r] of residentIndex(c)) {
      if (only && !only.has(n)) continue;
      for (const { message: m, undelivered } of shownMessages(r)) {
        docs.push({ id: m.messageId, agent: m.agentId, header: messageHeader(m) + (undelivered ? " (not delivered yet)" : ""), lines: messageLines(m), ts: m.ts });
      }
    }
    return docs.sort((a, b) => a.ts - b.ts);
  };

  /** Stops a resident's turn (subagent_abort's text without its final period for the user). */
  const abortResident = async (n: number): Promise<string> => {
    if (await residents.abort(n)) return `Aborted ${agentId(n)}'s turn.`;
    throw new Error(`${agentId(n)} is not busy`);
  };

  /** Records and starts a child. */
  const spawn = (
    c: ExtensionContext,
    spec: { role?: string; task: string; project?: string; cwd?: string; model?: string; thinking?: ThinkingLevel; restartOf?: number },
    startedBy: StartedBy,
  ): number => {
    ctx = c;
    const id = nextId++;
    // The leader's unless chosen; recorded so a restart runs the same even after the leader switched.
    const model = spec.model ?? (c.model ? modelName(c.model) : undefined);
    const thinking = spec.thinking ?? c.thinkingLevel;
    const start: StartRecord = {
      id,
      ...withRole(spec.role),
      kind: "task",
      task: spec.task,
      ...(spec.project && { project: spec.project }),
      ...(spec.cwd && { cwd: spec.cwd }),
      ...(model && { model }),
      ...(thinking && { thinking }),
      startedAt: now(),
      // A general child never spawns (it has no allowlist of its own), whatever this session's depth.
      depth: spec.role === undefined ? 0 : depthForChild(spawnDepth()),
      ...(spec.restartOf !== undefined && { restartOf: spec.restartOf }),
      ...(startedBy === "user" && { startedBy }),
      taskMessageId: messageId(now()),
      // The child's session ID, when it gets a session file (the leader has one).
      ...(c.sessionManager.getSessionFile() && { childSessionId: newSessionId(now()) }),
    };
    pi.appendEntry(ENTRY.start, start);
    // The model sees its own spawns as tool calls; a user's start needs a notice in context. No
    // turn: stored now when idle, appended after the current turn when busy.
    if (startedBy === "user") {
      const content = userStartContent({
        id: agentId(id),
        ...withRole(recordedRole(start)),
        task: start.task,
        ...(start.restartOf !== undefined && { restartOf: agentId(start.restartOf) }),
      });
      pi.sendMessage({ customType: ENTRY.userStart, content, display: true, details: { agentId: agentId(id), start } });
    }
    manager.spawn(start);
    return id;
  };

  const restart = (c: ExtensionContext, id: number, by: StartedBy): string => {
    // The user cannot message a resident (leader only), so the hint is for the model.
    if (residents.has(id) || residentIndex(c).has(id)) throw new Error(by === "user" ? "residents cannot be restarted" : "residents cannot be restarted; send them a message");
    if (manager.has(id)) throw new Error(`${agentId(id)} is still running; kill it first`);
    const recorded = index(c).get(id);
    if (!recorded) throw new Error(`${agentId(id)}: no such subagent on this branch`);
    const s = recorded.start;
    // The recorded role was allowed at spawn: no allowlist check, only that it still exists.
    const role = recordedRole(s);
    if (role !== undefined && !registry.roleNames().includes(role)) throw new Error(unknownRoleError(role, registry.roleNames()));
    const next = spawn(
      c,
      {
        ...withRole(role),
        task: s.task,
        ...(s.project && { project: s.project }),
        ...(s.cwd && { cwd: s.cwd }),
        ...(s.model && { model: s.model }),
        ...(s.thinking && { thinking: s.thinking }),
        restartOf: id,
      },
      by,
    );
    return `Restarted ${agentId(id)} as ${agentId(next)} (${roleLabel(role)}).`;
  };

  const kill = async (id: number, by: "user" | "leader", c: ExtensionContext): Promise<string> => {
    // A resident ends for good (a user's kill also tells the leader, without a turn).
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

  /** The session's end: stops every child and records the results, once (also through SUBAGENT_SESSIONS_CHANNEL). */
  let closed: Promise<void> | undefined;
  const close = (event: { reason: string }): Promise<void> => (closed ??= closeSession(event.reason));
  const closeSession = async (shutdownReason: string): Promise<void> => {
    closing = true;
    if (ticker) clearInterval(ticker);
    ticker = undefined;
    const reason = shutdownReason === "quit" ? "leader_exit" : shutdownReason;
    const [ended, cut] = await Promise.all([manager.shutdown(reason), residents.shutdown(reason)]);
    // appendEntry is written even while the leader streams (a sendMessage would be lost); the
    // next session start turns these into messages. Resident messages that arrived during the
    // stop are in the inbox too.
    for (const item of inbox.splice(0)) {
      if ("result" in item) pi.appendEntry(ENTRY.end, { result: item.result });
      else pi.appendEntry(RESIDENT_ENTRY.pending, { message: item.message });
    }
    for (const result of ended) pi.appendEntry(ENTRY.end, { result });
    // Turns the stop cut: the next session start tells the model, without a turn.
    for (const id of cut) {
      const k = known.get(id);
      if (!k) continue;
      const m = details(k.start, nextN(k.start), { kind: "interrupted", text: INTERRUPTED_LEADER_EXIT, reason });
      pi.appendEntry(RESIDENT_ENTRY.pending, { message: m });
    }
    // A middle agent drew nothing.
    if (middle) return;
    try {
      ctx?.ui.setWidget(UI_KEY, undefined);
      if (ctx) setStatus(ctx, undefined);
    } catch {
      // UI already gone.
    }
  };

  /** Session files of this session's subagents (session-upload uploads them with the leader's). */
  const sessions = (c: ExtensionContext): SubagentSession[] => {
    const leaderFile = c.sessionManager.getSessionFile();
    return childSessionFiles(c.sessionManager.getEntries() as unknown as EntryLike[], leaderFile && join(dirname(leaderFile), "subagents"), dirFs);
  };
  let unsubscribe: (() => void) | undefined;

  /**
   * The session's depth: flag > last entry on the branch > the scenario's depth > default. The flag is
   * the user's intent when starting pi (startup, and /new, which has no entry yet); /resume,
   * /fork and /reload keep the session's own choice. A valid flag that differs from the last
   * entry is recorded, so a later resume without it keeps it. An invalid flag ends pi.
   */
  const startDepth = (reason: string, c: ExtensionContext): boolean => {
    const scenario = scenarioOf(announcedScenario);
    announcedScenario = undefined;
    setSpawnable(spawnableRoles({ ...(scenario && { scenario }), subagent: false }, registry.roleNames()));
    const raw = pi.getFlag(DEPTH_FLAG);
    const flag = (reason === "startup" || reason === "new") && typeof raw === "string" ? raw : undefined;
    const lastEntry = lastDepthEntry(c.sessionManager.getBranch() as unknown[]);
    try {
      // Scenario.depth defaults to 1, the same as DEFAULT_DEPTH: a scenario without it needs no preset.
      depth = topLevelDepth({ flag, lastEntry, profilePreset: scenario?.depth });
    } catch (err) {
      const message = (err as Error).message;
      stderr(`[pi-agent] ${message}`);
      abortSession(pi, c, message);
      return false;
    }
    if (depth.source === "flag" && lastEntry?.depth !== depth.value) {
      pi.appendEntry<DepthEntry>(DEPTH_ENTRY, { depth: depth.value, by: "flag", ts: now() });
    }
    return true;
  };

  pi.on("session_start", (event, c) => {
    // A middle agent's depth comes from its parent (child.ts); its tools wait for its role, announced by now.
    if (middle) registerMiddleTools();
    else if (!startDepth(event.reason, c)) return;
    ctx = c;
    closing = false;
    closed = undefined;
    unsubscribe?.();
    unsubscribe = pi.events.on(SUBAGENT_SESSIONS_CHANNEL, (data) => {
      const request = data as SubagentSessionsRequest;
      const c = ctx;
      request.reply(
        (async () => {
          if (request.close) await close(request.close);
          return c ? sessions(c) : [];
        })(),
      );
    });
    if (!middle) footerSessionStart(pi, c);
    nextId = maxAgentId(c.sessionManager.getEntries() as unknown as EntryLike[]) + 1;
    // Results recorded at the last session end, and tasks the leader left without any record
    // (crash, SIGKILL): written now as messages, without starting a turn.
    const pending = pendingResults(index(c), now(), manager.ids());
    for (const r of pending) pi.sendMessage(message(r));
    if (!middle && pending.length && c.hasUI) {
      c.ui.notify(`Subagent results from the last session end: ${pending.map((r) => `${r.agentId} ${statusLabel(r)}`).join(", ")}`, "info");
    }
    loadResidents(c);
    updateUI();
  });

  /**
   * Residents at session start: messages left pending at the last session end (and turns cut
   * without any record) become messages without a turn; the alive ones enter hibernated, with
   * the usage the leader already counted as their baseline.
   */
  const loadResidents = (c: ExtensionContext) => {
    const idx = residentIndex(c);
    const reconciled = residentReconcile(idx, now());
    for (const m of reconciled) pi.sendMessage(residentMessage(m));
    const interrupted = [...new Set(reconciled.filter((m) => m.kind === "interrupted").map((m) => m.agentId))];
    if (interrupted.length && c.hasUI) c.ui.notify(`Residents interrupted at the last exit: ${interrupted.join(", ")}`, "info");
    known.clear();
    for (const [id, r] of idx) known.set(id, { start: r.start, n: nextMessageN(r), seq: nextSendSeq(r) });
    // Notices made now take numbers past the recorded ones.
    for (const m of reconciled) {
      const k = known.get(parseAgentId(m.agentId)!);
      if (k) k.n = Math.max(k.n, m.n + 1);
    }
    loadedAt = now();
    const branch = c.sessionManager.getBranch() as unknown[];
    residents.load([...idx.values()].filter(isAlive).map((r) => ({ start: r.start, reportedUsage: reportedUsage(branch, r.start.id) })));
  };

  // Idle and hibernated residents lose nothing at a switch (they hibernate); only work in progress asks.
  top?.on("session_before_switch", async (event, c) => {
    const working = [...residents.views().filter((v) => WORKING.has(v.state)), ...manager.views()]
      .map((v) => v.id)
      .sort((a, b) => parseAgentId(a)! - parseAgentId(b)!);
    if (working.length === 0 || !c.hasUI) return;
    const action = event.reason === "new" ? "start a new session" : "switch sessions";
    const ok = await c.ui.confirm("Subagents working", `${working.length} agent(s) working (${working.join(", ")}). Interrupt them and ${action}?`);
    if (!ok) return { cancel: true };
  });

  pi.on("session_shutdown", async (event) => {
    await close(event);
    unsubscribe?.();
    unsubscribe = undefined;
  });

  pi.on("agent_settled", () => flush());

  top?.registerMessageRenderer(ENTRY.userStart, userStartRenderer);

  // A click on a result row (fullscreen mode) opens its panel, like `/agent aN`.
  top?.registerMessageRenderer(
    ENTRY.result,
    resultRenderer((resultId) => {
      const n = parseAgentId(resultId);
      if (n === undefined || !ctx || ctx.mode !== "tui") return;
      void openPanel(ctx, [n], `/agent ${resultId}`, 0);
    }),
  );

  // A click on a resident message row opens its agent's page at that message, like `/agent a4.3`.
  top?.registerMessageRenderer(
    RESIDENT_ENTRY.message,
    messageRenderer((ref) => {
      if (!ctx || ctx.mode !== "tui") return;
      void openRefs(ctx, [ref], `/agent ${ref}`);
    }),
  );

  // ── tools ──

  /**
   * Spawning allowed by depth and, in a middle agent, the running cap. Depth 0 keeps the tools
   * registered (removing them mid-session would change the prompt) and makes every spawn by the
   * model fail; a user's /agent restart is the user's own choice and is not refused.
   */
  const checkCanSpawn = () => {
    if (spawnDepth() === 0) throw new Error(middle ? DEPTH_ZERO_SUBAGENT_ERROR : DEPTH_ZERO_TOP_ERROR);
    if (middle && manager.running() >= MAX_RUNNING_TASKS_SUBAGENT) {
      throw new Error(`running-task cap reached (${MAX_RUNNING_TASKS_SUBAGENT}): wait for a result or kill a task`);
    }
  };

  /**
   * Roles the model may spawn (spawnableRoles): the top level's from its scenario, set again at each
   * session start; a middle agent's from its role, set when its tools are registered.
   */
  let spawnable: string[] = middle ? [] : spawnableRoles({ subagent: false }, registry.roleNames());
  /** subagent_spawn is registered (its enum and description list `spawnable`). */
  let spawnRegistered = false;
  /** A new allowlist: subagent_spawn is registered again with it when it changed. */
  const setSpawnable = (list: string[]) => {
    if (list.length === spawnable.length && list.every((r, i) => r === spawnable[i])) return;
    spawnable = list;
    if (spawnRegistered) registerSpawnTool();
  };

  const depthGuideline = `Every subagent you spawn gets your subagent depth − 1 (your current depth is in <${DEPTH_SECTION}>); a subagent at depth 0 cannot spawn subagents of its own.`;

  /** subagent_spawn with the current allowlist; registering it again replaces it (pi keeps it active). */
  const registerSpawnTool = () => {
    spawnRegistered = true;
    const allowed = [...spawnable];
    /** Fields of a spawn, task and resident alike. Without spawnable roles there is no `role` (an empty enum matches nothing). */
    const spawnFields = {
      ...(allowed.length > 0 && {
        role: Type.Optional(
          Type.Unsafe<string>({ type: "string", enum: allowed, description: "Role the subagent runs (see the list in the description); leave out for a general pi agent" }),
        ),
      }),
      task: Type.String({ description: middle ? "The complete task: goal, context, constraints, what to report" : "The complete task: goal, context, constraints, what to report (a resident's first message)" }),
      project: Type.Optional(Type.String({ description: "Project (--project) for the subagent: a folder, or <repo-url>@<tag>[:<path>] for a repository pinned to a tag" })),
      cwd: Type.Optional(
        Type.String({
          description:
            "Folder the subagent runs in (absolute, ~, or relative to your entered worktree, else your working directory), e.g. a worktree from worktree_add; default: your entered worktree, else your working directory",
        }),
      ),
      model: Type.Optional(
        Type.String({ description: "Exact provider/id of the model to run on, e.g. anthropic/claude-sonnet-4-5; default: your own model" }),
      ),
      thinking: Type.Optional(
        Type.Unsafe<ThinkingLevel>({
          type: "string",
          enum: [...THINKING_LEVELS],
          description: "Thinking level (default: your own); clamped to what the model supports",
        }),
      ),
    };
    const roleLines = allowed.map((name) => {
      const role = roleOf(name);
      return `- ${name}${role ? `: ${role.description}` : ""}`;
    });
    const spawnText =
      "Start a subagent: a separate pi agent that runs one task in the background, with a role's prompt, tools and result format, " +
      "or without `role` as a general pi agent (pi's own prompt, tools and docs). " +
      "Returns its ID (a3) at once; its result arrives later as a `[subagent a3]` message that starts a new turn. " +
      (allowed.length ? `Roles you may spawn:\n${roleLines.join("\n")}\nLeave \`role\` out to start a general pi agent. ` : "You may spawn no role: leave `role` out to start a general pi agent. ") +
      "Runs on your model and thinking level unless `model` (exact provider/id) or `thinking` is given.";
    pi.registerTool({
      name: TOOL.spawn,
      label: "Subagent: spawn",
      description: middle
        ? `${spawnText} You run at most ${MAX_RUNNING_TASKS_SUBAGENT} at once, and end with ${SEND_TO_LEADER} only once all have ended.`
        : `${spawnText} ` +
          '`kind: "resident"` starts a long-lived subagent instead: `task` is its first message, it stays alive for more messages (subagent_send) and its replies arrive as `[subagent a3.N]` messages.',
      promptGuidelines: middle
        ? [
            `Use \`${TOOL.spawn}\` to delegate self-contained parts of your task that can run in parallel. Give each everything it needs: the subagent cannot ask you questions.`,
            `A subagent starts in its \`cwd\` (e.g. the worktree path from worktree_add): say in the task that it works in its cwd and use paths relative to it; don't tell it to work in an absolute path, or it will \`cd\` into it before every command.`,
            `Subagent results arrive by themselves as \`[subagent aN]\` messages and start your next turn; do not poll: end your turn to wait. Call \`${SEND_TO_LEADER}\` only after all your subagents ended (or kill them with \`${TOOL.kill}\`).`,
            depthGuideline,
          ]
        : [
            `Use \`${TOOL.spawn}\` to delegate self-contained tasks that can run in parallel with your own work. Give the task everything it needs: the subagent cannot ask you questions.`,
            `A subagent starts in its \`cwd\` (e.g. the worktree path from worktree_add): say in the task that it works in its cwd and use paths relative to it; don't tell it to work in an absolute path, or it will \`cd\` into it before every command.`,
            `Subagent results arrive by themselves as \`[subagent aN]\` messages; do not poll or wait for them. Look results up again with \`${TOOL.get}\` / \`${TOOL.grep}\`.`,
            `Spawn a resident (\`kind: "resident"\`) for an ongoing role that needs its context across several tasks (e.g. a reviewer you will ask again); use a task (the default) for one-off work.`,
            `A resident's messages arrive as \`[subagent aN.M]\`; answer a \`question\` with \`${TOOL.send}\`. Kill residents you no longer need with \`${TOOL.kill}\`; \`${TOOL.list}\` lists them.`,
            depthGuideline,
          ],
      // A middle agent spawns tasks only: no kind, no label.
      parameters: middle
        ? Type.Object(spawnFields)
        : Type.Object({
            kind: Type.Optional(
              Type.Unsafe<"task" | "resident">({
                type: "string",
                enum: ["task", "resident"],
                description: "task (default): one task, one result. resident: stays alive for more messages",
              }),
            ),
            label: Type.Optional(Type.String({ description: `Residents only: a short name to tell it apart (at most ${LABEL_MAX} characters)` })),
            ...spawnFields,
          }),
      // Before pi's schema check, so the model gets these errors rather than a generic enum or extra-field one.
      prepareArguments: (args: unknown) => checkSpawnArgs(args, allowed),
      async execute(
        _id,
        params: { kind?: "task" | "resident"; label?: string; role?: string; task: string; project?: string; cwd?: string; model?: string; thinking?: ThinkingLevel },
        _signal,
        _update,
        c,
      ) {
        checkSpawnArgs(params, allowed);
        checkCanSpawn();
        const resident = params.kind === "resident";
        if (params.kind !== undefined && params.kind !== "task" && !resident) throw new Error(`Unknown kind "${params.kind}". Kinds: task, resident`);
        if (middle && resident) throw new Error("only tasks can be spawned below the top level");
        if (!resident && params.label !== undefined) throw new Error("label is only for residents");
        // Nothing to hibernate into without a session file.
        if (resident && !c.sessionManager.getSessionFile()) throw new Error("residents need a leader session file");
        const label = resident ? checkLabel(params.label) : undefined;
        if (params.thinking !== undefined && !THINKING_LEVELS.includes(params.thinking)) {
          throw new Error(`Unknown thinking level "${params.thinking}". Levels: ${THINKING_LEVELS.join(", ")}`);
        }
        // Models with credentials, and the leader's own (it runs, also when not listed there).
        if (params.model !== undefined) checkModel(params.model, [...(c.model ? [c.model] : []), ...c.modelRegistry.getAvailable()]);
        // Absolute in the record, so a restart or revive runs in the same folder.
        if (params.cwd !== undefined) params = { ...params, cwd: resolveChildCwd(params.cwd, defaultChildCwd(c)) };
        const { kind: _kind, label: _label, role, ...rest } = params;
        const spec = { ...rest, ...withRole(role) };
        if (resident) {
          // Checked before anything is recorded (the manager checks again).
          if (residents.count() >= MAX_RESIDENTS) throw new Error(`resident cap reached (${MAX_RESIDENTS}): kill a resident first`);
          const id = spawnResident(c, { ...spec, ...(label !== undefined && { label }) });
          return text(residentStartedText(agentId(id), label, role));
        }
        const id = spawn(c, spec, "model");
        return text(
          `Started subagent ${agentId(id)} (${roleLabel(role)}${params.model ? `, ${params.model}` : ""}${params.thinking ? `, thinking ${params.thinking}` : ""}). Its result arrives later as a [subagent ${agentId(id)}] message and starts a new turn; ` +
            "do not wait or poll: continue with other work or end your turn.",
        );
      },
    } as ToolDefinition<TSchema>);
  };

  /** A middle agent's task tools: registered at its first session start, only when it may spawn. */
  let middleTools = false;
  const registerMiddleTools = () => {
    if (!middle || middleTools || !middle.canSpawn()) return;
    middleTools = true;
    const role = middle.role();
    spawnable = spawnableRoles({ ...(role && { role }), subagent: true });
    registerTools();
  };

  /** The tools: all of them at the top level (at load), the task tools in a middle agent (registerMiddleTools). */
  function registerTools(): void {
    registerSpawnTool();

    pi.registerTool({
      name: TOOL.kill,
      label: "Subagent: kill",
      description: middle
        ? "Kill a running subagent and everything it started. It ends with a `killed` result."
        : "Kill a running subagent. It ends with a `killed` result. A resident ends for good (hibernated ones too).",
      parameters: Type.Object({ id: ID }),
      async execute(_id, params: { id: string }, _signal, _update, c) {
        const n = parseAgentId(params.id);
        if (n === undefined) throw new Error(`Not an agent ID: ${params.id}`);
        return text(await kill(n, "leader", c));
      },
    } as ToolDefinition<TSchema>);

    top?.registerTool({
      name: TOOL.restart,
      label: "Subagent: restart",
      description: "Start a finished subagent's task again in a fresh subagent (same role, task, project and cwd; new ID). Tasks only.",
      parameters: Type.Object({ id: ID }),
      async execute(_id, params: { id: string }, _signal, _update, c) {
        checkCanSpawn();
        const n = parseAgentId(params.id);
        if (n === undefined) throw new Error(`Not an agent ID: ${params.id}`);
        return text(restart(c, n, "model"));
      },
    } as ToolDefinition<TSchema>);

    pi.registerTool({
      name: TOOL.get,
      label: "Subagent: get",
      description:
        "Show subagent results by ID: task, summary and structured detail, with numbered lines. A running subagent shows its state. " +
        (middle ? "" : "A resident (a4) shows its conversation; a resident message (a4.3) shows that message with its full detail. ") +
        "Use `lines` for a range and `maxChars` to see more.",
      parameters: Type.Object({
        ids: Type.Array(Type.String({ description: "Agent ID (a3) or resident message ID (a4.3)" }), { minItems: 1, maxItems: MAX_IDS, description: `IDs (at most ${MAX_IDS})` }),
        lines: Type.Optional(
          Type.Array(Type.Integer(), { minItems: 2, maxItems: 2, description: "Line range, 1-based and inclusive; negative counts from the end" }),
        ),
        maxChars: Type.Optional(Type.Integer({ minimum: 100, description: `Characters per result (default ${DEFAULT_MAX_CHARS})` })),
      }),
      annotations: { readOnlyHint: true },
      async execute(_id, params: { ids: string[]; lines?: [number, number]; maxChars?: number }, _signal, _update, c) {
        const idx = index(c);
        const ridx = residentIndex(c);
        const out = params.ids.map((raw) => {
          const ref = parseMessageRef(raw);
          if (ref === undefined) return `${raw}: not an agent or message ID`;
          const n = ref.id;
          const resident = ridx.get(n);
          if (resident) return getResident(n, ref.n, resident, params);
          if (ref.n !== undefined) return `${raw}: ${agentId(n)} is not a resident`;
          const live = manager.view(n);
          if (live) return `${liveHeader(live, now())} (no result yet)`;
          const r = idx.get(n);
          if (!r) return `${agentId(n)}: no such subagent on this branch`;
          const result = resultOf(n, r);
          if (!result) return `${agentId(n)} (${roleLabel(recordedRole(r.start))}): no result recorded`;
          const text = formatGet(result, params);
          return r.result || r.end ? text : `${text}\n(not delivered yet: it also arrives as a [subagent ${agentId(n)}] message when you are idle)`;
        });
        return text(out.join("\n\n"));
      },
    } as ToolDefinition<TSchema>);

    pi.registerTool({
      name: TOOL.grep,
      label: "Subagent: grep",
      description:
        (middle
          ? "Find subagent results by regex over their task, summary and detail, newest first, with line numbers for subagent_get. "
          : "Find subagent results by regex over their task, summary and detail, and resident messages by their text and detail, newest first, with line numbers for subagent_get. ") +
        'Case-insensitive unless the pattern has an uppercase letter. `pattern: "."` lists the results.',
      parameters: Type.Object({
        pattern: Type.String({ description: "JavaScript regex, matched line by line" }),
        ids: Type.Optional(Type.Array(ID, { minItems: 1, maxItems: MAX_IDS, description: "Search only these agents" })),
        context: Type.Optional(Type.Integer({ minimum: 0, maximum: 20, description: "Lines of context around each match (default 0)" })),
      }),
      annotations: { readOnlyHint: true },
      async execute(_id, params: { pattern: string; ids?: string[]; context?: number }, _signal, _update, c) {
        let re: RegExp;
        try {
          re = compilePattern(params.pattern);
        } catch (err) {
          throw new Error(`Invalid pattern: ${(err as Error).message}`);
        }
        // `a4.3` narrows to its resident, like `a4`.
        const only = params.ids && new Set(params.ids.map((raw) => parseMessageRef(raw)?.id).filter((n) => n !== undefined));
        return text(formatGrep(grepDocs(searchDocs(c, only), re, params.context ?? 0)));
      },
    } as ToolDefinition<TSchema>);

    top?.registerTool({
      name: TOOL.send,
      label: "Subagent: send",
      description:
        "Send a message to a resident subagent. Idle or hibernated: it starts its next turn (a hibernated one is woken first). " +
        "Busy: `deliver` steer (default; reaches it before its next model call) or followUp (after its current turn). " +
        "Its answer arrives later as a [subagent aN.M] message; do not poll.",
      parameters: Type.Object({
        id: Type.String({ description: "Resident ID, e.g. a4" }),
        message: Type.String({ description: "The message" }),
        deliver: Type.Optional(
          Type.Unsafe<"steer" | "followUp">({ type: "string", enum: ["steer", "followUp"], description: "When the resident is busy: steer (default) or followUp" }),
        ),
      }),
      async execute(_id, params: { id: string; message: string; deliver?: "steer" | "followUp" }, _signal, _update, c) {
        ctx = c;
        const n = residentId(params.id, c, TOOL.send);
        const deliver = params.deliver ?? "steer";
        if (deliver !== "steer" && deliver !== "followUp") throw new Error(`Unknown deliver "${String(deliver)}": steer or followUp`);
        const outcome = await residents.send(n, params.message, deliver);
        // Recorded once RPC accepted it, so the record says what really happened.
        const k = known.get(n);
        const seq = k ? k.seq++ : 1;
        const send: ResidentSendRecord = { id: n, seq, text: params.message, deliver: outcome.deliver, woke: outcome.woke, ts: now() };
        pi.appendEntry(RESIDENT_ENTRY.send, send);
        return text(sentText(agentId(n), outcome));
      },
    } as ToolDefinition<TSchema>);

    top?.registerTool({
      name: TOOL.abort,
      label: "Subagent: abort",
      description: "Stop a resident subagent's current turn; the resident stays (kill it with subagent_kill to end it).",
      parameters: Type.Object({ id: Type.String({ description: "Resident ID, e.g. a4" }) }),
      async execute(_id, params: { id: string }, _signal, _update, c) {
        const n = residentId(params.id, c, TOOL.abort);
        return text((await residents.abort(n)) ? `Aborted ${agentId(n)}'s turn.` : `${agentId(n)} is not busy.`);
      },
    } as ToolDefinition<TSchema>);

    pi.registerTool({
      name: TOOL.list,
      label: "Subagent: list",
      description: middle
        ? "List your running subagents: ID, role, state."
        : "List the alive resident subagents and the running tasks: ID, label, role, state, messages, cost.",
      parameters: Type.Object({}),
      annotations: { readOnlyHint: true },
      async execute(_id, _params, _signal, _update, c) {
        const ridx = residentIndex(c);
        const rows: Array<[number, ListItem]> = [];
        for (const v of residents.views()) {
          const n = parseAgentId(v.id)!;
          const r = ridx.get(n);
          const shown = r ? shownMessages(r) : [];
          const cost = lastCost(shown);
          rows.push([n, {
            kind: "resident",
            id: v.id,
            ...(v.label !== undefined && { label: v.label }),
            role: v.role,
            state: v.state,
            since: stateSince(v, r),
            messages: shown.length,
            ...(cost !== undefined && { costUsd: cost }),
            ...(v.report && { report: v.report }),
          }]);
        }
        for (const v of manager.views()) {
          rows.push([parseAgentId(v.id)!, { kind: "task", id: v.id, role: v.role, state: v.state, since: v.startedAt, ...(v.report && { report: v.report }) }]);
        }
        rows.sort(([a], [b]) => a - b);
        const listed = listText(rows.map(([, item]) => item), residents.count(), MAX_RESIDENTS, now());
        return text(middle ? tasksOnlyList(listed) : listed);
      },
    } as ToolDefinition<TSchema>);
  }
  if (!middle) registerTools();

  // ── depth ──

  // Every run, so a /depth change reaches the model; pi patches only a changed section. A middle agent's section is the child's (child.ts).
  top?.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections[DEPTH_SECTION] = depthSection(depth.value, "top");
  });

  top?.registerCommand("depth", {
    description: "Subagent depth: /depth (show) · /depth N (children spawned from now on get N−1; 0 turns spawning off)",
    handler: async (args, c) => {
      const arg = args.trim();
      if (!arg) return c.ui.notify(depthText(depth), "info");
      const n = parseDepth(arg);
      if (n === undefined) return c.ui.notify("/depth: expected an integer ≥ 0", "error");
      pi.appendEntry<DepthEntry>(DEPTH_ENTRY, { depth: n, by: "command", ts: now() });
      depth = { value: n, source: "session" };
      c.ui.notify(depthSetText(n), "info");
    },
  });

  // ── /agent ──

  /** A resident's /agent page: header, conversation (undelivered messages too), live progress, its keys. */
  const residentAgentPage = (c: ExtensionContext, id: number, r: ResidentRecorded): AgentPage & { messages: Record<string, number> } => {
    const live = residents.views().find((v) => v.id === agentId(id));
    const p = residentPage({ ...r, messages: shownMessages(r).map((s) => s.message) }, live, now());
    return { title: p.lines[0]!, lines: p.lines, headings: p.headings, messages: p.messages, live: !!live && RUNNING.has(live.state), actions: residentActions(c, id, live) };
  };

  /**
   * Keys of a resident's page: `x` kill (by the user: the leader gets a `killed by user` notice
   * without a turn) while it is alive, `a` abort while it is busy. An ended resident has none
   * (not v1's kill key either).
   */
  const residentActions = (c: ExtensionContext, id: number, live: ResidentView | undefined): PageAction[] => {
    // views() leaves out killed and failed residents.
    if (!live) return [];
    const a = agentId(id);
    const actions: PageAction[] = [{ key: "x", label: "kill", confirm: `kill ${a}?`, running: `killing ${a}…`, run: () => kill(id, "user", c) }];
    if (live.state === "busy") actions.push({ key: "a", label: "abort", running: `aborting ${a}…`, run: () => abortResident(id) });
    return actions;
  };

  const page = (c: ExtensionContext, id: number): AgentPage => {
    const resident = residentIndex(c).get(id);
    if (resident) return residentAgentPage(c, id, resident);
    const live = manager.view(id);
    if (live) return { title: liveHeader(live, now()), ...livePage(live, now()), live: true };
    const r = index(c).get(id);
    const result = resultOf(id, r);
    if (result) {
      const title = r?.result || r?.end ? resultHeader(result) : `${resultHeader(result)} · not delivered yet`;
      return { title, ...resultPage(result), live: false };
    }
    if (r) return { title: `${agentId(id)} · ${roleLabel(recordedRole(r.start))}`, ...noResultPage(r.start.task), live: false };
    return { title: agentId(id), lines: ["no such subagent on this branch"], live: false };
  };

  /** The /agent header line: the command, then this session's depth (plan ui). */
  const panelTitle = (title: string) => `${title} · ${agentDepthText(depth)}`;

  /** The pages as text for modes without a panel, under the same depth line as the panel's header. */
  const pagesText = (c: ExtensionContext, ids: readonly number[]) =>
    [agentDepthText(depth), ...ids.map((id) => { const p = page(c, id); return [p.title, ...p.lines].join("\n"); })].join("\n\n");

  const openPanel = (c: ExtensionContext, ids: number[], title: string, start: number, line?: number) =>
    c.ui.custom<void>(
      (tui, theme, _keybindings, done) =>
        new AgentViewer(tui, theme, panelTitle(title), ids, (id) => page(c, id), (id) => kill(id, "user", c), () => done(), {
          start,
          ...(line !== undefined && { line }),
        }),
      { overlay: true, overlayOptions: VIEWER_OVERLAY },
    );

  /** The page line of message `a4.3`, or the error saying why there is none. */
  const messageLine = (c: ExtensionContext, ref: { id: number; n: number }): number => {
    const name = residentMessageId(ref.id, ref.n);
    const r = residentIndex(c).get(ref.id);
    if (!r) throw new Error(`${name}: ${agentId(ref.id)} is not a resident`);
    const line = residentAgentPage(c, ref.id, r).messages[name];
    if (line === undefined) throw new Error(`${name}: no such message`);
    return line;
  };

  /**
   * Opens the pages of agent and message IDs (`a3 a4.3`) in the given order; a message ID
   * scrolls its page to that message when it is the first page. Non-TUI modes get the pages as
   * text (as v1). Bad input is notified with the usage.
   */
  const openRefs = async (c: ExtensionContext, tokens: readonly string[], title: string): Promise<void> => {
    const refs = tokens.map((t) => [t, parseMessageRef(t)] as const);
    const bad = refs.find(([, r]) => r === undefined);
    if (bad) return c.ui.notify(`Not an agent or message ID: ${bad[0]}. ${AGENT_USAGE}`, "error");
    const ids = [...new Set(refs.map(([, r]) => r!.id))];
    const first = refs[0]![1]!;
    let line: number | undefined;
    if (first.n !== undefined) {
      try {
        line = messageLine(c, { id: first.id, n: first.n });
      } catch (err) {
        return c.ui.notify((err as Error).message, "error");
      }
    }
    if (c.mode !== "tui") {
      c.ui.notify(pagesText(c, ids), "info");
      return;
    }
    await openPanel(c, ids, title, 0, line);
  };

  const allIds = (c: ExtensionContext): number[] =>
    [...new Set([...index(c).keys(), ...manager.ids(), ...residentIndex(c).keys()])].sort((a, b) => a - b);

  top?.registerCommand("agent", {
    description: "Subagents: /agent (browse all) · /agent a3 · /agent a4.3 · /agent grep <regex> · /agent kill a3 · /agent abort a4 · /agent restart a3",
    handler: async (args, c) => {
      ctx = c;
      const [verb = "", ...rest] = args.trim().split(/\s+/).filter(Boolean);
      const arg = rest.join(" ");
      const notifyError = (err: unknown) => c.ui.notify((err as Error).message, "error");
      if (verb === "kill" || verb === "restart" || verb === "abort") {
        const n = parseAgentId(arg);
        if (n === undefined) return notifyError(new Error(`Usage: /agent ${verb} <id>, e.g. /agent ${verb} ${verb === "abort" ? "a4" : "a3"}`));
        try {
          if (verb === "abort") c.ui.notify(await abortResident(residentId(arg, c, "/agent abort")), "info");
          else c.ui.notify(verb === "kill" ? await kill(n, "user", c) : restart(c, n, "user"), "info");
        } catch (err) {
          notifyError(err);
        }
        return;
      }
      let ids: number[];
      let title: string;
      let start: number;
      if (verb === "grep") {
        if (!arg) return notifyError(new Error("Usage: /agent grep <regex>"));
        let re: RegExp;
        try {
          re = compilePattern(arg);
        } catch (err) {
          return notifyError(new Error(`Invalid pattern: ${(err as Error).message}`));
        }
        // Hits are newest first: pages oldest first, opened at the newest (as v1).
        const hits = grepDocs(searchDocs(c), re).hits.map((h) => parseMessageRef(h.resultId)!.id);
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
    },
  });

  return { unfinished: () => manager.unfinished().map(agentId) };
}
