"use client";

import { memo, useMemo, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { ExternalLink, Pin, PinOff, Plus, Trash2, X } from "lucide-react";
import { resolveAppVisual } from "@/apps/app-visual";
import { isBuiltInDefaultApp, listBuiltInApps } from "@/apps/registry";
import { AppIcon } from "@/components/shell/AppIcon";
import { cn } from "@/lib/cn";
import { requestCloseAllAppWindows, requestCloseApp, openApp, requestUninstallApp } from "@/runtime/shell/app-host-manager";
import { supportsMultipleInstances } from "@/runtime/shell/file-associations";
import { useSettingsStore } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";
import { contextMenuPointFromElement, useContextMenu } from "./ContextMenu";

export type DesktopArrowDirection = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

export interface IconRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Picks the geometrically nearest icon strictly in `direction` from `currentRect`.
 * Weights perpendicular distance more heavily so navigation follows rows/columns naturally.
 */
export function findNearestIconInDirection(
  currentRect: IconRect,
  candidates: ReadonlyArray<{ id: string; rect: IconRect }>,
  direction: DesktopArrowDirection,
): string | null {
  const curCx = currentRect.left + currentRect.width / 2;
  const curCy = currentRect.top + currentRect.height / 2;

  let bestId: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const cx = candidate.rect.left + candidate.rect.width / 2;
    const cy = candidate.rect.top + candidate.rect.height / 2;
    const dx = cx - curCx;
    const dy = cy - curCy;

    let primary = 0;
    let cross = 0;
    if (direction === "ArrowRight") {
      if (dx <= 1) continue;
      primary = dx;
      cross = Math.abs(dy);
    } else if (direction === "ArrowLeft") {
      if (dx >= -1) continue;
      primary = -dx;
      cross = Math.abs(dy);
    } else if (direction === "ArrowDown") {
      if (dy <= 1) continue;
      primary = dy;
      cross = Math.abs(dx);
    } else {
      if (dy >= -1) continue;
      primary = -dy;
      cross = Math.abs(dx);
    }

    const score = primary * primary + (cross * 2) * (cross * 2);
    if (score < bestScore) {
      bestScore = score;
      bestId = candidate.id;
    }
  }

  return bestId;
}

/** Desktop shortcuts: single click selects, double click / Enter / Space opens. */
export const DesktopIcons = memo(function DesktopIcons({
  selectedAppId,
  onSelect,
}: {
  selectedAppId: string | null;
  onSelect(appId: string | null): void;
}) {
  const { openContextMenu } = useContextMenu();
  const pinnedApps = useSettingsStore(useShallow((state) => state.pinnedApps));
  const apps = useShellStore(useShallow((state) => state.apps));
  const runningMeta = useShellStore(
    useShallow((state) =>
      state.order.map((id) => {
        const win = state.windows[id];
        return win ? `${id}:${win.appId}:${win.minimized ? "1" : "0"}` : "";
      }),
    ),
  );

  const state = useMemo(() => {
    const windowsByApp = new Map<string, Array<{ instanceId: string; minimized: boolean }>>();
    for (const entry of runningMeta) {
      if (!entry) continue;
      const [instanceId, appId, minFlag] = entry.split(":");
      const list = windowsByApp.get(appId) ?? [];
      list.push({ instanceId, minimized: minFlag === "1" });
      windowsByApp.set(appId, list);
    }
    return {
      windowsFor: (appId: string) => windowsByApp.get(appId) ?? [],
    };
  }, [runningMeta]);

  const showMenu = (
    appId: string,
    label: string,
    point: { x: number; y: number },
    owner: HTMLElement,
  ) => {
    const pinned = pinnedApps.includes(appId);
    const list = state.windowsFor(appId);
    const latest = list[list.length - 1];
    const allowsMulti = supportsMultipleInstances(apps[appId]);
    const items = [
      {
        id: "open",
        label: latest?.minimized ? "Khôi phục cửa sổ" : latest ? "Chuyển tới cửa sổ" : "Mở ứng dụng",
        icon: ExternalLink,
        onSelect: () => void openApp(appId),
      },
      ...(list.length > 0 && allowsMulti
        ? [
            {
              id: "new-window",
              label: "Mở cửa sổ mới",
              icon: Plus,
              onSelect: () => void openApp(appId, { newWindow: true }),
            },
          ]
        : []),
      {
        id: "pin",
        label: pinned ? "Bỏ ghim khỏi Dock" : "Ghim vào Dock",
        icon: pinned ? PinOff : Pin,
        separatorBefore: true,
        onSelect: () => useSettingsStore.getState().togglePinnedApp(appId),
      },
      ...(list.length === 1
        ? [
            {
              id: "close",
              label: "Đóng cửa sổ",
              icon: X,
              danger: true,
              separatorBefore: true,
              onSelect: () => requestCloseApp(list[0].instanceId),
            },
          ]
        : list.length > 1
          ? [
              {
                id: "close-all",
                label: `Đóng tất cả (${list.length} cửa sổ)`,
                icon: X,
                danger: true,
                separatorBefore: true,
                onSelect: () => requestCloseAllAppWindows(appId),
              },
            ]
          : []),
      ...(!isBuiltInDefaultApp(appId)
        ? [
            {
              id: "uninstall",
              label: "Xóa ứng dụng",
              icon: Trash2,
              danger: true,
              separatorBefore: list.length === 0,
              onSelect: () => void requestUninstallApp(appId),
            },
          ]
        : []),
    ];
    openContextMenu({
      ...point,
      owner,
      ariaLabel: `Tùy chọn ${label}`,
      items,
    });
  };

  const focusIconById = (container: HTMLElement | null, targetId: string) => {
    onSelect(targetId);
    const el = container?.querySelector<HTMLButtonElement>(`[data-desktop-icon="${targetId}"]`);
    el?.focus();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, appId: string, label: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      void openApp(appId, { newWindow: true });
      return;
    }
    if (
      event.key === "ArrowUp" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight"
    ) {
      event.preventDefault();
      const container = event.currentTarget.closest<HTMLElement>(".os-desktop-icons");
      const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>("[data-desktop-icon]") ?? []);
      const currentRect = event.currentTarget.getBoundingClientRect();
      const candidates = buttons
        .map((btn) => ({ id: btn.dataset.desktopIcon ?? "", rect: btn.getBoundingClientRect() }))
        .filter((item) => item.id && item.id !== appId);
      const nextId = findNearestIconInDirection(currentRect, candidates, event.key);
      if (nextId) focusIconById(container, nextId);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const container = event.currentTarget.closest<HTMLElement>(".os-desktop-icons");
      const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>("[data-desktop-icon]") ?? []);
      const target = event.key === "Home" ? buttons[0] : buttons[buttons.length - 1];
      const nextId = target?.dataset.desktopIcon;
      if (nextId) focusIconById(container, nextId);
      return;
    }
    if (event.key === "Delete") {
      if (!isBuiltInDefaultApp(appId)) {
        event.preventDefault();
        void requestUninstallApp(appId);
      }
      return;
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      onSelect(appId);
      showMenu(appId, label, contextMenuPointFromElement(event.currentTarget), event.currentTarget);
    }
  };

  const desktopItems = useMemo(() => {
    const builtIns = listBuiltInApps().map((d) => ({
      id: d.id,
      icon: d.icon,
      accent: d.accent,
      label: apps[d.id]?.name ?? d.label,
    }));
    const seen = new Set(builtIns.map((d) => d.id));
    const customs = Object.values(apps)
      .filter((manifest) => !seen.has(manifest.id) && manifest.engine !== "native")
      .map((manifest) => ({
        id: manifest.id,
        ...resolveAppVisual(manifest.id, manifest),
        label: manifest.name,
      }));
    return [...builtIns, ...customs];
  }, [apps]);

  const activeTabId = desktopItems.some((item) => item.id === selectedAppId)
    ? selectedAppId
    : desktopItems[0]?.id ?? null;

  return (
    <div className="os-desktop-icons" role="group" aria-label="Biểu tượng ứng dụng trên desktop">
      {desktopItems.map((descriptor) => {
        const label = descriptor.label;
        const selected = selectedAppId === descriptor.id;
        return (
          <button
            key={descriptor.id}
            type="button"
            tabIndex={activeTabId === descriptor.id ? 0 : -1}
            data-desktop-icon={descriptor.id}
            aria-label={label}
            aria-pressed={selected}
            title={`${label} - Nhấp đúp để mở · chuột phải để xem tùy chọn`}
            className={cn("os-desktop-icon", selected && "os-desktop-icon-selected")}
            onClick={() => onSelect(descriptor.id)}
            onDoubleClick={() => void openApp(descriptor.id, { newWindow: true })}
            onKeyDown={(event) => onKeyDown(event, descriptor.id, label)}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onSelect(descriptor.id);
              showMenu(descriptor.id, label, { x: event.clientX, y: event.clientY }, event.currentTarget);
            }}
          >
            <span className="relative">
              <AppIcon icon={descriptor.icon} accent={descriptor.accent} className="os-desktop-icon-tile" />
            </span>
            <span className="os-desktop-icon-label">{label}</span>
          </button>
        );
      })}
    </div>
  );
});
