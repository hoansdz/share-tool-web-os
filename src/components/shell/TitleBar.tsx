"use client";

import { memo, type MouseEvent as ReactMouseEvent } from "react";
import { Columns2, Copy, Minus, PanelLeft, PanelRight, Plus, Square, X } from "lucide-react";
import { getDescriptor } from "@/apps/registry";
import { cn } from "@/lib/cn";
import { basename } from "@/lib/path";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import { openApp, requestCloseApp } from "@/runtime/shell/app-host-manager";
import { supportsMultipleInstances } from "@/runtime/shell/file-associations";
import { useShellStore } from "@/store/shell-store";
import { AppIcon } from "./AppIcon";
import { useContextMenu, type ContextMenuItem } from "./ContextMenu";

export const TitleBar = memo(function TitleBar({
  instanceId,
  manifest,
  mobile = false,
  active = true,
}: {
  instanceId: string;
  manifest: ToolManifest;
  mobile?: boolean;
  active?: boolean;
}) {
  const { openContextMenu } = useContextMenu();
  const maximized = useShellStore((state) => Boolean(state.windows[instanceId]?.maximized));
  const customTitle = useShellStore((state) => state.windows[instanceId]?.title);
  const dirty = useShellStore((state) => Boolean(state.windows[instanceId]?.dirty));
  const launchPath = useShellStore((state) => state.windows[instanceId]?.launchPath);
  const descriptor = getDescriptor(manifest.id);
  const icon = descriptor?.icon ?? (manifest.icon === "plug" ? "plug" : "notebook");
  const accent = descriptor?.accent ?? (manifest.icon === "plug" ? "cyan" : "amber");
  const allowsMulti = supportsMultipleInstances(manifest);
  const displayTitle = customTitle ?? (launchPath ? `${manifest.name} — ${basename(launchPath)}` : manifest.name);

  const openWindowMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const items: ContextMenuItem[] = [];
    if (!mobile) {
      items.push(
        {
          id: "minimize",
          label: "Thu nhỏ",
          icon: Minus,
          onSelect: () => useShellStore.getState().minimizeWindow(instanceId),
        },
        {
          id: "maximize",
          label: maximized ? "Khôi phục kích thước" : "Phóng to",
          icon: Square,
          onSelect: () => useShellStore.getState().toggleMaximize(instanceId),
        },
        {
          id: "snap-left",
          label: "Ghim nửa trái",
          icon: PanelLeft,
          onSelect: () => useShellStore.getState().snapWindow(instanceId, "left"),
        },
        {
          id: "snap-right",
          label: "Ghim nửa phải",
          icon: PanelRight,
          onSelect: () => useShellStore.getState().snapWindow(instanceId, "right"),
        },
        {
          id: "snap-center",
          label: "Căn giữa cửa sổ",
          icon: Columns2,
          onSelect: () => useShellStore.getState().snapWindow(instanceId, "center"),
        },
      );
    }
    if (allowsMulti) {
      items.push({
        id: "new-window",
        label: "Mở cửa sổ mới",
        icon: Plus,
        separatorBefore: items.length > 0,
        onSelect: () => void openApp(manifest.id, { newWindow: true }),
      });
    }
    items.push({
      id: "close",
      label: "Đóng cửa sổ",
      icon: X,
      danger: true,
      separatorBefore: items.length > 0,
      onSelect: () => requestCloseApp(instanceId),
    });
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      owner: event.currentTarget,
      ariaLabel: `Tùy chọn cửa sổ ${manifest.name}`,
      items,
    });
  };

  return (
    <div
      className={cn(
        "os-titlebar-surface relative flex h-9 shrink-0 select-none items-center border-b pl-3",
        !mobile && "os-drag-handle",
      )}
      onDoubleClick={() => {
        if (!mobile) useShellStore.getState().toggleMaximize(instanceId);
      }}
      onContextMenu={openWindowMenu}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 pr-2">
        <AppIcon icon={icon} accent={accent} className="size-4 shrink-0 rounded-[4px]" />
        <span
          className={cn(
            "truncate text-[12px] font-semibold tracking-tight",
            active ? "text-[var(--os-fg)]" : "text-[var(--os-muted)]",
          )}
        >
          {displayTitle}
        </span>
        {dirty ? (
          <span
            aria-label="Có thay đổi chưa lưu"
            title="Có thay đổi chưa lưu"
            className="size-1.5 shrink-0 rounded-full bg-amber-500"
          />
        ) : null}
      </div>

      <div className="flex h-full shrink-0 items-stretch">
        {!mobile ? (
          <>
            <button
              type="button"
              aria-label="Thu nhỏ"
              title="Thu nhỏ"
              className="os-win-btn"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => useShellStore.getState().minimizeWindow(instanceId)}
            >
              <Minus className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              aria-label={maximized ? "Khôi phục kích thước" : "Phóng to"}
              title={maximized ? "Khôi phục kích thước" : "Phóng to"}
              className="os-win-btn"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => useShellStore.getState().toggleMaximize(instanceId)}
            >
              {maximized ? <Copy className="size-3" aria-hidden /> : <Square className="size-3" aria-hidden />}
            </button>
          </>
        ) : null}
        <button
          type="button"
          aria-label="Đóng"
          title="Đóng"
          className="os-win-btn os-win-btn-close"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => requestCloseApp(instanceId)}
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
    </div>
  );
});
