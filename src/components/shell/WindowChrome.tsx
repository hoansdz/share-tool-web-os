"use client";

import { memo } from "react";
import { cn } from "@/lib/cn";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import { useShellStore } from "@/store/shell-store";
import { AppViewport } from "./AppViewport";
import { TitleBar } from "./TitleBar";

export const WindowChrome = memo(function WindowChrome({
  instanceId,
  manifest,
  mobile = false,
}: {
  instanceId: string;
  manifest: ToolManifest;
  mobile?: boolean;
}) {
  const active = useShellStore((state) => state.activeId === instanceId);

  return (
    <div
      className={cn(
        "os-window-surface flex h-full min-h-0 flex-col overflow-hidden rounded-[11px] border",
        active
          ? "border-[var(--os-accent)]/45 shadow-[0_14px_34px_-18px_rgba(15,23,42,0.34)]"
          : "shadow-[0_8px_24px_-16px_rgba(15,23,42,0.22)]",
      )}
    >
      <TitleBar instanceId={instanceId} manifest={manifest} mobile={mobile} active={active} />
      <AppViewport instanceId={instanceId} />
    </div>
  );
});
