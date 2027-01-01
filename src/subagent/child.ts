import { createCodemodeExtension, type ExtensionAPI, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type, type TSchema } from "typebox";
import { parentLinkFromEnv, sessionParentLink } from "../shared/parent-link.ts";
import { ENTRY, SCENARIO_CHANNEL, type ScenarioSelected } from "../shared/protocol.ts";
import { detailErrors } from "../shared/profiles/detail.ts";
import { isRole, lookupProfile, type Role, type Scenario } from "../shared/profiles/index.ts";
import { childDepth, type Depth, DEPTH_ENV, DEPTH_FLAG, DEPTH_SECTION, depthSection, parseDepth } from "./depth.ts";
import { detailLines } from "./format.ts";
import { type ResultBody, SEND_TO_LEADER, SUBAGENT_ID_ENV, SUBAGENT_KIND_ENV, SUBAGENT_LABEL_ENV } from "./protocol.ts";

const PARAMETERS = Type.Object({
  status: Type.Unsafe<"ok" | "error">({
    type: "string",
    enum: ["ok", "error"],
    description: '"ok" when the task is done, "error" when you could not do it',
  }),
  summary: Type.String({ description: "The outcome in a few sentences; the leader reads it first" }),
  detail: Type.Optional(
    Type.Object(
      {},
      { additionalProperties: true, description: "Structured result; must follow the result format given in the task" },
    ),
  ),
});

/** What a resident's `send_to_leader` call means: handled the message, or needs the leader's answer. */
export type ResidentReplyKind = "reply" | "question";

const RESIDENT_PARAMETERS = Type.Object({
  kind: Type.Unsafe<ResidentReplyKind>({
    type: "string",
    enum: ["reply", "question"],
    description: '"reply" when you have handled the message, "question" when you need the leader\'s answer to continue',
  }),
  text: Type.String({ description: "What the leader reads; keep it short" }),
  detail: Type.Optional(
    Type.Object(
      {},
      { additionalProperties: true, description: "Structured result; must follow the result format given in your instructions" },
    ),
  ),
});

/** `details.body` of a resident's `send_to_leader` result: what the leader reads from the event stream. */
export interface ResidentReplyBody {
  kind: ResidentReplyKind;
  text: string;
  detail?: unknown;
  detailKind?: string;
}

/** Name of the resident's system prompt section (`systemPromptOptions.sections`). */
export const RESIDENT_SECTION = "pi-agent-resident";

/** Who a resident is, as its leader set it in the environment and the scenario profile announced it. */
export interface ResidentIdentity {
  id?: string;
  label?: string;
  scenario?: Role;
}

/**
 * The resident protocol section. Without a label or scenario that part is left out, so the first
 * line never has empty parentheses: `a4 (reviewer, scenario code-writer)`, `a4 (scenario
 * code-writer)`, `a4 (reviewer)` or `a4`. With a scenario its detail schema follows, shown as in
 * the task prompt (detailLines).
 */
export function residentSection(who: ResidentIdentity): string {
  const parts = [...(who.label ? [who.label] : []), ...(who.scenario ? [`scenario ${who.scenario.name}`] : [])];
  const name = [who.id ? `resident subagent ${who.id}` : "a resident subagent", ...(parts.length ? [`(${parts.join(", ")})`] : [])].join(" ");
  const lines = [
    `You are ${name} working for a leader agent. You stay alive across many messages; your conversation is kept between them.`,
    "- Every user message comes from the leader.",
    `- End every turn by calling ${SEND_TO_LEADER} once: kind "reply" when you have handled the message, kind "question" when you need the leader's answer to continue. The answer arrives as the next message.`,
    "- Keep text short; put structured results in detail.",
    "- You cannot reach the user.",
  ];
  if (who.scenario) lines.push(...detailLines(who.scenario));
  return lines.join("\n");
}

/** Throws when `detail` does not match the scenario's schema, so the model fixes it and calls again. */
function checkDetail(scenario: Role | undefined, detail: unknown): void {
  if (detail === undefined || !scenario) return;
  const errors = detailErrors(scenario, detail);
  if (errors.length) {
    throw new Error(`Invalid detail:\n${errors.join("\n")}\nFix detail to match the result format and call ${SEND_TO_LEADER} again.`);
  }
}

/** `detail` (tagged with the scenario's detailKind when known) for a body, or nothing. */
const detailPart = (scenario: Role | undefined, detail: unknown) =>
  detail !== undefined ? { detail, ...(scenario && { detailKind: scenario.detailKind }) } : {};

const sent = <B>(body: B) => ({
  content: [{ type: "text" as const, text: "Sent to the leader." }],
  details: { body },
  // Done: no further model request after this tool batch.
  terminate: true,
});

/**
 * Child side of the subagent extension (process started with PI_AGENT_SUBAGENT=1): `send_to_leader`,
 * no commands or UI. A child at depth 0 has nothing else, so it cannot spawn; a middle agent
 * (isMiddleAgent) also gets the task tools from index.ts, and its task's `send_to_leader` is
 * refused while `deps.running` lists tasks of its own. The leader
 * reads the result from the tool's `details.body` in the child's RPC event stream
 * (`tool_execution_end`). `detail` is checked against the scenario's detail schema when the
 * scenario is known (SCENARIO_CHANNEL from the scenario profile extension).
 *
 * Two kinds, by SUBAGENT_KIND_ENV: `resident` (long-lived, answers many leader messages, see
 * registerResident); anything else is a one-shot task (v1, unchanged).
 *
 * Children are codemode-only whatever the user's `codemode.mode` setting: registering a `codemode`
 * tool while loading replaces pi's (replaceable) built-in codemode extension, and ours runs with
 * `mode: "only"`, so the other active tools are reached through scripts. `send_to_leader` is
 * `model-only` (never script-callable), so it stays declared. Whether `codemode` is active is still
 * up to the scenario's tools (`--tools +codemode` for a general child, see childArgs).
 *
 * At session start the child records the leader session that started it (from `env`, set by the
 * leader) as a `pi-agent.parent` entry, once (shared/parent-link.ts); a revived resident's session
 * file already has it.
 *
 * Depth (design 2026-12-ember-wren): DEPTH_ENV from the parent, clamped by the role's maxDepth
 * (childDepth; missing or invalid: 0). Only the parent sets it: `--depth` is registered (pi fails
 * on unknown flags, and a `pi` an agent starts must still run) but ignored with one stderr line,
 * and `/depth` is not registered. A child with depth ≥ 1 gets a DEPTH_SECTION in its system
 * prompt; one at 0 has today's prompt. The returned `depth()` is the child's depth (the scenario
 * is announced at session start and does not change in a child).
 */
export function registerChild(
  pi: ExtensionAPI,
  env: NodeJS.ProcessEnv = process.env,
  deps: {
    /** Looks up the profile announced on SCENARIO_CHANNEL (tests inject; default: the registry). */
    scenario?: (name: string) => Scenario | Role;
    stderr?: (line: string) => void;
    /** A middle agent's own tasks without a result (`a2`): a task's send_to_leader is refused while any run. */
    running?: () => string[];
  } = {},
): { depth: () => Depth } {
  const lookup = deps.scenario ?? lookupProfile;
  const stderr = deps.stderr ?? ((line: string) => console.error(line));
  createCodemodeExtension({ mode: "only" })(pi);
  let scenario: Role | undefined;
  const depth = (): Depth => childDepth(env[DEPTH_ENV], scenario?.maxDepth);
  const link = parentLinkFromEnv(env);
  let warned = false;
  pi.on("session_start", (_event, ctx) => {
    if (link && !sessionParentLink(ctx.sessionManager.getEntries())) pi.appendEntry(ENTRY.parent, link);
    if (!warned && typeof pi.getFlag(DEPTH_FLAG) === "string") {
      warned = true;
      stderr(`[pi-agent] --${DEPTH_FLAG} ignored in a subagent (depth ${depth().value} from the parent)`);
    }
  });
  pi.events.on(SCENARIO_CHANNEL, (data) => {
    try {
      // A child runs a role (its detail contract and maxDepth); a scenario name gives neither.
      const profile = lookup((data as ScenarioSelected).name);
      scenario = isRole(profile) ? profile : undefined;
    } catch {
      scenario = undefined;
    }
  });
  // Only a child the parent allows to spawn: a depth-0 child keeps today's prompt (the scenario can only lower it).
  if (isMiddleAgent(env)) {
    pi.on("before_agent_start", (event) => {
      const d = depth().value;
      if (d >= 1) event.systemPromptOptions.sections[DEPTH_SECTION] = depthSection(d, "subagent");
    });
  }
  if (env[SUBAGENT_KIND_ENV] === "resident") registerResident(pi, env, () => scenario);
  else registerTask(pi, () => scenario, deps.running ?? (() => []));
  return { depth };
}

/**
 * A subagent the parent allows to spawn (PI_AGENT_DEPTH ≥ 1): a middle agent, with the task tools
 * next to send_to_leader (index.ts). Decided from the environment at load, when tools are
 * registered; a scenario preset can still lower the depth (spawning then fails at call time).
 */
export function isMiddleAgent(env: NodeJS.ProcessEnv): boolean {
  return (parseDepth(env[DEPTH_ENV]) ?? 0) >= 1;
}

/** The error of a task's send_to_leader while its own tasks run (`ids` not empty). */
export function stillRunningError(ids: readonly string[]): string {
  return `${ids.length} subagent${ids.length === 1 ? "" : "s"} still running (${ids.join(", ")}): wait for their results or kill them first`;
}

/**
 * v1 task child: one `send_to_leader` with the task's result. A middle agent's call is refused
 * while its own tasks run (their results would be lost); the error is the tool result, so no
 * result reaches the parent and the model waits or kills them first.
 */
function registerTask(pi: ExtensionAPI, scenario: () => Role | undefined, running: () => string[]): void {
  pi.registerTool({
    name: SEND_TO_LEADER,
    label: "Send to leader",
    description:
      "Send the result of your task to the leader that started you. Call it exactly once, when you are done; the leader cannot answer questions.",
    parameters: PARAMETERS,
    exposure: "model-only",
    async execute(_id, params: { status: "ok" | "error"; summary: string; detail?: unknown }) {
      const ids = running();
      if (ids.length) throw new Error(stillRunningError(ids));
      checkDetail(scenario(), params.detail);
      const body: ResultBody = { status: params.status, summary: params.summary, ...detailPart(scenario(), params.detail) };
      return sent(body);
    },
  } as ToolDefinition<TSchema>);
}

/**
 * Resident child: stays alive across leader messages, which arrive as plain user messages (RPC
 * `prompt`/`steer`/`follow_up`). Every turn ends with `send_to_leader` (kind `reply` or
 * `question`; a question's answer is simply the next message, no blocking tool). Several calls in
 * one turn are allowed, each one leader message.
 *
 * The protocol lives in a system prompt section set on every run, not in the first prompt:
 * compaction cannot drop it, and pi patches only that section when it changes.
 */
function registerResident(pi: ExtensionAPI, env: NodeJS.ProcessEnv, scenario: () => Role | undefined): void {
  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections[RESIDENT_SECTION] = residentSection({
      id: env[SUBAGENT_ID_ENV] || undefined,
      label: env[SUBAGENT_LABEL_ENV] || undefined,
      scenario: scenario(),
    });
  });
  pi.registerTool({
    name: SEND_TO_LEADER,
    label: "Send to leader",
    description:
      'Send a message to the leader: kind "reply" when you have handled its message, kind "question" when you need its answer to continue (it arrives as the next message). Call it at the end of every turn.',
    parameters: RESIDENT_PARAMETERS,
    exposure: "model-only",
    async execute(_id, params: { kind: ResidentReplyKind; text: string; detail?: unknown }) {
      checkDetail(scenario(), params.detail);
      const body: ResidentReplyBody = { kind: params.kind, text: params.text, ...detailPart(scenario(), params.detail) };
      return sent(body);
    },
  } as ToolDefinition<TSchema>);
}
