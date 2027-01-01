"use client";

import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";

/** Closes a menu or popover when the user presses outside of it or hits Escape. */
export function useDismiss<T extends HTMLElement>(open: boolean, onDismiss: () => void): RefObject<T | null> {
  const rootRef = useRef<T | null>(null);
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  });
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      dismissRef.current();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const root = rootRef.current;
      if (event.key !== "Escape" || !root?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      dismissRef.current();
      root.querySelector<HTMLElement>("[aria-expanded]")?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);
  return rootRef;
}

/** Backdrop of an app dialog or sheet: takes focus when it opens, gives it back when it closes, and closes on Escape. */
export function ModalLayer({
  className,
  style,
  label,
  role = "dialog",
  onEscape,
  onBackdropClick,
  children,
}: {
  className: string;
  style?: CSSProperties;
  label?: string;
  role?: "dialog" | "alertdialog";
  onEscape: () => void;
  onBackdropClick?: () => void;
  children: ReactNode;
}) {
  const layerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const layer = layerRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!layer || layer.contains(previous)) return;
    // An app may open a dialog by itself: never pull focus out of another window.
    const viewport = layer.closest(".os-app-viewport");
    if (previous && previous !== document.body && !viewport?.contains(previous)) return;
    layer.focus({ preventScroll: true });
    return () => {
      const current = document.activeElement;
      if (!current || current === document.body || layer.contains(current)) previous?.focus({ preventScroll: true });
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    onEscape();
  };

  return (
    <div
      ref={layerRef}
      tabIndex={-1}
      role={role}
      aria-modal="true"
      aria-label={label}
      className={`${className} outline-none`}
      style={style}
      onKeyDown={onKeyDown}
      onClick={
        onBackdropClick
          ? (event) => {
              if (event.target === event.currentTarget) onBackdropClick();
            }
          : undefined
      }
    >
      {children}
    </div>
  );
}
