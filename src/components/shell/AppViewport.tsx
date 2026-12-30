"use client";

import { Component, Suspense, memo, useEffect, useRef, type ErrorInfo, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { getNativeApp } from "@/apps/native";
import { getAppAssets } from "@/runtime/shell/app-assets";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { findMatchingShortcut, isEditableTarget } from "@/runtime/shell/keyboard-shortcuts";
import { useShellStore } from "@/store/shell-store";
import { logEvent } from "@/lib/system-log";
import { SchemaRenderer } from "@/components/ui-renderer/SchemaRenderer";

interface BoundaryProps {
  instanceId: string;
  appId: string;
  children: ReactNode;
}

interface BoundaryState {
  error: Error | null;
}

/** A native app is trusted code, but a render bug still must not kill the shell. */
class AppErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logEvent({
      level: "error",
      source: "app",
      event: "app.render",
      message: `${error.name}: ${error.message}`,
      detail: info.componentStack?.trim(),
      appId: this.props.appId,
    });
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div data-webos-error className="os-scroll flex h-full flex-col items-start gap-2 overflow-auto p-4 text-sm text-[#9f1239]">
        <div className="inline-flex items-center gap-2 font-semibold">
          <TriangleAlert className="size-4" aria-hidden />
          Ứng dụng gặp lỗi khi render
        </div>
        <pre className="os-scroll w-full overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[#fb7185]/30 bg-[#fff1f2] p-3 font-mono text-xs leading-relaxed">
          {this.state.error.message}
        </pre>
        <button
          type="button"
          className="rounded-md border border-[var(--os-line)] bg-[var(--os-card-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
          onClick={() => this.setState({ error: null })}
        >
          Thử lại
        </button>
      </div>
    );
  }
}

/** Page outline shown until an app draws its first screen. */
function AppLoading({ label }: { label: string }) {
  return (
    <div data-webos-loading role="status" className="flex h-full flex-col gap-4 overflow-hidden p-5">
      <span className="sr-only">{label}</span>
      <div className="os-skeleton h-6 w-2/5 shrink-0" aria-hidden />
      <div className="os-skeleton h-28 w-full shrink-0 rounded-xl" aria-hidden />
      <div className="os-skeleton h-3.5 w-full shrink-0" aria-hidden />
      <div className="os-skeleton h-3.5 w-11/12 shrink-0" aria-hidden />
      <div className="os-skeleton h-3.5 w-2/3 shrink-0" aria-hidden />
    </div>
  );
}

export const AppViewport = memo(function AppViewport({ instanceId }: { instanceId: string }) {
  const win = useShellStore((state) => state.windows[instanceId]);
  const ownerInstanceId = win?.instanceId ?? instanceId;
  const status = useShellStore((state) => state.instances[ownerInstanceId]?.status ?? "booting");
  const schema = useShellStore((state) => {
    const inst = state.instances[ownerInstanceId];
    if (!inst) return null;
    return inst.windowSchemas[instanceId] ?? inst.schema ?? null;
  });
  const error = useShellStore((state) => state.instances[ownerInstanceId]?.error ?? null);
  const appId = useShellStore((state) => state.instances[ownerInstanceId]?.appId ?? "");
  const launchPath = useShellStore((state) => state.windows[instanceId]?.launchPath);
  const allowedOrigins = useShellStore((state) =>
    appId ? state.apps[appId]?.permissions.net?.allowedOrigins : undefined,
  );
  const cli = useShellStore((state) => state.apps[appId]?.mode === "cli");
  const shortcuts = useShellStore((state) => state.instances[ownerInstanceId]?.shortcuts);
  const isActive = useShellStore(
    (state) =>
      state.activeId === instanceId &&
      !state.launcherOpen &&
      !state.windows[instanceId]?.minimized &&
      state.windows[instanceId]?.visible !== false,
  );
  const NativeApp = getNativeApp(cli ? "terminal" : appId);
  const assets = appId ? getAppAssets(appId) : undefined;
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (NativeApp || status !== "ready" || !isActive || !shortcuts || shortcuts.length === 0) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const matched = findMatchingShortcut(event, shortcuts);
      if (!matched) return;
      event.preventDefault();
      // Typing is sent on a short delay. Blur sends it now, so the app sees it before the shortcut.
      const field = event.target;
      if (field instanceof HTMLElement && isEditableTarget(field)) {
        field.blur();
        field.focus({ preventScroll: true });
      }
      dispatchToolEvent(instanceId, "shortcut", matched.id, matched.shortcut);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [NativeApp, status, isActive, shortcuts, instanceId]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || NativeApp || status !== "ready" || typeof ResizeObserver === "undefined") return;
    let lastSize = "";
    let timer: ReturnType<typeof setTimeout> | null = null;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      if (width <= 0 || height <= 0) return;
      const key = `${width}x${height}`;
      if (key === lastSize) return;
      if (!lastSize) {
        lastSize = key;
        return;
      }
      lastSize = key;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        dispatchToolEvent(instanceId, "resize", "window", JSON.stringify({ width, height }));
      }, 120);
    });

    observer.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [NativeApp, instanceId, status]);

  return (
    <div ref={containerRef} data-app={appId} data-status={status} className="os-app-viewport min-h-0 flex-1 bg-[var(--os-surface-strong)]">
      {status === "error" ? (
        <div className="os-scroll flex h-full flex-col items-start gap-2 overflow-auto p-4 text-sm text-[#9f1239]">
          <div className="inline-flex items-center gap-2 font-semibold">
            <TriangleAlert className="size-4" aria-hidden />
            Ứng dụng gặp lỗi
          </div>
          <pre className="os-scroll w-full overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[#fb7185]/30 bg-[#fff1f2] p-3 font-mono text-xs leading-relaxed">
            {error ?? "Lỗi không xác định"}
          </pre>
        </div>
      ) : (
        <AppErrorBoundary key={`${instanceId}:${appId}`} instanceId={instanceId} appId={appId}>
          {NativeApp ? (
            <Suspense
              fallback={<AppLoading label="Đang mở ứng dụng" />}
            >
              <NativeApp cliAppId={cli ? appId : undefined} instanceId={instanceId} launchPath={launchPath} />
            </Suspense>
          ) : schema ? (
            <SchemaRenderer instanceId={instanceId} schema={schema} allowedOrigins={allowedOrigins} assets={assets} />
          ) : (
            <AppLoading label={status === "booting" ? "Đang nạp runtime" : "Đang chờ giao diện từ ứng dụng"} />
          )}
        </AppErrorBoundary>
      )}
    </div>
  );
});
