"use client";

import { memo, useCallback, useEffect, useRef, useState, type FocusEvent } from "react";
import { Rnd } from "react-rnd";
import { cn } from "@/lib/cn";
import { useSettingsStore } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";
import { rememberWindowSize } from "@/runtime/shell/window-size";
import { WindowChrome } from "./WindowChrome";

function setInteracting(active: boolean): void {
  if (typeof document === "undefined") return;
  if (active) {
    document.documentElement.dataset.windowInteracting = "true";
  } else {
    delete document.documentElement.dataset.windowInteracting;
  }
}

const TASKBAR_HEIGHT_PX = 44;
const TITLEBAR_VISIBLE_PX = 40;

function clampDraggedPosition(x: number, y: number, width: number, autoHideTaskbar = false) {
  if (typeof window === "undefined") return { x, y: Math.max(0, y) };
  const vw = window.innerWidth;
  const reserveBottom = (autoHideTaskbar ? 0 : TASKBAR_HEIGHT_PX) + TITLEBAR_VISIBLE_PX;
  const maxY = Math.max(0, window.innerHeight - reserveBottom);
  return {
    x: Math.max(-width + 120, Math.min(x, vw - 120)),
    y: Math.max(0, Math.min(y, maxY)),
  };
}

export const WindowFrame = memo(function WindowFrame({ instanceId }: { instanceId: string }) {
  const win = useShellStore((state) => state.windows[instanceId]);
  const manifest = useShellStore((state) => (win ? state.apps[win.appId] : undefined));
  const autoHideTaskbar = useSettingsStore((state) => state.autoHideTaskbar);

  const shown = Boolean(win && !win.minimized && win.visible && !win.embedded);
  const active = useShellStore((state) => state.activeId === instanceId) && shown;
  // A window that starts hidden is only rendered once it is first shown. After that it stays
  // mounted while minimized: unmounting would throw away what the app holds in memory.
  const [mounted, setMounted] = useState(shown);
  if (shown && !mounted) setMounted(true);

  const contentRef = useRef<HTMLDivElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const pointerActivatedRef = useRef(false);

  const rememberFocus = useCallback((event: FocusEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !event.currentTarget.contains(target)) return;
    if (target !== event.currentTarget && !target.closest(".os-titlebar-surface")) lastFocusRef.current = target;
  }, []);

  // Coming back from the taskbar or Alt+Tab, typing should go to the app again, not to the taskbar button.
  useEffect(() => {
    if (!active) return;
    const byPointer = pointerActivatedRef.current;
    pointerActivatedRef.current = false;
    const last = lastFocusRef.current;
    const focused = document.activeElement;
    if (byPointer) return;
    if (contentRef.current?.contains(focused) || focused?.closest("[aria-modal='true']")) return;
    if (last?.isConnected) last.focus({ preventScroll: true });
    // Nothing in this window was ever focused: at least take the keyboard away from the window behind.
    else if (focused?.closest(".os-window")) contentRef.current?.focus({ preventScroll: true });
  }, [active]);

  const onFocus = useCallback(() => {
    pointerActivatedRef.current = useShellStore.getState().activeId !== instanceId;
    useShellStore.getState().focusWindow(instanceId);
  }, [instanceId]);

  const onInteractionStart = useCallback(() => {
    setInteracting(true);
    useShellStore.getState().focusWindow(instanceId);
  }, [instanceId]);

  const maximized = Boolean(win?.maximized);
  useEffect(() => {
    if (!shown || maximized || !win) return;
    const clamped = clampDraggedPosition(win.rect.x, win.rect.y, win.rect.width, autoHideTaskbar);
    if (clamped.x !== win.rect.x || clamped.y !== win.rect.y) {
      useShellStore.getState().setRect(instanceId, { ...win.rect, ...clamped });
    }
  }, [shown, maximized, autoHideTaskbar, instanceId, win]);

  if (!win || !manifest || !mounted || win.embedded) return null;

  return (
    <Rnd
      // Same element in every state: swapping the wrapper when maximizing would remount the app.
      className={cn(
        "os-window pointer-events-auto",
        maximized && "inset-x-0! top-0! w-full! transform-none!",
        maximized && (autoHideTaskbar ? "h-full!" : "h-[calc(100%-2.75rem)]!"),
        !shown && "hidden!",
      )}
      style={{ zIndex: win.z }}
      size={{ width: win.rect.width, height: win.rect.height }}
      position={{ x: win.rect.x, y: win.rect.y }}
      minWidth={maximized ? undefined : manifest.ui.minWidth}
      minHeight={maximized ? undefined : manifest.ui.minHeight}
      disableDragging={maximized}
      enableResizing={!maximized}
      dragHandleClassName="os-drag-handle"
      onPointerDownCapture={onFocus}
      onDragStart={onInteractionStart}
      onDragStop={(_event, data) => {
        setInteracting(false);
        const clamped = clampDraggedPosition(data.x, data.y, win.rect.width, autoHideTaskbar);
        useShellStore.getState().setRect(instanceId, { ...win.rect, ...clamped });
      }}
      onResizeStart={onInteractionStart}
      onResizeStop={(_event, _direction, ref, _delta, position) => {
        setInteracting(false);
        const clamped = clampDraggedPosition(position.x, position.y, ref.offsetWidth, autoHideTaskbar);
        useShellStore.getState().setRect(instanceId, {
          x: clamped.x,
          y: clamped.y,
          width: ref.offsetWidth,
          height: ref.offsetHeight,
        });
        if (win.kind === "main") rememberWindowSize(win.appId, ref.offsetWidth, ref.offsetHeight);
      }}
    >
      <div ref={contentRef} tabIndex={-1} className="h-full outline-none" onFocusCapture={rememberFocus}>
        <WindowChrome instanceId={instanceId} manifest={manifest} />
      </div>
    </Rnd>
  );
});
