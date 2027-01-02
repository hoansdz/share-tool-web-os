"use client";

import { childKey } from "../child-key";
import { memo, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { UINode } from "@/runtime/contracts/ui";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { modifierStyle } from "../modifier-style";
import { ModalLayer, useDismiss } from "./overlay";
import type { RenderChildFn } from "./types";

export const SpinnerNodeView = memo(function SpinnerNodeView({
  node,
}: {
  node: Extract<UINode, { type: "spinner" }>;
}) {
  const sizeCls = node.size === "sm" ? "size-4" : node.size === "lg" ? "size-8" : "size-6";
  return (
    <div
      role="status"
      className="os-loading-in inline-flex items-center gap-2 text-[12.5px] text-[var(--os-theme-text-muted)]"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <span className={cn("os-spinner shrink-0 text-[var(--os-theme-primary)]", sizeCls)} aria-hidden />
      {node.label ? <span>{node.label}</span> : null}
    </div>
  );
});

export const LoadingOverlayNodeView = memo(function LoadingOverlayNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "loadingoverlay" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div className="relative min-w-0" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {node.child ? renderChild(node.child, "overlay-child") : null}
      {node.open ? (
        <div
          role="status"
          aria-busy="true"
          className="os-loading-in absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 rounded-lg bg-[var(--os-theme-surface)]/80 backdrop-blur-[2px]"
        >
          <span className="os-spinner size-6 text-[var(--os-theme-primary)]" aria-hidden />
          {node.label ? (
            <span className="text-[12.5px] font-medium text-[var(--os-theme-text)]">
              {node.label}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

export const SnackbarNodeView = memo(function SnackbarNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "snackbar" }>;
  instanceId: string;
}) {
  if (!node.open) return null;
  return (
    <div
      role="status"
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-xl bg-slate-900 px-4 py-2.5 text-[13px] text-white shadow-xl"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <span className="min-w-0 flex-1">{node.message}</span>
      {node.actionLabel ? (
        <button
          type="button"
          onClick={() => dispatchToolEvent(instanceId, "click", node.id, "action")}
          className="shrink-0 font-semibold text-indigo-300 hover:text-indigo-200"
        >
          {node.actionLabel}
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Đóng thông báo"
        onClick={() => dispatchToolEvent(instanceId, "click", node.id, "dismiss")}
        className="grid size-5 shrink-0 place-items-center rounded text-slate-400 hover:bg-white/10 hover:text-white"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
});

export const PopoverNodeView = memo(function PopoverNodeView({
  node,
  instanceId,
  renderChild,
}: {
  node: Extract<UINode, { type: "popover" }>;
  instanceId: string;
  renderChild: RenderChildFn;
}) {
  const [open, setOpen] = useState(Boolean(node.open));
  const [declaredOpen, setDeclaredOpen] = useState(node.open);
  if (declaredOpen !== node.open) {
    setDeclaredOpen(node.open);
    setOpen(Boolean(node.open));
  }
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (node.notify) dispatchToolEvent(instanceId, "change", node.id, next ? "1" : "0");
  };
  const rootRef = useDismiss<HTMLDivElement>(open, () => changeOpen(false));
  return (
    <div
      ref={rootRef}
      className="relative inline-flex"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => changeOpen(!open)}
        className="os-button os-button-outline os-button-sm"
      >
        {node.triggerLabel}
      </button>
      {open ? (
        <div className="absolute left-0 top-full z-40 mt-1.5 min-w-56 rounded-xl border border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-3 shadow-xl">
          <div className="flex flex-col gap-2">
            {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "pop")))}
          </div>
        </div>
      ) : null}
    </div>
  );
});

export const BottomSheetNodeView = memo(function BottomSheetNodeView({
  node,
  instanceId,
  renderChild,
}: {
  node: Extract<UINode, { type: "bottomsheet" }>;
  instanceId: string;
  renderChild: RenderChildFn;
}) {
  if (!node.open) return null;
  return (
    <ModalLayer
      className="fixed inset-0 z-50 flex items-end bg-slate-950/35"
      label={node.title || "Chi tiết"}
      onEscape={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
      onBackdropClick={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
    >
      <div
        className="flex max-h-[85vh] w-full flex-col gap-3 rounded-t-2xl border-t border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
        style={node.modifier ? modifierStyle(node.modifier) : undefined}
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-[var(--os-theme-border)]" aria-hidden />
        <div className="flex items-center justify-between">
          <strong className="text-[14px] font-semibold text-[var(--os-theme-text)]">
            {node.title || "Chi tiết"}
          </strong>
          <button
            type="button"
            aria-label="Đóng"
            onClick={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
            className="grid size-7 place-items-center rounded text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)]"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="os-scroll flex flex-col gap-2.5 overflow-auto">
          {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "bs")))}
        </div>
      </div>
    </ModalLayer>
  );
});

export const SideSheetNodeView = memo(function SideSheetNodeView({
  node,
  instanceId,
  renderChild,
}: {
  node: Extract<UINode, { type: "sidesheet" }>;
  instanceId: string;
  renderChild: RenderChildFn;
}) {
  if (!node.open) return null;
  const side = node.side === "left" ? "left" : "right";
  return (
    <ModalLayer
      className="fixed inset-0 z-50 flex bg-slate-950/35"
      style={{ justifyContent: side === "right" ? "flex-end" : "flex-start" }}
      label={node.title || "Chi tiết"}
      onEscape={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
      onBackdropClick={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
    >
      <div
        className="flex h-full max-w-[92vw] flex-col gap-3 bg-[var(--os-theme-surface)] p-4 shadow-2xl"
        style={{
          width: node.width ?? 360,
          borderLeft: side === "right" ? "1px solid var(--os-theme-border)" : undefined,
          borderRight: side === "left" ? "1px solid var(--os-theme-border)" : undefined,
          ...(node.modifier ? modifierStyle(node.modifier) : undefined),
        }}
      >
        <div className="flex items-center justify-between border-b border-[var(--os-theme-border-soft)] pb-2">
          <strong className="text-[14px] font-semibold text-[var(--os-theme-text)]">
            {node.title || "Chi tiết"}
          </strong>
          <button
            type="button"
            aria-label="Đóng"
            onClick={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
            className="grid size-7 place-items-center rounded text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)]"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="os-scroll flex flex-1 flex-col gap-2.5 overflow-auto">
          {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "ss")))}
        </div>
      </div>
    </ModalLayer>
  );
});

export const BannerNodeView = memo(function BannerNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "banner" }>;
  instanceId: string;
}) {
  return (
    <div
      role={node.tone === "error" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-[12.5px]",
        node.tone === "error"
          ? "border-[var(--os-theme-danger)]/35 bg-[var(--os-theme-danger-soft)] text-[var(--os-theme-danger)]"
          : node.tone === "warn"
            ? "border-[var(--os-theme-warning)]/35 bg-[var(--os-theme-warning-soft)] text-[var(--os-theme-warning)]"
            : "border-[var(--os-theme-primary)]/30 bg-[var(--os-theme-accent-soft)] text-[var(--os-theme-text)]",
      )}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <div className="min-w-0 flex-1">
        {node.title ? <strong className="mr-1.5 font-semibold">{node.title}</strong> : null}
        <span>{node.message}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {node.actionLabel && node.actionId ? (
          <button
            type="button"
            onClick={() => dispatchToolEvent(instanceId, "click", node.actionId!, "")}
            className="os-button os-button-outline os-button-sm"
          >
            {node.actionLabel}
          </button>
        ) : null}
        {node.dismissId ? (
          <button
            type="button"
            aria-label="Ẩn thông báo"
            onClick={() => dispatchToolEvent(instanceId, "click", node.dismissId!, "")}
            className="grid size-6 place-items-center rounded hover:bg-black/10"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  );
});

export const ConfirmDialogNodeView = memo(function ConfirmDialogNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "confirmdialog" }>;
  instanceId: string;
}) {
  if (!node.open) return null;
  return (
    <ModalLayer
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"
      role="alertdialog"
      label={node.title}
      onEscape={() => dispatchToolEvent(instanceId, "click", node.cancelId, "cancel")}
    >
      <div className="w-full max-w-sm rounded-xl border border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-4 shadow-2xl">
        <h3 className="text-[14px] font-semibold text-[var(--os-theme-text)]">{node.title}</h3>
        <p className="mt-1.5 text-[13px] text-[var(--os-theme-text-muted)]">{node.message}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => dispatchToolEvent(instanceId, "click", node.cancelId, "cancel")}
            className="os-button os-button-outline os-button-sm"
          >
            {node.cancelLabel || "Hủy"}
          </button>
          <button
            type="button"
            onClick={() => dispatchToolEvent(instanceId, "click", node.confirmId, "confirm")}
            className={cn(
              "os-button os-button-sm",
              node.danger ? "os-button-danger" : "os-button-primary",
            )}
          >
            {node.confirmLabel || "Xác nhận"}
          </button>
        </div>
      </div>
    </ModalLayer>
  );
});

export const ProgressRingNodeView = memo(function ProgressRingNodeView({
  node,
}: {
  node: Extract<UINode, { type: "progressring" }>;
}) {
  const size = node.size ?? 64;
  const strokeWidth = node.strokeWidth ?? 6;
  const pct = Math.min(1, Math.max(0, node.value));
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - pct);
  const strokeColor =
    node.tone === "error"
      ? "var(--os-theme-danger)"
      : node.tone === "warn"
        ? "var(--os-theme-warning)"
        : "var(--os-theme-primary)";
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct * 100)}
      className="relative inline-flex items-center justify-center"
      style={{ width: size, height: size, ...(node.modifier ? modifierStyle(node.modifier) : undefined) }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--os-theme-border-soft)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute text-[11px] font-semibold tabular-nums text-[var(--os-theme-text)]">
        {node.label ?? `${Math.round(pct * 100)}%`}
      </span>
    </div>
  );
});
