import type { RunResult } from "./engine";
import type { FsChange } from "./fs";
import type { EngineId, ToolManifest } from "./manifest";
import type { NotifyLevel, TaskActionType, HostDialogRequest } from "./host-api";
import type { ToolEvent } from "./ui";
import type { UIPatch } from "./ui-patch";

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
      permissions?: Record<string, boolean>;
    }
  | { kind: "event"; event: ToolEvent }
  | { kind: "launch"; filePath: string }
  | { kind: "run" }
  | { kind: "fs.reload"; paths?: string[] }
  | { kind: "schedule.sync"; tasksJson: string }
  | { kind: "shutdown" };

export type WorkerToShell =
  | { kind: "terminal"; output: TerminalOutput }
  | { kind: "ready"; engine: EngineId }
  | { kind: "ui.render"; schemaJson: string }
  | { kind: "ui.patch"; patch: UIPatch }
  | { kind: "notify"; level: NotifyLevel; message: string }
  | { kind: "log"; line: string }
  | { kind: "run.result"; result: RunResult }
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
  | { kind: "window.meta"; title?: string; dirty?: boolean }
  | { kind: "dialog.open"; request: HostDialogRequest }
  | { kind: "shutdown.ack" };

export const WORKER_KINDS: ReadonlyArray<WorkerToShell["kind"]> = [
  "terminal",
  "ready",
  "ui.render",
  "ui.patch",
  "notify",
  "log",
  "run.result",
  "fs.sync",
  "schedule.set",
  "schedule.cancel",
  "schedule.run_now",
  "ui.toast",
  "app.open",
  "app.open_with",
  "window.meta",
  "dialog.open",
  "shutdown.ack",
];

export function isWorkerToShell(value: unknown): value is WorkerToShell {
  if (!value || typeof value !== "object") return false;
  const kind = (value as { kind?: unknown }).kind;
  return typeof kind === "string" && (WORKER_KINDS as readonly string[]).includes(kind);
}
