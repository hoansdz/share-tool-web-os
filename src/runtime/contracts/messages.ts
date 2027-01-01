import type { RunResult } from "./engine";
import type { FsChange } from "./fs";
import type { EngineId, ToolManifest } from "./manifest";
import type { IntentRequest } from "./intent";
import type { NotifyLevel, TaskActionType, HostDialogRequest } from "./host-api";
import type { PreviewBackendConfig, RuntimeMode } from "./runtime-mode";
import type { ToolEvent } from "./ui";
import type { UIPatch } from "./ui-patch";

/** Longest one run may spend waiting for the network in total, on top of `limits.timeoutMs`. */
export const NETWORK_WAIT_MAX_MS = 60_000;

export interface TerminalLaunch { command: string; args: string[] }
export type TerminalOutput =
  | { op: "print" | "println" | "prompt" | "password" | "color"; text: string }
  | { op: "clear" }
  | { op: "progress" | "exit"; value: number };

export type ShellToWorker =
  | {
      kind: "boot";
      instanceId: string;
      userId: string;
      manifest: ToolManifest;
      source: string;
      modules?: Record<string, string>;
      launchPath?: string;
      terminal?: TerminalLaunch;
      backgroundService?: { id: string; mode: "once" | "interval" };
      permissions?: Record<string, boolean>;
      runtimeMode?: RuntimeMode;
      previewConfig?: PreviewBackendConfig;
      intentRequest?: IntentRequest;
      clipboardText?: string;
    }
  | { kind: "intent.result"; token: string; requestId: string; ok: boolean; text: string; error: string; code: string }
  | { kind: "event"; event: ToolEvent }
  | { kind: "launch"; filePath: string }
  | { kind: "run" }
  | { kind: "fs.reload"; paths?: string[] }
  | { kind: "schedule.sync"; tasksJson: string }
  | { kind: "clipboard.sync"; text: string }
  | { kind: "state.snapshot"; requestId: string }
  | { kind: "shutdown" };

export type WindowActionPayload =
  | { action: "create"; windowId: string; title?: string; kind?: "main" | "secondary" | "dialog" | "modal" | "tool" | "popup"; width?: number; height?: number; alwaysOnTop?: boolean }
  | { action: "show"; windowId: string }
  | { action: "hide"; windowId: string }
  | { action: "close"; windowId: string }
  | { action: "focus"; windowId: string }
  | { action: "minimize"; windowId: string }
  | { action: "maximize"; windowId: string }
  | { action: "restore"; windowId: string }
  | { action: "setTitle"; windowId: string; title: string }
  | { action: "setSize"; windowId: string; width: number; height: number }
  | { action: "setAlwaysOnTop"; windowId: string; alwaysOnTop: boolean };

export type WorkerToShell =
  | { kind: "terminal"; output: TerminalOutput }
  | { kind: "ready"; engine: EngineId }
  | { kind: "ui.render"; schemaJson: string; windowId?: string }
  | { kind: "ui.patch"; patch: UIPatch; windowId?: string }
  | { kind: "notify"; level: NotifyLevel; message: string }
  | { kind: "log"; line: string }
  | { kind: "save.failed"; message: string }
  /** For the system log only: no address and no body, and `status` 0 means no connection. */
  | { kind: "request.failed"; service: string; method: string; status: number }
  /** The worker is blocked on a network answer; the shell does not count that as app code running. */
  | { kind: "host.wait"; waiting: boolean }
  /** `background`: work the shell did not ask for (timer, changed file); it must not settle the current run. */
  | { kind: "run.result"; result: RunResult; background?: true }
  | { kind: "fs.sync"; changes: FsChange[] }
  | {
      kind: "schedule.set";
      id: string;
      title: string;
      triggerAtMs: number;
      repeatMinutes: number;
      message: string;
      actionType?: TaskActionType;
      targetUrl?: string;
      payloadJson?: string;
    }
  | { kind: "schedule.cancel"; id: string }
  | { kind: "schedule.run_now"; id: string }
  | { kind: "ui.toast"; level: NotifyLevel; message: string; durationMs: number }
  | { kind: "app.open"; appId: string; filePath?: string }
  | { kind: "app.open_with"; filePath: string; appId?: string }
  | { kind: "window.meta"; title?: string; dirty?: boolean; windowId?: string }
  | { kind: "window.action"; payload: WindowActionPayload }
  | { kind: "keyboard.shortcuts"; shortcuts: Array<{ id: string; shortcut: string }> }
  | { kind: "clipboard.set"; text: string }
  | { kind: "state.snapshot.result"; requestId: string; state: Record<string, string>; data?: Record<string, string> }
  | { kind: "dialog.open"; request: HostDialogRequest }
  | { kind: "intent.start"; token: string; requestId: string; action: string; data: string; appId?: string }
  | { kind: "intent.cancel"; token: string; requestId: string }
  | { kind: "intent.finish"; text: string }
  | { kind: "intent.abort" }
  | { kind: "intent.ack"; token: string; ok: boolean }
  /** App code has finished; only its files are still being written. */
  | { kind: "shutdown.saving" }
  | { kind: "shutdown.ack" };

export const WORKER_KINDS: ReadonlyArray<WorkerToShell["kind"]> = [
  "terminal",
  "ready",
  "ui.render",
  "ui.patch",
  "notify",
  "log",
  "save.failed",
  "request.failed",
  "host.wait",
  "run.result",
  "fs.sync",
  "schedule.set",
  "schedule.cancel",
  "schedule.run_now",
  "ui.toast",
  "app.open",
  "app.open_with",
  "window.meta",
  "window.action",
  "keyboard.shortcuts",
  "clipboard.set",
  "state.snapshot.result",
  "dialog.open",
  "intent.start",
  "intent.cancel",
  "intent.finish",
  "intent.abort",
  "intent.ack",
  "shutdown.saving",
  "shutdown.ack",
];

export function isWorkerToShell(value: unknown): value is WorkerToShell {
  if (!value || typeof value !== "object") return false;
  const kind = (value as { kind?: unknown }).kind;
  return typeof kind === "string" && (WORKER_KINDS as readonly string[]).includes(kind);
}
