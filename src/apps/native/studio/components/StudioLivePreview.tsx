"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  PanelRightClose,
  Play,
  RotateCcw,
  RefreshCw,
  Square,
  Minimize2,
} from "lucide-react";
import {
  EmbeddedAppHost,
  type PreviewDevicePreset,
  type PreviewThemeMode,
} from "@/components/shell/EmbeddedAppHost";
import {
  dockPreview,
  popOutPreview,
  resetPreview,
  startOrReloadPreview,
  stopPreview,
  subscribePreview,
  type PreviewSessionState,
} from "@/runtime/preview/preview-manager";
import { captureDomUiState } from "@/runtime/preview/state-persistence";
import { parseManifest, type ToolManifest } from "@/runtime/contracts/manifest";
import { useAuthStore } from "@/store/auth-store";
import { checkAutolangInWorker } from "../autolang-check-client";
import type { ActiveAppContext } from "../hooks/use-studio-compiler";

const PREFS_KEY = "webos:studio-preview-prefs";

interface PreviewPrefs {
  autoReload: boolean;
  preserveState: boolean;
  device: PreviewDevicePreset;
  theme: PreviewThemeMode;
  zoom: number;
  width: number;
}

const DEFAULT_PREFS: PreviewPrefs = {
  autoReload: true,
  preserveState: true,
  device: "desktop",
  theme: "system",
  zoom: 1,
  width: 380,
};

function loadPrefs(): PreviewPrefs {
  if (typeof localStorage === "undefined") return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<PreviewPrefs>;
    return {
      autoReload: typeof parsed.autoReload === "boolean" ? parsed.autoReload : DEFAULT_PREFS.autoReload,
      preserveState: typeof parsed.preserveState === "boolean" ? parsed.preserveState : DEFAULT_PREFS.preserveState,
      device: parsed.device === "mobile" || parsed.device === "tablet" || parsed.device === "desktop" ? parsed.device : DEFAULT_PREFS.device,
      theme: parsed.theme === "light" || parsed.theme === "dark" || parsed.theme === "system" ? parsed.theme : DEFAULT_PREFS.theme,
      zoom: typeof parsed.zoom === "number" && parsed.zoom >= 0.5 && parsed.zoom <= 1.5 ? parsed.zoom : DEFAULT_PREFS.zoom,
      width: typeof parsed.width === "number" && parsed.width >= 260 && parsed.width <= 860 ? parsed.width : DEFAULT_PREFS.width,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: PreviewPrefs): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

export interface StudioLivePreviewProps {
  activeAppContext: ActiveAppContext | null;
  saveRevision: number;
  getProjectFiles(): Record<string, string>;
  appendOutput(line: string): void;
  onClose(): void;
}

const STATUS_LABEL: Record<PreviewSessionState["status"], string> = {
  stopped: "Đã dừng",
  compiling: "Đang biên dịch",
  running: "Đang chạy",
  error: "Lỗi",
};

export function StudioLivePreview({
  activeAppContext,
  saveRevision,
  getProjectFiles,
  appendOutput,
  onClose,
}: StudioLivePreviewProps) {
  const userId = useAuthStore((state) => state.user.id) || "local";
  const projectId = activeAppContext?.appId ?? "";
  const [prefs, setPrefs] = useState<PreviewPrefs>(DEFAULT_PREFS);
  const [session, setSession] = useState<PreviewSessionState | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const lastLogCountRef = useRef(0);
  const lastSaveRevRef = useRef(saveRevision);
  const autoReloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const compileSeqRef = useRef(0);

  useEffect(() => {
    setPrefs(loadPrefs());
  }, []);

  const updatePrefs = useCallback((patch: Partial<PreviewPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!projectId) {
      setSession(null);
      return;
    }
    lastLogCountRef.current = 0;
    return subscribePreview(userId, projectId, (next) => {
      setSession(next);
      if (next.logs.length > lastLogCountRef.current) {
        const added = next.logs.slice(lastLogCountRef.current);
        lastLogCountRef.current = next.logs.length;
        for (const line of added) appendOutput(`[Xem trước] ${line}`);
      } else if (next.logs.length < lastLogCountRef.current) {
        lastLogCountRef.current = next.logs.length;
      }
    });
  }, [appendOutput, projectId, userId]);

  const loadAndValidateProject = useCallback(async (): Promise<{
    manifest: ToolManifest;
    source: string;
    modules: Record<string, string>;
    compileMs: number;
  } | { error: string }> => {
    if (!activeAppContext) return { error: "Chưa mở dự án hợp lệ." };
    const files = getProjectFiles();
    const manifestRaw = files["manifest.json"];
    if (!manifestRaw) return { error: "Thiếu tệp cấu hình dự án." };

    let manifest: ToolManifest;
    try {
      manifest = parseManifest(JSON.parse(manifestRaw), activeAppContext.appId);
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }

    if (manifest.engine === "native") {
      return { error: "Xem trước trực tiếp chỉ hỗ trợ ứng dụng Autolang hoặc QuickJS." };
    }

    const entryRel = manifest.entry.replace(/^\/+/, "");
    const source = files[entryRel];
    if (source === undefined) return { error: `Không tìm thấy tệp khởi động ${entryRel}.` };

    const modules: Record<string, string> = {};
    for (const [rel, text] of Object.entries(files)) {
      if (rel !== entryRel && rel !== "manifest.json" && rel.endsWith(".atl")) {
        modules[rel] = text;
      }
    }

    const started = performance.now();
    if (manifest.engine === "autolang") {
      const check = await checkAutolangInWorker({ entryFile: entryRel, files });
      if (check.metrics.superseded) {
        return { error: "superseded" };
      }
      const errors = check.diagnostics.filter((d) => d.severity === "error");
      if (errors.length > 0) {
        const first = errors[0];
        return { error: `${first.file}:${first.line} — ${first.message}` };
      }
    }

    return {
      manifest,
      source,
      modules,
      compileMs: Math.round(performance.now() - started),
    };
  }, [activeAppContext, getProjectFiles]);

  const handleRunOrReload = useCallback(async (forceFresh = false) => {
    if (!activeAppContext) return;
    const seq = ++compileSeqRef.current;
    const prepared = await loadAndValidateProject();
    if (seq !== compileSeqRef.current) return;
    if ("error" in prepared) {
      if (prepared.error === "superseded") return;
      setLastError(prepared.error);
      appendOutput(`[Xem trước] Giữ phiên đang chạy do lỗi biên dịch: ${prepared.error}`);
      return;
    }

    setLastError(null);
    if (forceFresh) {
      const res = await resetPreview({
        userId,
        projectId: activeAppContext.appId,
        manifest: prepared.manifest,
        source: prepared.source,
        modules: prepared.modules,
      });
      if (!res.ok && res.error && res.error !== "superseded") setLastError(res.error);
      return;
    }

    const uiState = captureDomUiState(previewContainerRef.current);
    const res = await startOrReloadPreview({
      userId,
      projectId: activeAppContext.appId,
      manifest: prepared.manifest,
      source: prepared.source,
      modules: prepared.modules,
      preserveState: prefs.preserveState,
      compileMs: prepared.compileMs,
      uiState,
    });
    if (!res.ok && res.error && res.error !== "superseded") {
      setLastError(res.error);
    }
  }, [activeAppContext, appendOutput, loadAndValidateProject, prefs.preserveState, userId]);

  useEffect(() => {
    if (saveRevision === lastSaveRevRef.current) return;
    lastSaveRevRef.current = saveRevision;
    if (!prefs.autoReload || !activeAppContext || !session || session.status === "stopped") return;
    if (autoReloadTimerRef.current) clearTimeout(autoReloadTimerRef.current);
    autoReloadTimerRef.current = setTimeout(() => {
      void handleRunOrReload(false);
    }, 350);
    return () => {
      if (autoReloadTimerRef.current) clearTimeout(autoReloadTimerRef.current);
    };
  }, [activeAppContext, handleRunOrReload, prefs.autoReload, saveRevision, session]);

  const startResize = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = prefs.width;
    const onMove = (moveEvent: PointerEvent) => {
      const delta = startX - moveEvent.clientX;
      const nextWidth = Math.max(260, Math.min(860, startWidth + delta));
      setPrefs((prev) => ({ ...prev, width: nextWidth }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setPrefs((prev) => {
        savePrefs(prev);
        return prev;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, [prefs.width]);

  const status = session?.status ?? "stopped";

  return (
    <aside
      className="relative flex shrink-0 flex-col border-l border-[var(--os-line-soft)] bg-[var(--os-card-bg)] max-md:h-2/5 max-md:w-full max-md:border-l-0 max-md:border-t"
      style={{ width: `${prefs.width}px`, maxWidth: "55vw" }}
      aria-label="Xem trước trực tiếp"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        title="Kéo để thay đổi độ rộng khung xem trước"
        onPointerDown={startResize}
        className="absolute inset-y-0 left-0 z-10 w-1 cursor-col-resize hover:bg-[var(--os-accent)]/40 max-md:hidden"
      />

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--os-line-soft)] px-2.5 py-1.5">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-[var(--os-fg)]">
            Xem trước trực tiếp
          </div>
          <div className="truncate text-[10px] text-[var(--os-muted)]">
            {STATUS_LABEL[status]}
            {session && session.compileMs > 0 ? ` · Biên dịch ${session.compileMs}ms` : ""}
            {session && session.reloadMs > 0 ? ` · Tải lại ${session.reloadMs}ms` : ""}
          </div>
        </div>
        <div className="flex items-center gap-1">
          {status === "stopped" ? (
            <button
              type="button"
              title="Chạy xem trước"
              disabled={!activeAppContext}
              onClick={() => void handleRunOrReload(false)}
              className="grid size-7 place-items-center rounded-md bg-[var(--os-accent)] text-white hover:opacity-90 disabled:opacity-40"
            >
              <Play className="size-3.5" aria-hidden />
            </button>
          ) : (
            <>
              <button
                type="button"
                title="Tải lại và khôi phục trạng thái"
                onClick={() => void handleRunOrReload(false)}
                className="grid size-7 place-items-center rounded-md border border-[var(--os-line-soft)] text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
              >
                <RefreshCw className="size-3.5" aria-hidden />
              </button>
              <button
                type="button"
                title="Đặt lại trạng thái và chạy lại từ đầu"
                onClick={() => void handleRunOrReload(true)}
                className="grid size-7 place-items-center rounded-md border border-[var(--os-line-soft)] text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
              >
                <RotateCcw className="size-3.5" aria-hidden />
              </button>
              <button
                type="button"
                title="Dừng xem trước"
                onClick={() => activeAppContext && void stopPreview(userId, activeAppContext.appId)}
                className="grid size-7 place-items-center rounded-md border border-[var(--os-line-soft)] text-[#be123c] hover:bg-[#fff1f2]"
              >
                <Square className="size-3.5" aria-hidden />
              </button>
            </>
          )}
          {session && status !== "stopped" ? (
            session.docked ? (
              <button
                type="button"
                title="Tách thành cửa sổ riêng"
                onClick={() => activeAppContext && popOutPreview(userId, activeAppContext.appId)}
                className="grid size-7 place-items-center rounded-md border border-[var(--os-line-soft)] text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
              >
                <ExternalLink className="size-3.5" aria-hidden />
              </button>
            ) : (
              <button
                type="button"
                title="Đưa về khung xem trước"
                onClick={() => activeAppContext && dockPreview(userId, activeAppContext.appId)}
                className="grid size-7 place-items-center rounded-md border border-[var(--os-line-soft)] text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
              >
                <Minimize2 className="size-3.5" aria-hidden />
              </button>
            )
          ) : null}
          <button
            type="button"
            title="Đóng khung xem trước"
            onClick={onClose}
            className="grid size-7 place-items-center rounded-md text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
          >
            <PanelRightClose className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--os-line-soft)] px-2.5 py-1.5 text-[11px] text-[var(--os-fg)]">
        <label className="inline-flex cursor-pointer items-center gap-1">
          <input
            type="checkbox"
            checked={prefs.autoReload}
            onChange={(e) => updatePrefs({ autoReload: e.target.checked })}
          />
          Tự tải lại
        </label>
        <label className="inline-flex cursor-pointer items-center gap-1">
          <input
            type="checkbox"
            checked={prefs.preserveState}
            onChange={(e) => updatePrefs({ preserveState: e.target.checked })}
          />
          Giữ trạng thái
        </label>
        <select
          aria-label="Kích thước thiết bị"
          value={prefs.device}
          onChange={(e) => updatePrefs({ device: e.target.value as PreviewDevicePreset })}
          className="rounded border border-[var(--os-line-soft)] bg-[var(--os-field-bg)] px-1.5 py-0.5 text-[11px]"
        >
          <option value="desktop">Máy tính</option>
          <option value="tablet">Máy tính bảng</option>
          <option value="mobile">Di động</option>
        </select>
        <select
          aria-label="Chủ đề xem trước"
          value={prefs.theme}
          onChange={(e) => updatePrefs({ theme: e.target.value as PreviewThemeMode })}
          className="rounded border border-[var(--os-line-soft)] bg-[var(--os-field-bg)] px-1.5 py-0.5 text-[11px]"
        >
          <option value="system">Theo hệ thống</option>
          <option value="light">Sáng</option>
          <option value="dark">Tối</option>
        </select>
        <select
          aria-label="Tỷ lệ hiển thị"
          value={String(prefs.zoom)}
          onChange={(e) => updatePrefs({ zoom: Number(e.target.value) })}
          className="rounded border border-[var(--os-line-soft)] bg-[var(--os-field-bg)] px-1.5 py-0.5 text-[11px]"
        >
          <option value="0.75">75%</option>
          <option value="1">100%</option>
          <option value="1.25">125%</option>
        </select>
      </div>

      {lastError || session?.error ? (
        <div className="shrink-0 border-b border-[#fb7185]/30 bg-[#fff1f2] px-2.5 py-1.5 text-[11px] text-[#9f1239]">
          {lastError ?? session?.error}
        </div>
      ) : null}

      {session && !session.docked ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center text-xs text-[var(--os-muted)]">
          <div>Phiên xem trước đang mở ở cửa sổ riêng.</div>
          <button
            type="button"
            onClick={() => activeAppContext && dockPreview(userId, activeAppContext.appId)}
            className="rounded-md border border-[var(--os-line)] bg-[var(--os-surface-strong)] px-3 py-1.5 text-xs font-medium text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
          >
            Đưa về khung xem trước
          </button>
        </div>
      ) : (
        <EmbeddedAppHost
          instanceId={session?.instanceId ?? `preview-${projectId || "none"}`}
          schema={session?.schema ?? null}
          allowedOrigins={session?.manifest?.permissions.net?.allowedOrigins}
          device={prefs.device}
          theme={prefs.theme}
          zoom={prefs.zoom}
          containerRef={previewContainerRef}
          emptyMessage={
            activeAppContext
              ? "Nhấn Chạy để khởi động xem trước trực tiếp."
              : "Mở một dự án ứng dụng để sử dụng xem trước trực tiếp."
          }
        />
      )}
    </aside>
  );
}
