"use client";

import { editorAppId } from "@/lib/editor-links";
import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { loadManifest } from "@/apps/registry";
import { Toaster } from "@/components/notifications/Toaster";
import { installLogCapture } from "@/lib/system-log";
import { useAuthStore } from "@/store/auth-store";
import { hasUnsavedWindow, warnBeforeUnload } from "@/runtime/shell/unsaved-guard";
import { useShellStore } from "@/store/shell-store";
import { useSettingsStore, accentHex } from "@/store/settings-store";
import { useIntentStore } from "@/store/intent-store";
import { checkMobileSupport } from "@/lib/mobile-support";
import type { UserRole } from "@/lib/permissions";
import { takeMobileFile } from "@/runtime/shell/shared-app";
import { canAppReadVirtualPath } from "@/runtime/shell/file-associations";
import { bootstrapShell, openApp, shutdownAll } from "@/runtime/shell/app-host-manager";
import { createClient, restoreBrowserUser } from "@/utils/supabase/client";
import { ContextMenuProvider } from "./ContextMenu";
import { AppViewport } from "./AppViewport";
import { SystemDialogHost } from "./SystemDialogHost";

interface SharedShellUser {
  id: string;
  email?: string | null;
  name?: string | null;
  role?: UserRole;
}

interface SharedAppShellProps {
  /** App id đã validate, hoặc null nếu liên kết không hợp lệ. */
  appId: string | null;
  initialUser?: SharedShellUser | null;
}

type SharedPhase =
  | { kind: "loading"; appName?: string }
  | { kind: "ready"; instanceId: string }
  | { kind: "error"; title: string; message: string };

function ErrorCard({ title, message, invalid }: { title: string; message: string; invalid?: boolean }) {
  return (
    <div className="flex h-full flex-1 items-center justify-center p-5">
      <section
        role="alert"
        className="w-full max-w-md rounded-2xl border border-[var(--os-line)] bg-[var(--os-card-bg)] p-5 text-[var(--os-fg)] shadow-[0_24px_70px_-28px_rgb(15_23_42_/_0.45)]"
      >
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#fee2e2] text-[#b91c1c]">
            <TriangleAlert className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold tracking-tight">{title}</h1>
            <p className="mt-1 break-words text-[12px] leading-relaxed text-[var(--os-muted)]">{message}</p>
          </div>
        </div>
        {invalid ? (
          <div className="mt-4">
            <a
              href="/"
              className="inline-flex h-7 items-center rounded-md border border-[var(--os-line)] bg-[var(--os-surface-strong)] px-2.5 text-[11px] font-medium text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
            >
              Mở WebOS
            </a>
          </div>
        ) : null}
      </section>
    </div>
  );
}

/**
 * Chế độ ứng dụng chia sẻ độc lập: chỉ khởi động engine, nạp manifest và render
 * đúng ứng dụng đó toàn màn hình — không menu bar, dock, taskbar hay cửa sổ OS.
 */
export function SharedAppShell({ appId: requestedId, initialUser = null }: SharedAppShellProps) {
  const appId = requestedId && editorAppId(requestedId);
  const [phase, setPhase] = useState<SharedPhase>({
    kind: "loading",
    appName: appId ? "ứng dụng" : undefined,
  });
  const wallpaper = useSettingsStore((state) => state.wallpaper);
  const accent = useSettingsStore((state) => state.accent);
  const compact = useSettingsStore((state) => state.compact);
  const reducedEffects = useSettingsStore((state) => state.reducedEffects);
  const handlerInstanceId = useIntentStore((state) => {
    if (phase.kind !== "ready") return undefined;
    for (const intent of Object.values(state.intents)) {
      if (intent.callerInstanceId === phase.instanceId && intent.handlerInstanceId) {
        return intent.handlerInstanceId;
      }
    }
    return undefined;
  });

  useEffect(() => {
    if (initialUser) {
      useAuthStore.getState().setSupabaseUser(initialUser);
    }

    const stopCapture = installLogCapture();
    const supabase = createClient();
    const subscription = supabase
      ? supabase.auth.onAuthStateChange((_event, session) => {
          if (_event === "SIGNED_OUT") {
            useAuthStore.getState().setSupabaseUser(null);
            window.location.reload();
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
    const onPageHide = (event: PageTransitionEvent) => { if (!event.persisted) shutdownAll(); };
    window.addEventListener("pagehide", onPageHide);
    const stopUnloadGuard = warnBeforeUnload(() => hasUnsavedWindow(useShellStore.getState().windows));

    return () => {
      stopCapture();
      subscription?.unsubscribe();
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

  useEffect(() => {
    let cancelled = false;

    const fail = (title: string, message: string) => {
      if (cancelled) return;
      setPhase({ kind: "error", title, message });
    };

    if (!appId) {
      fail("Liên kết chia sẻ không hợp lệ", "Mã ứng dụng trong liên kết không đúng định dạng.");
      return () => {
        cancelled = true;
      };
    }

    const boot = async () => {
      try {
        // A direct navigation may arrive before the server can read a refreshed cookie.
        if (!initialUser && createClient()) {
          const restored = await restoreBrowserUser();
          if (cancelled) return;
          if (restored) {
            useAuthStore.getState().setSupabaseUser({
              id: restored.id, email: restored.email,
              name: restored.user_metadata.full_name ?? restored.user_metadata.name,
              role: restored.app_metadata.role,
            });
          }
        }
        await bootstrapShell({ autoOpen: false });
        if (cancelled) return;

        const manifest = await loadManifest(appId);
        if (cancelled) return;

        useShellStore.getState().registerApp(manifest);
        if (cancelled) return;

        const mobileError = checkMobileSupport(manifest);
        if (mobileError) {
          fail("Ứng dụng không hỗ trợ điện thoại", mobileError);
          return;
        }

        if (manifest.engine !== "native" && !useAuthStore.getState().can("apps.runSandbox")) {
          fail(
            "Không thể mở ứng dụng",
            "Tài khoản hiện tại không có quyền chạy công cụ sandbox.",
          );
          return;
        }

        if (!cancelled) setPhase({ kind: "loading", appName: manifest.name });
        const file = takeMobileFile(requestedId ?? appId, useAuthStore.getState().user.id);
        const filePath = file && canAppReadVirtualPath(manifest, file).allowed ? file : undefined;
        await openApp(appId, { newWindow: true, standaloneEntry: true, filePath });
        if (cancelled) return;

        const win = Object.values(useShellStore.getState().windows).find(
          (item) => item.appId === appId,
        );
        if (!win) {
          const inst = Object.values(useShellStore.getState().instances).find(
            (item) => item.appId === appId && item.status === "error",
          );
          fail(
            "Không mở được ứng dụng",
            inst?.error ?? `Không thể khởi chạy ${manifest.name} từ liên kết chia sẻ.`,
          );
          return;
        }
        setPhase({ kind: "ready", instanceId: win.instanceId });
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        fail("Không tìm thấy ứng dụng chia sẻ", `Không tải được ứng dụng "${appId}": ${message}`);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [appId, initialUser, requestedId]);

  return (
    <main className="relative flex h-dvh w-screen flex-col overflow-hidden bg-[var(--os-surface-strong)] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] text-[var(--os-fg)]">
      {phase.kind === "ready" ? (
        <ContextMenuProvider>
          <div
            className="relative flex h-full w-full flex-1 flex-col overflow-hidden"
            {...(handlerInstanceId ? { inert: true } : {})}
          >
            <AppViewport instanceId={phase.instanceId} />
          </div>
          {handlerInstanceId ? (
            <div className="absolute inset-0 z-10 flex flex-col overflow-hidden bg-[var(--os-surface-strong)]">
              <AppViewport instanceId={handlerInstanceId} />
            </div>
          ) : null}
        </ContextMenuProvider>
      ) : phase.kind === "error" ? (
        <ErrorCard title={phase.title} message={phase.message} invalid={!appId} />
      ) : (
        <div
          role="status"
          className="os-loading-in flex h-full flex-1 flex-col items-center justify-center gap-2 px-5 text-center"
        >
          <span className="size-5 animate-spin rounded-full border-2 border-[var(--os-line)] border-t-[var(--os-accent)]" />
          <p className="text-[12px] text-[var(--os-muted)]">
            {phase.appName ? `Đang mở ${phase.appName}...` : "Đang mở ứng dụng chia sẻ..."}
          </p>
        </div>
      )}
      <SystemDialogHost />
      <Toaster />
    </main>
  );
}
