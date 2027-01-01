import { afterEach, describe, expect, it, vi } from "vitest";
import { parseManifest } from "../contracts/manifest";
import type { ShellToWorker, WorkerToShell } from "../contracts/messages";

type FakeScope = {
  postMessage(message: WorkerToShell): void;
  onmessage?: (event: { data: ShellToWorker }) => void;
};

interface Call {
  method: string;
  url: string;
  body: string;
  reply(status: number, data: unknown): void;
  fail(): void;
  aborted: boolean;
}

const manifest = parseManifest({
  id: "async-app",
  name: "Async App",
  version: "1.0.0",
  author: { name: "Test" },
  engine: "autolang",
  entry: "main.atl",
  permissions: { ui: true, notifications: true, cloud: { read: true, write: true }, ai: true, scheduler: true },
  limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
  ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
});

const SOURCE = `
@import("os/cloud")
@import("os/ai")
class AsyncApp extends Application {
    var log: String = rememberSaveable("log", "")
    var clicks: Int = rememberSaveable("clicks", 0)
    constructor() {
        super()
    }
    @override
    fun onEvent(eventType: String, nodeId: String, value: String) {
        this.clicks = this.clicks + 1
        when (nodeId) {
            "read" -> OsCloud.readTextAsync("read", value)
            "write" -> OsCloud.writeTextAsync("write", "a.txt", value)
            "ask" -> OsAi.askAsync("ask", value)
            "start" -> Scheduler.sync(url = value).every(600).startAsync("start")
            "last" -> Scheduler.sync(url = value).lastAsync("last")
            "lastOrStart" -> Scheduler.sync(url = value).lastOrStartAsync("lastOrStart")
            "cancel" -> OsAsync.cancel(value)
        }
    }
    @override
    fun onAsyncResult(id: String, result: AsyncResult) {
        this.log = this.log + "[" + id + ":" + result.ok.toString() + ":" + result.text + ":" + result.code + "]"
    }
    @override
    fun onBuild(): Widget {
        return Text("clicks=" + this.clicks.toString() + " pending=" + OsAsync.isPending("read").toString() + " log=" + this.log)
    }
}
`;

const MODULES = {
  "schedule/sync.atl": "fun main(): Void { getInput() }",
  "schedule/sync.manifest.json": JSON.stringify({ version: 1, input: { type: "object", required: ["url"], properties: { url: { type: "string" } } } }),
};

async function startWorker() {
  const messages: WorkerToShell[] = [];
  const calls: Call[] = [];
  const scope: FakeScope = { postMessage: (message) => messages.push(message) };
  vi.stubGlobal("self", scope);
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    if (!/\/(cloud|ai|scheduler)\b/.test(url)) return Promise.resolve(new Response("{}", { status: 200 }));
    return new Promise<Response>((resolve, reject) => {
      const call: Call = {
        method: init.method ?? "GET",
        url,
        body: String(init.body ?? ""),
        reply: (status, data) => resolve(new Response(JSON.stringify(data), { status })),
        fail: () => reject(new TypeError("offline")),
        aborted: false,
      };
      init.signal?.addEventListener("abort", () => {
        call.aborted = true;
        reject(init.signal?.reason);
      });
      calls.push(call);
    });
  });
  vi.resetModules();
  await import("./tool.worker");
  const send = (data: ShellToWorker) => scope.onmessage?.({ data });
  send({ kind: "boot", instanceId: "async", userId: "u1", manifest, source: SOURCE, modules: MODULES } as ShellToWorker);
  await vi.waitFor(() => expect(JSON.stringify(messages)).toContain(`"kind":"ready"`), { timeout: 4000 });
  send({ kind: "run" } as ShellToWorker);
  let seq = 0;
  const click = (nodeId: string, value = "") =>
    send({ kind: "event", event: { type: "change", nodeId, value, seq: ++seq } } as ShellToWorker);
  const shows = (text: string) =>
    vi.waitFor(() => expect(JSON.stringify(messages)).toContain(text), { timeout: 5000 });
  const callCount = (count: number) => vi.waitFor(() => expect(calls).toHaveLength(count), { timeout: 5000 });
  const stop = async () => {
    send({ kind: "shutdown" } as ShellToWorker);
    await vi.waitFor(() => expect(messages.some((m) => m.kind === "shutdown.ack")).toBe(true));
  };
  return { messages, calls, send, click, shows, callCount, stop };
}

describe("background network calls", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the app usable while a call runs and delivers its answer later", async () => {
    const app = await startWorker();
    app.click("read", "a.txt");
    await app.callCount(1);
    await app.shows("clicks=1 pending=true log=");
    app.click("other");
    await app.shows("clicks=2 pending=true log=");
    app.calls[0].reply(200, { content: "xin chào" });
    await app.shows("clicks=2 pending=false log=[read:true:xin chào:]");
    await app.stop();
  }, 30_000);

  it("drops the old answer when the same id asks for something else, and ignores a repeat", async () => {
    const app = await startWorker();
    app.click("read", "a.txt");
    await app.callCount(1);
    app.click("read", "a.txt");
    app.click("read", "b.txt");
    await app.callCount(2);
    expect(app.calls[0].aborted).toBe(true);
    app.calls[1].reply(200, { content: "B" });
    await app.shows("log=[read:true:B:]");
    expect(app.calls).toHaveLength(2);
    await app.stop();
  }, 30_000);

  it("reports a failed call through result.code", async () => {
    const app = await startWorker();
    app.click("ask", "hi");
    await app.callCount(1);
    app.calls[0].fail();
    await app.shows("log=[ask:false::AI_UNAVAILABLE]");
    await app.stop();
  }, 30_000);

  it("starts a schedule in the background and returns its task name", async () => {
    const app = await startWorker();
    app.click("start", "https://example.com");
    await app.callCount(1);
    await app.shows("clicks=1");
    expect(app.calls[0].body).toContain("https://example.com");
    app.calls[0].reply(200, { taskId: "t1", taskName: "sync-1", runId: "r1" });
    await app.shows("log=[start:true:sync-1:]");
    await app.stop();
  }, 30_000);

  it.each(["last", "lastOrStart"])("asks for %s in the background too", async (operation) => {
    const app = await startWorker();
    app.click(operation, "https://example.com");
    await app.callCount(1);
    await app.shows("clicks=1");
    expect(JSON.parse(app.calls[0].body).operation).toBe(operation);
    app.calls[0].reply(200, { taskId: "t1", taskName: "sync-1", runId: "r1" });
    await app.shows(`log=[${operation}:true:sync-1:]`);
    await app.stop();
  }, 30_000);

  it("does not deliver a cancelled call", async () => {
    const app = await startWorker();
    app.click("read", "a.txt");
    await app.callCount(1);
    app.click("cancel", "read");
    await app.shows("clicks=2 pending=false log=");
    expect(app.calls[0].aborted).toBe(true);
    await app.stop();
    expect(JSON.stringify(app.messages)).not.toContain("log=[");
  }, 30_000);

  it("runs writes in order and reads after them", async () => {
    const app = await startWorker();
    app.click("write", "1");
    app.click("write", "2");
    app.click("read", "a.txt");
    await app.callCount(1);
    await app.shows("clicks=3");
    expect(app.calls).toHaveLength(1);
    expect(app.calls[0].body).toContain('"content":"1"');
    app.calls[0].reply(200, {});
    await app.callCount(2);
    expect(app.calls[1].body).toContain('"content":"2"');
    app.calls[1].reply(200, {});
    await app.callCount(3);
    expect(app.calls[2].method).toBe("GET");
    app.calls[2].reply(200, { content: "2" });
    await app.shows("[read:true:2:]");
    await app.stop();
  }, 30_000);

  it("finishes a write but gives up on a read when the app closes", async () => {
    const app = await startWorker();
    app.click("write", "last");
    app.click("ask", "hi");
    await app.callCount(2);
    app.send({ kind: "shutdown" } as ShellToWorker);
    const ask = app.calls.find((call) => call.url.includes("/ai"));
    const write = app.calls.find((call) => call.url.includes("/cloud"));
    await vi.waitFor(() => expect(ask?.aborted).toBe(true));
    expect(app.messages.some((m) => m.kind === "shutdown.ack")).toBe(false);
    write?.reply(200, {});
    await vi.waitFor(() => expect(app.messages.some((m) => m.kind === "shutdown.ack")).toBe(true));
  }, 30_000);
});
