import { readFileSync } from "node:fs";
import type { Usage } from "@earendil-works/pi-ai";

/** A child's usage of one model, recorded in the leader's session as a `usage` entry. */
export interface ModelUsage {
  provider: string;
  model: string;
  usage: Usage;
}

/** What a child's session used: per model, and the total cost in USD. */
export interface SessionUsage {
  costUsd: number;
  byModel: ModelUsage[];
}

/**
 * What a child's session used, summed from its session file as pi's session stats do: assistant
 * messages, tool results that carry usage, `usage` entries (cache warming, the child's own
 * subagents) and compaction / branch-summary generation. pi appends entries synchronously, so when
 * the child's last assistant message (the `send_to_leader` call) has ended, the file is complete
 * enough for the result.
 *
 * Usage is grouped by model as pi does (`provider/responseModel ?? model`). Tool-result and
 * summary usage has no model of its own: it goes to the model of the latest assistant message
 * before it (the first one when none came before), else to `fallbackModel` (`provider/id`),
 * else it counts in `costUsd` only.
 *
 * Undefined when the file cannot be read or records no usage.
 */
export function sessionUsage(file: string, fallbackModel?: string): SessionUsage | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  const byKey = new Map<string, ModelUsage>();
  const unattributed: Usage[] = [];
  let current: { provider: string; model: string } | undefined;
  let costUsd = 0;
  let seen = false;
  const add = (to: { provider: string; model: string }, usage: Usage) => {
    const key = `${to.provider}/${to.model}`;
    const prev = byKey.get(key);
    byKey.set(key, { provider: to.provider, model: to.model, usage: prev ? combineUsage(prev.usage, usage) : usage });
  };
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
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
  if (!seen) return undefined;
  const fallback = splitModel(fallbackModel);
  if (fallback) for (const u of unattributed) add(fallback, u);
  return { costUsd, byModel: [...byKey.values()] };
}

/** What a child's session cost in USD (see sessionUsage). */
export function sessionCost(file: string): number | undefined {
  return sessionUsage(file)?.costUsd;
}

interface FoundUsage {
  usage: Usage;
  /** The model the usage belongs to; none for tool results and summaries. */
  model?: { provider: string; model: string };
  /** From an assistant message: its model is the current one from here on. */
  assistant?: boolean;
}

function usageOf(entry: Record<string, unknown>): FoundUsage | undefined {
  if (entry.type === "message") {
    const m = entry.message as { role?: unknown; usage?: unknown; provider?: unknown; model?: unknown; responseModel?: unknown } | undefined;
    const usage = validUsage(m?.usage);
    if (!usage) return undefined;
    if (m?.role === "assistant") {
      const model = typeof m.responseModel === "string" ? m.responseModel : m.model;
      if (typeof m.provider === "string" && typeof model === "string") return { usage, model: { provider: m.provider, model }, assistant: true };
      return { usage };
    }
    return m?.role === "toolResult" ? { usage } : undefined;
  }
  if (entry.type === "usage") {
    const usage = validUsage(entry.usage);
    if (!usage) return undefined;
    if (typeof entry.provider === "string" && typeof entry.model === "string") return { usage, model: { provider: entry.provider, model: entry.model } };
    return { usage };
  }
  if (entry.type === "compaction" || entry.type === "branch_summary") {
    const usage = validUsage(entry.usage);
    return usage && { usage };
  }
  return undefined;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The usage with every count a finite number; undefined without a finite `cost.total`. */
function validUsage(raw: unknown): Usage | undefined {
  const u = raw as Partial<Usage> | undefined;
  const total = u?.cost?.total;
  if (typeof total !== "number" || !Number.isFinite(total)) return undefined;
  return {
    input: num(u!.input),
    output: num(u!.output),
    cacheRead: num(u!.cacheRead),
    cacheWrite: num(u!.cacheWrite),
    ...(u!.cacheWrite1h !== undefined && { cacheWrite1h: num(u!.cacheWrite1h) }),
    ...(u!.reasoning !== undefined && { reasoning: num(u!.reasoning) }),
    ...(u!.imageOutput !== undefined && { imageOutput: num(u!.imageOutput) }),
    totalTokens: num(u!.totalTokens),
    cost: {
      input: num(u!.cost!.input),
      output: num(u!.cost!.output),
      cacheRead: num(u!.cost!.cacheRead),
      cacheWrite: num(u!.cost!.cacheWrite),
      total,
      ...(u!.cost!.totalFromProvider === true && { totalFromProvider: true }),
    },
  };
}

/** Sum of two usages, as pi's combineUsage: optional splits kept when either side has them. */
function combineUsage(a: Usage, b: Usage): Usage {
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

function splitModel(name: string | undefined): { provider: string; model: string } | undefined {
  const i = name?.indexOf("/") ?? -1;
  return name && i > 0 && i < name.length - 1 ? { provider: name.slice(0, i), model: name.slice(i + 1) } : undefined;
}

/** `$0.06`, `$1.24`; below a cent `$0.004`. */
export function formatCost(usd: number): string {
  return usd > 0 && usd < 0.01 ? `$${usd.toFixed(3)}` : `$${usd.toFixed(2)}`;
}
