"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  onSelect(): void;
}

export interface OpenContextMenuInput {
  x: number;
  y: number;
  items: ContextMenuItem[];
  ariaLabel?: string;
  /** Element focused again when the menu is dismissed with Escape. */
  owner?: HTMLElement | null;
}

interface ContextMenuValue {
  openContextMenu(input: OpenContextMenuInput): void;
  closeContextMenu(): void;
}

interface MenuState extends OpenContextMenuInput {
  key: number;
}

const ContextMenuContext = createContext<ContextMenuValue | null>(null);

export function useContextMenu(): ContextMenuValue {
  const value = useContext(ContextMenuContext);
  if (!value) throw new Error("useContextMenu phải nằm trong ContextMenuProvider");
  return value;
}

/** Keyboard access (ContextMenu key / Shift+F10): anchor below the focused control. */
export function contextMenuPointFromElement(element: Element): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return { x: Math.round(rect.left + 12), y: Math.round(rect.bottom - 2) };
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const counter = useRef(0);

  const dismiss = useCallback((restoreFocus: boolean) => {
    setMenu(null);
    const target = returnFocus.current;
    returnFocus.current = null;
    if (restoreFocus && target?.isConnected) {
      queueMicrotask(() => target.focus({ preventScroll: true }));
    }
  }, []);

  const closeContextMenu = useCallback(() => dismiss(false), [dismiss]);

  const openContextMenu = useCallback((input: OpenContextMenuInput) => {
    const active = typeof document === "undefined" ? null : document.activeElement;
    const fallback = active instanceof HTMLElement && active !== document.body ? active : null;
    returnFocus.current = input.owner ?? fallback;
    counter.current += 1;
    setMenu({ ...input, key: counter.current });
  }, []);

  const value = useMemo(() => ({ openContextMenu, closeContextMenu }), [closeContextMenu, openContextMenu]);

  return (
    <ContextMenuContext.Provider value={value}>
      {children}
      {menu ? <ContextMenuPortal key={menu.key} menu={menu} onDismiss={dismiss} /> : null}
    </ContextMenuContext.Provider>
  );
}

function clampMenuPosition(x: number, y: number, width: number, height: number): { x: number; y: number } {
  const margin = 8;
  const maxX = Math.max(margin, window.innerWidth - width - margin);
  const maxY = Math.max(margin, window.innerHeight - height - margin);
  return {
    x: Math.min(Math.max(margin, x), maxX),
    y: Math.min(Math.max(margin, y), maxY),
  };
}

function ContextMenuPortal({
  menu,
  onDismiss,
}: {
  menu: MenuState;
  onDismiss(restoreFocus: boolean): void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [position, setPosition] = useState(() =>
    clampMenuPosition(menu.x, menu.y, 224, menu.items.length * 30 + 16),
  );

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const next = clampMenuPosition(menu.x, menu.y, rect.width, rect.height);
    setPosition((current) => (current.x === next.x && current.y === next.y ? current : next));
  }, [menu.x, menu.y]);

  useEffect(() => {
    const first = itemRefs.current.find((node) => node && !node.disabled);
    if (first) first.focus({ preventScroll: true });
    else menuRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      onDismiss(false);
    };
    const onResize = () => onDismiss(false);
    const onBlur = () => onDismiss(false);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onBlur);
    };
  }, [onDismiss]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const enabled = itemRefs.current.filter(
      (node): node is HTMLButtonElement => Boolean(node) && !node!.disabled,
    );
    if (enabled.length === 0) {
      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        onDismiss(true);
      }
      return;
    }
    const active = document.activeElement as HTMLButtonElement | null;
    const index = active ? enabled.indexOf(active) : -1;
    let next: number | null = null;

    if (event.key === "ArrowDown") next = (index + 1 + enabled.length) % enabled.length;
    else if (event.key === "ArrowUp") next = (index - 1 + enabled.length) % enabled.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = enabled.length - 1;

    if (next !== null) {
      event.preventDefault();
      event.stopPropagation();
      enabled[next].focus({ preventScroll: true });
      return;
    }

    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={menu.ariaLabel ?? "Tùy chọn"}
      tabIndex={-1}
      className="os-context-menu"
      style={{ left: position.x, top: position.y }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={onKeyDown}
    >
      {menu.items.map((item, index) => {
        const Icon = item.icon;
        return (
          <div key={item.id}>
            {item.separatorBefore ? <div className="os-context-menu-sep" role="separator" /> : null}
            <button
              ref={(node) => {
                itemRefs.current[index] = node;
              }}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={cn("os-context-menu-item", item.danger && "os-context-menu-item-danger")}
              onClick={() => {
                onDismiss(false);
                item.onSelect();
              }}
            >
              {Icon ? (
                <Icon className="size-3.5 shrink-0 opacity-75" aria-hidden />
              ) : (
                <span className="size-3.5 shrink-0" aria-hidden />
              )}
              <span className="flex-1 truncate text-left">{item.label}</span>
              {item.hint ? <span className="os-context-menu-hint">{item.hint}</span> : null}
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
