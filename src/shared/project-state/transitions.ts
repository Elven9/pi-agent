import type { GoalStatus, MilestoneStatus, PlanStatus } from "./schemas.ts";

/**
 * Status transitions (goal design, "Status lists"):
 * - plan (design and module): draft → ready → implementing → implemented, forward only (steps may
 *   be skipped); blocked from any non-final status and back only to the one it left (blocked_from);
 *   dropped from any non-final status (blocked included). implemented and dropped are final.
 * - milestone: planned → active → done, forward only; dropped from any non-final status.
 * - goal: active → done | dropped.
 * Setting the same status again is an error (nothing to change).
 */

export type StatusKind = "plan" | "milestone" | "goal";

const FLOW: Record<StatusKind, readonly string[]> = {
  plan: ["draft", "ready", "implementing", "implemented"],
  milestone: ["planned", "active", "done"],
  goal: ["active", "done"],
};
const FINAL: Record<StatusKind, readonly string[]> = {
  plan: ["implemented", "dropped"],
  milestone: ["done", "dropped"],
  goal: ["done", "dropped"],
};
const ALL: Record<StatusKind, readonly string[]> = {
  plan: [...FLOW.plan, "blocked", "dropped"],
  milestone: [...FLOW.milestone, "dropped"],
  goal: [...FLOW.goal, "dropped"],
};

export const isFinal = (kind: StatusKind, status: string) => FINAL[kind].includes(status);

/** Why `from` → `to` is not allowed, or undefined when it is. `blockedFrom`: the status a blocked plan left. */
export function checkTransition(kind: StatusKind, from: string, to: string, blockedFrom?: string): string | undefined {
  for (const s of [from, to]) if (!ALL[kind].includes(s)) return `"${s}" is not a ${kind} status (${ALL[kind].join(", ")})`;
  if (from === to) return `the status is already ${to}`;
  if (isFinal(kind, from)) return `${from} is final: a ${kind} that is ${from} can't change${kind === "plan" ? " (a change gets a new codename)" : ""}`;
  if (to === "dropped") return undefined;
  if (kind === "plan" && from === "blocked") {
    if (blockedFrom === undefined) return "blocked without blocked_from: can't tell which status to go back to";
    return to === blockedFrom ? undefined : `a blocked plan goes back to ${blockedFrom} (the status it left) or to dropped, not ${to}`;
  }
  if (kind === "plan" && to === "blocked") return undefined;
  const flow = FLOW[kind];
  if (flow.indexOf(to) <= flow.indexOf(from)) return `${from} → ${to} goes backwards (${flow.join(" → ")})`;
  return undefined;
}

/** Status fields of a plan file (design or module). */
export interface PlanStatusFields {
  status: PlanStatus;
  blocked_from?: PlanStatus;
}

/**
 * A plan's status fields after `to`: blocked records blocked_from, leaving blocked clears it.
 * Returns the error instead when the transition is not allowed.
 */
export function transitionPlan<T extends PlanStatusFields>(data: T, to: PlanStatus): { data: T } | { error: string } {
  const error = checkTransition("plan", data.status, to, data.blocked_from);
  if (error) return { error };
  const { blocked_from: _, ...rest } = data;
  return { data: (to === "blocked" ? { ...rest, status: to, blocked_from: data.status } : { ...rest, status: to }) as T };
}

export type { GoalStatus, MilestoneStatus };
