import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatCost, sessionCost, sessionUsage } from "./cost.ts";

const usage = (total: number, extra: object = {}) => ({
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
  ...extra,
});

function file(lines: object[], extra: string[] = []): string {
  const f = join(mkdtempSync(join(tmpdir(), "subagent-cost-")), "child.jsonl");
  writeFileSync(f, [...lines.map((l) => JSON.stringify(l)), ...extra, ""].join("\n"));
  return f;
}

const assistant = (total: number, provider = "anthropic", model = "opus", extra: object = {}) => ({
  type: "message",
  message: { role: "assistant", content: [], provider, model, usage: usage(total), ...extra },
});

test("sessionCost: assistant messages, tool results, usage, compaction and branch-summary entries; other entries and bad lines ignored", () => {
  const f = file(
    [
      { type: "session", id: "s" },
      { type: "message", message: { role: "user", content: "hi" } },
      assistant(0.01),
      assistant(0.02),
      { type: "message", message: { role: "toolResult", content: [], usage: usage(0.006) } },
      { type: "usage", kind: "cache_warm", provider: "anthropic", model: "opus", usage: usage(0.003) },
      { type: "compaction", summary: "s", usage: usage(0.004) },
      { type: "branch_summary", summary: "s", usage: usage(0.005) },
      { type: "custom", customType: "pi-agent.metrics", data: { costUsd: 99 } },
    ],
    ["{not json"],
  );
  assert.ok(Math.abs(sessionCost(f)! - 0.048) < 1e-9);
});

test("sessionCost: undefined for a missing file or one without cost", () => {
  assert.equal(sessionCost("/nonexistent/child.jsonl"), undefined);
  assert.equal(sessionCost(file([{ type: "message", message: { role: "user", content: "hi" } }])), undefined);
});

test("sessionUsage: per model as pi groups it; tool and summary usage go to the current model", () => {
  const f = file([
    { type: "compaction", summary: "early", usage: usage(0.001) }, // before any assistant: the first model
    assistant(0.01, "anthropic", "opus", { responseModel: "opus-2026" }),
    { type: "message", message: { role: "toolResult", content: [], usage: usage(0.002) } },
    assistant(0.02, "openai", "gpt", { usage: usage(0.02, { reasoning: 1 }) }),
    { type: "branch_summary", summary: "s", usage: usage(0.004) },
    { type: "usage", kind: "subagent", provider: "anthropic", model: "opus-2026", usage: usage(0.1, { cacheWrite1h: 3 }) },
  ]);
  const u = sessionUsage(f)!;
  assert.ok(Math.abs(u.costUsd - 0.137) < 1e-9);
  const byKey = Object.fromEntries(u.byModel.map((m) => [`${m.provider}/${m.model}`, m.usage]));
  assert.deepEqual(Object.keys(byKey), ["anthropic/opus-2026", "openai/gpt"]);
  assert.ok(Math.abs(byKey["anthropic/opus-2026"]!.cost.total - 0.113) < 1e-9);
  assert.equal(byKey["anthropic/opus-2026"]!.input, 4);
  assert.equal(byKey["anthropic/opus-2026"]!.cacheWrite1h, 3);
  assert.equal(byKey["anthropic/opus-2026"]!.reasoning, undefined);
  assert.ok(Math.abs(byKey["openai/gpt"]!.cost.total - 0.024) < 1e-9);
  assert.equal(byKey["openai/gpt"]!.reasoning, 1);
});

test("sessionUsage: without any assistant message, unattributed usage goes to the fallback model or only to the cost", () => {
  const f = file([{ type: "compaction", summary: "s", usage: usage(0.004) }]);
  assert.deepEqual(sessionUsage(f, "anthropic/opus")!.byModel.map((m) => `${m.provider}/${m.model}`), ["anthropic/opus"]);
  const none = sessionUsage(f)!;
  assert.equal(none.costUsd, 0.004);
  assert.deepEqual(none.byModel, []);
});

test("formatCost: cents, and three decimals below a cent", () => {
  assert.equal(formatCost(0.0641), "$0.06");
  assert.equal(formatCost(1.236), "$1.24");
  assert.equal(formatCost(0.0042), "$0.004");
  assert.equal(formatCost(0), "$0.00");
});
