"use client";

import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Eye, EyeOff, FolderCode, LayoutGrid, Maximize2, Minimize2, Minus, Settings2, Sparkles, SquareTerminal } from "lucide-react";
import { Toaster } from "@/components/notifications/Toaster";
import { isMobileViewport } from "@/lib/mobile-support";
import { isValidAppId } from "@/lib/push";
import { useMediaQuery } from "@/lib/use-media-query";
import type { UserRole } from "@/lib/permissions";
import { bootstrapShell, minimizeAllWindows, openApp, requestCloseApp, shutdownAll } from "@/runtime/shell/app-host-manager";
import { Launcher } from "@/components/launcher/Launcher";
import { useAuthStore } from "@/store/auth-store";
import { accentHex, useSettingsStore } from "@/store/settings-store";
import { installLogCapture } from "@/lib/system-log";
import { hasUnsavedWindow, warnBeforeUnload } from "@/runtime/shell/unsaved-guard";
import { useShellStore } from "@/store/shell-store";
import { createClient } from "@/utils/supabase/client";
import { ContextMenuProvider, useContextMenu, type ContextMenuItem } from "./ContextMenu";
import { DesktopIcons } from "./DesktopIcons";
import { DesktopWidgets } from "./DesktopWidgets";
import { DesktopWindows } from "./DesktopWindows";
import { MobileWorkspace } from "./MobileWorkspace";
import { SystemDialogHost } from "./SystemDialogHost";
import { Taskbar } from "./Taskbar";

export interface InitialUserPayload {
  id: string;
  email?: string | null;
  name?: string | null;
  role?: UserRole;
}

export function DesktopShell({ initialUser = null }: { initialUser?: InitialUserPayload | null }) {
  return (
    <ContextMenuProvider>
      <Shell initialUser={initialUser} />
    </ContextMenuProvider>
  );
}

function Shell({ initialUser }: { initialUser: InitialUserPayload | null }) {
  const [mounted, setMounted] = useState(false);
  const mobile = useMediaQuery("(max-width: 767px)");
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const { openContextMenu } = useContextMenu();
  const wallpaper = useSettingsStore((state) => state.wallpaper);
  const accent = useSettingsStore((state) => state.accent);
  const compact = useSettingsStore((state) => state.compact);
  const reducedEffects = useSettingsStore((state) => state.reducedEffects);
  const showWidgets = useSettingsStore((state) => state.showWidgets);
  const showDesktopIcons = useSettingsStore((state) => state.showDesktopIcons);

  useEffect(() => {
    setMounted(true);
    if (initialUser) {
      useAuthStore.getState().setSupabaseUser(initialUser);
    }

    const openIfInstalled = (appId: unknown) => {
      if (!isValidAppId(appId)) return;
      if (!useShellStore.getState().apps[appId]) return;
      void openApp(appId);
    };

    const bootPromise = bootstrapShell({ autoOpen: !isMobileViewport() });
    let active = true;

    const params = new URLSearchParams(window.location.search);
    const openParam = params.get("open");
    if (openParam !== null) {
      void bootPromise.then(() => {
        if (!active) return;
        openIfInstalled(openParam);
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete("open");
        window.history.replaceState(window.history.state, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
      });
    }

    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; appId?: unknown } | null;
      if (!data || data.type !== "webos:open-app") return;
      void bootPromise.then(() => {
        if (!active) return;
        openIfInstalled(data.appId);
      });
    };
    navigator.serviceWorker?.addEventListener("message", onSwMessage);

    const stopCapture = installLogCapture();

    const supabase = createClient();
    const subscription = supabase
      ? supabase.auth.onAuthStateChange((_event, session) => {
          if (initialUser && (_event === "SIGNED_OUT" || (session && session.user.id !== initialUser.id))) {
            window.location.replace("/");
            return;
          }
          if (session?.user) {
            const meta = (session.user.user_metadata ?? {}) as {
              full_name?: string;
              name?: string;
              role?: UserRole;
            };
            useAuthStore.getState().setSupabaseUser({
              id: session.user.id,
              email: session.user.email,
              name: meta.full_name ?? meta.name ?? null,
              role: session.user.app_metadata.role,
            });
          }
        }).data.subscription
      : null;

    const onKeyDown = (event: KeyboardEvent) => {
      if (isMobileViewport() || event.defaultPrevented) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const shell = useShellStore.getState();
        shell.setLauncherOpen(!shell.launcherOpen);
      } else if (event.altKey && event.code === "Space") {
        event.preventDefault();
        const shell = useShellStore.getState();
        shell.setLauncherOpen(!shell.launcherOpen);
      } else if (event.altKey && event.key.toLowerCase() === "m") {
        event.preventDefault();
        minimizeAllWindows();
      } else if (event.altKey && event.key.toLowerCase() === "q") {
        const activeId = useShellStore.getState().activeId;
        if (activeId) {
          event.preventDefault();
          if (!event.repeat) requestCloseApp(activeId);
        }
      } else if (event.altKey && event.key === "ArrowLeft") {
        const activeId = useShellStore.getState().activeId;
        if (activeId) {
          event.preventDefault();
          useShellStore.getState().snapWindow(activeId, "left");
        }
      } else if (event.altKey && event.key === "ArrowRight") {
        const activeId = useShellStore.getState().activeId;
        if (activeId) {
          event.preventDefault();
          useShellStore.getState().snapWindow(activeId, "right");
        }
      } else if (event.altKey && event.key === "ArrowUp") {
        const activeId = useShellStore.getState().activeId;
        if (activeId) {
          event.preventDefault();
          useShellStore.getState().toggleMaximize(activeId);
        }
      } else if (event.altKey && event.key === "Tab") {
        event.preventDefault();
        useShellStore.getState().cycleFocusWindow(event.shiftKey ? -1 : 1);
      } else if (event.altKey && event.key === "Enter") {
        event.preventDefault();
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => undefined);
        } else {
          void document.documentElement.requestFullscreen().catch(() => undefined);
        }
      }
    };

    const onResize = () => useShellStore.getState().clampWindowsToViewport();
    const onPageHide = (event: PageTransitionEvent) => { if (!event.persisted) shutdownAll(); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("pagehide", onPageHide);
    const stopUnloadGuard = warnBeforeUnload(() => hasUnsavedWindow(useShellStore.getState().windows));
    return () => {
      active = false;
      navigator.serviceWorker?.removeEventListener("message", onSwMessage);
      stopCapture();
      subscription?.unsubscribe();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pagehide", onPageHide);
      stopUnloadGuard();
    };
  }, [initialUser]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.wallpaper = wallpaper;
    root.dataset.compact = compact ? "true" : "false";
    root.dataset.reducedEffects = reducedEffects ? "true" : "false";
    root.style.setProperty("--os-accent", accentHex(accent));
  }, [accent, compact, reducedEffects, wallpaper]);

  const openDesktopMenu = (event: ReactMouseEvent<HTMLElement>) => {
    // Always suppress browser's native context menu when no widget/app handles right-click.
    event.preventDefault();
    const target = event.target as Element | null;
    if (!target) return;
    if (
      target.closest(
        ".os-window-surface, .os-overlay-surface, .os-launcher-card, .os-dock, .os-taskbar-surface, [role='dialog']",
      )
    ) {
      return;
    }
    const settings = useSettingsStore.getState();
    const items: ContextMenuItem[] = [
      {
        id: "launcher",
        label: "Trình khởi chạy",
        icon: LayoutGrid,
        onSelect: () => useShellStore.getState().setLauncherOpen(true),
      },
      {
        id: "terminal",
        label: "Mở Terminal",
        icon: SquareTerminal,
        onSelect: () => void openApp("terminal"),
      },
      {
        id: "studio",
        label: "Tạo ứng dụng mới (App Studio)",
        icon: FolderCode,
        onSelect: () => void openApp("app-studio"),
      },
      {
        id: "minimize-all",
        label: "Thu nhỏ tất cả cửa sổ",
        icon: Minimize2,
        onSelect: () => minimizeAllWindows(),
      },
      {
        id: "fullscreen",
        label: document.fullscreenElement ? "Thoát mở rộng màn hình" : "Mở rộng màn hình",
        icon: Maximize2,
        onSelect: () => {
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => undefined);
          } else {
            void document.documentElement.requestFullscreen().catch(() => undefined);
          }
        },
      },
      {
        id: "widgets",
        label: settings.showWidgets ? "Ẩn widget" : "Hiện widget",
        icon: settings.showWidgets ? EyeOff : Eye,
        separatorBefore: true,
        onSelect: () => useSettingsStore.getState().setShowWidgets(!settings.showWidgets),
      },
      {
        id: "desktop-icons",
        label: settings.showDesktopIcons ? "Ẩn biểu tượng desktop" : "Hiện biểu tượng desktop",
        icon: settings.showDesktopIcons ? EyeOff : Eye,
        onSelect: () => useSettingsStore.getState().setShowDesktopIcons(!settings.showDesktopIcons),
      },
      {
        id: "compact",
        label: settings.compact ? "Tắt chế độ gọn" : "Bật chế độ gọn",
        icon: Minus,
        onSelect: () => useSettingsStore.getState().setCompact(!settings.compact),
      },
      {
        id: "reduced-effects",
        label: settings.reducedEffects ? "Tắt chế độ tối giản hiệu ứng" : "Bật chế độ tối giản hiệu ứng",
        icon: Sparkles,
        onSelect: () => useSettingsStore.getState().setReducedEffects(!settings.reducedEffects),
      },
      {
        id: "settings",
        label: "Cài đặt hiển thị & tài khoản",
        icon: Settings2,
        separatorBefore: true,
        onSelect: () => void openApp("settings"),
      },
    ];
    openContextMenu({ x: event.clientX, y: event.clientY, ariaLabel: "Tùy chọn desktop", items });
  };

  if (!mounted) {
    return <main id="os-main" tabIndex={-1} className="os-desktop-bg relative h-dvh w-screen overflow-hidden" />;
  }

  if (mobile) {
    return (
      <main id="os-main" className="os-desktop-bg relative h-dvh w-full overflow-hidden">
        <MobileWorkspace />
        <SystemDialogHost />
        <Toaster />
      </main>
    );
  }

  return (
    <main
      id="os-main"
      tabIndex={-1}
      className="os-desktop-bg relative h-dvh w-screen overflow-hidden"
      onPointerDownCapture={(event) => {
        const target = event.target as Element | null;
        if (!target?.closest("[data-desktop-icon]")) setSelectedAppId(null);
      }}
      onContextMenu={openDesktopMenu}
    >
      <a href="#os-main" className="os-skip-link">
        Chuyển tới nội dung chính
      </a>
      {showDesktopIcons ? (
        <DesktopIcons selectedAppId={selectedAppId} onSelect={setSelectedAppId} />
      ) : null}
      {showWidgets ? <DesktopWidgets /> : null}
      <DesktopWindows />
      <Launcher />
      <Taskbar />
      <SystemDialogHost />
      <Toaster />
    </main>
  );
}
