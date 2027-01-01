"use client";

import { memo, useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { Eye, EyeOff, ExternalLink, LayoutGrid, Minus, Pin, PinOff, Plus, Settings2, Trash2, X } from "lucide-react";
import { resolveAppVisual } from "@/apps/app-visual";
import { getDescriptor, isBuiltInDefaultApp } from "@/apps/registry";
import { MenuBar } from "./MenuBar";
import { AppIcon } from "@/components/shell/AppIcon";
import { cn } from "@/lib/cn";
import { basename } from "@/lib/path";
import { requestCloseAllAppWindows, minimizeAllWindows, openApp, requestCloseApp, requestUninstallApp } from "@/runtime/shell/app-host-manager";
import { supportsMultipleInstances } from "@/runtime/shell/file-associations";
import { useSettingsStore } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";
import { useContextMenu, type ContextMenuItem } from "./ContextMenu";

interface TaskWindowInfo {
  instanceId: string;
  appId: string;
  minimized: boolean;
  labelSuffix?: string;
}

/** Window titles often start with the app name ("Editor — a.txt"); do not repeat it. */
function windowLabel(appLabel: string, suffix: string | undefined, index: number): string {
  if (!suffix || suffix === appLabel) return `${appLabel} · Cửa sổ ${index + 1}`;
  return suffix.startsWith(`${appLabel} — `) ? suffix : `${appLabel} — ${suffix}`;
}

export const Taskbar = memo(function Taskbar() {
  const { openContextMenu } = useContextMenu();
  const windowMeta = useShellStore(
    useShallow((state) =>
      state.order.map((id) => {
        const win = state.windows[id];
        if (!win) return "";
        const suffix = win.title ?? (win.launchPath ? basename(win.launchPath) : "");
        return `${id}\t${win.appId}\t${win.minimized ? "1" : "0"}\t${suffix}`;
      }),
    ),
  );
  const apps = useShellStore(useShallow((state) => state.apps));
  const activeId = useShellStore((state) => state.activeId);
  const launcherOpen = useShellStore((state) => state.launcherOpen);
  const pinnedApps = useSettingsStore(useShallow((state) => state.pinnedApps));
  const autoHideTaskbar = useSettingsStore((state) => state.autoHideTaskbar);
  const [hovered, setHovered] = useState(false);

  const parsedWindows = useMemo(() => {
    return windowMeta
      .map((entry) => {
        if (!entry) return null;
        const [instanceId, appId, minFlag, suffix] = entry.split("\t");
        return {
          instanceId,
          appId,
          minimized: minFlag === "1",
          ...(suffix ? { labelSuffix: suffix } : {}),
        };
      })
      .filter((item): item is TaskWindowInfo => Boolean(item));
  }, [windowMeta]);

  const windowsByApp = useMemo(() => {
    const grouped = new Map<string, TaskWindowInfo[]>();
    for (const win of parsedWindows) {
      const list = grouped.get(win.appId) ?? [];
      list.push(win);
      grouped.set(win.appId, list);
    }
    return grouped;
  }, [parsedWindows]);

  const dockAppIds = useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    const add = (appId: string) => {
      if (seen.has(appId) || (!getDescriptor(appId) && !apps[appId])) return;
      seen.add(appId);
      ids.push(appId);
    };
    pinnedApps.forEach(add);
    parsedWindows.forEach((win) => add(win.appId));
    return ids;
  }, [apps, parsedWindows, pinnedApps]);

  const activateWindow = (instanceId: string) => {
    const win = parsedWindows.find((item) => item.instanceId === instanceId);
    if (!win) return;
    if (!win.minimized && activeId === win.instanceId) {
      useShellStore.getState().minimizeWindow(win.instanceId);
      return;
    }
    useShellStore.getState().focusWindow(win.instanceId);
  };

  const openWindowSwitcher = (anchor: HTMLElement, appId: string) => {
    const appWindows = windowsByApp.get(appId) ?? [];
    const descriptor = getDescriptor(appId);
    const manifest = apps[appId];
    const baseLabel = manifest?.name ?? descriptor?.label ?? appId;
    const allowsMulti = supportsMultipleInstances(manifest ?? (descriptor ? { multiInstance: descriptor.multiInstance } : undefined));
    const rect = anchor.getBoundingClientRect();
    const items: ContextMenuItem[] = appWindows.map((win, index) => ({
      id: `switch-${win.instanceId}`,
      label: windowLabel(baseLabel, win.labelSuffix, index),
      hint: win.instanceId === activeId && !win.minimized ? "Đang mở" : win.minimized ? "Thu nhỏ" : undefined,
      icon: ExternalLink,
      onSelect: () => useShellStore.getState().focusWindow(win.instanceId),
    }));
    if (allowsMulti) {
      items.push({
        id: "new-window",
        label: "Mở cửa sổ mới",
        icon: Plus,
        separatorBefore: true,
        onSelect: () => void openApp(appId, { newWindow: true }),
      });
    }
    items.push({
      id: "close-all",
      label: `Đóng tất cả (${appWindows.length} cửa sổ)`,
      icon: X,
      danger: true,
      separatorBefore: true,
      onSelect: () => requestCloseAllAppWindows(appId),
    });
    openContextMenu({
      x: Math.round(rect.left),
      y: Math.max(8, Math.round(rect.top - Math.min(280, items.length * 34 + 16))),
      owner: anchor,
      ariaLabel: `Chọn cửa sổ ${baseLabel}`,
      items,
    });
  };

  const activateApp = (appId: string, anchor: HTMLElement) => {
    const appWindows = windowsByApp.get(appId) ?? [];
    if (appWindows.length === 0) {
      void openApp(appId);
      return;
    }
    if (appWindows.length === 1) {
      activateWindow(appWindows[0].instanceId);
      return;
    }
    openWindowSwitcher(anchor, appId);
  };

  const openTaskbarMenu = (event: ReactMouseEvent<HTMLElement>) => {
    const target = event.target as Element | null;
    if (target?.closest("button")) return;
    event.preventDefault();
    event.stopPropagation();
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      ariaLabel: "Tùy chọn thanh tác vụ",
      items: [
        {
          id: "auto-hide",
          label: autoHideTaskbar ? "Luôn hiện thanh tác vụ" : "Tự ẩn thanh tác vụ",
          icon: autoHideTaskbar ? Eye : EyeOff,
          onSelect: () => useSettingsStore.getState().setAutoHideTaskbar(!autoHideTaskbar),
        },
        {
          id: "minimize-all",
          label: "Thu nhỏ tất cả cửa sổ",
          icon: Minus,
          onSelect: () => minimizeAllWindows(),
        },
        {
          id: "settings",
          label: "Cài đặt hiển thị",
          icon: Settings2,
          separatorBefore: true,
          onSelect: () => void openApp("settings"),
        },
      ],
    });
  };

  const openLauncherMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      owner: event.currentTarget,
      ariaLabel: "Tùy chọn trình khởi chạy",
      items: [
        {
          id: "open-launcher",
          label: "Mở trình khởi chạy",
          icon: LayoutGrid,
          onSelect: () => useShellStore.getState().setLauncherOpen(true),
        },
        {
          id: "auto-hide",
          label: autoHideTaskbar ? "Luôn hiện thanh tác vụ" : "Tự ẩn thanh tác vụ",
          icon: autoHideTaskbar ? Eye : EyeOff,
          onSelect: () => useSettingsStore.getState().setAutoHideTaskbar(!autoHideTaskbar),
        },
        {
          id: "settings",
          label: "Cài đặt hiển thị",
          icon: Settings2,
          separatorBefore: true,
          onSelect: () => void openApp("settings"),
        },
      ],
    });
  };

  const openAppMenu = (event: ReactMouseEvent<HTMLElement>, appId: string, focusInstanceId?: string) => {
    event.preventDefault();
    event.stopPropagation();
    const appWindows = windowsByApp.get(appId) ?? [];
    const latest = (focusInstanceId ? appWindows.find((item) => item.instanceId === focusInstanceId) : undefined) ?? appWindows[appWindows.length - 1];
    const pinned = pinnedApps.includes(appId);
    const descriptor = getDescriptor(appId);
    const manifest = apps[appId];
    const label = manifest?.name ?? descriptor?.label ?? appId;
    const allowsMulti = supportsMultipleInstances(manifest ?? (descriptor ? { multiInstance: descriptor.multiInstance } : undefined));

    const items: ContextMenuItem[] = [];

    if (appWindows.length > 1) {
      appWindows.forEach((win, index) => {
        items.push({
          id: `win-${win.instanceId}`,
          label: windowLabel(label, win.labelSuffix, index),
          hint: win.instanceId === activeId && !win.minimized ? "Đang mở" : win.minimized ? "Thu nhỏ" : undefined,
          icon: ExternalLink,
          onSelect: () => useShellStore.getState().focusWindow(win.instanceId),
        });
      });
    } else {
      items.push({
        id: "open",
        label: latest?.minimized ? "Khôi phục cửa sổ" : latest ? "Chuyển tới cửa sổ" : "Mở ứng dụng",
        icon: ExternalLink,
        onSelect: () => void openApp(appId),
      });
    }

    if (allowsMulti && appWindows.length > 0) {
      items.push({
        id: "new-window",
        label: "Mở cửa sổ mới",
        icon: Plus,
        onSelect: () => void openApp(appId, { newWindow: true }),
      });
    }

    if (latest) {
      items.push({
        id: "minimize",
        label: latest.minimized ? "Khôi phục cửa sổ" : "Thu nhỏ",
        icon: Minus,
        onSelect: () => {
          const shell = useShellStore.getState();
          if (latest.minimized) shell.restoreWindow(latest.instanceId);
          else shell.minimizeWindow(latest.instanceId);
        },
      });
    }

    items.push({
      id: "pin",
      label: pinned ? "Bỏ ghim khỏi thanh tác vụ" : "Ghim vào thanh tác vụ",
      icon: pinned ? PinOff : Pin,
      separatorBefore: true,
      onSelect: () => useSettingsStore.getState().togglePinnedApp(appId),
    });

    if (appWindows.length === 1) {
      items.push({
        id: "close",
        label: "Đóng cửa sổ",
        icon: X,
        danger: true,
        separatorBefore: true,
        onSelect: () => requestCloseApp(appWindows[0].instanceId),
      });
    } else if (appWindows.length > 1) {
      items.push({
        id: "close-all",
        label: `Đóng tất cả (${appWindows.length} cửa sổ)`,
        icon: X,
        danger: true,
        separatorBefore: true,
        onSelect: () => requestCloseAllAppWindows(appId),
      });
    }

    if (!isBuiltInDefaultApp(appId)) {
      items.push({
        id: "uninstall",
        label: "Xóa ứng dụng",
        icon: Trash2,
        danger: true,
        separatorBefore: appWindows.length === 0,
        onSelect: () => void requestUninstallApp(appId),
      });
    }

    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      owner: event.currentTarget,
      ariaLabel: `Tùy chọn ${label}`,
      items,
    });
  };

  const hidden = autoHideTaskbar && !hovered && !launcherOpen;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 z-[8000] h-11"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {autoHideTaskbar ? (
        <div
          className="pointer-events-auto absolute inset-x-0 bottom-0 h-2.5"
          aria-hidden
          onMouseEnter={() => setHovered(true)}
        />
      ) : null}

      <div
        role="toolbar"
        aria-label="Thanh tác vụ"
        onContextMenu={openTaskbarMenu}
        className={cn(
          "os-taskbar-surface relative pointer-events-auto flex h-11 w-full items-center justify-center gap-1 border-t px-3 transition-transform duration-150",
          hidden && "translate-y-full focus-within:translate-y-0",
        )}
      >
        <button
          type="button"
          aria-label="Trình khởi chạy"
          aria-expanded={launcherOpen}
          title="Trình khởi chạy (Ctrl+K)"
          className={cn("os-win-task-item", launcherOpen && "os-win-task-item-active")}
          onClick={() => useShellStore.getState().setLauncherOpen(!launcherOpen)}
          onContextMenu={openLauncherMenu}
        >
          <span className="grid size-7 place-items-center rounded-[7px] bg-[var(--os-accent)] text-white">
            <LayoutGrid className="size-4" aria-hidden />
          </span>
        </button>

        <div className="os-scroll flex min-w-0 flex-1 items-center justify-center-safe gap-1 overflow-x-auto [&>*]:shrink-0">
        {dockAppIds.length > 0 ? <span className="mx-1 h-5 w-px bg-[var(--os-line)]" aria-hidden /> : null}

        {dockAppIds.map((appId) => {
          const descriptor = getDescriptor(appId);
          const manifest = apps[appId];
          const appWindows = windowsByApp.get(appId) ?? [];
          const count = appWindows.length;
          const running = appWindows.find((win) => !win.minimized) ?? appWindows[0];
          const isActive = appWindows.some((win) => !win.minimized && activeId === win.instanceId);
          const allMinimized = count > 0 && appWindows.every((win) => win.minimized);
          const label = manifest?.name ?? descriptor?.label ?? appId;
          const allowsMulti = supportsMultipleInstances(
            manifest ?? (descriptor ? { multiInstance: descriptor.multiInstance } : undefined),
          );
          const statusTitle =
            count > 1
              ? `${label} · ${count} cửa sổ đang chạy`
              : running
                ? running.minimized
                  ? `${label} · Đã thu nhỏ`
                  : `${label} · Đang chạy`
                : label;
          return (
            <div
              key={appId}
              className={cn(
                "os-win-task-item group relative",
                isActive && "os-win-task-item-active",
                count > 0 && !isActive && "os-win-task-item-open",
                allMinimized && "opacity-50 grayscale-[35%]",
              )}
              onContextMenu={(event) => openAppMenu(event, appId)}
              onAuxClick={(event) => {
                if (event.button === 1 && allowsMulti) {
                  event.preventDefault();
                  void openApp(appId, { newWindow: true });
                }
              }}
            >
              <button
                type="button"
                aria-label={label}
                aria-current={isActive ? "page" : undefined}
                title={statusTitle}
                className="flex h-full items-center gap-1.5"
                onClick={(event) => activateApp(appId, event.currentTarget)}
              >
                <span className="relative">
                  <AppIcon
                    {...resolveAppVisual(appId, manifest)}
                    className="size-7 rounded-[7px]"
                  />
                  {count > 1 ? (
                    <span className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full bg-[var(--os-accent)] px-1 font-mono text-[9px] font-semibold leading-3.5 text-white">
                      {count}
                    </span>
                  ) : null}
                </span>
                <span className="hidden max-w-28 truncate text-[11px] font-medium md:inline">{label}</span>
              </button>
              {count > 0 && running ? (
                <>
                  <button
                    type="button"
                    aria-label={count > 1 ? `Đóng tất cả ${label}` : `Đóng ${label}`}
                    title={count > 1 ? `Đóng tất cả (${count})` : `Đóng ${label}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (count > 1) requestCloseAllAppWindows(appId);
                      else requestCloseApp(running.instanceId);
                    }}
                    className="grid size-4 shrink-0 place-items-center rounded text-[var(--os-muted)] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#e81123] hover:text-white"
                  >
                    <X className="size-2.5" aria-hidden />
                  </button>
                  <span
                    className={cn(
                      "pointer-events-none absolute bottom-0.5 left-1/2 -translate-x-1/2 rounded-full transition-all",
                      isActive
                        ? count > 1
                          ? "h-[2.5px] w-7 bg-[var(--os-accent)]"
                          : "h-[2.5px] w-5 bg-[var(--os-accent)]"
                        : count > 1
                          ? "h-[2px] w-4 bg-[var(--os-fg)]/55"
                          : "h-[2px] w-2.5 bg-[var(--os-fg)]/45",
                    )}
                    aria-hidden
                  />
                </>
              ) : null}
            </div>
          );
        })}
        </div>
        <MenuBar />
      </div>
    </div>
  );
});
