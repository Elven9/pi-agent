import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { type ChildExit, RpcChild, type RpcRecord } from "./rpc.ts";

const FAKE = fileURLToPath(new URL("../../testdata/fake-pi-rpc.mjs", import.meta.url));

const RPC = new URL("./rpc.ts", import.meta.url).href;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits until `pid` is gone (reaping by init may take a moment); false after `ms`. */
async function gone(pid: number, ms = 2000): Promise<boolean> {
  const end = Date.now() + ms;
  while (alive(pid)) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
  return true;
}

/** Runs a leader script (ESM, `RpcChild` and `FAKE` in scope); resolves with its stdout and exit code. */
function leader(body: string, timeoutMs = 5000): Promise<{ stdout: string; code: number | null; timedOut: boolean }> {
  const code = `import { RpcChild } from ${JSON.stringify(RPC)};\nconst FAKE = ${JSON.stringify(FAKE)};\n${body}`;
  const proc = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  let stdout = "";
  proc.stdout.setEncoding("utf8").on("data", (c: string) => (stdout += c));
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      resolve({ stdout, code: null, timedOut: true });
    }, timeoutMs);
    proc.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ stdout, code, timedOut: false });
    });
  });
}

function fake(spec: object) {
  const child = new RpcChild(process.execPath, [FAKE], { cwd: process.cwd(), env: { ...process.env, FAKE_RPC: JSON.stringify(spec) } });
  const events: RpcRecord[] = [];
  child.onEvent((e) => events.push(e));
  const exit = new Promise<ChildExit>((resolve) => child.onExit(resolve));
  const settled = new Promise<void>((resolve) => child.onEvent((e) => e.type === "agent_settled" && resolve()));
  const grandchild = new Promise<number>((resolve) => child.onEvent((e) => e.type === "grandchild" && resolve(Number(e.pid))));
  return { child, events, exit, settled, grandchild };
}

test("requests are answered by ID; events reach listeners; LF-only framing keeps U+2028 inside a record", async () => {
  const unicode = "a\u2028b\u2029c";
  const { child, events, settled } = fake({ steps: [{ tool: "bash", args: { command: "ls" } }], result: { status: "ok", summary: "done" }, unicode });
  const [state, prompt] = await Promise.all([child.request("get_state"), child.request("prompt", { message: "go" })]);
  assert.deepEqual(state, { sessionFile: "/tmp/child.jsonl" });
  assert.deepEqual(prompt, { disposition: "started" });
  await settled;
  assert.equal(events.find((e) => e.type === "message_update")?.text, unicode);
  assert.deepEqual(
    events.map((e) => `${e.type}${e.toolName ? `:${e.toolName}` : ""}`),
    ["agent_start", "message_update", "tool_execution_start:bash", "tool_execution_end:bash", "tool_execution_start:send_to_leader", "tool_execution_end:send_to_leader", "agent_end", "agent_settled"],
  );
  await child.stop(1000);
});

test("stop: stdin EOF + SIGTERM ends an orderly child", async () => {
  const { child, exit } = fake({ hang: true });
  await child.request("prompt", { message: "go" });
  const t0 = Date.now();
  await child.stop(5000);
  const e = await exit;
  assert.ok(e.code === 0 || e.signal === "SIGTERM", JSON.stringify(e));
  assert.ok(Date.now() - t0 < 2000);
});

test("stop: SIGKILL after the grace period for a child that ignores SIGTERM and EOF", async () => {
  const { child, exit } = fake({ hang: true, ignoreTerm: true });
  await child.request("prompt", { message: "go" });
  const t0 = Date.now();
  await child.stop(300);
  assert.equal((await exit).signal, "SIGKILL");
  assert.ok(Date.now() - t0 >= 250);
});

test("a crash rejects pending requests and reports the exit with stderr", async () => {
  const { child, exit } = fake({ crash: 3 });
  await child.request("prompt", { message: "go" }).catch(() => {});
  const e = await exit;
  assert.equal(e.code, 3);
  assert.match(child.stderrTail(), /fake crash/);
  await assert.rejects(child.request("get_state"), /exited with code 3/);
});

test("a command that cannot start is an exit with an error", async () => {
  const child = new RpcChild("/no/such/pi", [], { cwd: process.cwd(), env: process.env });
  const e = await new Promise<ChildExit>((resolve) => child.onExit(resolve));
  assert.match(e.error ?? "", /ENOENT/);
});

test("extension_ui_request records reach onUiRequest listeners, not onEvent", async () => {
  const status = { method: "setStatus", id: "u1", statusKey: "pi-agent.subtree", statusText: '{"v":1,"running":1,"below":1}' };
  const { child, events, settled } = fake({ ui: [status, { method: "notify", id: "u2", message: "hi" }], result: { status: "ok", summary: "done" } });
  const ui: RpcRecord[] = [];
  child.onUiRequest((r) => ui.push(r));
  await child.request("prompt", { message: "go" });
  await settled;
  assert.deepEqual(ui, [{ type: "extension_ui_request", ...status }, { type: "extension_ui_request", method: "notify", id: "u2", message: "hi" }]);
  assert.equal(events.some((e) => e.type === "extension_ui_request"), false);
  await child.stop(1000);
});

test("stop: the SIGKILL after the grace period reaches a grandchild; child and grandchild ignore SIGTERM", async () => {
  const { child, exit, grandchild } = fake({ hang: true, ignoreTerm: true, grandchild: { ignoreTerm: true } });
  const gpid = await grandchild;
  const pid = child.pid!;
  await child.stop(300);
  assert.equal((await exit).signal, "SIGKILL");
  assert.ok(await gone(pid), "child gone");
  assert.ok(await gone(gpid), "grandchild gone");
});

test("stop: a grandchild that ignores SIGTERM is killed after the grace period even when the child ended at once", async () => {
  const { child, exit, grandchild } = fake({ hang: true, grandchild: { ignoreTerm: true } });
  const gpid = await grandchild;
  const t0 = Date.now();
  await child.stop(300);
  assert.ok(Date.now() - t0 < 250, "stop resolves when the child exits");
  assert.notEqual((await exit).signal, "SIGKILL");
  assert.ok(alive(gpid), "the grandchild still runs within the grace period");
  assert.ok(await gone(gpid), "grandchild gone after the grace period");
});

test("a child gets stdin EOF and ends when its leader dies without stopping it", async () => {
  const run = await leader(`
    const c = new RpcChild(process.execPath, [FAKE], { cwd: process.cwd(), env: { ...process.env, FAKE_RPC: "{}" } });
    await c.request("get_state");
    process.stdout.write(String(c.pid));
    process.exit(0);
  `);
  assert.equal(run.code, 0);
  assert.ok(await gone(Number(run.stdout)), "the orphaned child ended on stdin EOF");
});

test("a leader exits on its own once it stopped its child (the child does not keep it alive)", async () => {
  const run = await leader(`
    const c = new RpcChild(process.execPath, [FAKE], { cwd: process.cwd(), env: { ...process.env, FAKE_RPC: "{}" } });
    await c.request("get_state");
    await c.stop(5000);
    process.stdout.write(String(c.pid));
  `, 3000);
  assert.equal(run.timedOut, false);
  assert.equal(run.code, 0);
  assert.equal(alive(Number(run.stdout)), false);
});
