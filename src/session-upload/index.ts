import { existsSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { parentHeaders, parentLinkFromEnv, sessionParentLink } from "../shared/parent-link.ts";
import {
  METRICS_FLUSH_CHANNEL,
  SESSION_ABORTED_CHANNEL,
  SUBAGENT_SESSIONS_CHANNEL,
  type SubagentSession,
  type SubagentSessionsRequest,
} from "../shared/protocol.ts";
import { type ProgressOptions, seconds, startProgress } from "./progress.ts";
import { loadUploadSettings, SETTINGS_FILE, sessionIdOf, uploadSession, type UploadSettings } from "./upload.ts";

/** Subagent session files uploaded at the same time (besides the leader's). */
const PARALLEL_SUBAGENT_UPLOADS = 4;

/**
 * Runs `run` over `items` with at most `limit` at a time; results in the order of `items`.
 * `run` must not throw (catch inside).
 */
async function mapLimit<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await run(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Session changes that leave the current session behind; `reload` keeps it. */
const UPLOAD_ON = new Set(["quit", "new", "resume", "fork"]);

/**
 * Session upload extension (package manifest). Uploads the raw session file
 * to `PUT <endpoint>/v1/sessions/<machineId>/<sessionId>`, configured in
 * `<agent dir>/extensions/session-upload.json` (no file: off):
 *
 * - `/upload`: now, with a notification,
 * - on `/quit`, `/new`, `/resume` and `/fork`: the session being left, failures on stderr only.
 *
 * The leader uploads its subagents' session files with its own (SUBAGENT_SESSIONS_CHANNEL): on the
 * way out the subagent extension first stops the running children and records their results, so
 * every file is complete; then the leader's file and the child files are sent in parallel (at most
 * PARALLEL_SUBAGENT_UPLOADS children at a time), each child with `x-pi-parent-session-id` and
 * `x-pi-parent-agent-id` headers (the leader's session ID, same machine ID, and the agent ID there). The server replaces a session it already has, so a child
 * uploaded again is fine. A failed child upload is reported and does not stop the others.
 *
 * Children (a parent link in the environment, shared/parent-link.ts) do not upload on their way
 * out: the leader stops them with SIGTERM and SIGKILLs them after a short grace period, which
 * could cut an upload off. `/upload` in a child still sends its file, with the parent headers.
 *
 * Before each upload it asks the metrics extension to append its latest totals, so the file
 * ends with them. A session with no file yet (nothing said) is skipped.
 *
 * When an extension aborted the session (shared/abort.ts: an error that shuts pi down), nothing
 * is uploaded on the way out: the session did not run. `/upload` still works.
 *
 * While it uploads, a spinner shows the elapsed time (progress.ts): a widget above the editor for
 * /upload, /new, /resume and /fork; on quit (the TUI is already stopped) a line on stderr, then
 * `Session uploaded in 1.2s`.
 */
export default createSessionUpload();

/** The extension factory; `opts` are for tests. */
export function createSessionUpload(opts: { settingsPath?: string; env?: NodeJS.ProcessEnv; progress?: ProgressOptions } = {}) {
  return (pi: ExtensionAPI) => register(pi, opts);
}

/** What an upload sent: the leader's file and its subagents'. */
interface Uploaded {
  id: string;
  bytes: number;
  ms: number;
  /** Subagent sessions sent. */
  subagents: number;
  /** One message per subagent session that could not be sent. */
  failures: string[];
}

function register(pi: ExtensionAPI, opts: { settingsPath?: string; env?: NodeJS.ProcessEnv; progress?: ProgressOptions }) {
  /** This process is a subagent: its leader uploads its file. */
  const isChild = parentLinkFromEnv(opts.env ?? process.env) !== undefined;
  const settingsPath = opts.settingsPath ?? join(getAgentDir(), "extensions", SETTINGS_FILE);
  let settings: UploadSettings | undefined;
  let settingsError: string | undefined;
  /**
   * An extension aborted this session. Not reset at session_start: the abort can come from an
   * earlier extension's session_start, and pi loads a fresh instance for every session.
   */
  let aborted = false;
  pi.events.on(SESSION_ABORTED_CHANNEL, () => void (aborted = true));

  pi.on("session_start", async (_event, ctx) => {
    try {
      settings = await loadUploadSettings(settingsPath);
      settingsError = undefined;
    } catch (err) {
      settings = undefined;
      settingsError = (err as Error).message;
      warn(ctx, `[session-upload] uploads are off: ${settingsError}`);
    }
  });

  /**
   * The subagents' session files, from the subagent extension; with `close` it first ends them
   * (session end). None without a subagent extension.
   */
  const subagentSessions = async (close: string | undefined): Promise<SubagentSession[]> => {
    let reply: Promise<SubagentSession[]> | undefined;
    const request: SubagentSessionsRequest = { ...(close !== undefined && { close: { reason: close } }), reply: (p) => void (reply = p) };
    pi.events.emit(SUBAGENT_SESSIONS_CHANNEL, request);
    try {
      return reply ? await reply : [];
    } catch (err) {
      console.error(`[session-upload] subagent sessions: ${(err as Error).message}`);
      return [];
    }
  };

  /**
   * Ends or lists the subagents (`close`: the session_shutdown reason), appends the latest
   * metrics, then uploads the subagents' session files and the leader's with a spinner (`where`,
   * see progress.ts). Undefined when there is no session file yet.
   */
  const upload = async (ctx: ExtensionContext, where: "widget" | "terminal", close?: string): Promise<Uploaded | undefined> => {
    const file = ctx.sessionManager.getSessionFile();
    if (!settings || !file || !existsSync(file)) return undefined;
    const progress = startProgress(ctx, ctx.mode === "tui" ? where : "none", opts.progress);
    try {
      const children = isChild ? [] : await subagentSessions(close);
      pi.events.emit(METRICS_FLUSH_CHANNEL, undefined);
      const s = settings;
      const id = ctx.sessionManager.getHeader()?.id ?? ctx.sessionManager.getSessionId();
      // All files are complete here (the children were ended above), so the leader's and the
      // children's go at the same time; the children PARALLEL_SUBAGENT_UPLOADS at a time.
      const leader = uploadSession(s, id, file, { env: opts.env, extraHeaders: parentHeaders(sessionParentLink(ctx.sessionManager.getEntries())) });
      const sent = mapLimit(children, PARALLEL_SUBAGENT_UPLOADS, async (child): Promise<string | undefined> => {
        try {
          const childId = await sessionIdOf(child.file);
          await uploadSession(s, childId, child.file, { env: opts.env, extraHeaders: parentHeaders({ sessionId: id, agentId: child.agentId }) });
          return undefined;
        } catch (err) {
          return `${child.agentId}: ${(err as Error).message}`;
        }
      });
      // Wait for both before reporting, also when the leader's upload fails.
      const [bytes, results] = await Promise.all([leader.catch((err: unknown) => err as Error), sent]);
      if (bytes instanceof Error) throw bytes;
      const failures = results.filter((r): r is string => r !== undefined);
      return { id, bytes, ms: progress.stop(), subagents: results.length - failures.length, failures };
    } catch (err) {
      progress.stop();
      throw err;
    }
  };

  /** ` and 2 subagent sessions`; empty for none. */
  const withSubagents = (n: number) => (n ? ` and ${n} subagent session${n === 1 ? "" : "s"}` : "");

  pi.registerCommand("upload", {
    description: "Upload this session file to the session server (session-upload.json)",
    handler: async (_args, ctx) => {
      if (!settings) {
        const reason = settingsError ?? `no ${settingsPath}`;
        ctx.ui.notify(`Session upload is not configured: ${reason}`, "warning");
        return;
      }
      try {
        const done = await upload(ctx, "widget");
        ctx.ui.notify(
          done
            ? `Uploaded session ${done.id} (${Math.ceil(done.bytes / 1024)} KB)${withSubagents(done.subagents)} in ${seconds(done.ms)}`
            : "Nothing to upload yet: the session has no file.",
          "info",
        );
        if (done?.failures.length) ctx.ui.notify(`Subagent session upload failed: ${done.failures.join("; ")}`, "error");
      } catch (err) {
        ctx.ui.notify(`Session upload failed: ${(err as Error).message}`, "error");
      }
    },
  });

  pi.on("session_shutdown", async (event, ctx) => {
    if (!UPLOAD_ON.has(event.reason) || aborted || isChild) return;
    // Quit stops the TUI before session_shutdown: the spinner goes to the terminal then.
    const quit = event.reason === "quit";
    try {
      const done = await upload(ctx, quit ? "terminal" : "widget", event.reason);
      for (const failure of done?.failures ?? []) console.error(`[session-upload] subagent session ${failure}`);
      const stream = opts.progress?.stream ?? process.stderr;
      if (done && quit && ctx.mode === "tui" && stream.isTTY) stream.write(`Session${withSubagents(done.subagents)} uploaded in ${seconds(done.ms)}\n`);
    } catch (err) {
      console.error(`[session-upload] ${(err as Error).message}`);
    }
  });
}

function warn(ctx: ExtensionContext, message: string): void {
  if (ctx.hasUI) ctx.ui.notify(message, "warning");
  else console.error(message);
}
