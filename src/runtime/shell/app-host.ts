import type { TerminalLaunch, TerminalOutput } from "@/runtime/contracts/messages";
import type { RunResult } from "@/runtime/contracts/engine";
import type { FsChange } from "@/runtime/contracts/fs";
import type { HostDialogRequest, NotifyLevel, TaskActionType } from "@/runtime/contracts/host-api";
import type { IntentRequest } from "@/runtime/contracts/intent";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import { isWorkerToShell, NETWORK_WAIT_MAX_MS, type ShellToWorker, type WindowActionPayload } from "@/runtime/contracts/messages";
import type { PreviewBackendConfig, RuntimeMode } from "@/runtime/contracts/runtime-mode";
import type { ToolEvent } from "@/runtime/contracts/ui";
import type { UIPatch } from "@/runtime/contracts/ui-patch";

export interface AppHostCallbacks {
  onTerminal?(output: TerminalOutput): void;
  onReady(): void;
  onSchema(schemaJson: string, windowId?: string): void;
  onSchemaPatch?(patch: UIPatch, windowId?: string): void;
  onNotify(level: NotifyLevel, message: string): void;
  onLog(line: string): void;
  /** Data of this app could not be written to disk. Also sent while the app is closing. */
  onSaveFailed(message: string): void;
  /** A WebOS service (cloud, scheduler, AI) did not answer or refused; status 0 means no connection. */
  onRequestFailed?(failure: { service: string; method: string; status: number }): void;
  onResult(result: RunResult): void;
  onSync(changes: FsChange[]): void;
  onScheduleSet?(schedule: {
    id: string;
    title: string;
    triggerAtMs: number;
    repeatMinutes: number;
    message: string;
    actionType?: TaskActionType;
    targetUrl?: string;
    payloadJson?: string;
  }): void;
  onScheduleCancel?(id: string): void;
  onScheduleRunNow?(id: string): void;
  onToast?(level: NotifyLevel, message: string, durationMs: number): void;
  onAppOpen?(appId: string, filePath?: string): void;
  onAppOpenWith?(filePath: string, appId?: string): void;
  onWindowMeta?(meta: { title?: string; dirty?: boolean; windowId?: string }): void;
  onWindowAction?(payload: WindowActionPayload): void;
  onShortcuts?(shortcuts: Array<{ id: string; shortcut: string }>): void;
  onClipboardSet?(text: string): void;
  onDialogOpen?(request: HostDialogRequest): void;
  onIntentStart?(input: { token: string; requestId: string; action: string; data: string; appId?: string }): void;
  onIntentCancel?(input: { token: string; requestId: string }): void;
  onIntentFinish?(text: string): void;
  onIntentAbort?(): void;
  onIntentAck?(token: string, ok: boolean): void;
}

const BOOT_TIMEOUT_MS = 20_000;
const SHUTDOWN_GRACE_MS = 1_000;
/** Extra time once the worker reports that only file writes are left. */
const SHUTDOWN_SAVE_MS = 15_000;
const MAX_PENDING_EVENTS = 64;

/** Work that runs app code on request of the shell: one at a time, each under the watchdog. */
type QueuedRun = Extract<ShellToWorker, { kind: "event" | "launch" }>;

const CLOSING_KINDS: ReadonlySet<string> = new Set(["shutdown.saving", "shutdown.ack", "fs.sync", "save.failed"]);

/**
 * Owns exactly one Worker per app instance. The shell-side watchdog is the
 * authority on time limits: a Wasm loop blocks the worker thread, so the main
 * thread is the only place that can still terminate it.
 *
 * Runs are strictly one at a time from the shell: while a run/event is in
 * flight, new events wait in this queue. Every dispatched run gets its own
 * watchdog, so a queued event can never execute unobserved by the main thread.
 */
export class AppHost {
  private worker: Worker | null = null;
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private runTimer: ReturnType<typeof setTimeout> | null = null;
  /** What the current run may still use. Time waiting for the network is counted apart from app code. */
  private budget = { compute: 0, network: 0 };
  private budgetSince = 0;
  private networkWait = false;
  private shutdownTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private finishShutdown?: () => void;
  private ready = false;
  private terminal = false;
  private background = false;
  private inFlight = false;
  private pending: QueuedRun[] = [];
  private snapshotSeq = 0;
  private readonly pendingSnapshots = new Map<string, { resolve: (snap: { state: Record<string, string>; data?: Record<string, string> }) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(
    private readonly instanceId: string,
    private readonly manifest: ToolManifest,
    private readonly source: string,
    private readonly callbacks: AppHostCallbacks,
    private readonly modules?: Record<string, string>,
    private readonly runtimeMode: RuntimeMode = "production",
    private readonly previewConfig?: PreviewBackendConfig,
  ) {}

  start(
    userId = "local",
    launchPath?: string,
    permissions?: Record<string, boolean>,
    terminal?: TerminalLaunch,
    intentRequest?: IntentRequest,
    clipboardText?: string,
    backgroundService?: { id: string; mode: "once" | "interval" },
  ): void {
    const worker = new Worker(new URL("../worker/tool.worker.ts", import.meta.url), {
      type: "module",
      name: `os:${this.manifest.id}:${this.instanceId}`,
    });

    worker.onmessage = (event: MessageEvent<unknown>) => this.handleMessage(event.data);
    worker.onerror = (event) => {
      this.fail(`Worker error: ${event.message || "unknown"}`);
    };
    worker.onmessageerror = () => this.fail("Worker message could not be deserialized");

    this.worker = worker;
    this.terminal = terminal !== undefined;
    this.background = backgroundService !== undefined;
    this.bootTimer = setTimeout(() => this.fail("Worker boot timeout"), BOOT_TIMEOUT_MS);
    this.post({
      kind: "boot",
      instanceId: this.instanceId,
      userId,
      manifest: this.manifest,
      source: this.source,
      ...(this.modules ? { modules: this.modules } : {}),
      launchPath,
      terminal,
      ...(backgroundService ? { backgroundService } : {}),
      ...(permissions ? { permissions } : {}),
      ...(this.runtimeMode !== "production" ? { runtimeMode: this.runtimeMode } : {}),
      ...(this.previewConfig ? { previewConfig: this.previewConfig } : {}),
      ...(intentRequest ? { intentRequest } : {}),
      ...(clipboardText !== undefined ? { clipboardText } : {}),
    });
  }

  requestStateSnapshot(timeoutMs = 1500): Promise<{ state: Record<string, string>; data?: Record<string, string> }> {
    if (!this.worker || this.closed || !this.ready) {
      return Promise.resolve({ state: {} });
    }
    const requestId = `snap-${++this.snapshotSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingSnapshots.delete(requestId);
        resolve({ state: {} });
      }, timeoutMs);
      this.pendingSnapshots.set(requestId, { resolve, timer });
      this.post({ kind: "state.snapshot", requestId });
    });
  }

  launchFile(filePath: string): void {
    if (!this.worker || this.closed || !this.ready) return;
    const message: QueuedRun = { kind: "launch", filePath };
    if (this.inFlight) this.pending.push(message);
    else this.begin(message);
  }

  sendEvent(event: ToolEvent): void {
    // Events before `ready` would reach a worker with no engine; the shell
    // ignores them instead of queueing them (the viewport is still booting).
    if (!this.worker || this.closed || !this.ready) return;
    if (this.inFlight) {
      this.enqueue(event);
      return;
    }
    this.begin({ kind: "event", event });
  }

  private enqueue(event: ToolEvent): void {
    const tail = this.pending.at(-1);
    const last = tail?.kind === "event" ? tail.event : undefined;
    // A field sends its whole value each time, so a slow app only needs the newest one.
    // Terminal input is a stream of separate lines and must stay complete.
    if (
      !this.terminal &&
      event.type === "change" &&
      last?.type === "change" &&
      last.nodeId === event.nodeId &&
      last.windowId === event.windowId
    ) {
      this.pending[this.pending.length - 1] = { kind: "event", event };
      return;
    }
    if (this.pending.length < MAX_PENDING_EVENTS) this.pending.push({ kind: "event", event });
  }

  /** Ask the worker VFS to refresh changed paths (or reload full tree if omitted). */
  reloadFs(paths?: string[]): void {
    if (!this.worker || this.closed || !this.ready) return;
    this.post(paths && paths.length > 0 ? { kind: "fs.reload", paths } : { kind: "fs.reload" });
  }

  /** Push the latest server-side queue snapshot down to WorkerHostAPI. */
  syncSchedules(tasksJson: string): void {
    if (!this.worker || this.closed || !this.ready) return;
    this.post({ kind: "schedule.sync", tasksJson });
  }

  /** Push the latest shared clipboard text down to WorkerHostAPI. */
  syncClipboard(text: string): void {
    if (!this.worker || this.closed || !this.ready) return;
    this.post({ kind: "clipboard.sync", text });
  }

  sendIntentResult(result: {
    token: string;
    requestId: string;
    ok: boolean;
    text: string;
    error: string;
    code: string;
  }): void {
    if (!this.worker || this.closed || !this.ready) return;
    this.post({ kind: "intent.result", ...result });
  }

  get isTerminal(): boolean {
    return this.terminal;
  }

  get busy(): boolean {
    return this.inFlight || (!this.ready && !this.closed);
  }

  shutdown(): Promise<void> {
    if (this.closed) return Promise.resolve();
    const finished = new Promise<void>(resolve => { this.finishShutdown = resolve; });
    this.closed = true;
    // The user already did these (typed text, a Save click); run them before the app closes.
    if (this.ready && !this.terminal && !this.background) for (const message of this.pending) this.post(message);
    this.pending = [];
    this.inFlight = false;
    this.clearTimer("boot");
    this.clearTimer("run");
    this.post({ kind: "shutdown" });
    this.shutdownTimer = setTimeout(() => this.terminate(), SHUTDOWN_GRACE_MS);
    return finished;
  }

  private post(message: ShellToWorker): void {
    this.worker?.postMessage(message);
  }

  private begin(message: ShellToWorker): void {
    if (!this.worker || this.closed) return;
    this.inFlight = true;
    this.post(message);
    this.armWatchdog();
  }

  private dispatchNext(): void {
    if (!this.worker || this.closed || !this.ready || this.inFlight) return;
    const next = this.pending.shift();
    if (!next) return;
    this.begin(next);
  }

  private handleMessage(raw: unknown): void {
    if (!isWorkerToShell(raw)) return;
    if (this.closed && !CLOSING_KINDS.has(raw.kind)) return;

    switch (raw.kind) {
      case "terminal":
        if (!this.closed) this.callbacks.onTerminal?.(raw.output);
        break;
      case "ready":
        this.clearTimer("boot");
        this.ready = true;
        this.callbacks.onReady();
        // First execution runs under the same watchdog as tool events, so a
        // hung tool is terminated after manifest.limits.timeoutMs.
        this.begin({ kind: "run" });
        break;
      case "ui.render":
        this.callbacks.onSchema(raw.schemaJson, raw.windowId);
        break;
      case "ui.patch":
        this.callbacks.onSchemaPatch?.(raw.patch, raw.windowId);
        break;
      case "notify":
        this.callbacks.onNotify(raw.level, raw.message);
        break;
      case "save.failed":
        this.callbacks.onSaveFailed(raw.message);
        break;
      case "request.failed":
        this.callbacks.onRequestFailed?.({ service: raw.service, method: raw.method, status: raw.status });
        break;
      case "host.wait":
        this.setNetworkWait(raw.waiting);
        break;
      case "log":
        this.callbacks.onLog(raw.line);
        break;
      case "run.result":
        if (raw.background) {
          this.callbacks.onResult(raw.result);
          break;
        }
        this.clearTimer("boot");
        this.clearTimer("run");
        this.callbacks.onResult(raw.result);
        if (!this.ready) {
          // Compile/boot failure: the worker never became ready. Report the
          // original result once and terminate instead of sending `run`.
          this.terminate();
          break;
        }
        this.inFlight = false;
        this.dispatchNext();
        break;
      case "fs.sync":
        this.callbacks.onSync(raw.changes);
        break;
      case "schedule.set":
        this.callbacks.onScheduleSet?.({
          id: raw.id,
          title: raw.title,
          triggerAtMs: raw.triggerAtMs,
          repeatMinutes: raw.repeatMinutes,
          message: raw.message,
          ...(raw.actionType ? { actionType: raw.actionType } : {}),
          ...(raw.targetUrl ? { targetUrl: raw.targetUrl } : {}),
          ...(raw.payloadJson ? { payloadJson: raw.payloadJson } : {}),
        });
        break;
      case "schedule.cancel":
        this.callbacks.onScheduleCancel?.(raw.id);
        break;
      case "schedule.run_now":
        this.callbacks.onScheduleRunNow?.(raw.id);
        break;
      case "ui.toast":
        this.callbacks.onToast?.(raw.level, raw.message, raw.durationMs);
        break;
      case "app.open":
        this.callbacks.onAppOpen?.(raw.appId, raw.filePath);
        break;
      case "app.open_with":
        this.callbacks.onAppOpenWith?.(raw.filePath, raw.appId);
        break;
      case "window.meta":
        this.callbacks.onWindowMeta?.({
          ...(raw.title !== undefined ? { title: raw.title } : {}),
          ...(raw.dirty !== undefined ? { dirty: raw.dirty } : {}),
          ...(raw.windowId !== undefined ? { windowId: raw.windowId } : {}),
        });
        break;
      case "window.action":
        this.callbacks.onWindowAction?.(raw.payload);
        break;
      case "keyboard.shortcuts":
        this.callbacks.onShortcuts?.(raw.shortcuts);
        break;
      case "clipboard.set":
        this.callbacks.onClipboardSet?.(raw.text);
        break;
      case "state.snapshot.result": {
        const pending = this.pendingSnapshots.get(raw.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingSnapshots.delete(raw.requestId);
          pending.resolve({
            state: raw.state,
            ...(raw.data ? { data: raw.data } : {}),
          });
        }
        break;
      }
      case "dialog.open":
        this.callbacks.onDialogOpen?.(raw.request);
        break;
      case "intent.start":
        this.callbacks.onIntentStart?.({
          token: raw.token,
          requestId: raw.requestId,
          action: raw.action,
          data: raw.data,
          ...(raw.appId ? { appId: raw.appId } : {}),
        });
        break;
      case "intent.cancel":
        this.callbacks.onIntentCancel?.({ token: raw.token, requestId: raw.requestId });
        break;
      case "intent.finish":
        this.callbacks.onIntentFinish?.(raw.text);
        break;
      case "intent.abort":
        this.callbacks.onIntentAbort?.();
        break;
      case "intent.ack":
        this.callbacks.onIntentAck?.(raw.token, raw.ok);
        break;
      case "shutdown.saving":
        if (this.shutdownTimer === null) break;
        clearTimeout(this.shutdownTimer);
        this.shutdownTimer = setTimeout(() => this.terminate(), SHUTDOWN_SAVE_MS);
        break;
      case "shutdown.ack":
        this.terminate();
        break;
    }
  }

  private armWatchdog(): void {
    if (this.runTimer !== null) return;
    this.budget = { compute: this.manifest.limits.timeoutMs + 300, network: NETWORK_WAIT_MAX_MS };
    this.startWatchdogTimer();
  }

  private startWatchdogTimer(): void {
    this.budgetSince = performance.now();
    this.runTimer = setTimeout(() => this.stopHungRun(), this.networkWait ? this.budget.network : this.budget.compute);
  }

  private setNetworkWait(waiting: boolean): void {
    if (waiting === this.networkWait) return;
    if (this.runTimer === null) {
      this.networkWait = waiting;
      return;
    }
    clearTimeout(this.runTimer);
    const used = this.networkWait ? "network" : "compute";
    this.budget[used] = Math.max(0, this.budget[used] - (performance.now() - this.budgetSince));
    this.networkWait = waiting;
    this.startWatchdogTimer();
  }

  private stopHungRun(): void {
    const { timeoutMs } = this.manifest.limits;
    this.callbacks.onResult({
      ok: false,
      error: {
        kind: "limit",
        message: this.networkWait
          ? `Chờ mạng quá ${NETWORK_WAIT_MAX_MS / 1000} giây — đã ngắt tiến trình`
          : `Vượt quá ${timeoutMs}ms — đã ngắt tiến trình`,
      },
      durationMs: this.networkWait ? NETWORK_WAIT_MAX_MS : timeoutMs,
      memoryBytes: 0,
    });
    this.terminate();
  }

  private fail(message: string): void {
    this.clearTimer("boot");
    this.pending = [];
    this.inFlight = false;
    this.callbacks.onResult({
      ok: false,
      error: { kind: "internal", message },
      durationMs: 0,
      memoryBytes: 0,
    });
    this.terminate();
  }

  private terminate(): void {
    this.clearTimer("boot");
    this.clearTimer("run");
    this.pending = [];
    this.inFlight = false;
    for (const pending of this.pendingSnapshots.values()) {
      clearTimeout(pending.timer);
      pending.resolve({ state: {} });
    }
    this.pendingSnapshots.clear();
    if (this.shutdownTimer !== null) {
      clearTimeout(this.shutdownTimer);
      this.shutdownTimer = null;
    }
    this.worker?.terminate();
    this.worker = null;
    this.closed = true;
    this.finishShutdown?.();
    this.finishShutdown = undefined;
  }

  private clearTimer(which: "boot" | "run"): void {
    if (which === "boot" && this.bootTimer !== null) {
      clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
    if (which === "run" && this.runTimer !== null) {
      clearTimeout(this.runTimer);
      this.runTimer = null;
    }
  }
}
