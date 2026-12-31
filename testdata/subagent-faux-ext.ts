// pi extension for subagent process tests: a scripted faux model (provider "faux", model "m")
// that answers with FAUX_STEPS (JSON: [{ tool, args } | { text }], one assistant message each),
// and a "slow_tool" that sleeps `ms`, so a child can be kept busy. Like pi's built-in tools it ends on
// abort: since pi 1.6.0 a child disposes on stdin EOF/SIGTERM/SIGHUP by aborting the run and waiting for
// its tools to return, so a tool that ignored the signal would keep the child alive until it finished.
// `ignoreAbort: true` does exactly that (a child that only SIGKILL ends); `startedFile` is written when
// the tool starts.
//
// Nested trees: FAUX_STEPS_BY_DEPTH (JSON: { "<depth>": steps }) picks the steps by the process's
// PI_AGENT_DEPTH, because every level inherits the same environment.
import { writeFileSync } from "node:fs";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { Type } from "typebox";

type Step = { tool?: string; args?: Record<string, unknown>; text?: string };

function scriptedSteps(): Step[] {
  const byDepth = process.env.FAUX_STEPS_BY_DEPTH;
  if (byDepth) return (JSON.parse(byDepth) as Record<string, Step[]>)[process.env.PI_AGENT_DEPTH ?? "0"] ?? [];
  return JSON.parse(process.env.FAUX_STEPS ?? "[]");
}

export default function (pi: any) {
  const faux = fauxProvider({ provider: "faux", models: [{ id: "m" }] });
  faux.setResponses(
    scriptedSteps().map((s) => (s.tool ? fauxAssistantMessage(fauxToolCall(s.tool, s.args ?? {}), { stopReason: "toolUse" }) : fauxAssistantMessage(fauxText(s.text ?? "")))),
  );
  pi.registerProvider(faux.provider);
  pi.registerTool({
    name: "slow_tool",
    label: "slow",
    description: "Sleeps",
    parameters: Type.Object({ ms: Type.Number(), ignoreAbort: Type.Optional(Type.Boolean()), startedFile: Type.Optional(Type.String()) }),
    async execute(_id: string, p: { ms: number; ignoreAbort?: boolean; startedFile?: string }, signal?: AbortSignal) {
      if (p.startedFile) writeFileSync(p.startedFile, String(process.pid));
      const aborted = await new Promise<boolean>((resolve) => {
        if (signal?.aborted && !p.ignoreAbort) return resolve(true);
        const timer = setTimeout(() => resolve(false), p.ms);
        if (!p.ignoreAbort) signal?.addEventListener("abort", () => (clearTimeout(timer), resolve(true)), { once: true });
      });
      return { content: [{ type: "text", text: aborted ? "aborted" : "slept" }] };
    },
  });
}
