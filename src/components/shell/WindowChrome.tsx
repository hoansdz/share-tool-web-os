"use client";

import { memo } from "react";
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
      data-active={active}
      className="os-window-surface flex h-full min-h-0 flex-col overflow-hidden rounded-[12px] border"
    >
      <TitleBar instanceId={instanceId} manifest={manifest} mobile={mobile} active={active} />
      <AppViewport instanceId={instanceId} />
    </div>
  );
});
