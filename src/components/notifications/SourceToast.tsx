"use client";

import { AlertTriangle, Info, ShieldCheck, XCircle } from "lucide-react";
import { cn } from "@/lib/cn";
import type { NotifyLevel } from "@/runtime/contracts/host-api";

export interface SourceToastProps {
  system: boolean;
  appName?: string;
  level: NotifyLevel;
  message: string;
}

const LEVEL_STYLES: Record<NotifyLevel, string> = {
  info: "border-[var(--os-line)] bg-[var(--os-surface-strong)] text-[var(--os-fg)]",
  warn: "border-[#d97706]/35 bg-[#fffbeb] text-[#7c2d12]",
  error: "border-[#dc2626]/35 bg-[#fef2f2] text-[#7f1d1d]",
};

const ICON_STYLES: Record<NotifyLevel, string> = {
  info: "bg-[#0a6cf0]/12 text-[#0a6cf0]",
  warn: "bg-[#d97706]/15 text-[#b45309]",
  error: "bg-[#dc2626]/15 text-[#b91c1c]",
};

const LEVEL_ICONS: Record<NotifyLevel, typeof Info> = {
  info: Info,
  warn: AlertTriangle,
  error: XCircle,
};

/**
 * The OS owns the whole toast. The source line is derived from the manifest,
 * never from tool-provided text, so it cannot be spoofed.
 */
export function SourceToast({ system, appName, level, message }: SourceToastProps) {
  const Icon = LEVEL_ICONS[level];
  const label = system ? "[Hệ thống]" : `[Nguồn: ${appName ?? "Unknown"} • Sandbox]`;

  return (
    <div
      className={cn(
        "pointer-events-auto flex w-[min(92vw,360px)] items-start gap-3 rounded-xl border px-3.5 py-3 shadow-[0_12px_32px_-16px_rgba(15,23,42,0.35)]",
        LEVEL_STYLES[level],
      )}
      role="status"
      aria-live="polite"
    >
      <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-full", ICON_STYLES[level])}>
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[10px] font-medium text-[var(--os-muted)]">
          {!system && <ShieldCheck className="size-3 shrink-0 text-[#0a6cf0]" aria-hidden />}
          <span className="truncate">{label}</span>
        </div>
        <p className="mt-0.5 break-words text-[13px] leading-snug">{message}</p>
      </div>
    </div>
  );
}
