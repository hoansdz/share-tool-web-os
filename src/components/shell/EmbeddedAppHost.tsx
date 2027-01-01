"use client";

import { Component, memo, useEffect, useRef, type ErrorInfo, type ReactNode } from "react";
import type { AssetEntry, UISchema } from "@/runtime/contracts/ui";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { SchemaRenderer } from "@/components/ui-renderer/SchemaRenderer";

export type PreviewDevicePreset = "desktop" | "tablet" | "mobile";
export type PreviewThemeMode = "system" | "light" | "dark";

interface EmbeddedErrorBoundaryProps {
  children: ReactNode;
  onError?: (error: Error) => void;
}

interface EmbeddedErrorBoundaryState {
  error: Error | null;
}

class EmbeddedErrorBoundary extends Component<EmbeddedErrorBoundaryProps, EmbeddedErrorBoundaryState> {
  state: EmbeddedErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): EmbeddedErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    this.props.onError?.(error);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full flex-col items-start gap-2 os-scroll overflow-auto p-4 text-xs text-[#9f1239]">
        <div className="font-semibold">Giao diện xem trước gặp lỗi khi kết xuất</div>
        <pre className="w-full whitespace-pre-wrap break-words rounded-md border border-[#fb7185]/30 bg-[#fff1f2] p-2 font-mono text-[11px]">
          {this.state.error.message}
        </pre>
        <button
          type="button"
          className="rounded border border-[var(--os-line)] bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
          onClick={() => this.setState({ error: null })}
        >
          Thử kết xuất lại
        </button>
      </div>
    );
  }
}

export interface EmbeddedAppHostProps {
  instanceId: string;
  schema: UISchema | null;
  allowedOrigins?: readonly string[];
  assets?: Readonly<Record<string, AssetEntry>>;
  device?: PreviewDevicePreset;
  theme?: PreviewThemeMode;
  zoom?: number;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  emptyMessage?: string;
}

const DEVICE_DIMENSIONS: Record<PreviewDevicePreset, { width?: number; height?: number }> = {
  desktop: {},
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
};

/**
 * Khung nhúng ứng dụng dùng chung cho App Studio Live Preview và các khu vực
 * nhúng khác trong WebOS. Luôn sử dụng `SchemaRenderer` thực tế của hệ thống.
 */
export const EmbeddedAppHost = memo(function EmbeddedAppHost({
  instanceId,
  schema,
  allowedOrigins,
  assets,
  device = "desktop",
  theme = "system",
  zoom = 1,
  containerRef,
  emptyMessage = "Chưa có giao diện để hiển thị.",
}: EmbeddedAppHostProps) {
  const dims = DEVICE_DIMENSIONS[device];
  const isFramed = device !== "desktop";
  const themeAttr = theme === "system" ? undefined : theme;
  const frameRef = useRef<HTMLDivElement | null>(null);
  const hasSchema = Boolean(schema);

  useEffect(() => {
    const el = frameRef.current;
    if (!el || !hasSchema || typeof ResizeObserver === "undefined") return;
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
      const isInitial = !lastSize;
      lastSize = key;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        dispatchToolEvent(instanceId, "resize", "window", JSON.stringify({ width, height }));
      }, isInitial ? 0 : 120);
    });

    observer.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [hasSchema, instanceId]);

  return (
    <div
      ref={containerRef}
      data-embedded-host={instanceId}
      data-preview-theme={themeAttr}
      className="os-scroll flex h-full min-h-0 flex-1 items-start justify-center overflow-auto bg-[var(--os-line-soft)]/50 p-2"
    >
      <div
        ref={frameRef}
        className={
          isFramed
            ? "overflow-hidden rounded-xl border border-[var(--os-line)] bg-[var(--os-surface-strong)] shadow-sm"
            : "h-full min-h-0 w-full overflow-hidden rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-surface-strong)]"
        }
        style={{
          ...(dims.width ? { width: `${dims.width}px`, maxWidth: "100%" } : {}),
          ...(dims.height ? { minHeight: `${Math.min(dims.height, 760)}px` } : {}),
          ...(zoom !== 1 ? { transform: `scale(${zoom})`, transformOrigin: "top center" } : {}),
        }}
        data-theme={themeAttr}
      >
        <EmbeddedErrorBoundary key={instanceId}>
          {schema ? (
            <SchemaRenderer
              instanceId={instanceId}
              schema={schema}
              allowedOrigins={allowedOrigins as string[] | undefined}
              assets={assets}
            />
          ) : (
            <div className="flex h-full min-h-[200px] items-center justify-center p-4 text-center text-xs text-[var(--os-muted)]">
              {emptyMessage}
            </div>
          )}
        </EmbeddedErrorBoundary>
      </div>
    </div>
  );
});
