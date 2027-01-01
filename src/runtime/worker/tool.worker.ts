/// <reference lib="webworker" />

import type { RunResult, RuntimeEngine } from "../contracts/engine";
import type { ShellToWorker, WorkerToShell } from "../contracts/messages";
import { createEngine } from "./engine/factory";
import { createRuntimeBackend, type RuntimeBackendHandle } from "./host/runtime-backend";
import type { AsyncDelivery } from "./host/async-requests";
import { WorkerHostAPI } from "./host/WorkerHostAPI";

const scope = self as unknown as DedicatedWorkerGlobalScope;

function post(message: WorkerToShell): void {
  scope.postMessage(message);
}

function internalResult(error: unknown): RunResult {
  return {
    ok: false,
    error: { kind: "internal", message: String(error) },
    durationMs: 0,
    memoryBytes: 0,
  };
}

let engine: RuntimeEngine | null = null;
let host: WorkerHostAPI | null = null;
let backend: RuntimeBackendHandle | null = null;
let outputBudget = 0;
let booted = false;
let isBackgroundService = false;
let shuttingDown = false;
let runChain: Promise<void> = Promise.resolve();

async function boot(message: Extract<ShellToWorker, { kind: "boot" }>): Promise<void> {
  if (booted) return;
  booted = true;
  isBackgroundService = Boolean(message.backgroundService);

  try {
    host = new WorkerHostAPI({
      instanceId: message.instanceId,
      userId: message.userId,
      manifest: message.manifest,
      launchPath: message.launchPath,
      permissions: message.permissions,
      incrementalUi: true,
      onTimer: queueTimerEvent,
      onAsyncResult: queueAsyncResult,
      intentRequest: message.intentRequest,
      clipboardText: message.clipboardText,
      post,
    });
    if (message.terminal) {
      host.terminal = {
        ...message.terminal,
        emit(output) {
          outputBudget -= 128 + ("text" in output ? output.text.length : 0);
          if (outputBudget < 0) throw new Error("Terminal output limit exceeded");
          post({ kind: "terminal", output });
        },
      };
    }
    await host.init();
    backend = createRuntimeBackend(host, message.runtimeMode ?? "production", message.previewConfig);

    engine = createEngine({
      instanceId: message.instanceId,
      manifest: message.manifest,
      source: message.source,
      modules: message.modules,
      host: backend.host,
      setEvent: (event) => host?.setEvent(event),
    });

    const result = await engine.init();
    if (!result.ok) {
      // A failed compile/boot is not "ready": report the original diagnostic
      // once and let the shell terminate this worker.
      post({ kind: "run.result", result });
      return;
    }
    post({ kind: "ready", engine: message.manifest.engine });
  } catch (error) {
    post({ kind: "run.result", result: internalResult(error) });
  }
}

async function handleRun(): Promise<void> {
  if (shuttingDown) return;
  if (!engine) {
    post({ kind: "run.result", result: internalResult(new Error("engine is not initialised")) });
    return;
  }
  outputBudget = 65536;
  const result = await engine.run();
  post({ kind: "run.result", result });
}

async function handleEvent(event: Extract<ShellToWorker, { kind: "event" }>["event"], background = false): Promise<void> {
  if (!engine) {
    post({ kind: "run.result", result: internalResult(new Error("engine is not initialised")) });
    return;
  }
  const located = host ? host.locateEvent(event) : event;
  if (!located) {
    post({ kind: "run.result", result: { ok: true, durationMs: 0, memoryBytes: 0 }, ...(background ? { background: true as const } : {}) });
    return;
  }
  outputBudget = 65536;
  const result = await engine.dispatchEvent(located);
  post({ kind: "run.result", result, ...(background ? { background: true as const } : {}) });
}

const queuedTimers = new Set<string>();

/** Deliver an `OsTimer` tick. Ticks still waiting are merged so a slow app never builds a backlog. */
function queueTimerEvent(id: string): void {
  // Terminal programs and one-shot background services have no UI timer loop.
  if (shuttingDown || host?.terminal || isBackgroundService || queuedTimers.has(id)) return;
  queuedTimers.add(id);
  runChain = runChain
    .then(async () => {
      queuedTimers.delete(id);
      if (shuttingDown || !engine) return;
      outputBudget = 65536;
      const result = await engine.dispatchEvent({ type: "timer", nodeId: id, value: "", seq: 0 });
      // The shell did not ask for this run, so a success must not settle a run it is waiting on.
      if (result.ok) return;
      // Stop the timer too, or a broken onTimer would report the same error on every tick.
      host?.timer.cancel(id);
      post({ kind: "run.result", result, background: true });
    })
    .catch((error) => post({ kind: "run.result", result: internalResult(error), background: true }));
}

/** Run the app with the result of a background call, in turn with every other event. */
function queueAsyncResult(deliver: AsyncDelivery): void {
  if (shuttingDown || host?.terminal) return;
  runChain = runChain
    .then(async () => {
      const app = engine;
      if (shuttingDown || !app) return;
      await deliver(async (id) => {
        outputBudget = 65536;
        const result = await app.dispatchEvent({ type: "asyncresult", nodeId: id, value: "", seq: 0 });
        if (!result.ok) {
          post({ kind: "run.result", result, background: true });
          return false;
        }
        return true;
      });
    })
    .catch((error) => post({ kind: "run.result", result: internalResult(error), background: true }));
}

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  await runChain.catch(() => undefined);
  try {
    if (engine && !host?.terminal && !isBackgroundService) {
      await engine.dispatchEvent({ type: "close", nodeId: "window", value: "", seq: 0 }).catch(() => undefined);
    }
    engine?.destroy();
  } finally {
    post({ kind: "shutdown.saving" });
    await host?.shutdown();
    post({ kind: "shutdown.ack" });
  }
}

scope.onmessage = (event: MessageEvent<ShellToWorker>) => {
  const message = event.data;
  switch (message?.kind) {
    case "boot":
      void boot(message);
      break;
    case "run":
      runChain = runChain
        .then(() => handleRun())
        .catch((error) => post({ kind: "run.result", result: internalResult(error) }));
      break;
    case "event":
      // Events that arrived before `shutdown` still run: they may hold typed text or a Save click.
      if (shuttingDown) break;
      runChain = runChain
        .then(() => handleEvent(message.event))
        .catch((error) => post({ kind: "run.result", result: internalResult(error) }));
      break;
    case "launch":
      runChain = runChain
        .then(() => {
          host?.setLaunchPath(message.filePath);
          if (host?.terminal) return handleRun();
          return handleEvent({ type: "openfile", nodeId: "window", value: message.filePath, seq: 0 });
        })
        .catch((error) => post({ kind: "run.result", result: internalResult(error) }));
      break;
    case "fs.reload":
      runChain = runChain
        .then(async () => {
          await host?.reloadFs(message.paths);
          if (shuttingDown || !engine || !host || host.terminal) return;
          const targets = message.paths?.length
            ? [...new Set(message.paths)].filter((p) => host!.canReadPath(p)).slice(0, 5)
            : host.canReadPath("")
              ? [""]
              : [];
          for (const relPath of targets) {
            await handleEvent({ type: "filechanged", nodeId: "fs", value: relPath, seq: 0 }, true);
          }
        })
        .catch((error) => post({ kind: "log", line: `fs reload failed: ${String(error)}` }));
      break;
    case "schedule.sync":
      host?.setScheduleSnapshot(message.tasksJson);
      break;
    case "clipboard.sync":
      host?.setClipboardText(message.text);
      break;
    case "intent.result":
      host?.handleIntentResult(message);
      break;
    case "state.snapshot":
      post({
        kind: "state.snapshot.result",
        requestId: message.requestId,
        state: backend?.getStateSnapshot() ?? {},
        ...(backend && backend.mode !== "production" ? { data: backend.getDataSnapshot() } : {}),
      });
      break;
    case "shutdown":
      void shutdown();
      break;
  }
};
