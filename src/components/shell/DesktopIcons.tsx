"use client";

import { memo, useMemo, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { ExternalLink, Pin, PinOff, Plus, Trash2, X } from "lucide-react";
import { isBuiltInDefaultApp, listBuiltInApps, type AppIcon as AppIconName } from "@/apps/registry";
import { AppIcon } from "@/components/shell/AppIcon";
import { cn } from "@/lib/cn";
import { requestCloseAllAppWindows, requestCloseApp, openApp, requestUninstallApp } from "@/runtime/shell/app-host-manager";
import { supportsMultipleInstances } from "@/runtime/shell/file-associations";
import { useSettingsStore } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";
import { contextMenuPointFromElement, useContextMenu } from "./ContextMenu";

/** Desktop shortcuts: single click selects, double click / Enter opens. */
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

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, appId: string, label: string) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void openApp(appId, { newWindow: true });
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      onSelect(appId);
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
        icon: (manifest.icon === "editor" || manifest.icon === "plug" || manifest.icon === "monitor"
          ? manifest.icon
          : "notebook") as AppIconName,
        accent: manifest.id === "notepad-pro" ? "violet" : manifest.engine === "quickjs" ? "cyan" : "amber",
        label: manifest.name,
      }));
    return [...builtIns, ...customs];
  }, [apps]);

  return (
    <div className="os-desktop-icons" role="group" aria-label="Biểu tượng ứng dụng trên desktop">
      {desktopItems.map((descriptor) => {
        const label = descriptor.label;
        const selected = selectedAppId === descriptor.id;
        return (
          <button
            key={descriptor.id}
            type="button"
            data-desktop-icon={descriptor.id}
            aria-label={label}
            aria-pressed={selected}
            title="Nhấp đúp để mở · chuột phải để xem tùy chọn"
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
