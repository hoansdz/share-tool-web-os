"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "os-scroll flex shrink-0 flex-wrap max-md:max-h-[30dvh] max-md:overflow-y-auto items-center gap-1.5 border-b border-[var(--os-line-soft)] px-2.5 py-1.5",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function ToolButton({
  children,
  onClick,
  disabled,
  title,
  active,
  tone = "ghost",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  active?: boolean;
  tone?: "ghost" | "primary" | "danger";
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 whitespace-nowrap max-md:h-9 max-md:min-w-9 justify-center items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors",
        "border-[var(--os-line)] bg-[var(--os-card-bg)] text-[var(--os-fg)] hover:bg-white disabled:cursor-not-allowed disabled:opacity-45",
        active &&
          "border-[var(--os-accent)]/45 bg-[var(--os-accent)]/12 text-[var(--os-accent)] hover:bg-[var(--os-accent)]/20",
        tone === "primary" &&
          "border-transparent bg-[var(--os-accent)] text-white hover:bg-[var(--os-accent)] hover:opacity-90 disabled:opacity-45",
        tone === "danger" && "border-[#dc2626]/30 bg-[#fef2f2] text-[#b91c1c] hover:bg-[#fee2e2]",
      )}
    >
      {children}
    </button>
  );
}

/** Clears a search field. Keeps a full-size touch area on phones. */
export function ClearSearchButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Xóa từ khóa tìm kiếm"
      onClick={onClick}
      className="grid size-7 shrink-0 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)] max-md:size-9"
    >
      <X className="size-3.5" aria-hidden />
    </button>
  );
}

export function Sidebar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <aside
      className={cn(
        "os-scroll flex w-40 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-[var(--os-line-soft)] p-2",
        className,
      )}
    >
      {children}
    </aside>
  );
}

export function SidebarItem({
  children,
  active,
  onClick,
  onContextMenu,
  title,
}: {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
  onContextMenu?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={title}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors",
        active
          ? "bg-[var(--os-accent)]/12 font-medium text-[var(--os-accent)]"
          : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
      )}
    >
      {children}
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-[var(--os-line-soft)] text-[var(--os-muted)]">
        {icon}
      </span>
      <p className="text-[13px] font-medium text-[var(--os-fg)]">{title}</p>
      {hint ? <p className="max-w-xs text-[11px] leading-relaxed text-[var(--os-muted)]">{hint}</p> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export function Dialog({
  title,
  children,
  onClose,
  width = "max-w-sm",
  footer,
  className,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  width?: string;
  /** Thanh nút cố định ở đáy, luôn hiển thị khi nội dung cuộn. */
  footer?: ReactNode;
  className?: string;
}) {
  const panelRef = useRef<HTMLElement>(null);
  // Read on first render: by the time effects run, an autoFocus field already has focus.
  const [opener] = useState(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  // Take focus so shortcuts stop reaching the editor behind, and give it back on close.
  useEffect(() => {
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    return () => {
      // Strict Mode also runs this while the dialog is still open.
      if (panel?.isConnected || !opener?.isConnected) return;
      const active = document.activeElement;
      if (!active || active === document.body) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      // A dialog in a minimized window is not on screen, so Escape is not meant for it.
      if (event.key === "Escape" && panelRef.current?.getClientRects().length) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-[rgb(15_23_42_/_0.28)] p-4 backdrop-blur-[2px]"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn("os-scroll max-h-full w-full overflow-y-auto rounded-xl outline-none border border-[var(--os-line)] bg-[var(--os-surface-strong)] shadow-[0_24px_70px_-24px_rgb(15_23_42_/_0.4)]", width, className)}
      >
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[var(--os-line-soft)] bg-[var(--os-theme-surface)] px-4 py-3">
          <h2 className="text-[13px] font-semibold text-[var(--os-fg)]">{title}</h2>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="grid size-7 max-md:size-9 place-items-center rounded-md text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </header>
        <div className="px-3.5 py-3">{children}</div>
        {footer ? (
          <footer className="sticky bottom-0 z-10 border-t border-[var(--os-line-soft)] bg-[var(--os-theme-surface)] px-3.5 py-2.5">
            {footer}
          </footer>
        ) : null}
      </section>
    </div>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  onEnter,
  autoFocus,
  mono,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onEnter?: () => void;
  autoFocus?: boolean;
  mono?: boolean;
}) {
  return (
    <label className="block">
      {label ? <span className="mb-1 block text-[10px] font-medium text-[var(--os-muted)]">{label}</span> : null}
      <input
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && onEnter) {
            event.preventDefault();
            onEnter();
          }
        }}
        spellCheck={false}
        className={cn(
          "os-field w-full rounded-md px-2.5 py-1.5 text-[12px] text-[var(--os-fg)]",
          mono && "font-mono",
        )}
      />
    </label>
  );
}

export function Spinner({ label = "Đang tải" }: { label?: string }) {
  return (
    <div className="os-loading-in flex items-center justify-center gap-2 py-8 text-[11px] text-[var(--os-muted)]" role="status">
      <span className="size-3.5 animate-spin rounded-full border-2 border-[var(--os-line)] border-t-[var(--os-accent)]" />
      {label}
    </div>
  );
}

export const NATIVE_APP_CLASS = "relative flex h-full min-h-0 flex-col bg-[var(--os-surface-strong)]";
