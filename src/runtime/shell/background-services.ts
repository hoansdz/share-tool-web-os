import type { BackgroundServiceMode } from "@/runtime/contracts/manifest";
import { backgroundServiceKey } from "@/store/settings-store";

export const BACKGROUND_START_DELAY_MS = 3_000;

export type BackgroundCoordinatorPhase = "idle" | "syncing" | "waiting" | "running" | "ready";
export type BackgroundServiceSource = "system" | "app";
export type BackgroundServiceStatus = "idle" | "waiting" | "running" | "stopped" | "error" | "disabled";

export interface BackgroundServiceContext {
  userId: string;
  signal: AbortSignal;
  manual: boolean;
}

export interface BackgroundServiceRegistration {
  appId: string;
  appName: string;
  id: string;
  name: string;
  description?: string;
  source: BackgroundServiceSource;
  mode: BackgroundServiceMode;
  intervalMinutes?: number;
  enabledByDefault: boolean;
  entry?: string;
  run(context: BackgroundServiceContext): Promise<void>;
  /** Called when the service is disabled, cancelled or stopped while active (for persistent system loops). */
  stop?(): void;
}

export interface BackgroundServiceState {
  key: string;
  appId: string;
  appName: string;
  id: string;
  name: string;
  description?: string;
  source: BackgroundServiceSource;
  mode: BackgroundServiceMode;
  intervalMinutes?: number;
  enabledByDefault: boolean;
  enabled: boolean;
  status: BackgroundServiceStatus;
  runCount: number;
  lastRunAt: number | null;
  lastFinishedAt: number | null;
  lastDurationMs: number | null;
  lastError: string | null;
  nextRunAt: number | null;
}

export interface BackgroundCoordinatorSnapshot {
  phase: BackgroundCoordinatorPhase;
  userId: string | null;
  delayMs: number;
  readyAt: number | null;
  services: BackgroundServiceState[];
}

export interface BackgroundServiceCoordinatorOptions {
  delayMs?: number;
  isEnabled(appId: string, serviceId: string, defaultEnabled: boolean): boolean;
  getNow?(): number;
  isPageHidden?(): boolean;
  isOffline?(): boolean;
}

interface InternalEntry {
  reg: BackgroundServiceRegistration;
  status: BackgroundServiceStatus;
  runCount: number;
  lastRunAt: number | null;
  lastFinishedAt: number | null;
  lastDurationMs: number | null;
  lastError: string | null;
  nextRunAt: number | null;
  activeAbort: AbortController | null;
  intervalTimer: ReturnType<typeof setTimeout> | null;
  inFlight: boolean;
}

/**
 * Coordinates startup background services so they only start after every initial
 * sync task finishes and the machine has settled for `delayMs` (3s by default).
 *
 * - `once` services execute once and stop automatically.
 * - `interval` services run once after the settle delay, release resources between
 *   runs, and re-schedule every `intervalMinutes`.
 * - Switching accounts or disposing cancels pending timers and stops active runs.
 */
export class BackgroundServiceCoordinator {
  private readonly delayMs: number;
  private readonly isEnabledFn: (appId: string, serviceId: string, defaultEnabled: boolean) => boolean;
  private readonly now: () => number;
  private readonly isPageHidden: () => boolean;
  private readonly isOffline: () => boolean;

  private readonly entries = new Map<string, InternalEntry>();
  private readonly listeners = new Set<() => void>();

  private phase: BackgroundCoordinatorPhase = "idle";
  private userId: string | null = null;
  private readyAt: number | null = null;
  private delayTimer: ReturnType<typeof setTimeout> | null = null;
  private delayResolve: (() => void) | null = null;
  private epoch = 0;

  constructor(options: BackgroundServiceCoordinatorOptions) {
    this.delayMs = options.delayMs ?? BACKGROUND_START_DELAY_MS;
    this.isEnabledFn = options.isEnabled;
    this.now = options.getNow ?? (() => Date.now());
    this.isPageHidden =
      options.isPageHidden ?? (() => typeof document !== "undefined" && document.hidden);
    this.isOffline =
      options.isOffline ?? (() => typeof navigator !== "undefined" && navigator.onLine === false);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  register(reg: BackgroundServiceRegistration): void {
    const key = backgroundServiceKey(reg.appId, reg.id);
    const existing = this.entries.get(key);
    const enabled = this.isEnabledFn(reg.appId, reg.id, reg.enabledByDefault);
    if (existing) {
      existing.reg = reg;
      if (!enabled && (existing.status === "waiting" || existing.status === "running")) {
        this.stopEntry(existing, true);
      } else if (enabled && existing.status === "disabled") {
        existing.status = this.phase === "waiting" ? "waiting" : "idle";
      }
      this.emit();
      return;
    }

    this.entries.set(key, {
      reg,
      status: enabled ? (this.phase === "waiting" ? "waiting" : "idle") : "disabled",
      runCount: 0,
      lastRunAt: null,
      lastFinishedAt: null,
      lastDurationMs: null,
      lastError: null,
      nextRunAt: null,
      activeAbort: null,
      intervalTimer: null,
      inFlight: false,
    });
    this.emit();
  }

  unregisterApp(appId: string): void {
    const prefix = `${appId}:`;
    let changed = false;
    for (const [key, entry] of this.entries) {
      if (!key.startsWith(prefix)) continue;
      this.stopEntry(entry, false);
      this.entries.delete(key);
      changed = true;
    }
    if (changed) this.emit();
  }

  replaceAppServices(appId: string, regs: BackgroundServiceRegistration[]): void {
    const keep = new Set(regs.map((r) => backgroundServiceKey(r.appId, r.id)));
    const prefix = `${appId}:`;
    for (const [key, entry] of this.entries) {
      if (key.startsWith(prefix) && entry.reg.source === "app" && !keep.has(key)) {
        this.stopEntry(entry, false);
        this.entries.delete(key);
      }
    }
    for (const reg of regs) {
      this.register(reg);
    }
    this.emit();
  }

  getSnapshot(): BackgroundCoordinatorSnapshot {
    const services: BackgroundServiceState[] = [];
    for (const [key, entry] of this.entries) {
      const enabled = this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault);
      services.push({
        key,
        appId: entry.reg.appId,
        appName: entry.reg.appName,
        id: entry.reg.id,
        name: entry.reg.name,
        ...(entry.reg.description ? { description: entry.reg.description } : {}),
        source: entry.reg.source,
        mode: entry.reg.mode,
        ...(entry.reg.intervalMinutes !== undefined ? { intervalMinutes: entry.reg.intervalMinutes } : {}),
        enabledByDefault: entry.reg.enabledByDefault,
        enabled,
        status: enabled ? entry.status : "disabled",
        runCount: entry.runCount,
        lastRunAt: entry.lastRunAt,
        lastFinishedAt: entry.lastFinishedAt,
        lastDurationMs: entry.lastDurationMs,
        lastError: entry.lastError,
        nextRunAt: entry.nextRunAt,
      });
    }
    services.sort((a, b) => {
      if (a.source !== b.source) return a.source === "system" ? -1 : 1;
      return `${a.appName}:${a.name}`.localeCompare(`${b.appName}:${b.name}`, "vi");
    });
    return {
      phase: this.phase,
      userId: this.userId,
      delayMs: this.delayMs,
      readyAt: this.readyAt,
      services,
    };
  }

  /**
   * Waits for all initial sync tasks to settle (even if some fail), then waits
   * `delayMs` so the system stabilizes before running enabled services sequentially.
   */
  async scheduleAfterSync(userId: string, syncTasks: Promise<unknown> | Array<Promise<unknown>>): Promise<void> {
    this.cancelAndStopAll();
    const myEpoch = ++this.epoch;
    this.userId = userId;
    this.phase = "syncing";
    this.readyAt = null;
    this.emit();

    const list = Array.isArray(syncTasks) ? syncTasks : [syncTasks];
    await Promise.allSettled(list);

    if (myEpoch !== this.epoch) return;

    this.phase = "waiting";
    this.readyAt = this.now() + this.delayMs;
    for (const entry of this.entries.values()) {
      const enabled = this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault);
      entry.status = enabled ? "waiting" : "disabled";
      entry.nextRunAt = enabled ? this.readyAt : null;
    }
    this.emit();

    await new Promise<void>((resolve) => {
      this.delayResolve = resolve;
      this.delayTimer = setTimeout(() => {
        this.delayTimer = null;
        this.delayResolve = null;
        resolve();
      }, this.delayMs);
    });

    if (myEpoch !== this.epoch) return;
    await this.runStartupBatch(myEpoch);
  }

  private async runStartupBatch(myEpoch: number): Promise<void> {
    this.phase = "running";
    this.readyAt = null;
    this.emit();

    // Run system services first, then app services, one at a time to keep startup smooth.
    const ordered = [...this.entries.values()].sort((a, b) => {
      if (a.reg.source !== b.reg.source) return a.reg.source === "system" ? -1 : 1;
      return `${a.reg.appId}:${a.reg.id}`.localeCompare(`${b.reg.appId}:${b.reg.id}`);
    });

    for (const entry of ordered) {
      if (myEpoch !== this.epoch) return;
      if (!this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault)) {
        entry.status = "disabled";
        entry.nextRunAt = null;
        this.emit();
        continue;
      }
      await this.executeEntry(entry, myEpoch, false);
    }

    if (myEpoch === this.epoch) {
      this.phase = "ready";
      this.emit();
    }
  }

  /** Re-applies enabled/disabled flags after settings change. */
  syncEnabledState(): void {
    let changed = false;
    for (const entry of this.entries.values()) {
      const enabled = this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault);
      if (!enabled) {
        if (entry.status !== "disabled" || entry.inFlight || entry.intervalTimer !== null) {
          this.stopEntry(entry, true);
          changed = true;
        }
      } else if (entry.status === "disabled") {
        entry.status = this.phase === "waiting" ? "waiting" : "idle";
        changed = true;
        if (this.phase === "ready" && this.userId) {
          const myEpoch = this.epoch;
          void this.executeEntry(entry, myEpoch, false);
        }
      }
    }
    if (changed) this.emit();
  }

  async runNow(key: string): Promise<boolean> {
    const entry = this.entries.get(key);
    if (!entry || entry.inFlight || !this.userId) return false;
    const myEpoch = this.epoch;
    return this.executeEntry(entry, myEpoch, true);
  }

  stop(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    const enabled = this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault);
    this.stopEntry(entry, !enabled);
    this.emit();
  }

  /** Resumes due interval services when the tab becomes visible or network returns. */
  onEnvironmentActive(): void {
    if (this.phase !== "ready" || !this.userId) return;
    const now = this.now();
    const myEpoch = this.epoch;
    for (const entry of this.entries.values()) {
      if (entry.reg.mode !== "interval" || entry.inFlight) continue;
      if (!this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault)) continue;
      if (entry.nextRunAt !== null && entry.nextRunAt <= now) {
        if (entry.intervalTimer !== null) {
          clearTimeout(entry.intervalTimer);
          entry.intervalTimer = null;
        }
        void this.executeEntry(entry, myEpoch, false);
      }
    }
  }

  cancelAndStopAll(): void {
    this.epoch += 1;
    if (this.delayTimer !== null) {
      clearTimeout(this.delayTimer);
      this.delayTimer = null;
    }
    if (this.delayResolve) {
      const resolve = this.delayResolve;
      this.delayResolve = null;
      resolve();
    }
    this.readyAt = null;
    for (const entry of this.entries.values()) {
      this.stopEntry(entry, !this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault));
    }
    this.phase = "idle";
    this.userId = null;
    this.emit();
  }

  private stopEntry(entry: InternalEntry, markDisabled: boolean): void {
    if (entry.intervalTimer !== null) {
      clearTimeout(entry.intervalTimer);
      entry.intervalTimer = null;
    }
    entry.nextRunAt = null;
    if (entry.activeAbort) {
      entry.activeAbort.abort();
      entry.activeAbort = null;
    }
    try {
      entry.reg.stop?.();
    } catch {
      /* ignore stop errors during teardown */
    }
    entry.inFlight = false;
    entry.status = markDisabled ? "disabled" : "stopped";
  }

  private scheduleNextInterval(entry: InternalEntry, myEpoch: number): void {
    if (myEpoch !== this.epoch) return;
    if (entry.reg.mode !== "interval" || !entry.reg.intervalMinutes) return;
    if (!this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault)) return;

    const intervalMs = entry.reg.intervalMinutes * 60_000;
    if (entry.intervalTimer !== null) clearTimeout(entry.intervalTimer);
    entry.nextRunAt = this.now() + intervalMs;
    entry.intervalTimer = setTimeout(() => {
      entry.intervalTimer = null;
      if (myEpoch !== this.epoch) return;
      if (!this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault)) {
        entry.status = "disabled";
        entry.nextRunAt = null;
        this.emit();
        return;
      }
      // Pause periodic runs while the tab is hidden or offline; resume on environment active.
      if (entry.reg.source === "app" && (this.isPageHidden() || this.isOffline())) {
        entry.nextRunAt = this.now();
        return;
      }
      void this.executeEntry(entry, myEpoch, false);
    }, intervalMs);
  }

  private async executeEntry(entry: InternalEntry, myEpoch: number, manual: boolean): Promise<boolean> {
    if (entry.inFlight || !this.userId) return false;
    if (entry.intervalTimer !== null) {
      clearTimeout(entry.intervalTimer);
      entry.intervalTimer = null;
    }
    const controller = new AbortController();
    entry.activeAbort = controller;
    entry.inFlight = true;
    entry.status = "running";
    entry.lastRunAt = this.now();
    entry.lastError = null;
    entry.nextRunAt = null;
    this.emit();

    const startedAt = this.now();
    let ok = true;
    try {
      await entry.reg.run({
        userId: this.userId,
        signal: controller.signal,
        manual,
      });
    } catch (cause) {
      if (!controller.signal.aborted) {
        ok = false;
        entry.lastError = cause instanceof Error ? cause.message : String(cause);
      }
    } finally {
      const finishedAt = this.now();
      entry.inFlight = false;
      if (entry.activeAbort === controller) entry.activeAbort = null;
      entry.lastFinishedAt = finishedAt;
      entry.lastDurationMs = Math.max(0, finishedAt - startedAt);
      entry.runCount += 1;

      if (myEpoch === this.epoch && !controller.signal.aborted) {
        const enabled = this.isEnabledFn(entry.reg.appId, entry.reg.id, entry.reg.enabledByDefault);
        if (!enabled) {
          entry.status = "disabled";
          entry.nextRunAt = null;
        } else {
          entry.status = ok ? "stopped" : "error";
          if (entry.reg.mode === "interval") {
            this.scheduleNextInterval(entry, myEpoch);
          }
        }
        this.emit();
      }
    }
    return ok;
  }
}
