"use client";

import { watchUserApps } from '@/apps/user-snapshot';
import { editorAppId } from "@/lib/editor-links";
import { editorChanges } from "./editor-changes";
import { startTransition } from "react";
import { autoUpdateApps, repairIncompleteApp } from "@/apps/app-registry";
import { CUSTOM_APPS_DIR, listCustomApps, removeCustomApp } from "@/apps/custom-apps";
import { markStarterAppRemoved } from "@/apps/native/studio/templates";
import { getDescriptor, installedPublicIds, isBuiltInDefaultApp, listBuiltInApps, loadApp, loadBackgroundService, loadManifest, nativeManifest } from "@/apps/registry";
import { notifyFromApp, notifySystem } from "@/components/notifications/notify";
import { cancelAppSchedule, clearAppSchedulesForApp, startAppScheduler, stopAppScheduler, upsertAppSchedule } from "@/lib/app-scheduler";
import {
  INSTALLED_APPS_SYNC_PATH,
  listInstalls,
  listSyncableInstalls,
  mergeRemoteInstalls,
  parseInstallList,
  syncableInstalls,
  recordLaunch,
  setInstallSyncHandler,
  type InstallRecord,
} from "@/lib/install-repository";
import { osFs } from "@/lib/os-fs";
import { sanitizeUserScopeId } from "@/lib/permissions";
import { initSettingsCloudSync, pullSettingsFromCloud } from "@/lib/settings-sync";
import { navigateToMobileApp } from "./shared-app";
import { checkMobileSupport, isMobileViewport, manifestSupportsMobile } from "@/lib/mobile-support";
import { queueUserFileUpload, removeFileFromSupabaseUsers } from "@/lib/supabase-storage";
import { HOME, isInside, joinPath, normalizeFsPath } from "@/lib/path";
import { validateUiJson, validateUiSchema, type ToolEvent } from "@/runtime/contracts/ui";
import { describeEventTarget } from "@/runtime/contracts/event-target";
import { applyUIPatch } from "@/runtime/contracts/ui-patch";
import type { IntentRequest } from "@/runtime/contracts/intent";
import { DEFAULT_WINDOW, type ToolManifest } from "@/runtime/contracts/manifest";
import { canAppReadVirtualPath, relativeHomePath, resolveDefaultAppForFile, supportsMultipleInstances } from "@/runtime/shell/file-associations";
import {
  acknowledgeIntent,
  cancelIntent,
  cancelIntentFromCaller,
  clearIntents,
  connectIntents,
  failIntentHandler,
  finishIntent,
  inOpenIntent,
  intentInstanceClosed,
  startIntent,
} from "./intents";
import { useAuthStore } from "@/store/auth-store";
import { useSystemDialogStore } from "@/store/dialog-store";
import { useOpenWithStore } from "@/store/open-with-store";
import { useSettingsStore, isBackgroundServiceEnabled } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";
import { logAppError, logEvent, setLogUser } from "@/lib/system-log";
import { appsToAutoStart } from "./autostart";
import { rememberedWindowSize } from "./window-size";
import { AppHost, type AppHostCallbacks } from "./app-host";
import {
  BackgroundServiceCoordinator,
  type BackgroundCoordinatorSnapshot,
  type BackgroundServiceContext,
} from "./background-services";

export interface OpenAppOptions {
  standaloneEntry?: boolean;
  newWindow?: boolean;
  filePath?: string;
}

/** Longer runs of one event go to the system log. */
const SLOW_EVENT_MS = 500;
const MAX_CLIPBOARD_CHARS = 100_000;
const hosts = new Map<string, AppHost>();
let sharedClipboardText = "";

function clampClipboard(text: string): string {
  return String(text ?? "").slice(0, MAX_CLIPBOARD_CHARS);
}

function broadcastClipboard(text: string, excludeInstanceId?: string): void {
  for (const [id, host] of hosts) {
    if (id !== excludeInstanceId) host.syncClipboard(text);
  }
}

function syncSystemClipboard(): void {
  if (typeof navigator === "undefined" || !navigator.clipboard?.readText) return;
  navigator.clipboard
    .readText()
    .then((raw) => {
      const next = clampClipboard(raw);
      if (next === sharedClipboardText) return;
      sharedClipboardText = next;
      broadcastClipboard(next);
    })
    .catch(() => undefined);
}
const externalEventHandlers = new Map<string, (type: ToolEvent["type"], nodeId: string, value?: string) => void>();
const sequences = new Map<string, number>();

export function registerExternalEventHandler(
  instanceId: string,
  handler: ((type: ToolEvent["type"], nodeId: string, value?: string) => void) | null,
): void {
  if (!handler) {
    externalEventHandlers.delete(instanceId);
    return;
  }
  externalEventHandlers.set(instanceId, handler);
}
const notifyBudget = new Map<string, number[]>();
const installed = new Set<string>();
let openCounter = 0;
let bootstrapPromise: Promise<void> | null = null;
let fsWatchStarted = false;
let stopSettingsSync: (() => void) | null = null;
let focusWatchStarted = false;
let dispatchInFlight = false;
let backgroundWatchStarted = false;

const backgroundCoordinator = new BackgroundServiceCoordinator({
  isEnabled: (appId, serviceId, defaultEnabled) =>
    isBackgroundServiceEnabled(appId, serviceId, defaultEnabled),
});

export function getBackgroundServicesSnapshot(): BackgroundCoordinatorSnapshot {
  return backgroundCoordinator.getSnapshot();
}

export function subscribeBackgroundServices(listener: () => void): () => void {
  return backgroundCoordinator.subscribe(listener);
}

export function runBackgroundServiceNow(key: string): Promise<boolean> {
  return backgroundCoordinator.runNow(key);
}

export function stopBackgroundService(key: string): void {
  backgroundCoordinator.stop(key);
}

function registerSystemBackgroundServices(): void {
  backgroundCoordinator.register({
    appId: "webos",
    appName: "Hệ thống",
    id: "app-scheduler",
    name: "Nhắc việc & điều phối tác vụ",
    description: "Đồng bộ lịch nhắc việc và kiểm tra tác vụ đến hạn trên thiết bị.",
    source: "system",
    mode: "once",
    enabledByDefault: true,
    async run(context) {
      if (context.signal.aborted) return;
      startAppScheduler(
        () => sanitizeUserScopeId(useAuthStore.getState().user.id),
        (entry) => {
          const manifest = useShellStore.getState().apps[entry.appId];
          const summary = entry.message ? `${entry.title}: ${entry.message}` : entry.title;
          if (manifest) {
            notifyFromApp(manifest, "info", `Đến giờ hẹn — ${summary}`);
          } else {
            notifySystem("info", `${entry.appName}: Đến giờ hẹn — ${summary}`);
          }
          if (typeof window !== "undefined" && typeof fetch === "function" && !dispatchInFlight) {
            dispatchInFlight = true;
            const uid = sanitizeUserScopeId(useAuthStore.getState().user.id);
            void fetch("/api/tasks/dispatch", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ userId: uid }),
            })
              .then((res) => (res.ok ? res.json() : null))
              .then(
                (data: {
                  dispatched?: number;
                  results?: Array<{
                    task?: { appId?: string; actionType?: string; title?: string; appName?: string };
                    run?: { status?: string; summary?: string; error?: string };
                  }>;
                } | null) => {
                  if (!data?.dispatched) return;
                  for (const item of data.results ?? []) {
                    if (item.task?.actionType && item.task.actionType !== "notify") {
                      const targetManifest = item.task.appId ? useShellStore.getState().apps[item.task.appId] : undefined;
                      const ok = item.run?.status === "succeeded";
                      const text = item.run?.summary || item.run?.error || item.task.title || "Tác vụ nền";
                      if (targetManifest) {
                        notifyFromApp(targetManifest, ok ? "info" : "error", text);
                      } else {
                        notifySystem(ok ? "info" : "error", text);
                      }
                    }
                  }
                  void syncQueueForApp(uid);
                },
              )
              .catch(() => undefined)
              .finally(() => {
                dispatchInFlight = false;
              });
          }
        },
      );
    },
    stop() {
      stopAppScheduler();
    },
  });
}

function syncAppBackgroundServices(manifest: ToolManifest): void {
  if (manifest.engine === "native") return;
  const declared = manifest.backgroundServices ?? [];
  backgroundCoordinator.replaceAppServices(
    manifest.id,
    declared.map((service) => ({
      appId: manifest.id,
      appName: manifest.name,
      id: service.id,
      name: service.name,
      ...(service.description ? { description: service.description } : {}),
      source: "app" as const,
      mode: service.mode,
      ...(service.intervalMinutes !== undefined ? { intervalMinutes: service.intervalMinutes } : {}),
      enabledByDefault: service.enabledByDefault ?? true,
      entry: service.entry,
      run: (context) => runSandboxBackgroundService(manifest.id, service, context),
    })),
  );
}

function syncAllAppBackgroundServices(): void {
  const apps = Object.values(useShellStore.getState().apps);
  for (const manifest of apps) {
    if (manifest.engine !== "native") {
      syncAppBackgroundServices(manifest);
    }
  }
}

async function runSandboxBackgroundService(
  appId: string,
  service: NonNullable<ToolManifest["backgroundServices"]>[number],
  context: BackgroundServiceContext,
): Promise<void> {
  const owner = context.userId;
  const { manifest, source, modules } = await loadBackgroundService(appId, service.entry);
  if (context.signal.aborted) return;
  const auth = useAuthStore.getState();
  if (sanitizeUserScopeId(auth.user.id) !== owner || !auth.can("apps.runSandbox")) {
    return;
  }
  const fs = manifest.permissions.fs;
  const effective: ToolManifest = {
    ...manifest,
    permissions: {
      ...manifest.permissions,
      fs: fs && { ...fs, read: fs.read && auth.can("fs.read"), write: fs.write && auth.can("fs.write") },
    },
  };
  const id = `bg-${appId}-${service.id}-${++openCounter}`;
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const baseCallbacks = createCallbacks(id, effective);
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      context.signal.removeEventListener("abort", onAbort);
      hosts.delete(id);
      notifyBudget.delete(id);
      void host.shutdown();
      if (err) reject(err);
      else resolve();
    };
    const host = new AppHost(
      id,
      effective,
      source,
      {
        ...baseCallbacks,
        onReady() {},
        onSchema() {},
        onSchemaPatch: undefined,
        onWindowMeta: undefined,
        onWindowAction: undefined,
        onShortcuts: undefined,
        onAppOpen: undefined,
        onAppOpenWith: undefined,
        onDialogOpen: undefined,
        onIntentStart: undefined,
        onIntentCancel: undefined,
        onIntentFinish: undefined,
        onIntentAbort: undefined,
        onResult(result) {
          if (result.ok) {
            finish();
            return;
          }
          const message = result.error?.message || `Lỗi dịch vụ nền ${service.name}`;
          logAppError(appId, result.error ?? { kind: "runtime", message });
          finish(new Error(message));
        },
      },
      modules,
    );
    const onAbort = () => finish();
    context.signal.addEventListener("abort", onAbort, { once: true });
    hosts.set(id, host);
    host.start(
      owner,
      undefined,
      { ...auth.permissions },
      undefined,
      undefined,
      sharedClipboardText,
      { id: service.id, mode: service.mode },
    );
  });
}

function ensureBackgroundWatch(): void {
  if (backgroundWatchStarted) return;
  backgroundWatchStarted = true;
  let prevOverrides = useSettingsStore.getState().backgroundServiceOverrides;
  useSettingsStore.subscribe((state) => {
    if (state.backgroundServiceOverrides !== prevOverrides) {
      prevOverrides = state.backgroundServiceOverrides;
      backgroundCoordinator.syncEnabledState();
    }
  });
  let prevUserId = sanitizeUserScopeId(useAuthStore.getState().user.id);
  useAuthStore.subscribe((state) => {
    const nextUserId = sanitizeUserScopeId(state.user.id);
    if (nextUserId !== prevUserId) {
      prevUserId = nextUserId;
      backgroundCoordinator.cancelAndStopAll();
    }
  });
  let prevApps = useShellStore.getState().apps;
  useShellStore.subscribe((state) => {
    if (state.apps === prevApps) return;
    const removedIds = Object.keys(prevApps).filter((id) => !(id in state.apps));
    prevApps = state.apps;
    for (const id of removedIds) backgroundCoordinator.unregisterApp(id);
    syncAllAppBackgroundServices();
  });
  if (typeof window !== "undefined") {
    window.addEventListener("online", () => backgroundCoordinator.onEnvironmentActive());
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        backgroundCoordinator.onEnvironmentActive();
      }
    });
  }
}

function ensureFocusWatch(): void {
  if (focusWatchStarted) return;
  focusWatchStarted = true;
  if (typeof window !== "undefined") {
    window.addEventListener("focus", () => syncSystemClipboard());
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") syncSystemClipboard();
    });
  }
  let prevActiveId = useShellStore.getState().activeId;
  useShellStore.subscribe((state) => {
    const nextActiveId = state.activeId;
    if (nextActiveId === prevActiveId) return;
    const prev = prevActiveId;
    prevActiveId = nextActiveId;
    if (prev && hosts.has(prev)) {
      dispatchToolEvent(prev, "blur", "window", "");
    }
    if (nextActiveId && hosts.has(nextActiveId) && !state.windows[nextActiveId]?.minimized) {
      dispatchToolEvent(nextActiveId, "focus", "window", "");
    }
  });
}

async function syncQueueToHost(instanceId: string, userId: string, appId: string): Promise<void> {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  const host = hosts.get(instanceId);
  if (!host) return;
  try {
    const res = await fetch(
      `/api/tasks/queue?userId=${encodeURIComponent(userId)}&appId=${encodeURIComponent(appId)}`,
      { cache: "no-store" },
    );
    if (!res.ok) return;
    const data = (await res.json()) as { tasks?: unknown[] };
    if (Array.isArray(data.tasks)) {
      hosts.get(instanceId)?.syncSchedules(JSON.stringify(data.tasks));
    }
  } catch {
    /* ignore offline / test environment without HTTP server */
  }
}

async function syncQueueForApp(userId: string, appId?: string): Promise<void> {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  const instances = useShellStore.getState().instances;
  const targets: Array<{ id: string; appId: string }> = [];
  for (const [id, inst] of Object.entries(instances)) {
    if (hosts.has(id) && (!appId || inst.appId === appId)) {
      targets.push({ id, appId: inst.appId });
    }
  }
  await Promise.all(targets.map((target) => syncQueueToHost(target.id, userId, target.appId)));
}

async function postTaskQueueAction(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") return null;
  try {
    const res = await fetch("/api/tasks/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await res.json().catch(() => null)) as Record<string, unknown> | null;
  } catch {
    logEvent({ level: "warn", source: "network", event: "network.request", message: "Không kết nối được máy chủ hẹn giờ" });
    return null;
  }
}

/**
 * Native writes/removes/clear must invalidate every running sandbox VFS so it
 * re-reads OPFS instead of keeping a stale RAM snapshot. A sandbox's own sync
 * skips its source instance (its dirty buffer is newer than what it flushed).
 */
function ensureFsWatch(): void {
  if (fsWatchStarted) return;
  fsWatchStarted = true;
  if (typeof window !== "undefined") {
    window.addEventListener("focus", () => scheduleRefresh());
    window.setInterval(() => {
      if (document.visibilityState === "visible") scheduleRefresh();
    }, 10_000);
  }
  osFs.subscribe((change) => {
    if (change.path === HOME || change.path === CUSTOM_APPS_DIR) scheduleRefresh();
    else if (change.path.startsWith(CUSTOM_APPS_DIR + "/")) {
      scheduleRefresh(change.path.slice(CUSTOM_APPS_DIR.length + 1).split("/")[0]);
    }
    const rel = change.path === HOME ? "" : relativeHomePath(change.path);
    const paths = rel ? [rel] : undefined;
    if (change.source?.startsWith("sandbox:")) {
      const source = change.source.slice("sandbox:".length);
      for (const [id, host] of hosts) {
        if (id !== source) host.reloadFs(paths);
      }
      return;
    }
    for (const host of hosts.values()) host.reloadFs(paths);
  });
}

export function centeredRect(width: number, height: number, cascade: number) {
  const viewportWidth = typeof window === "undefined" ? 1280 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 800 : window.innerHeight;
  // Keep new windows inside the desktop area: below the menu bar and above the taskbar.
  const bottomInset = 44;
  const availableHeight = Math.max(320, viewportHeight - bottomInset);
  const w = Math.max(320, Math.min(width, viewportWidth - 48));
  const h = Math.min(Math.max(280, height), Math.max(280, availableHeight - 24));
  const offset = (cascade % 6) * 20;
  // The cascade offset must not push the bottom of a tall window behind the taskbar.
  const x = Math.max(16, Math.min(Math.round((viewportWidth - w) / 2) + offset - 50, viewportWidth - w - 8));
  const y = Math.max(8, Math.min(Math.round((availableHeight - h) / 2) + offset - 24, availableHeight - h - 8));
  return { x, y, width: w, height: h };
}

/** The size the user last gave this app, or else the one it declares. */
function initialRect(appId: string, declared: { width?: number; height?: number }) {
  const size = rememberedWindowSize(appId) ?? declared;
  return centeredRect(size.width ?? DEFAULT_WINDOW.width, size.height ?? DEFAULT_WINDOW.height, openCounter);
}

function allowNotify(instanceId: string): boolean {
  const now = Date.now();
  const times = (notifyBudget.get(instanceId) ?? []).filter((time) => now - time < 4_000);
  if (times.length >= 6) {
    notifyBudget.set(instanceId, times);
    return false;
  }
  times.push(now);
  notifyBudget.set(instanceId, times);
  return true;
}

function createCallbacks(instanceId: string, manifest: ToolManifest): AppHostCallbacks {
  let loggedUiRepair = false;
  return {
    onAppOpen(appId, filePath) {
      void handleAppOpen(appId, filePath);
    },

    onAppOpenWith(filePath, appId) {
      void handleAppOpenWith(filePath, appId);
    },

    onWindowMeta(meta) {
      const targetWindowId = meta.windowId ?? instanceId;
      const store = useShellStore.getState();
      const targetWin = store.windows[targetWindowId];
      if (!targetWin || targetWin.instanceId !== instanceId) return;
      store.setWindowMeta(targetWindowId, {
        ...(meta.title !== undefined ? { title: meta.title } : {}),
        ...(meta.dirty !== undefined ? { dirty: meta.dirty } : {}),
      });
      const host = hosts.get(instanceId);
      if (meta.dirty === false && host && deferred.has(host)) scheduleRefresh(manifest.id);
    },

    onWindowAction(payload) {
      const store = useShellStore.getState();
      const scopedWindowId =
        payload.windowId === instanceId || payload.windowId === "main"
          ? instanceId
          : payload.windowId.startsWith(`${instanceId}:`)
            ? payload.windowId
            : `${instanceId}:${payload.windowId}`;

      if (payload.action === "create") {
        if (store.windows[scopedWindowId]) {
          store.focusWindow(scopedWindowId);
          return;
        }
        const inst = store.instances[instanceId];
        if (!inst) return;
        const count = inst.windowIds.length;
        if (count >= 8) {
          logEvent({ level: "warn", source: "app", event: "app.windows", message: "Vượt quá giới hạn 8 cửa sổ phụ", appId: manifest.id });
          return;
        }
        const width = Math.max(240, Math.min(payload.width ?? manifest.ui.width ?? 520, 1400));
        const height = Math.max(180, Math.min(payload.height ?? manifest.ui.height ?? 420, 1000));
        const kind = payload.kind && payload.kind !== "main" ? payload.kind : "secondary";
        store.openSecondaryWindow({
          instanceId,
          windowId: scopedWindowId,
          appId: manifest.id,
          kind,
          parentWindowId: instanceId,
          title: payload.title,
          alwaysOnTop: Boolean(payload.alwaysOnTop),
          rect: centeredRect(width, height, openCounter + count),
        });
        return;
      }

      // Security boundary: an app may only control windows owned by its own instance.
      const targetWin = store.windows[scopedWindowId];
      if (!targetWin || targetWin.instanceId !== instanceId) return;

      switch (payload.action) {
        case "show":
          store.setWindowVisibility(scopedWindowId, true);
          break;
        case "hide":
          store.setWindowVisibility(scopedWindowId, false);
          break;
        case "close":
          closeApp(scopedWindowId);
          break;
        case "focus":
          store.focusWindow(scopedWindowId);
          break;
        case "minimize":
          store.minimizeWindow(scopedWindowId);
          break;
        case "maximize":
          if (!targetWin.maximized) store.toggleMaximize(scopedWindowId);
          break;
        case "restore":
          if (targetWin.maximized) store.toggleMaximize(scopedWindowId);
          store.restoreWindow(scopedWindowId);
          break;
        case "setTitle":
          store.setWindowMeta(scopedWindowId, { title: payload.title });
          break;
        case "setSize": {
          const w = Math.max(manifest.ui.minWidth ?? 240, Math.min(payload.width, 1600));
          const h = Math.max(manifest.ui.minHeight ?? 180, Math.min(payload.height, 1200));
          store.setRect(scopedWindowId, { ...targetWin.rect, width: w, height: h });
          break;
        }
        case "setAlwaysOnTop":
          store.setWindowAlwaysOnTop(scopedWindowId, payload.alwaysOnTop);
          break;
      }
    },

    onDialogOpen(request) {
      useSystemDialogStore.getState().enqueue({
        ...request,
        instanceId,
        appId: manifest.id,
        appName: manifest.name,
        fsPermission: manifest.permissions.fs,
      });
    },

    onIntentStart(input) {
      startIntent(instanceId, input);
    },

    onIntentCancel(input) {
      cancelIntentFromCaller(instanceId, input.token);
    },

    onIntentFinish(text) {
      void finishIntent(instanceId, text);
    },

    onIntentAbort() {
      cancelIntent(instanceId);
    },

    onIntentAck(token, ok) {
      acknowledgeIntent(instanceId, token, ok);
    },

    onShortcuts(shortcuts) {
      useShellStore.getState().setInstanceShortcuts(instanceId, shortcuts);
    },

    onClipboardSet(text) {
      const next = clampClipboard(text);
      sharedClipboardText = next;
      if (typeof navigator !== "undefined") {
        navigator.clipboard?.writeText(next).catch(() => undefined);
      }
      broadcastClipboard(next, instanceId);
    },

    onReady() {
      useShellStore.getState().setStatus(instanceId, "ready");
      const userId = sanitizeUserScopeId(useAuthStore.getState().user.id);
      void syncQueueToHost(instanceId, userId, manifest.id);
    },

    onSchema(schemaJson, windowId) {
      let validated: ReturnType<typeof validateUiJson>;
      try {
        validated = validateUiJson(schemaJson);
      } catch (cause) {
        validated = { ok: false, error: `UI schema validator lỗi: ${cause instanceof Error ? cause.message : String(cause)}` };
      }
      if (!validated.ok) {
        useShellStore.getState().setStatus(instanceId, "error", validated.error);
        logEvent({ level: "error", source: "app", event: "app.ui", message: "Giao diện app gửi lên bị từ chối", detail: validated.error, appId: manifest.id });
        notifySystem("error", `${manifest.name}: UI bị từ chối (${validated.error})`);
        return;
      }
      if (validated.repairs && !loggedUiRepair) {
        loggedUiRepair = true;
        logEvent({ level: "warn", source: "app", event: "app.ui", message: "Giao diện app có chữ trống hoặc quá dài, đã tự chỉnh lại", detail: validated.repairs.slice(0, 5).join("; "), appId: manifest.id });
      }
      const store = useShellStore.getState();
      if (store.instances[instanceId]?.status === "error") store.setStatus(instanceId, "ready");
      const scopedWindowId =
        windowId && windowId !== "main" && windowId !== instanceId
          ? windowId.startsWith(`${instanceId}:`) ? windowId : `${instanceId}:${windowId}`
          : null;
      startTransition(() => {
        const nextStore = useShellStore.getState();
        if (scopedWindowId && nextStore.windows[scopedWindowId]?.instanceId === instanceId) {
          nextStore.setWindowSchema(scopedWindowId, validated.schema);
        } else {
          nextStore.setSchema(instanceId, validated.schema);
        }
      });
    },

    onSchemaPatch(patch, windowId) {
      const store = useShellStore.getState();
      const scopedWindowId =
        windowId && windowId !== "main" && windowId !== instanceId
          ? windowId.startsWith(`${instanceId}:`) ? windowId : `${instanceId}:${windowId}`
          : null;
      const inst = store.instances[instanceId];
      const prev = scopedWindowId ? inst?.windowSchemas[scopedWindowId] : inst?.schema;
      if (!prev) return;
      let validated: ReturnType<typeof validateUiSchema>;
      try {
        const next = applyUIPatch(prev, patch);
        validated = validateUiSchema(next);
      } catch (cause) {
        validated = {
          ok: false,
          error: `UI patch lỗi: ${cause instanceof Error ? cause.message : String(cause)}`,
        };
      }
      if (!validated.ok) {
        store.setStatus(instanceId, "error", validated.error);
        logEvent({ level: "error", source: "app", event: "app.ui", message: "Phần giao diện app cập nhật bị từ chối", detail: validated.error, appId: manifest.id });
        return;
      }
      if (store.instances[instanceId]?.status === "error") store.setStatus(instanceId, "ready");
      startTransition(() => {
        const nextStore = useShellStore.getState();
        if (scopedWindowId && nextStore.windows[scopedWindowId]?.instanceId === instanceId) {
          nextStore.setWindowSchema(scopedWindowId, validated.schema);
        } else {
          nextStore.setSchema(instanceId, validated.schema);
        }
      });
    },

    onNotify(level, message) {
      if (!allowNotify(instanceId)) return;
      notifyFromApp(manifest, level, message);
    },

    onToast(level, message, durationMs) {
      if (!allowNotify(instanceId)) return;
      notifyFromApp(manifest, level, message, durationMs);
    },

    onSaveFailed(message) {
      logEvent({ level: "error", source: "sync", event: "file.save", message: "Không lưu được tệp của app", detail: message.split(": ").at(-1), appId: manifest.id });
      if (!allowNotify(`${instanceId}:save`)) return;
      notifyFromApp(manifest, "error", message);
    },

    onRequestFailed({ service, method, status }) {
      logEvent({
        level: "warn",
        source: "network",
        event: "network.request",
        message: status === 0 ? `Không kết nối được ${service}` : `${service} trả lời lỗi ${status}`,
        detail: `${method} · HTTP ${status}`,
        appId: manifest.id,
      });
    },

    onLog(line) {
      useShellStore.getState().appendLog(instanceId, line);
    },

    onResult(result) {
      const store = useShellStore.getState();
      store.setMetrics(instanceId, { memoryBytes: result.memoryBytes, durationMs: result.durationMs });
      if (result.durationMs > SLOW_EVENT_MS) {
        logEvent({
          level: "warn",
          source: "app",
          event: "app.slow",
          message: `App xử lý một sự kiện lâu hơn ${SLOW_EVENT_MS} ms`,
          detail: `Lần gần nhất: ${Math.round(result.durationMs)} ms, gồm cả thời gian chờ mạng · bộ nhớ ${Math.round(result.memoryBytes / 1024)} KB`,
          appId: manifest.id,
        });
      }

      if (result.ok) {
        return;
      }
      if (!result.error) return;

      store.setStatus(instanceId, "error", result.error.message, result.error.exception ?? null);
      logAppError(manifest.id, result.error);
      if (result.error.kind === "runtime") {
        notifyFromApp(manifest, "error", result.error.message);
      } else {
        notifySystem("error", `${manifest.name}: ${result.error.message}`);
      }
      failIntentHandler(instanceId, result.error.message);
    },

    onScheduleSet(schedule) {
      const userId = sanitizeUserScopeId(useAuthStore.getState().user.id);
      upsertAppSchedule({
        userId,
        appId: manifest.id,
        appName: manifest.name,
        id: schedule.id,
        title: schedule.title,
        message: schedule.message,
        triggerAtMs: schedule.triggerAtMs,
        repeatMinutes: schedule.repeatMinutes,
        actionType: schedule.actionType,
        targetUrl: schedule.targetUrl,
        payloadJson: schedule.payloadJson,
      });
      void postTaskQueueAction({
        action: "enqueue",
        userId,
        appId: manifest.id,
        appName: manifest.name,
        id: schedule.id,
        title: schedule.title,
        message: schedule.message,
        triggerAtMs: schedule.triggerAtMs,
        repeatMinutes: schedule.repeatMinutes,
        actionType: schedule.actionType ?? "notify",
        targetUrl: schedule.targetUrl ?? "",
        payloadJson: schedule.payloadJson ?? "{}",
      }).then((reply) => {
        // Reminders also run on this device; webhook and Telegram tasks only run
        // on the server, so a refusal there means nothing will ever be sent.
        const serverOnly = schedule.actionType === "webhook" || schedule.actionType === "telegram";
        if (serverOnly && reply?.ok !== true) {
          const reason = typeof reply?.error === "string" ? reply.error : "Không kết nối được máy chủ tác vụ.";
          notifyFromApp(manifest, "error", `Chưa hẹn được "${schedule.title}": ${reason}`);
        }
        return syncQueueToHost(instanceId, userId, manifest.id);
      });
    },

    onScheduleCancel(id) {
      const userId = sanitizeUserScopeId(useAuthStore.getState().user.id);
      cancelAppSchedule(userId, manifest.id, id);
      void postTaskQueueAction({
        action: "cancel",
        userId,
        appId: manifest.id,
        id,
      }).then(() => syncQueueToHost(instanceId, userId, manifest.id));
    },

    onScheduleRunNow(id) {
      const userId = sanitizeUserScopeId(useAuthStore.getState().user.id);
      void postTaskQueueAction({
        action: "run_now",
        userId,
        appId: manifest.id,
        id,
      }).then((reply) => {
        const ok = reply?.ok === true;
        const run = reply?.run as { summary?: string; error?: string } | undefined;
        const msg = run?.summary || run?.error || (reply?.error as string) || (ok ? "Đã chạy tác vụ." : "Chạy tác vụ thất bại.");
        notifyFromApp(manifest, ok ? "info" : "error", msg);
        return syncQueueToHost(instanceId, userId, manifest.id);
      });
    },

    onSync(changes) {
      if (changes.length === 0) return;
      useShellStore.getState().markSync(instanceId, changes.length);
      // Sandbox apps share `storage/<user>/home` with the native apps, so a
      // write from one of them must refresh the shared tree and all other
      // running sandbox VFS snapshots (not this source instance).
      ensureFsWatch();
      const changedTarget = changes.length === 1 ? joinPath(HOME, changes[0].path) : HOME;
      osFs.notifyExternal(changedTarget, `sandbox:${instanceId}`);

      const auth = useAuthStore.getState();
      if (auth.hydratedFromSupabase && auth.user.id === osFs.getUserScope() && auth.cloudSyncEnabled && auth.can("storage.sync")) {
        const scope = sanitizeUserScopeId(auth.user.id);
        for (const change of changes) {
          const virtualPath = joinPath(HOME, change.path);
          if (change.kind === "remove") {
            void removeFileFromSupabaseUsers(scope, virtualPath);
          } else {
            void osFs
              .readText(virtualPath)
              .then((text) => queueUserFileUpload(scope, virtualPath, text))
              .catch(async (cause: unknown) => {
                // Removed again right after the save: its own change event covers that.
                if (!(await osFs.exists(virtualPath).catch(() => true))) return;
                notifySystem(
                  "error",
                  `Đã lưu ${virtualPath} trên máy nhưng chưa đưa được lên đám mây: ${cause instanceof Error ? cause.message : String(cause)}`,
                );
              });
          }
        }
      }
    },
  };
}

const APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

async function handleAppOpen(appId: string, filePath?: string): Promise<void> {
  try {
    if (!APP_ID_RE.test(appId)) {
      throw new Error("Mã ứng dụng không hợp lệ");
    }
    if (filePath) {
      const virtualPath = normalizeFsPath(filePath, HOME);
      if (virtualPath === HOME || !isInside(virtualPath, HOME)) {
        throw new Error("Đường dẫn tệp không hợp lệ hoặc nằm ngoài thư mục ~");
      }
      await openFileWithApp(virtualPath, appId);
      return;
    }
    await openApp(appId);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    notifySystem("error", `Không mở được ứng dụng ${appId}: ${message}`);
  }
}

async function handleAppOpenWith(filePath: string, appId?: string): Promise<void> {
  try {
    const virtualPath = normalizeFsPath(filePath, HOME);
    if (virtualPath === HOME || !isInside(virtualPath, HOME)) {
      throw new Error("Đường dẫn tệp không hợp lệ hoặc nằm ngoài thư mục ~");
    }
    if (appId) {
      if (!APP_ID_RE.test(appId)) {
        throw new Error("Mã ứng dụng không hợp lệ");
      }
      await openFileWithApp(virtualPath, appId);
      return;
    }
    const opened = await openFileWithDefault(virtualPath);
    if (!opened) {
      notifySystem("warn", "Không có ứng dụng phù hợp để mở tệp này.");
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    notifySystem("error", `Không mở được tệp: ${message}`);
  }
}

function findExistingWindows(appId: string) {
  ensureFocusWatch();
  const state = useShellStore.getState();
  return state.order
    .map((id) => state.windows[id])
    .filter((win): win is NonNullable<typeof win> => Boolean(win && win.appId === appId && !win.intent))
    .sort((a, b) => b.z - a.z);
}

function deliverFileToWindow(appId: string, instanceId: string, virtualPath: string): void {
  const host = hosts.get(instanceId);
  useShellStore.getState().setWindowMeta(instanceId, { launchPath: virtualPath });
  if (host) {
    host.launchFile(relativeHomePath(virtualPath));
    return;
  }
  useOpenWithStore.getState().requestOpenFile(appId, virtualPath, instanceId);
}

async function launchIntentHandler(
  appId: string,
  request: IntentRequest,
  onInstance: (instanceId: string) => void,
): Promise<{ ok: true; instanceId: string } | { ok: false; error: string }> {
  appId = editorAppId(appId);
  const descriptor = getDescriptor(appId);
  const shell = useShellStore.getState();
  let manifest = shell.apps[appId] ?? (descriptor?.kind === "native" ? nativeManifest(descriptor) : undefined);

  if (!manifest || descriptor?.kind !== "native") {
    try {
      manifest = await loadManifestOrRepair(appId);
      useShellStore.getState().registerApp(manifest);
    } catch (cause) {
      return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
    }
  }

  const auth = useAuthStore.getState();
  if (manifest.engine !== "native" && !auth.can("apps.runSandbox")) {
    return { ok: false, error: "Tài khoản hiện tại không có quyền chạy công cụ sandbox." };
  }

  const mobileError = checkMobileSupport(manifest);
  if (mobileError) {
    return { ok: false, error: mobileError };
  }

  ensureFocusWatch();
  const instanceId = `${appId}-intent-${++openCounter}`;
  onInstance(instanceId);
  useShellStore.getState().openWindow({
    instanceId,
    appId,
    intent: true,
    rect: initialRect(appId, descriptor ?? manifest.ui),
  });

  try {
    const pkg = await loadApp(appId);
    const loadedManifest = pkg.manifest;
    useShellStore.getState().registerApp(loadedManifest);
    if (!useShellStore.getState().windows[instanceId]) {
      return { ok: false, error: "Cửa sổ xử lý đã bị đóng." };
    }
    if (!descriptor) {
      useShellStore.getState().setRect(instanceId, initialRect(appId, loadedManifest.ui));
    }
    if (descriptor?.kind === "native" || loadedManifest.mode === "cli") {
      useShellStore.getState().setStatus(instanceId, "ready");
      return { ok: true, instanceId };
    }
    ensureFsWatch();
    startSandbox(instanceId, pkg, undefined, request);
    return { ok: true, instanceId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useShellStore.getState().closeWindow(instanceId);
    return { ok: false, error: message };
  }
}

connectIntents({
  getUserId: () => sanitizeUserScopeId(useAuthStore.getState().user.id),
  getApps: () => useShellStore.getState().apps,
  getWindow: (id) => {
    const win = useShellStore.getState().windows[id];
    return win ? { appId: win.appId, title: win.title, intent: win.intent } : undefined;
  },
  isTerminal: (id) => Boolean(hosts.get(id)?.isTerminal),
  launchHandler: launchIntentHandler,
  closeInstance: (id) => closeApp(id),
  focusInstance: (id) => useShellStore.getState().focusWindow(id),
  postResult: (callerInstanceId, result) => {
    hosts.get(callerInstanceId)?.sendIntentResult(result);
  },
  notifyError: (instanceId, message) => {
    const win = useShellStore.getState().windows[instanceId];
    const manifest = win ? useShellStore.getState().apps[win.appId] : undefined;
    if (manifest) notifyFromApp(manifest, "error", message);
    else notifySystem("error", message);
  },
  onSettled: (callerAppId, handlerAppId) => {
    scheduleRefresh(callerAppId);
    if (handlerAppId) scheduleRefresh(handlerAppId);
  },
});

/** Reads the manifest; an app with missing files is downloaded again first instead of failing to open. */
async function loadManifestOrRepair(appId: string): Promise<ToolManifest> {
  try {
    return await loadManifest(appId);
  } catch (cause) {
    if (!useAuthStore.getState().can("fs.write")) throw cause;
    const repaired = await repairIncompleteApp(appId).catch((error: unknown) => {
      logEvent({ level: "error", source: "update", event: "update.failed", message: `Không tải lại được ${appId}`, detail: String(error), appId });
      return false;
    });
    if (!repaired) throw cause;
    const manifest = await loadManifest(appId);
    logEvent({ level: "warn", source: "update", event: "update.done", message: `Đã tải lại ${manifest.name} vì thiếu tệp`, detail: String(cause), appId });
    notifySystem("info", `${manifest.name} bị thiếu tệp nên đã được tải lại.`);
    return manifest;
  }
}

export async function openApp(appId: string, options: OpenAppOptions = {}): Promise<void> {
  appId = editorAppId(appId);
  const descriptor = getDescriptor(appId);
  const shell = useShellStore.getState();
  let manifest = shell.apps[appId] ?? (descriptor?.kind === "native" ? nativeManifest(descriptor) : undefined);

  // Phải nạp manifest trước khi tạo cửa sổ để kiểm tra quyền chạy sandbox và
  // khai báo hỗ trợ điện thoại (không tạo cửa sổ lỗi trên thiết bị không hỗ trợ).
  if (!manifest || descriptor?.kind !== "native") {
    try {
      manifest = await loadManifestOrRepair(appId);
      useShellStore.getState().registerApp(manifest);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      logEvent({ level: "error", source: "app", event: "app.open", message: "Không mở được app", detail: message, appId });
      notifySystem("error", `Không mở được ${appId}: ${message}`);
      return;
    }
  }

  const auth = useAuthStore.getState();
  if (manifest.engine !== "native" && !auth.can("apps.runSandbox")) {
    notifySystem("error", "Tài khoản hiện tại không có quyền chạy công cụ sandbox.");
    return;
  }

  const mobileError = checkMobileSupport(manifest);
  if (mobileError) {
    notifySystem("error", mobileError);
    return;
  }

  ensureFocusWatch();
  const state = useShellStore.getState();
  const allowsMulti = supportsMultipleInstances(manifest);
  const launchPath = options.filePath ? normalizeFsPath(options.filePath) : undefined;
  const standalone = typeof window !== "undefined" && (
    window.location.pathname.startsWith("/share/") || new URLSearchParams(window.location.search).has("shared")
  );
  if (!options.standaloneEntry && (isMobileViewport() || standalone)) {
    try {
      navigateToMobileApp(appId, auth.user.id, launchPath);
    } catch {
      notifySystem("error", "Không thể mở ứng dụng trên điện thoại.");
    }
    return;
  }
  const existing = findExistingWindows(appId);

  if (existing.length > 0 && (!allowsMulti || (!options.newWindow && !launchPath))) {
    const target = existing[0];
    state.focusWindow(target.instanceId);
    scheduleRefresh(appId);
    state.setLauncherOpen(false);
    if (launchPath) {
      deliverFileToWindow(appId, target.instanceId, launchPath);
    }
    return;
  }

  const instanceId = `${appId}-${++openCounter}`;
  state.openWindow({
    instanceId,
    appId,
    rect: initialRect(appId, descriptor ?? manifest.ui),
    ...(launchPath ? { launchPath } : {}),
  });
  logEvent({ level: "info", source: "app", event: "app.open", message: "Mở app", detail: `Phiên bản ${manifest.version}`, appId });

  try {
    const pkg = await loadApp(appId);
    const loadedManifest = pkg.manifest;
    useShellStore.getState().registerApp(loadedManifest);

    if (!useShellStore.getState().windows[instanceId]) return;
    if (!supportsMultipleInstances(loadedManifest) && existing.length > 0) {
      // Manifest explicitly forbids multiple instances and wasn't cached yet.
      useShellStore.getState().closeWindow(instanceId);
      const target = existing[0];
      useShellStore.getState().focusWindow(target.instanceId);
      if (launchPath) deliverFileToWindow(appId, target.instanceId, launchPath);
      return;
    }

    if (!descriptor) {
      useShellStore.getState().setRect(instanceId, initialRect(appId, loadedManifest.ui));
    }

    if (!installed.has(appId)) {
      installed.add(appId);
      if (auth.can("apps.install")) {
        void recordLaunch(appId, loadedManifest.version).catch(() => undefined);
      }
    }

    // Trusted system apps render on the main thread: no Worker, no sandbox
    // boot step, so they are ready as soon as the window exists.
    if (descriptor?.kind === "native" || loadedManifest.mode === "cli") {
      useShellStore.getState().setStatus(instanceId, "ready");
      if (launchPath) {
        useOpenWithStore.getState().requestOpenFile(appId, launchPath, instanceId);
      }
      return;
    }

    ensureFsWatch();
    startSandbox(instanceId, pkg, launchPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useShellStore.getState().setStatus(instanceId, "error", message);
    logEvent({ level: "error", source: "app", event: "app.open", message: "Không mở được app", detail: message, appId });
    notifySystem("error", `Không mở được ${appId}: ${message}`);
  }
}

type SandboxPackage = Awaited<ReturnType<typeof loadApp>>;
const runningPackages = new WeakMap<AppHost, SandboxPackage>();
const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
const refreshing = new Set<string>();
const deferred = new WeakSet<AppHost>();

function scheduleRefresh(only?: string) {
  const ids = new Set<string>();
  for (const host of hosts.values()) {
    const id = runningPackages.get(host)?.manifest.id;
    if (id && (!only || id === only)) ids.add(id);
  }
  for (const id of ids) {
    clearTimeout(refreshTimers.get(id));
    refreshTimers.set(id, setTimeout(() => {
      refreshTimers.delete(id);
      void refreshRunningApp(id);
    }, 500));
  }
}

export async function refreshRunningApp(appId: string) {
  if (refreshing.has(appId)) {
    scheduleRefresh(appId);
    return;
  }
  const targets = [...hosts].filter(([, host]) => runningPackages.get(host)?.manifest.id === appId);
  if (!targets.length) return;
  refreshing.add(appId);
  const owner = useAuthStore.getState().user.id;
  try {
    const next = await loadApp(appId);
    if (refreshTimers.has(appId) || next.manifest.engine === "native" ||
        next.manifest.mode === "cli" || checkMobileSupport(next.manifest)) return;
    for (const [id, host] of targets) {
      const auth = useAuthStore.getState();
      if (auth.user.id !== owner || !auth.can("apps.runSandbox")) return;
      const win = useShellStore.getState().windows[id];
      if (!win || hosts.get(id) !== host) continue;
      const previous = runningPackages.get(host)!;
      if (previous.source === next.source &&
          JSON.stringify(previous.manifest) === JSON.stringify(next.manifest) &&
          JSON.stringify(previous.modules) === JSON.stringify(next.modules)) continue;
      editorChanges.flush(id);
      if (useShellStore.getState().windows[id]?.dirty ||
          inOpenIntent(id) ||
          useSystemDialogStore.getState().queue.some(dialog => dialog.instanceId === id)) {
        if (!deferred.has(host)) {
          deferred.add(host);
          notifySystem("info", `${win.title || next.manifest.name} có bản mới. Sẽ tải lại khi đã lưu và đóng hộp thoại.`);
        }
        continue;
      }
      if (host.busy) {
        scheduleRefresh(appId);
        continue;
      }
      if (inOpenIntent(id)) {
        scheduleRefresh(appId);
        continue;
      }
      useShellStore.getState().setStatus(id, "booting");
      await host.shutdown();
      const shell = useShellStore.getState();
      if (!shell.windows[id] || hosts.get(id) !== host || useAuthStore.getState().user.id !== owner) continue;
      if (!useAuthStore.getState().can("apps.runSandbox")) {
        closeApp(id);
        continue;
      }
      shell.registerApp(next.manifest);
      sequences.delete(id);
      try {
        startSandbox(id, next, shell.windows[id].launchPath);
      } catch (cause) {
        shell.setStatus(id, "error", cause instanceof Error ? cause.message : String(cause));
      }
    }
  } catch (cause) {
    // A partially written package or a transient network failure must not close the running app.
    console.warn("Cannot refresh " + appId, cause);
    logEvent({ level: "warn", source: "update", event: "update.reload", message: "Không tải lại được app đang mở", detail: String(cause), appId });
  } finally {
    refreshing.delete(appId);
  }
}

function startSandbox(instanceId: string, pkg: SandboxPackage, launchPath?: string, intentRequest?: IntentRequest) {
  const { manifest: loadedManifest, source, modules } = pkg;
  const auth = useAuthStore.getState();
  const userId = sanitizeUserScopeId(useAuthStore.getState().user.id);
  const currentPermissions = useAuthStore.getState().permissions;
  const effectiveManifest: ToolManifest = auth.can("fs.write")
    ? loadedManifest
    : {
        ...loadedManifest,
        permissions: {
          ...loadedManifest.permissions,
          fs: loadedManifest.permissions.fs
            ? { ...loadedManifest.permissions.fs, write: false }
            : undefined,
        },
      };
  const host = new AppHost(
    instanceId,
    effectiveManifest,
    source,
    createCallbacks(instanceId, effectiveManifest),
    modules,
  );
  hosts.set(instanceId, host);
  runningPackages.set(host, pkg);
  const permissionMap: Record<string, boolean> = { ...currentPermissions };
  host.start(userId, launchPath ? relativeHomePath(launchPath) : undefined, permissionMap, undefined, intentRequest, sharedClipboardText);
}

export async function openFileWithApp(
  filePath: string,
  appId: string,
  options: { newWindow?: boolean } = {},
): Promise<boolean> {
  appId = editorAppId(appId);
  const normalizedPath = normalizeFsPath(filePath);

  let manifest: ToolManifest | undefined = useShellStore.getState().apps[appId];
  if (!manifest) {
    try {
      manifest = await loadManifestOrRepair(appId);
      useShellStore.getState().registerApp(manifest);
    } catch (cause) {
      notifySystem("error", cause instanceof Error ? cause.message : `Không tìm thấy ứng dụng ${appId}`);
      return false;
    }
  }

  const auth = useAuthStore.getState();
  if (manifest.engine !== "native" && !auth.can("apps.runSandbox")) {
    notifySystem("error", "Tài khoản hiện tại không có quyền chạy công cụ sandbox.");
    return false;
  }

  const mobileError = checkMobileSupport(manifest);
  if (mobileError) {
    notifySystem("error", mobileError);
    return false;
  }

  const access = canAppReadVirtualPath(manifest, normalizedPath);
  if (!access.allowed) {
    notifySystem("error", `${manifest.name}: ${access.reason ?? "Không có quyền mở tệp này"}`);
    return false;
  }

  const existing = findExistingWindows(appId);
  const shouldReuseEditor = appId === "editor" && existing.length > 0 && options.newWindow !== true;
  if (shouldReuseEditor) {
    const target = existing[0];
    useShellStore.getState().focusWindow(target.instanceId);
    useShellStore.getState().setLauncherOpen(false);
    useOpenWithStore.getState().requestOpenFile(appId, normalizedPath, target.instanceId);
    return true;
  }

  await openApp(appId, {
    newWindow: options.newWindow ?? supportsMultipleInstances(manifest),
    filePath: normalizedPath,
  });
  return true;
}

export async function openFileWithDefault(filePath: string): Promise<boolean> {
  const normalizedPath = normalizeFsPath(filePath);
  let manifests = Object.values(useShellStore.getState().apps);
  if (isMobileViewport()) {
    manifests = manifests.filter((manifest) => manifestSupportsMobile(manifest));
  }
  const chosen = resolveDefaultAppForFile(manifests, normalizedPath);
  if (!chosen) return false;
  return openFileWithApp(normalizedPath, chosen.id);
}

export function closeApp(windowOrInstanceId: string): void {
  const appId = useShellStore.getState().windows[windowOrInstanceId]?.appId;
  const result = useShellStore.getState().closeWindowOnly(windowOrInstanceId);
  if (result.closedInstance && result.instanceId) {
    logEvent({ level: "info", source: "app", event: "app.close", message: "Đóng app", appId });
    intentInstanceClosed(result.instanceId);
    const host = hosts.get(result.instanceId);
    hosts.delete(result.instanceId);
    sequences.delete(result.instanceId);
    notifyBudget.delete(result.instanceId);
    useSystemDialogStore.getState().clearForInstance(result.instanceId);
    host?.shutdown();
  }
}

export function requestCloseApp(instanceId: string): void {
  const shell = useShellStore.getState();
  const win = shell.windows[instanceId];
  if (!win?.dirty) {
    closeApp(instanceId);
    return;
  }
  const manifest = shell.apps[win.appId];
  const label = win.title || manifest?.name || win.appId;
  useSystemDialogStore.getState().enqueue({
    instanceId,
    appId: win.appId,
    appName: manifest?.name ?? win.appId,
    requestId: `__shell_close_${instanceId}`,
    mode: "confirm",
    title: `Đóng ${label}?`,
    message: "Ứng dụng đang có thay đổi chưa lưu. Bạn vẫn muốn đóng cửa sổ này?",
    confirmLabel: "Vẫn đóng",
    cancelLabel: "Ở lại",
    danger: true,
    onResolve: (val) => {
      if (val === "1") closeApp(instanceId);
    },
  });
}

/** Closes every window of an app, asking once when some hold unsaved changes. */
export function requestCloseAllAppWindows(appId: string): void {
  const shell = useShellStore.getState();
  const ids = shell.order.filter((id) => shell.windows[id]?.appId === appId);
  const dirty = ids.filter((id) => shell.windows[id]?.dirty);
  if (dirty.length === 0) {
    closeAllAppWindows(appId);
    return;
  }
  if (ids.length === 1) {
    requestCloseApp(ids[0]);
    return;
  }
  const label = shell.apps[appId]?.name ?? appId;
  useSystemDialogStore.getState().enqueue({
    instanceId: dirty[0],
    appId,
    appName: label,
    requestId: `__shell_close_all_${appId}`,
    mode: "confirm",
    title: `Đóng tất cả cửa sổ ${label}?`,
    message: `${dirty.length} cửa sổ đang có thay đổi chưa lưu. Bạn vẫn muốn đóng tất cả?`,
    confirmLabel: "Vẫn đóng",
    cancelLabel: "Ở lại",
    danger: true,
    onResolve: (val) => {
      if (val === "1") closeAllAppWindows(appId);
    },
  });
}

export function closeAllAppWindows(appId: string): void {
  ensureFocusWatch();
  const state = useShellStore.getState();
  const ids = state.order.filter((id) => state.windows[id]?.appId === appId);
  for (const instanceId of ids) {
    closeApp(instanceId);
  }
}

async function clearAppDataDirectory(userId: string, appId: string): Promise<void> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) return;
    let dir = await navigator.storage.getDirectory();
    for (const part of ["storage", sanitizeUserScopeId(userId), "appdata"]) {
      dir = await dir.getDirectoryHandle(part, { create: false });
    }
    const cleanApp = appId.replace(/[^a-zA-Z0-9._-]/g, "_") || "app";
    await dir.removeEntry(cleanApp, { recursive: true });
  } catch {
    /* ignore missing directory or unsupported OPFS in tests */
  }
}

/** Asks before `uninstallApp`: removing an app also deletes its source and its data. */
export function requestUninstallApp(appId: string): Promise<boolean> {
  if (isBuiltInDefaultApp(appId) || !useAuthStore.getState().can("apps.uninstall")) {
    return uninstallApp(appId); // reports why it refuses
  }
  const appName = useShellStore.getState().apps[appId]?.name ?? appId;
  return new Promise((resolve) => {
    useSystemDialogStore.getState().enqueue({
      instanceId: `__shell_uninstall_${appId}`,
      appId,
      appName,
      requestId: `__shell_uninstall_${appId}`,
      mode: "confirm",
      title: `Gỡ ${appName}?`,
      message: `Mã nguồn trong ~/Apps/${appId}, dữ liệu và lịch hẹn của ứng dụng sẽ bị xoá. Không thể hoàn tác.`,
      confirmLabel: "Gỡ ứng dụng",
      cancelLabel: "Huỷ",
      danger: true,
      onResolve: (value) => {
        if (value !== "1") {
          resolve(false);
          return;
        }
        uninstallApp(appId).then(resolve, (cause) => {
          notifySystem("error", `Không gỡ được ${appName}: ${cause instanceof Error ? cause.message : String(cause)}`);
          resolve(false);
        });
      },
    });
  });
}

export async function uninstallApp(appId: string): Promise<boolean> {
  if (isBuiltInDefaultApp(appId)) {
    notifySystem("error", "Không thể xóa ứng dụng mặc định của hệ thống.");
    return false;
  }

  const auth = useAuthStore.getState();
  if (!auth.can("apps.uninstall")) {
    notifySystem("error", "Tài khoản hiện tại không có quyền gỡ ứng dụng.");
    return false;
  }

  const shell = useShellStore.getState();
  const appName = shell.apps[appId]?.name ?? appId;

  closeAllAppWindows(appId);
  await removeCustomApp(appId);
  installed.delete(appId);
  markStarterAppRemoved(appId, true);

  const userScope = sanitizeUserScopeId(auth.user.id);
  clearAppSchedulesForApp(userScope, appId);
  await clearAppDataDirectory(userScope, appId);

  backgroundCoordinator.unregisterApp(appId);
  useSettingsStore.getState().clearAppBackgroundServiceOverrides(appId);
  useSettingsStore.getState().clearAutoStart(appId);
  shell.unregisterApp(appId);
  useSettingsStore.getState().unpinApp(appId);
  notifySystem("info", `Đã gỡ ứng dụng ${appName}`);
  return true;
}

export function dispatchToolEvent(
  windowOrInstanceId: string,
  type: ToolEvent["type"],
  nodeId: string,
  value?: string,
): void {
  const external = externalEventHandlers.get(windowOrInstanceId);
  if (external) {
    external(type, nodeId, value);
    return;
  }
  const win = useShellStore.getState().windows[windowOrInstanceId];
  const instanceId = win?.instanceId ?? windowOrInstanceId;
  const externalOwner = externalEventHandlers.get(instanceId);
  if (externalOwner) {
    externalOwner(type, nodeId, value);
    return;
  }
  const windowId = win?.windowId ?? windowOrInstanceId;
  const host = hosts.get(instanceId);
  if (!host) return;
  if (type === "click" || type === "contextmenu") editorChanges.flush(instanceId);
  const seq = (sequences.get(instanceId) ?? 0) + 1;
  sequences.set(instanceId, seq);
  const inst = useShellStore.getState().instances[instanceId];
  const schema = inst && (inst.windowSchemas[windowId] ?? inst.schema);
  const target = schema ? describeEventTarget(schema, nodeId) : undefined;
  host.sendEvent({ type, nodeId, value, windowId, seq, ...(target ? { target } : {}) });
}

export function shutdownAll(): void {
  backgroundCoordinator.cancelAndStopAll();
  stopAppScheduler();
  clearIntents();
  for (const host of hosts.values()) host.shutdown();
  hosts.clear();
}

export function minimizeAllWindows(): void {
  const shell = useShellStore.getState();
  for (const id of shell.order) {
    if (!shell.windows[id]?.minimized) {
      shell.minimizeWindow(id);
    }
  }
}

export interface BootstrapShellOptions {
  /** Mặc định tự mở Files ở lần khởi động đầu; chế độ chia sẻ tắt bước này. */
  autoOpen?: boolean;
}

export function bootstrapShell(options: BootstrapShellOptions = {}): Promise<void> {
  if (bootstrapPromise) return bootstrapPromise;
  const autoOpen = options.autoOpen !== false;

  bootstrapPromise = (async () => {
    ensureFsWatch();
    ensureFocusWatch();
    ensureBackgroundWatch();
    registerSystemBackgroundServices();
    const shell = useShellStore.getState();
    const descriptors = listBuiltInApps();

    // Register native manifests synchronously so the shell renders immediately.
    for (const descriptor of descriptors) {
      if (descriptor.kind === "native") {
        shell.registerApp(nativeManifest(descriptor));
      }
    }

    const activeUser = useAuthStore.getState().user;

    // Startup carries on without these steps, but the reason must stay findable.
    const warnStartup = (step: string) => (cause: unknown) => {
      console.warn(`Khởi động WebOS: không ${step} được`, cause);
      logEvent({ level: "error", source: "system", event: "system.startup", message: `Khởi động: không ${step} được`, detail: String(cause) });
    };

    const registerCustomAppsFromDisk = async () => {
      const customs = await listCustomApps().catch(() => []);
      for (const manifest of customs) {
        if (editorAppId(manifest.id) !== manifest.id) continue;
        installed.add(manifest.id);
        useShellStore.getState().registerApp(manifest);
      }
    };

    const hydratePublicInstalls = async () => {
      const installs = await listInstalls().catch(() => []);
      const pending = installs
        .map(({ appId }) => appId)
        .filter((id) => editorAppId(id) === id && !getDescriptor(id) && !useShellStore.getState().apps[id]);
      for (const id of await installedPublicIds(pending)) {
        const manifest = await loadManifest(id).catch(() => null);
        if (!manifest) continue;
        installed.add(id);
        useShellStore.getState().registerApp(manifest);
      }
    };

    const writeInstalledAppsManifest = async (records: InstallRecord[]) => {
      const auth = useAuthStore.getState();
      if (
        !auth.hydratedFromSupabase ||
        !auth.cloudSyncEnabled ||
        auth.user.id !== osFs.getUserScope() ||
        !auth.can("fs.write") ||
        !auth.can("storage.sync")
      ) {
        return;
      }
      const own = syncableInstalls(records, osFs.getUserScope());
      await osFs.writeText(INSTALLED_APPS_SYNC_PATH, JSON.stringify(own)).catch(warnStartup("lưu danh sách ứng dụng đã cài"));
    };

    const syncInstalledAppsWithCloud = async () => {
      const auth = useAuthStore.getState();
      if (!auth.hydratedFromSupabase || !auth.cloudSyncEnabled || auth.user.id !== osFs.getUserScope()) return;
      // A failed read or merge must throw: writing the list below would then drop
      // the apps that were installed on other devices.
      const raw = (await osFs.exists(INSTALLED_APPS_SYNC_PATH)) ? await osFs.readText(INSTALLED_APPS_SYNC_PATH) : "[]";
      // A damaged list is replaced by the one from this device.
      const remoteRecords = parseInstallList(raw) ?? [];
      if (remoteRecords.length > 0) {
        await mergeRemoteInstalls(remoteRecords, auth.user.id, (appId) =>
          osFs.exists(`${CUSTOM_APPS_DIR}/${appId}/manifest.json`),
        );
      }
      const merged = await listSyncableInstalls(auth.user.id).catch(() => []);
      if (merged.length > 0) {
        // Also covers installs and removals made while cloud sync was off.
        const remoteTimes = new Map(remoteRecords.map((item) => [item.appId, item.installedAt ?? 0]));
        if (merged.some((item) => item.installedAt > (remoteTimes.get(item.appId) ?? -1))) {
          await writeInstalledAppsManifest(merged);
        }
      }
      await hydratePublicInstalls().catch(() => undefined);
    };

    setInstallSyncHandler((records) => {
      void writeInstalledAppsManifest(records);
    });

    const updateInstalledApps = async () => {
      if (!useAuthStore.getState().can("fs.write")) return;
      const { updated, overwritten, failed, skipped, removed = [] } = await autoUpdateApps();
      for (const item of removed) {
        closeAllAppWindows(item.id);
        useShellStore.getState().unregisterApp(item.id);
        notifySystem("info", `Đã tự động gỡ ${item.name}: ${item.reason}.`);
        logEvent({
          level: "info",
          source: "update",
          event: "update.removed",
          message: `Đã tự động gỡ ${item.name}`,
          detail: item.reason,
        });
      }
      if (updated.length > 0) notifySystem("info", `Đã tự cập nhật ${updated.join(", ")} lên bản mới nhất.`);
      if (overwritten.length > 0) {
        notifySystem(
          "info",
          `Mã đã sửa của ${overwritten.join(", ")} được thay bằng bản mới nhất. Bản trước đó vẫn còn trong lịch sử phiên bản ở Kho ứng dụng.`,
        );
      }
      for (const { name, error } of failed) {
        notifySystem("error", `Không tự cập nhật được ${name}: ${error}`);
        logEvent({ level: "error", source: "update", event: "update.failed", message: `Không tự cập nhật được ${name}`, detail: error });
      }
      for (const name of updated) {
        const edited = overwritten.includes(name) ? ", thay bản đã sửa tay" : "";
        logEvent({ level: "info", source: "update", event: "update.done", message: `Đã cập nhật ${name} lên bản mới nhất${edited}` });
      }
      for (const { name, reason } of skipped) {
        logEvent({ level: "warn", source: "update", event: "update.skipped", message: `Bỏ qua cập nhật ${name}`, detail: reason });
      }
    };

    const syncTasks: Array<Promise<unknown>> = [];
    try {
      setLogUser(activeUser.id);
      logEvent({ level: "info", source: "system", event: "system.start", message: "WebOS khởi động" });
      await osFs.setUserScope(activeUser.id);
      watchUserApps();
      await registerCustomAppsFromDisk();
      stopSettingsSync?.();
      stopSettingsSync = null;
      if (useAuthStore.getState().hydratedFromSupabase) {
        const authState = useAuthStore.getState();
        if (authState.cloudSyncEnabled && authState.can("storage.sync")) {
          const settingsPull = pullSettingsFromCloud(activeUser.id)
            .catch(warnStartup("đồng bộ cài đặt"))
            .finally(() => {
              if (useAuthStore.getState().user.id === activeUser.id && !stopSettingsSync) {
                stopSettingsSync = initSettingsCloudSync(activeUser.id, undefined, { skipInitialPull: true });
              }
            });
          syncTasks.push(settingsPull);
        }
        syncTasks.push(
          osFs
            .syncAndMergeLocalWithSupabase({ lazy: true })
            .then(async () => {
              await registerCustomAppsFromDisk().catch(warnStartup("nạp ứng dụng tự tạo"));
              await syncInstalledAppsWithCloud().catch(warnStartup("đồng bộ danh sách ứng dụng"));
            })
            .catch(warnStartup("đồng bộ tệp"))
            .then(updateInstalledApps)
            .catch(warnStartup("cập nhật ứng dụng")),
        );
      } else {
        syncTasks.push(updateInstalledApps().catch(warnStartup("cập nhật ứng dụng")));
      }
    } catch {
      /* private mode / OPFS unavailable: shell still boots with registered apps */
    }

    // Non-blocking background tasks: install records + sandbox manifest warmup.
    syncTasks.push(hydratePublicInstalls().catch(warnStartup("nạp ứng dụng đã cài")));

    syncTasks.push(
      Promise.all(
        descriptors
          .filter((descriptor) => descriptor.kind === "sandbox")
          .map(async (descriptor) => {
            try {
              const manifest = await loadManifest(descriptor.id);
              useShellStore.getState().registerApp(manifest);
            } catch {
              /* a broken package must not block the shell */
            }
          }),
      ),
    );

    const allSynced = Promise.allSettled(syncTasks).then(() => {
      syncAllAppBackgroundServices();
    });
    void backgroundCoordinator.scheduleAfterSync(activeUser.id, allSynced);

    if (autoOpen) {
      try {
        if (!sessionStorage.getItem("webos:auto-open")) {
          sessionStorage.setItem("webos:auto-open", "1");
          void openApp("files");
        }
      } catch {
        /* private mode without sessionStorage */
      }
      // After syncing, so an app updated during startup opens in its new version.
      void allSynced.then(() => openStartupApps(activeUser.id));
    }
  })();

  return bootstrapPromise;
}

/** Opens the apps that start with WebOS, once per browser tab: reloading must not bring closed windows back. */
async function openStartupApps(userId: string): Promise<void> {
  const auth = useAuthStore.getState();
  if (auth.user.id !== userId || isMobileViewport()) return;
  const key = `webos:auto-start:${userId}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch {
    return;
  }
  const apps = useShellStore.getState().apps;
  for (const appId of appsToAutoStart(apps, useSettingsStore.getState().autoStartOverrides)) {
    if (apps[appId]?.engine !== "native" && !auth.can("apps.runSandbox")) continue;
    if (findExistingWindows(appId).length === 0) await openApp(appId);
  }
}

export async function startTerminalApp(
  appId: string,
  command: string,
  args: string[],
  signal: AbortSignal,
  callbacks: Pick<AppHostCallbacks, "onTerminal" | "onResult" | "onLog">,
) {
  const owner = useAuthStore.getState().user.id;
  const { manifest, source, modules } = await loadApp(appId);
  if (signal.aborted) return;
  const auth = useAuthStore.getState();
  if (auth.user.id !== owner || !auth.can("apps.runSandbox")) throw new Error("Không có quyền chạy ứng dụng.");
  if (manifest.engine === "native" || !manifest.terminal?.commands.includes(command)) {
    throw new Error("Ứng dụng chưa đăng ký lệnh này.");
  }
  const mobileError = checkMobileSupport(manifest);
  if (mobileError) throw new Error(mobileError);
  const fs = manifest.permissions.fs;
  const effective = { ...manifest, permissions: {
    ...manifest.permissions,
    fs: fs && { ...fs, read: fs.read && auth.can("fs.read"), write: fs.write && auth.can("fs.write") },
  }};
  const id = "cli-" + appId + "-" + (++openCounter);
  const host = new AppHost(id, effective, source, {
    ...createCallbacks(id, effective), ...callbacks, onReady() {}, onSchema() {},
    onAppOpen: undefined,
  }, modules);
  signal.addEventListener("abort", () => {
    host.shutdown();
    hosts.delete(id);
    notifyBudget.delete(id);
  }, { once: true });
  hosts.set(id, host);
  host.start(sanitizeUserScopeId(owner), undefined, { ...auth.permissions }, { command, args }, undefined, sharedClipboardText);
  return host;
}
