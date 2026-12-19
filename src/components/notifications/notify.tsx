"use client";

import { toast } from "sonner";
import type { NotifyLevel } from "@/runtime/contracts/host-api";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import { useNotificationStore } from "@/store/notification-store";
import { SourceToast } from "./SourceToast";

const DURATION: Record<NotifyLevel, number> = { info: 4200, warn: 6000, error: 8000 };
const MIN_DURATION_MS = 1_000;
const MAX_DURATION_MS = 20_000;

function toastDuration(level: NotifyLevel, durationMs?: number): number {
  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
    return Math.min(MAX_DURATION_MS, Math.max(MIN_DURATION_MS, Math.round(durationMs)));
  }
  return DURATION[level];
}

export function notifyFromApp(
  manifest: ToolManifest,
  level: NotifyLevel,
  message: string,
  durationMs?: number,
): void {
  useNotificationStore.getState().push({
    source: manifest.name,
    system: false,
    level,
    message,
  });
  toast.custom(() => <SourceToast system={false} appName={manifest.name} level={level} message={message} />, {
    duration: toastDuration(level, durationMs),
  });
}

export function notifySystem(level: NotifyLevel, message: string, durationMs?: number): void {
  useNotificationStore.getState().push({
    source: "Hệ thống",
    system: true,
    level,
    message,
  });
  toast.custom(() => <SourceToast system level={level} message={message} />, {
    duration: toastDuration(level, durationMs),
  });
}
