"use client";

import { startTransition } from "react";
import type { RuntimeExceptionInfo } from "@/runtime/contracts/engine";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import { validateUiJson, validateUiSchema, type ToolEvent, type UISchema } from "@/runtime/contracts/ui";
import { applyUIPatch } from "@/runtime/contracts/ui-patch";
import { AppHost } from "@/runtime/shell/app-host";
import { registerExternalEventHandler } from "@/runtime/shell/app-host-manager";
import { useShellStore } from "@/store/shell-store";
import {
  clearPreviewSnapshot,
  loadPreviewSnapshot,
  savePreviewSnapshot,
} from "./state-persistence";

export type PreviewStatus = "stopped" | "compiling" | "running" | "error";

export interface PreviewSessionState {
  sessionId: string;
  userId: string;
  projectId: string;
  instanceId: string;
  windowId: string;
  status: PreviewStatus;
  schema: UISchema | null;
  error: string | null;
  /** Where the runtime error happened, when the engine reports it. */
  exception: RuntimeExceptionInfo | null;
  logs: string[];
  compileMs: number;
  reloadMs: number;
  memoryBytes: number;
  docked: boolean;
  manifest: ToolManifest | null;
}

export interface PreviewStartResult {
  ok: boolean;
  error?: string;
  exception?: RuntimeExceptionInfo | null;
}

interface PreviewEntry {
  state: PreviewSessionState;
  host: AppHost | null;
  seq: number;
  generation: number;
  listeners: Set<(state: PreviewSessionState) => void>;
}

const sessions = new Map<string, PreviewEntry>();

export function previewSessionKey(userId: string, projectId: string): string {
  return `${userId || "local"}::${projectId || "unknown"}`;
}

function emit(entry: PreviewEntry): void {
  const snapshot = { ...entry.state };
  for (const listener of entry.listeners) {
    listener(snapshot);
  }
}

function getOrCreateEntry(userId: string, projectId: string): PreviewEntry {
  const key = previewSessionKey(userId, projectId);
  const existing = sessions.get(key);
  if (existing) return existing;

  const instanceId = `preview-${projectId}`;
  const entry: PreviewEntry = {
    state: {
      sessionId: "default",
      userId: userId || "local",
      projectId,
      instanceId,
      windowId: instanceId,
      status: "stopped",
      schema: null,
      error: null,
      exception: null,
      logs: [],
      compileMs: 0,
      reloadMs: 0,
      memoryBytes: 0,
      docked: true,
      manifest: null,
    },
    host: null,
    seq: 0,
    generation: 0,
    listeners: new Set(),
  };
  sessions.set(key, entry);
  registerExternalEventHandler(instanceId, (type, nodeId, value) => {
    dispatchPreviewEvent(userId, projectId, type, nodeId, value);
  });
  return entry;
}

export function subscribePreview(
  userId: string,
  projectId: string,
  listener: (state: PreviewSessionState) => void,
): () => void {
  const entry = getOrCreateEntry(userId, projectId);
  entry.listeners.add(listener);
  listener({ ...entry.state });
  return () => {
    entry.listeners.delete(listener);
  };
}

export function getPreviewState(userId: string, projectId: string): PreviewSessionState {
  return { ...getOrCreateEntry(userId, projectId).state };
}

function syncDetachedWindow(entry: PreviewEntry): void {
  if (entry.state.docked || !entry.state.manifest) return;
  const store = useShellStore.getState();
  const winId = entry.state.windowId;
  if (!store.windows[winId]) {
    store.registerApp(entry.state.manifest);
    store.openWindow({
      instanceId: entry.state.instanceId,
      windowId: winId,
      appId: entry.state.manifest.id,
      kind: "main",
      title: `[Preview] ${entry.state.manifest.name}`,
      rect: {
        x: 120,
        y: 64,
        width: Math.min(entry.state.manifest.ui.width || 640, 1000),
        height: Math.min(entry.state.manifest.ui.height || 520, 760),
      },
      embedded: false,
    });
  }
  store.setStatus(entry.state.instanceId, entry.state.status === "error" ? "error" : "ready", entry.state.error, entry.state.exception);
  if (entry.state.schema) {
    store.setSchema(entry.state.instanceId, entry.state.schema);
  }
}

export function appendPreviewLog(userId: string, projectId: string, line: string): void {
  const entry = getOrCreateEntry(userId, projectId);
  entry.state.logs = [...entry.state.logs, line].slice(-120);
  emit(entry);
}

export function clearPreviewLogs(userId: string, projectId: string): void {
  const entry = getOrCreateEntry(userId, projectId);
  entry.state.logs = [];
  emit(entry);
}

export function dispatchPreviewEvent(
  userId: string,
  projectId: string,
  type: ToolEvent["type"],
  nodeId: string,
  value?: string,
): void {
  const entry = sessions.get(previewSessionKey(userId, projectId));
  if (!entry?.host) return;
  const seq = ++entry.seq;
  entry.host.sendEvent({ type, nodeId, value, windowId: entry.state.windowId, seq });
}

export async function startOrReloadPreview(options: {
  userId: string;
  projectId: string;
  manifest: ToolManifest;
  source: string;
  modules?: Record<string, string>;
  preserveState: boolean;
  compileMs?: number;
  uiState?: {
    inputs: Record<string, string>;
    checkboxes: Record<string, boolean>;
    scrollTop: number;
    selectedTab?: string;
    activeNodeId?: string;
  };
}): Promise<PreviewStartResult> {
  const started = performance.now();
  const entry = getOrCreateEntry(options.userId, options.projectId);
  const myGen = ++entry.generation;

  const oldHost = entry.host;
  let initialState: Record<string, string> = {};
  let initialData: Record<string, string> = {};

  if (options.preserveState) {
    if (oldHost) {
      const liveSnap = await oldHost.requestStateSnapshot(1200);
      if (myGen !== entry.generation) return { ok: false, error: "superseded" };
      initialState = liveSnap.state;
      initialData = liveSnap.data ?? {};
      savePreviewSnapshot(options.userId, options.projectId, entry.state.sessionId, {
        state: initialState,
        data: initialData,
        uiState: options.uiState,
      });
    } else {
      const stored = loadPreviewSnapshot(options.userId, options.projectId, entry.state.sessionId);
      if (stored) {
        initialState = stored.state;
        initialData = stored.data ?? {};
      }
    }
  }

  entry.state.manifest = options.manifest;
  entry.state.status = "compiling";
  entry.state.compileMs = options.compileMs ?? 0;
  emit(entry);

  return new Promise<PreviewStartResult>((resolve) => {
    let settled = false;
    let candidateSchema: UISchema | null = null;
    let candidateReady = false;
    let activeHost: AppHost | null = null;
    const candidateId = `${entry.state.instanceId}-g${myGen}`;

    const isActiveHost = () => entry.host === activeHost;

    const candidateHost = new AppHost(
      candidateId,
      options.manifest,
      options.source,
      {
        onReady() {
          if (myGen !== entry.generation) {
            void candidateHost.shutdown();
            return;
          }
          candidateReady = true;
        },
        onSchema(schemaJson) {
          const validated = validateUiJson(schemaJson);
          if (!validated.ok) {
            if (isActiveHost()) {
              entry.state.error = validated.error;
              entry.state.exception = null;
              entry.state.status = "error";
              emit(entry);
            } else if (!settled) {
              settled = true;
              void candidateHost.shutdown();
              entry.state.error = `UI schema không hợp lệ: ${validated.error}`;
              entry.state.exception = null;
              entry.state.status = oldHost ? "running" : "error";
              emit(entry);
              resolve({ ok: false, error: entry.state.error });
            }
            return;
          }

          if (isActiveHost()) {
            startTransition(() => {
              entry.state.schema = validated.schema;
              entry.state.status = "running";
              entry.state.error = null;
              entry.state.exception = null;
              syncDetachedWindow(entry);
              emit(entry);
            });
            return;
          }

          // First render from candidate: perform atomic swap!
          if (!settled && myGen === entry.generation) {
            settled = true;
            candidateSchema = validated.schema;
            entry.host = candidateHost;
            entry.state.schema = candidateSchema;
            entry.state.status = "running";
            entry.state.error = null;
            entry.state.exception = null;
            entry.state.reloadMs = Math.round(performance.now() - started);
            syncDetachedWindow(entry);
            emit(entry);
            if (oldHost && oldHost !== candidateHost) {
              void oldHost.shutdown();
            }
            resolve({ ok: true });
          } else if (myGen !== entry.generation) {
            void candidateHost.shutdown();
          }
        },
        onSchemaPatch(patch) {
          if (!isActiveHost() || !entry.state.schema) return;
          try {
            const next = applyUIPatch(entry.state.schema, patch);
            const validated = validateUiSchema(next);
            if (!validated.ok) return;
            startTransition(() => {
              entry.state.schema = validated.schema;
              syncDetachedWindow(entry);
              emit(entry);
            });
          } catch {
            /* ignore malformed incremental patch */
          }
        },
        onNotify(level, message) {
          if (!isActiveHost() && myGen !== entry.generation) return;
          appendPreviewLog(options.userId, options.projectId, `[notify:${level}] ${message}`);
        },
        onToast(level, message) {
          if (!isActiveHost() && myGen !== entry.generation) return;
          appendPreviewLog(options.userId, options.projectId, `[toast:${level}] ${message}`);
        },
        onSaveFailed(message) {
          appendPreviewLog(options.userId, options.projectId, `[error:save] ${message}`);
        },
        onLog(line) {
          if (!isActiveHost() && myGen !== entry.generation) return;
          appendPreviewLog(options.userId, options.projectId, line);
        },
        onResult(result) {
          if (myGen !== entry.generation && !isActiveHost()) {
            return;
          }
          entry.state.memoryBytes = result.memoryBytes;
          if (!result.ok && result.error) {
            const msg = result.error.message;
            const exception = result.error.exception ?? null;
            appendPreviewLog(options.userId, options.projectId, `[error:${result.error.kind}] ${msg}`);
            if (!settled && !isActiveHost()) {
              settled = true;
              void candidateHost.shutdown();
              // Preserve the old running Preview if the new runtime failed!
              entry.state.error = msg;
              entry.state.exception = exception;
              entry.state.status = oldHost ? "running" : "error";
              emit(entry);
              resolve({ ok: false, error: msg, exception });
              return;
            }
            entry.state.error = msg;
            entry.state.exception = exception;
            entry.state.status = "error";
            syncDetachedWindow(entry);
            emit(entry);
            return;
          }

          if (!settled && candidateReady && !isActiveHost()) {
            settled = true;
            entry.host = candidateHost;
            entry.state.status = "running";
            entry.state.error = null;
            entry.state.exception = null;
            entry.state.reloadMs = Math.round(performance.now() - started);
            syncDetachedWindow(entry);
            emit(entry);
            if (oldHost && oldHost !== candidateHost) {
              void oldHost.shutdown();
            }
            resolve({ ok: true });
          } else if (isActiveHost()) {
            // An event that succeeds without changing the UI sends no schema, so clear the error here.
            if (entry.state.status === "error") {
              entry.state.status = "running";
              entry.state.error = null;
              entry.state.exception = null;
              syncDetachedWindow(entry);
            }
            emit(entry);
          }
        },
        onSync() {
          /* Preview does not sync sandbox writes to production */
        },
      },
      options.modules,
      "preview",
      {
        allowNetworkWrites: false,
        initialState,
        initialData,
      },
    );
    activeHost = candidateHost;

    candidateHost.start(options.userId || "local", undefined, undefined, undefined);
  });
}

export async function stopPreview(userId: string, projectId: string): Promise<void> {
  const entry = sessions.get(previewSessionKey(userId, projectId));
  if (!entry) return;
  entry.generation++;
  const host = entry.host;
  entry.host = null;
  entry.state.status = "stopped";
  // A screen left behind would look alive but ignore every click.
  entry.state.schema = null;
  entry.state.error = null;
  entry.state.exception = null;
  emit(entry);
  if (host) {
    await host.shutdown();
  }
  const store = useShellStore.getState();
  if (store.windows[entry.state.windowId]) {
    store.closeWindowOnly(entry.state.windowId);
  }
}

export async function resetPreview(options: {
  userId: string;
  projectId: string;
  manifest: ToolManifest;
  source: string;
  modules?: Record<string, string>;
}): Promise<PreviewStartResult> {
  const entry = getOrCreateEntry(options.userId, options.projectId);
  clearPreviewSnapshot(options.userId, options.projectId, entry.state.sessionId);
  const host = entry.host;
  entry.host = null;
  if (host) await host.shutdown();
  entry.state.schema = null;
  entry.state.logs = [];
  entry.state.error = null;
  entry.state.exception = null;
  return startOrReloadPreview({
    ...options,
    preserveState: false,
  });
}

export function popOutPreview(userId: string, projectId: string): void {
  const entry = sessions.get(previewSessionKey(userId, projectId));
  if (!entry || !entry.state.manifest) return;
  entry.state.docked = false;
  syncDetachedWindow(entry);
  emit(entry);
}

export function dockPreview(userId: string, projectId: string): void {
  const entry = sessions.get(previewSessionKey(userId, projectId));
  if (!entry) return;
  entry.state.docked = true;
  const store = useShellStore.getState();
  if (store.windows[entry.state.windowId]) {
    store.setWindowEmbedded(entry.state.windowId, true);
  }
  emit(entry);
}
