// Command line of a real pi child for subagent process tests: the pinned pi CLI in RPC mode, no
// extensions but the scripted faux model (and, with `subagent: true`, the subagent extension in
// child mode, loaded from source with the .md loader; with `role`, also the scenario profile
// extension, which applies `--role` and announces it to the subagent extension).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export const PI_CLI = here("../node_modules/@earendil-works/pi-coding-agent/dist/cli.js");
const MD_LOADER = here("../scripts/md-loader.mjs");
const FAUX = here("./subagent-faux-ext.ts");
const SUBAGENT = here("../src/subagent/index.ts");
const PROFILE = here("../src/scenario-profile/index.ts");

/**
 * PI_AGENT_SUBAGENT_COMMAND for a middle agent in these tests: its own children are the same
 * pinned pi with the faux model, the scenario profile extension (a role child gets `--role`) and
 * the subagent extension (the subagent adds RPC mode, role, model and session arguments, see
 * childArgs). Steps per level: FAUX_STEPS_BY_DEPTH.
 */
export function subagentCommand() {
  return JSON.stringify([process.execPath, "--import", MD_LOADER, PI_CLI, "--no-extensions", "-e", FAUX, "-e", PROFILE, "-e", SUBAGENT, "--provider", "faux"]);
}

/**
 * `steps`: the faux model's answers (FAUX_STEPS). `role`: the child runs it (`--role`, with the
 * scenario profile extension). `env`: extra environment (e.g. a resident's kind and ID).
 */
export function childPiArgs(steps, { subagent = false, role, env: extra = {} } = {}) {
  const profile = role !== undefined ? ["-e", PROFILE] : [];
  const args = ["--import", MD_LOADER, PI_CLI, "--mode", "rpc", "--no-extensions", "-e", FAUX, ...profile, ...(subagent ? ["-e", SUBAGENT] : []), ...(role !== undefined ? ["--role", role] : []), "--provider", "faux", "--model", "m", "--no-session"];
  const agentDir = mkdtempSync(join(tmpdir(), "subagent-pi-"));
  const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1", PI_SKIP_VERSION_CHECK: "1", PI_AGENT_SUBAGENT: "1", FAUX_STEPS: JSON.stringify(steps), ...extra };
  return { args, options: { cwd: process.cwd(), env } };
}
