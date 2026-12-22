import { afterEach, describe, expect, it, vi } from "vitest";
import { parseManifest } from "../contracts/manifest";
import type { ShellToWorker, WorkerToShell } from "../contracts/messages";

type FakeScope = {
  postMessage(message: WorkerToShell): void;
  onmessage?: (event: { data: ShellToWorker }) => void;
};

const manifest = parseManifest({
  id: "timer-app",
  name: "Timer App",
  version: "1.0.0",
  author: { name: "Test" },
  engine: "autolang",
  entry: "main.atl",
  permissions: { ui: true, notifications: true },
  limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
  ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
});

function appSource(onTimer: string): string {
  return `
class TimerApp extends Application {
    var ticks: Int = rememberSaveable("ticks", 0)
    constructor() {
        super()
    }
    @override
    fun onCreate() {
        OsTimer.setInterval("tick", 100)
    }
    @override
    fun onTimer(id: String) {
        ${onTimer}
    }
    @override
    fun onBuild(): Widget {
        return Text("ticks=" + this.ticks.toString())
    }
}
`;
}

/** Boot the real worker module: the timer wiring lives there, not in WorkerHostAPI. */
async function startWorker(source: string) {
  const messages: WorkerToShell[] = [];
  const scope: FakeScope = { postMessage: (message) => messages.push(message) };
  vi.stubGlobal("self", scope);
  vi.resetModules();
  await import("./tool.worker");
  const send = (data: ShellToWorker) => scope.onmessage?.({ data });
  send({ kind: "boot", instanceId: "timer", userId: "u1", manifest, source, modules: {} } as ShellToWorker);
  await vi.waitFor(() => expect(JSON.stringify(messages)).toContain(`"kind":"ready"`), { timeout: 4000 });
  send({ kind: "run" } as ShellToWorker);
  const stop = async () => {
    send({ kind: "shutdown" } as ShellToWorker);
    await vi.waitFor(() => expect(messages.some((m) => m.kind === "shutdown.ack")).toBe(true));
  };
  return { messages, send, stop };
}

describe("OsTimer in the tool worker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("runs onTimer and re-renders on every interval tick", async () => {
    const { messages, stop } = await startWorker(appSource("this.ticks = this.ticks + 1"));
    await vi.waitFor(() => expect(JSON.stringify(messages)).toContain("ticks=3"), { timeout: 5000 });
    expect(messages.filter((m) => m.kind === "run.result")).toHaveLength(1);
    await stop();
  }, 30_000);

  it("reports a failing onTimer once and stops that timer", async () => {
    const { messages, stop } = await startWorker(appSource('val items: Int[] = []\n        this.ticks = items[5]'));
    const failures = () => messages.filter((m) => m.kind === "run.result" && !m.result.ok);
    await vi.waitFor(() => expect(failures()).toHaveLength(1), { timeout: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(failures()).toHaveLength(1);
    expect(failures()[0]).toMatchObject({ background: true });
    await stop();
  }, 30_000);
});

describe("closing the tool worker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("runs events received before shutdown and drops later ones", async () => {
    const source = `
class CloseApp extends Application {
    var typed: String = rememberSaveable("typed", "")
    constructor() {
        super()
    }
    @override
    fun onEvent(eventType: String, nodeId: String, value: String) {
        this.typed = value
    }
    @override
    fun onBuild(): Widget {
        return Text("typed=" + this.typed)
    }
}
`;
    const { messages, send, stop } = await startWorker(source);
    const change = (value: string, seq: number) =>
      send({ kind: "event", event: { type: "change", nodeId: "title", value, seq } } as ShellToWorker);
    change("a", 1);
    change("ab", 2);
    const stopped = stop();
    change("late", 3);
    await stopped;
    const text = JSON.stringify(messages);
    expect(text).toContain("typed=ab");
    expect(text).not.toContain("typed=late");
    const kinds = messages.map((m) => m.kind);
    expect(kinds.indexOf("shutdown.saving")).toBeLessThan(kinds.indexOf("shutdown.ack"));
    expect(kinds).toContain("shutdown.saving");
  }, 30_000);
});
