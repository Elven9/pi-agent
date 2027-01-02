import { Type, type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";

/**
 * Front matter schemas of the project state files (goal design, state model) and their
 * validation into problems that name the file and the key.
 */

export const PLAN_STATUSES = ["draft", "ready", "implementing", "implemented", "blocked", "dropped"] as const;
export const MILESTONE_STATUSES = ["planned", "active", "done", "dropped"] as const;
export const GOAL_STATUSES = ["active", "done", "dropped"] as const;
export const GOAL_DESIGN_STATUSES = ["draft", "ready", "dropped"] as const;

export type PlanStatus = (typeof PLAN_STATUSES)[number];
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];
export type GoalStatus = (typeof GOAL_STATUSES)[number];

const oneOf = <T extends readonly string[]>(values: T) => Type.Union(values.map((v) => Type.Literal(v)));
const Name = Type.String({ minLength: 1 });

export const PlanStatusSchema = oneOf(PLAN_STATUSES);

/** plans/<repo>/<codename>/design.md */
export const DesignSchema = Type.Object(
  {
    codename: Name,
    status: PlanStatusSchema,
    repo: Name,
    based_on: Type.Array(Name, { minItems: 1 }),
    goal: Type.Optional(Name),
    branch: Type.Optional(Name),
    blocked_from: Type.Optional(PlanStatusSchema),
  },
  { additionalProperties: false },
);
export type DesignData = Static<typeof DesignSchema>;

/** plans/<repo>/<codename>/plan/<module>.md */
export const ModuleSchema = Type.Object(
  {
    role: Name,
    status: PlanStatusSchema,
    blocked_from: Type.Optional(PlanStatusSchema),
    /** One line: what the module is or the question it answers (shown in the design's modules block). */
    summary: Type.Optional(Name),
  },
  { additionalProperties: false },
);
export type ModuleData = Static<typeof ModuleSchema>;

export const MILESTONE_ID_PATTERN = "^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$";

const MilestoneSchema = Type.Object(
  {
    id: Type.String({ pattern: MILESTONE_ID_PATTERN }),
    title: Name,
    status: oneOf(MILESTONE_STATUSES),
    repos: Type.Array(Name),
  },
  { additionalProperties: false },
);
export type Milestone = Static<typeof MilestoneSchema>;

const GoalRepoSchema = Type.Object({ name: Name, need: Name, plan: Type.Optional(Name) }, { additionalProperties: false });
export type GoalRepo = Static<typeof GoalRepoSchema>;

/** goals/<goal>/GOAL.md */
export const GoalSchema = Type.Object(
  { status: oneOf(GOAL_STATUSES), milestones: Type.Array(MilestoneSchema), repos: Type.Array(GoalRepoSchema) },
  { additionalProperties: false },
);
export type GoalData = Static<typeof GoalSchema>;

/** goals/<goal>/design.md */
export const GoalDesignSchema = Type.Object(
  { status: oneOf(GOAL_DESIGN_STATUSES), based_on: Type.Array(Name) },
  { additionalProperties: false },
);
export type GoalDesignData = Static<typeof GoalDesignSchema>;

/** A problem with one file (relative path), naming the key when there is one. */
export interface Problem {
  path: string;
  /** Slash path of the key in the front matter, e.g. `milestones/0/id`; undefined: the whole file. */
  key?: string;
  message: string;
  /** The key is required and missing. */
  missing?: boolean;
}

export const formatProblem = (p: Problem) => `${p.path}: ${p.key !== undefined ? `${p.key}: ` : ""}${p.message}`;

const join = (key: string, part: string | number) => (key ? `${key}/${part}` : String(part));
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Walks the schema so every key gets its own problem (TypeBox's error list stops at the first
 * failing property of an object).
 */
function walk(schema: TSchema, value: unknown, key: string, path: string, out: Problem[]) {
  const s = schema as TSchema & {
    type?: string;
    properties?: Record<string, TSchema>;
    required?: string[];
    additionalProperties?: boolean;
    items?: TSchema;
    anyOf?: Array<{ const?: unknown }>;
  };
  const at = (message: string, extra: Partial<Problem> = {}) => out.push({ path, ...(key && { key }), message, ...extra });
  if (s.type === "object" && s.properties && isRecord(value)) {
    for (const name of s.required ?? []) if (!(name in value)) out.push({ path, key: join(key, name), message: "is missing", missing: true });
    for (const name of Object.keys(value)) {
      if (name in s.properties) walk(s.properties[name]!, value[name], join(key, name), path, out);
      else if (s.additionalProperties === false) out.push({ path, key: join(key, name), message: "is not a known key" });
    }
    return;
  }
  if (s.type === "array" && s.items && Array.isArray(value)) {
    for (const e of Value.Errors({ ...s, items: {} } as TSchema, value)) at(e.message);
    value.forEach((item, i) => walk(s.items!, item, join(key, i), path, out));
    return;
  }
  if (Value.Check(schema, value)) return;
  if (s.anyOf?.every((o) => "const" in o)) {
    at(`must be one of ${s.anyOf.map((o) => String(o.const)).join(", ")}, got ${JSON.stringify(value)}`);
    return;
  }
  const first = [...Value.Errors(schema, value)][0];
  at(first?.message ?? "is invalid");
}

/** Validates front matter data; every problem names the file and the key. */
export function validate<T extends TSchema>(schema: T, data: unknown, path: string): Problem[] {
  if (Value.Check(schema, data)) return [];
  const problems: Problem[] = [];
  if (!isRecord(data)) return [{ path, message: "the front matter must be a mapping of keys" }];
  walk(schema, data, "", path, problems);
  return problems.length ? problems : [{ path, message: "is invalid" }];
}

/** Milestone ids must be unique within a goal. */
export function goalProblems(data: GoalData, path: string): Problem[] {
  const problems: Problem[] = [];
  const ids = new Map<string, number>();
  data.milestones.forEach((m, i) => {
    const first = ids.get(m.id);
    if (first !== undefined) problems.push({ path, key: `milestones/${i}/id`, message: `"${m.id}" is already used by milestones/${first}` });
    else ids.set(m.id, i);
  });
  return problems;
}

/** A based_on entry, classified. Free text is kept and not checked. */
export type BasedOn =
  | { kind: "repo"; repo: string; sha: string; note?: string }
  | { kind: "design"; codename: string; sha: string; note?: string }
  | { kind: "text"; text: string };

/** `<repo>@<sha>[ note]`, `design <codename>@<sha>[ note]`, or free text. */
export function parseBasedOn(entry: string): BasedOn {
  const design = /^design\s+([A-Za-z0-9._-]+)@([0-9a-f]{7,40})(?:\s+(.*))?$/s.exec(entry.trim());
  if (design) return { kind: "design", codename: design[1]!, sha: design[2]!, ...(design[3] && { note: design[3].trim() }) };
  const repo = /^([A-Za-z0-9._-]+)@([0-9a-f]{7,40})(?:\s+(.*))?$/s.exec(entry.trim());
  if (repo) return { kind: "repo", repo: repo[1]!, sha: repo[2]!, ...(repo[3] && { note: repo[3].trim() }) };
  return { kind: "text", text: entry };
}
