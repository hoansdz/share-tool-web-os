"use client";

import { memo, useCallback } from "react";
import { Rnd } from "react-rnd";
import { useSettingsStore } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";
import { WindowChrome } from "./WindowChrome";

function setInteracting(active: boolean): void {
  if (typeof document === "undefined") return;
  if (active) {
    document.documentElement.dataset.windowInteracting = "true";
  } else {
    delete document.documentElement.dataset.windowInteracting;
  }
}

function clampDraggedPosition(x: number, y: number, width: number) {
  if (typeof window === "undefined") return { x, y: Math.max(0, y) };
  const vw = window.innerWidth;
  const maxY = Math.max(0, window.innerHeight - 36);
  return {
    x: Math.max(-width + 120, Math.min(x, vw - 120)),
    y: Math.max(0, Math.min(y, maxY)),
  };
}

export const WindowFrame = memo(function WindowFrame({ instanceId }: { instanceId: string }) {
  const win = useShellStore((state) => state.windows[instanceId]);
  const manifest = useShellStore((state) => (win ? state.apps[win.appId] : undefined));
  const autoHideTaskbar = useSettingsStore((state) => state.autoHideTaskbar);

  const onFocus = useCallback(() => {
    useShellStore.getState().focusWindow(instanceId);
  }, [instanceId]);

  const onInteractionStart = useCallback(() => {
    setInteracting(true);
    useShellStore.getState().focusWindow(instanceId);
  }, [instanceId]);

  if (!win || !manifest || win.minimized || !win.visible || win.embedded) return null;
  const chrome = <WindowChrome instanceId={instanceId} manifest={manifest} />;

  if (win.maximized) {
    return (
      <div
        className={`pointer-events-auto absolute inset-x-0 top-0 ${autoHideTaskbar ? "bottom-0" : "bottom-11"}`}
        style={{ zIndex: win.z }}
      >
        {chrome}
      </div>
    );
  }

  return (
    <Rnd
      className="os-window pointer-events-auto"
      style={{ zIndex: win.z }}
      size={{ width: win.rect.width, height: win.rect.height }}
      position={{ x: win.rect.x, y: win.rect.y }}
      minWidth={manifest.ui.minWidth}
      minHeight={manifest.ui.minHeight}
      dragHandleClassName="os-drag-handle"
      onPointerDownCapture={onFocus}
      onDragStart={onInteractionStart}
      onDragStop={(_event, data) => {
        setInteracting(false);
        const clamped = clampDraggedPosition(data.x, data.y, win.rect.width);
        useShellStore.getState().setRect(instanceId, { ...win.rect, ...clamped });
      }}
      onResizeStart={onInteractionStart}
      onResizeStop={(_event, _direction, ref, _delta, position) => {
        setInteracting(false);
        const clamped = clampDraggedPosition(position.x, position.y, ref.offsetWidth);
        useShellStore.getState().setRect(instanceId, {
          x: clamped.x,
          y: clamped.y,
          width: ref.offsetWidth,
          height: ref.offsetHeight,
        });
      }}
    >
      {chrome}
    </Rnd>
  );
});
