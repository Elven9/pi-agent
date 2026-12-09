import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createSessionUpload } from "./index.ts";
import { METRICS_FLUSH_CHANNEL, SESSION_ABORTED_CHANNEL, SUBAGENT_SESSIONS_CHANNEL, type SubagentSessionsRequest } from "../shared/protocol.ts";
import { server } from "./test-server.ts";

/** Minimal stand-in for the parts of ExtensionAPI the extension uses. */
async function fakePi(
  settings: object | string | undefined,
  sessionFile: string | undefined,
  o: { mode?: string; entries?: unknown[]; env?: NodeJS.ProcessEnv; subagents?: (request: SubagentSessionsRequest) => void } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-upload-ext-"));
  const settingsPath = join(dir, "session-upload.json");
  if (settings !== undefined) await writeFile(settingsPath, typeof settings === "string" ? settings : JSON.stringify(settings));
  const handlers = new Map<string, (event: any, ctx: any) => any>();
  const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void> }>();
  const notices: Array<[string, string]> = [];
  const flushes: unknown[] = [];
  /** Channels emitted, in order. */
  const emitted: string[] = [];
  /** Widget calls: [key, shown], with the first rendered line while shown. */
  const widgets: Array<[string, string | undefined]> = [];
  const terminal: string[] = [];
  const listeners = new Map<string, (data: unknown) => void>();
  const pi = {
    on: (event: string, handler: (event: any, ctx: any) => any) => void handlers.set(event, handler),
    registerCommand: (name: string, options: any) => void commands.set(name, options),
    events: {
      emit: (channel: string, data: unknown) => {
        emitted.push(channel);
        if (channel === METRICS_FLUSH_CHANNEL) flushes.push(channel);
        if (channel === SUBAGENT_SESSIONS_CHANNEL) o.subagents?.(data as SubagentSessionsRequest);
      },
      on: (channel: string, l: (data: unknown) => void) => void listeners.set(channel, l),
    },
  } as unknown as ExtensionAPI;
  const ctx = {
    mode: o.mode,
    hasUI: true,
    ui: {
      notify: (message: string, level: string) => void notices.push([message, level]),
      setWidget: (key: string, factory: any) => {
        if (!factory) return void widgets.push([key, undefined]);
        const widget = factory({ requestRender() {} }, { fg: (_c: string, t: string) => t });
        widgets.push([key, widget.render(80)[0]]);
        widget.dispose();
      },
    },
    sessionManager: {
      getSessionFile: () => sessionFile,
      getHeader: () => ({ type: "session", id: "sess-1" }),
      getSessionId: () => "sess-1",
      getEntries: () => o.entries ?? [],
    },
  };
  const stream = { isTTY: true, write: (s: string) => terminal.push(s) > 0 };
  createSessionUpload({ settingsPath, env: { CF_ID: "id-1", ...o.env }, progress: { stream } })(pi);
  await handlers.get("session_start")!({ type: "session_start" }, ctx);
  return {
    notices,
    flushes,
    emitted,
    widgets,
    terminal,
    shutdown: (reason: string) => handlers.get("session_shutdown")!({ type: "session_shutdown", reason }, ctx),
    command: () => commands.get("upload")!.handler("", ctx),
    /** Another extension's announcement. */
    hear: (channel: string, data: unknown) => listeners.get(channel)?.(data),
  };
}

async function sessionFile(id = "sess-1"): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), "pi-agent-upload-sess-")), "s.jsonl");
  await writeFile(path, JSON.stringify({ type: "session", id }) + "\n");
  return path;
}

test("uploads on quit, new, resume and fork, not on reload; flushes metrics first", async () => {
  const srv = await server(200);
  try {
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint, headers: { "CF-Access-Client-Id": "$CF_ID" } }, await sessionFile());
    assert.deepEqual(pi.notices, []);
    for (const reason of ["reload", "quit", "new", "resume", "fork"]) await pi.shutdown(reason);
    assert.equal(srv.requests.length, 4);
    assert.equal(pi.flushes.length, 4);
    assert.equal(srv.requests[0].url, "/v1/sessions/mac-1/sess-1");
    assert.equal(srv.requests[0].headers["cf-access-client-id"], "id-1");
  } finally {
    srv.close();
  }
});

test("a subagent session is sent with its parent link headers; others without", async () => {
  const srv = await server(200);
  try {
    const entries = [{ type: "custom", customType: "pi-agent.parent", data: { sessionId: "lead-1", agentId: "a3" } }];
    const child = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile(), { entries });
    await child.shutdown("quit");
    const plain = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile());
    await plain.shutdown("quit");
    assert.equal(srv.requests[0].headers["x-pi-parent-session-id"], "lead-1");
    assert.equal(srv.requests[0].headers["x-pi-parent-agent-id"], "a3");
    assert.equal(srv.requests[1].headers["x-pi-parent-session-id"], undefined);
  } finally {
    srv.close();
  }
});

test("/upload notifies; without settings or a session file nothing is sent", async () => {
  const srv = await server(200);
  try {
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile());
    await pi.command();
    assert.match(pi.notices[0][0], /^Uploaded session sess-1 \(1 KB\) in \d+\.\ds$/);

    const noFile = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, join(tmpdir(), "pi-agent-none.jsonl"));
    await noFile.command();
    await noFile.shutdown("quit");
    assert.match(noFile.notices[0][0], /^Nothing to upload yet/);

    const off = await fakePi(undefined, await sessionFile());
    await off.command();
    await off.shutdown("quit");
    assert.match(off.notices[0][0], /^Session upload is not configured: no .*session-upload\.json$/);
    assert.equal(srv.requests.length, 1);
  } finally {
    srv.close();
  }
});

test("TUI: a spinner widget for /upload and /new, a terminal line on quit", async () => {
  const srv = await server(200);
  try {
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile(), { mode: "tui" });
    await pi.command();
    await pi.shutdown("new");
    assert.equal(pi.widgets.length, 4);
    assert.match(pi.widgets[0]![1]!, /^. Uploading session… \d+\.\ds$/);
    assert.deepEqual(pi.widgets[1], ["session-upload", undefined]);
    assert.equal(pi.terminal.length, 0);
    await pi.shutdown("quit");
    assert.equal(pi.widgets.length, 4);
    assert.match(pi.terminal[0]!, /^\r\x1b\[2K. Uploading session… \d+\.\ds$/);
    assert.match(pi.terminal.at(-1)!, /^Session uploaded in \d+\.\ds\n$/);
    assert.equal(pi.terminal.at(-2), "\r\x1b[2K");
  } finally {
    srv.close();
  }
});

test("without the TUI (json, rpc) no spinner", async () => {
  const srv = await server(200);
  try {
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile(), { mode: "rpc" });
    await pi.command();
    await pi.shutdown("quit");
    assert.deepEqual([pi.widgets.length, pi.terminal.length, srv.requests.length], [0, 0, 2]);
  } finally {
    srv.close();
  }
});

test("an aborted session (startup error) is not uploaded on the way out; /upload still works", async () => {
  const srv = await server(200);
  try {
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile());
    pi.hear(SESSION_ABORTED_CHANNEL, { message: "bad setup" });
    for (const reason of ["quit", "new", "resume", "fork"]) await pi.shutdown(reason);
    assert.equal(srv.requests.length, 0);
    await pi.command();
    assert.equal(srv.requests.length, 1);
  } finally {
    srv.close();
  }
});

test("invalid settings: one warning at start, uploads off", async () => {
  const pi = await fakePi({ machineId: "my mac", endpoint: "https://x.example" }, await sessionFile());
  assert.equal(pi.notices.length, 1);
  assert.match(pi.notices[0][0], /^\[session-upload\] uploads are off: Invalid .*\n\/machineId/);
  assert.equal(pi.notices[0][1], "warning");
});

test("a failed upload on shutdown goes to stderr, /upload shows it", async () => {
  const srv = await server(403);
  const errors: string[] = [];
  const original = console.error;
  console.error = (message: string) => void errors.push(message);
  try {
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile());
    await pi.shutdown("quit");
    await pi.command();
    assert.match(errors[0], /^\[session-upload\] PUT .* failed: HTTP 403/);
    assert.match(pi.notices[0][0], /^Session upload failed: PUT .* HTTP 403/);
    assert.equal(pi.notices[0][1], "error");
  } finally {
    console.error = original;
    srv.close();
  }
});

test("the leader uploads its subagents' sessions with its own, in parallel, with parent headers; on the way out it closes them first", async () => {
  const srv = await server(200);
  try {
    const children = [
      { agentId: "a1", file: await sessionFile("child-1") },
      { agentId: "a2", file: await sessionFile("child-2") },
    ];
    const requests: SubagentSessionsRequest[] = [];
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile(), {
      subagents: (r) => {
        requests.push(r);
        r.reply(Promise.resolve(children));
      },
    });
    await pi.shutdown("quit");
    assert.deepEqual(
      srv.requests.map((r) => [r.url, r.headers["x-pi-parent-session-id"], r.headers["x-pi-parent-agent-id"]]).sort(),
      [
        ["/v1/sessions/mac-1/child-1", "sess-1", "a1"],
        ["/v1/sessions/mac-1/child-2", "sess-1", "a2"],
        ["/v1/sessions/mac-1/sess-1", undefined, undefined],
      ],
    );
    assert.deepEqual(requests[0]!.close, { reason: "quit" });
    // The children are ended (and their results recorded) before the metrics flush and the uploads.
    assert.deepEqual(pi.emitted, [SUBAGENT_SESSIONS_CHANNEL, METRICS_FLUSH_CHANNEL]);

    await pi.command();
    assert.equal(requests[1]!.close, undefined, "/upload does not stop the subagents");
    assert.match(pi.notices[0]![0], /^Uploaded session sess-1 \(1 KB\) and 2 subagent sessions in \d+\.\ds$/);
    assert.equal(srv.requests.length, 6);
  } finally {
    srv.close();
  }
});

test("a subagent session that cannot be sent is reported; the others and the leader's still go", async () => {
  const srv = await server(200);
  const errors: string[] = [];
  const original = console.error;
  console.error = (message: string) => void errors.push(message);
  try {
    const broken = join(await mkdtemp(join(tmpdir(), "pi-agent-upload-sess-")), "broken.jsonl");
    await writeFile(broken, "not a session\n");
    const children = [
      { agentId: "a1", file: broken },
      { agentId: "a2", file: await sessionFile("child-2") },
    ];
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile(), { subagents: (r) => r.reply(Promise.resolve(children)) });
    await pi.shutdown("quit");
    assert.deepEqual(srv.requests.map((r) => r.url).sort(), ["/v1/sessions/mac-1/child-2", "/v1/sessions/mac-1/sess-1"]);
    assert.match(errors[0]!, /^\[session-upload\] subagent session a1: .*broken\.jsonl: no session header/);
    await pi.command();
    assert.match(pi.notices[1]![0], /^Subagent session upload failed: a1: /);
  } finally {
    console.error = original;
    srv.close();
  }
});

test("a subagent process does not upload on its way out (its leader does); /upload still sends it with the parent headers", async () => {
  const srv = await server(200);
  try {
    const entries = [{ type: "custom", customType: "pi-agent.parent", data: { sessionId: "lead-1", agentId: "a3" } }];
    const env = { PI_AGENT_PARENT_SESSION: "lead-1", PI_AGENT_PARENT_AGENT: "a3" };
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile(), { entries, env });
    for (const reason of ["quit", "new", "resume", "fork"]) await pi.shutdown(reason);
    assert.equal(srv.requests.length, 0);
    await pi.command();
    assert.equal(srv.requests.length, 1);
    assert.equal(srv.requests[0]!.headers["x-pi-parent-agent-id"], "a3");
    assert.equal(pi.emitted.includes(SUBAGENT_SESSIONS_CHANNEL), false);
  } finally {
    srv.close();
  }
});

test("TUI quit line counts the subagent sessions", async () => {
  const srv = await server(200);
  try {
    const children = [{ agentId: "a1", file: await sessionFile("child-1") }];
    const pi = await fakePi({ machineId: "mac-1", endpoint: srv.endpoint }, await sessionFile(), {
      mode: "tui",
      subagents: (r) => r.reply(Promise.resolve(children)),
    });
    await pi.shutdown("quit");
    assert.match(pi.terminal.at(-1)!, /^Session and 1 subagent session uploaded in \d+\.\ds$/m);
  } finally {
    srv.close();
  }
});

for (const [limit, settings] of [
  [4, {}],
  [2, { parallelSubagentUploads: 2 }],
] as const) test(`uploads run in parallel: subagents at most ${limit} at a time (${"parallelSubagentUploads" in settings ? "configured" : "default"}), next to the leader's`, async () => {
  // A server that holds every request until told, counting how many are open at once.
  const { createServer } = await import("node:http");
  let open = 0;
  let peak = 0;
  const held: Array<() => void> = [];
  const srv = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      peak = Math.max(peak, ++open);
      held.push(() => {
        open--;
        res.writeHead(200).end();
      });
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const endpoint = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    const children = await Promise.all([1, 2, 3, 4, 5, 6].map(async (n) => ({ agentId: `a${n}`, file: await sessionFile(`child-${n}`) })));
    const pi = await fakePi({ machineId: "mac-1", endpoint, ...settings }, await sessionFile(), { subagents: (r) => r.reply(Promise.resolve(children)) });
    const done = pi.command();
    // Release the held requests once no new one has arrived for a few ticks.
    let served = 0;
    let stable = 0;
    let last = -1;
    for (let tick = 0; served < 7; tick++) {
      if (tick > 2000) throw new Error(`stuck: ${served} served, ${open} open`);
      await new Promise((r) => setTimeout(r, 5));
      stable = held.length === last ? stable + 1 : 0;
      last = held.length;
      if (held.length && stable >= 4) {
        for (const release of held.splice(0)) release(), served++;
        last = -1;
      }
    }
    await done;
    assert.equal(peak, limit + 1, "the leader's and the limit of subagent sessions at once");
    assert.match(pi.notices[0]![0], /and 6 subagent sessions/);
  } finally {
    srv.close();
  }
});
