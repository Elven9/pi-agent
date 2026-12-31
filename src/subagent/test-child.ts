import { exitText, type ChildExit, type ChildHandle, type RpcRecord } from "./rpc.ts";

/** Subagent tests only, not part of the extension. */
/** In-memory child: the test drives its events and exit. */
export class FakeChild implements ChildHandle {
  pid = 1;
  requests: Array<{ type: string; fields?: Record<string, unknown> }> = [];
  stopped = 0;
  /** Exits on stop (default) or keeps running until `exitNow`. */
  exitOnStop = true;
  private events: Array<(e: RpcRecord) => void> = [];
  private uiRequests: Array<(r: RpcRecord) => void> = [];
  private exits: Array<(e: ChildExit) => void> = [];
  private gone?: ChildExit;
  private waiting: Array<() => void> = [];
  /** Answer of `get_last_assistant_text` (`null`: no assistant text). */
  lastAssistantText: string | null = "last assistant words";
  /** What `stderrTail` returns. */
  stderr = "boom on stderr";
  /** Requests held by `hold`, per command type, in order. */
  private holds = new Map<string, Array<{ promise: Promise<unknown>; resolve: (data: unknown) => void; reject: (err: Error) => void }>>();
  private held: Array<{ reject: (err: Error) => void }> = [];

  /**
   * The next request of `type` stays pending until the test resolves or rejects it; exit rejects
   * it as RpcChild does.
   */
  hold(type: string): { resolve: (data?: unknown) => void; reject: (err: Error) => void } {
    let resolve!: (data: unknown) => void;
    let reject!: (err: Error) => void;
    const promise = new Promise<unknown>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const list = this.holds.get(type) ?? [];
    list.push({ promise, resolve, reject });
    this.holds.set(type, list);
    return { resolve, reject };
  }

  request(type: string, fields?: Record<string, unknown>): Promise<unknown> {
    this.requests.push({ type, fields });
    if (this.gone) return Promise.reject(new Error("gone"));
    const h = this.holds.get(type)?.shift();
    if (h) {
      this.held.push(h);
      return h.promise;
    }
    if (type === "get_last_assistant_text") return Promise.resolve({ text: this.lastAssistantText });
    if (type === "steer" || type === "follow_up") return Promise.resolve({ disposition: "queued" });
    if (type === "abort") return Promise.resolve(undefined);
    return Promise.resolve(type === "get_state" ? { sessionFile: "/s/child.jsonl" } : { disposition: "started" });
  }
  onEvent(l: (e: RpcRecord) => void) {
    this.events.push(l);
  }
  onExit(l: (e: ChildExit) => void) {
    this.exits.push(l);
  }
  emit(e: RpcRecord) {
    for (const l of this.events) l(e);
  }
  onUiRequest(l: (r: RpcRecord) => void) {
    this.uiRequests.push(l);
  }
  /** An `extension_ui_request` record on the child's stdout (`type` is added). */
  emitUi(fields: Record<string, unknown>) {
    for (const l of this.uiRequests) l({ type: "extension_ui_request", id: "ui", ...fields });
  }
  exitNow(exit: ChildExit = { code: 0, signal: null }) {
    if (this.gone) return;
    this.gone = exit;
    for (const h of this.held.splice(0)) h.reject(new Error(exitText(exit)));
    for (const l of this.exits) l(exit);
    for (const w of this.waiting.splice(0)) w();
  }
  stop(): Promise<void> {
    this.stopped++;
    if (this.exitOnStop) this.exitNow({ code: null, signal: "SIGTERM" });
    return this.gone ? Promise.resolve() : new Promise((r) => this.waiting.push(r));
  }
  stderrTail() {
    return this.stderr;
  }
  /** A resident child's `send_to_leader` call ended (reply or question). */
  sendMessage(kind: "reply" | "question", text: string, extra: { detail?: unknown; detailKind?: string; isError?: boolean } = {}) {
    const { isError = false, ...rest } = extra;
    this.emit({ type: "tool_execution_end", toolName: "send_to_leader", isError, result: { details: { body: { kind, text, ...rest } } } });
  }
  sendResult(status: "ok" | "error", summary: string) {
    this.emit({ type: "tool_execution_end", toolName: "send_to_leader", isError: false, result: { details: { body: { status, summary } } } });
  }
}
