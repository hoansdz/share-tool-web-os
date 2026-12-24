import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { ShellToWorker, TerminalLaunch, WorkerToShell } from "@/runtime/contracts/messages";
import type { ToolEvent } from "@/runtime/contracts/ui";
import { AppHost, type AppHostCallbacks } from "./app-host";

/** A worker that stays busy until the test answers for it. */
class SlowWorker {
  static last: SlowWorker;
  onmessage?: (event: { data: unknown }) => void;
  sent: ShellToWorker[] = [];
  terminate = vi.fn();
  constructor() {
    SlowWorker.last = this;
  }
  postMessage(message: ShellToWorker) {
    this.sent.push(message);
  }
  reply(message: WorkerToShell) {
    this.onmessage?.({ data: message });
  }
}

const manifest = parseManifest({
  id: "slow-app",
  name: "Slow App",
  version: "1.0.0",
  author: { name: "Test" },
  engine: "autolang",
  entry: "main.atl",
  permissions: { ui: true, notifications: false },
  limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
  ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
});

function start(terminal?: TerminalLaunch, onResult: AppHostCallbacks["onResult"] = () => undefined) {
  const noop = () => undefined;
  const callbacks: AppHostCallbacks = {
    onReady: noop, onSchema: noop, onNotify: noop, onLog: noop, onSaveFailed: noop, onResult, onSync: noop,
  };
  const host = new AppHost("i1", manifest, "", callbacks);
  host.start("local", undefined, undefined, terminal);
  const worker = SlowWorker.last;
  worker.reply({ kind: "ready", engine: "autolang" });
  let seq = 0;
  const send = (type: ToolEvent["type"], nodeId: string, value = "") => host.sendEvent({ type, nodeId, value, seq: ++seq });
  const events = () => worker.sent.flatMap((m) => (m.kind === "event" ? [`${m.event.type}:${m.event.nodeId}:${m.event.value}`] : []));
  return { host, worker, send, events };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", SlowWorker);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("delivers waiting input before closing the app", () => {
  const { host, worker, send, events } = start();
  send("change", "title", "abc");
  send("click", "save");
  void host.shutdown();
  expect(events()).toEqual(["change:title:abc", "click:save:"]);
  expect(worker.sent.at(-1)).toEqual({ kind: "shutdown" });
});

it("keeps the newest text when a slow app falls far behind", () => {
  const { host, send, events } = start();
  for (let i = 1; i <= 200; i += 1) send("change", "title", String(i));
  send("click", "save");
  send("change", "title", "after");
  void host.shutdown();
  expect(events()).toEqual(["change:title:200", "click:save:", "change:title:after"]);
});

it("still stops a hung app when background work reports a result", () => {
  const onResult = vi.fn();
  const { worker, send, events } = start(undefined, onResult);
  const ok = { ok: true, durationMs: 1, memoryBytes: 0 };
  worker.reply({ kind: "run.result", result: ok });
  send("click", "loop");
  send("click", "next");
  worker.reply({ kind: "run.result", result: ok, background: true });
  expect(events()).toEqual(["click:loop:"]);
  vi.advanceTimersByTime(3_300);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(onResult).toHaveBeenLastCalledWith(expect.objectContaining({ ok: false }));
});

it("opens files one at a time and stops an app that hangs on one", () => {
  const { host, worker } = start();
  const launches = () => worker.sent.filter((m) => m.kind === "launch");
  host.launchFile("a.txt");
  expect(launches()).toHaveLength(0);
  worker.reply({ kind: "run.result", result: { ok: true, durationMs: 1, memoryBytes: 0 } });
  expect(launches()).toEqual([{ kind: "launch", filePath: "a.txt" }]);
  vi.advanceTimersByTime(3_300);
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("keeps every terminal line and runs none of them after closing", () => {
  const { host, worker, send, events } = start({ command: "x", args: [] });
  const result = { ok: true, durationMs: 1, memoryBytes: 0 };
  send("change", "input", "one");
  send("change", "input", "two");
  send("change", "input", "three");
  worker.reply({ kind: "run.result", result });
  worker.reply({ kind: "run.result", result });
  void host.shutdown();
  expect(events()).toEqual(["change:input:one", "change:input:two"]);
});

it("stops a hung app after one second but lets a slow save finish", () => {
  const hung = start();
  void hung.host.shutdown();
  vi.advanceTimersByTime(1_000);
  expect(hung.worker.terminate).toHaveBeenCalledOnce();

  const saving = start();
  void saving.host.shutdown();
  saving.worker.reply({ kind: "shutdown.saving" });
  vi.advanceTimersByTime(10_000);
  expect(saving.worker.terminate).not.toHaveBeenCalled();
  saving.worker.reply({ kind: "shutdown.ack" });
  expect(saving.worker.terminate).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(60_000);
  expect(saving.worker.terminate).toHaveBeenCalledOnce();
});

it("does not count waiting for the network as the app hanging", () => {
  const onResult = vi.fn();
  const { worker } = start(undefined, onResult);
  for (let i = 0; i < 4; i += 1) {
    vi.advanceTimersByTime(500);
    worker.reply({ kind: "host.wait", waiting: true });
    vi.advanceTimersByTime(4_000);
    worker.reply({ kind: "host.wait", waiting: false });
  }
  expect(worker.terminate).not.toHaveBeenCalled();
  // 2000 of the 3300 ms are used, so a loop after the requests is still stopped.
  vi.advanceTimersByTime(1_299);
  expect(worker.terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(onResult.mock.lastCall?.[0].error.message).toContain("3000ms");
});

it("stops a run that waits for the network too long in total", () => {
  const onResult = vi.fn();
  const { worker } = start(undefined, onResult);
  worker.reply({ kind: "host.wait", waiting: true });
  vi.advanceTimersByTime(40_000);
  worker.reply({ kind: "host.wait", waiting: false });
  worker.reply({ kind: "host.wait", waiting: true });
  vi.advanceTimersByTime(19_999);
  expect(worker.terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(onResult.mock.lastCall?.[0].error.message).toContain("Chờ mạng");
});

it("gives a click its own time when background work is waiting for the network", () => {
  const { worker, send } = start();
  const result = { ok: true, durationMs: 1, memoryBytes: 0 };
  worker.reply({ kind: "run.result", result });
  worker.reply({ kind: "host.wait", waiting: true });
  send("click", "x");
  vi.advanceTimersByTime(10_000);
  worker.reply({ kind: "host.wait", waiting: false });
  expect(worker.terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(3_300);
  expect(worker.terminate).toHaveBeenCalledOnce();
});
