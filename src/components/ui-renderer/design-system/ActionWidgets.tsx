"use client";

import { childKey } from "../child-key";
import { memo, useState } from "react";
import { ChevronDown, ExternalLink, MoreVertical, X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { UINode } from "@/runtime/contracts/ui";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { modifierStyle } from "../modifier-style";
import { useDismiss } from "./overlay";
import { RenderIcon } from "./icons";
import { buttonSizeClass, buttonToneClass, type RenderChildFn } from "./types";

export const ButtonGroupNodeView = memo(function ButtonGroupNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "buttongroup" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div
      role="group"
      className={cn(
        "inline-flex max-w-full flex-wrap items-center",
        node.attached && "overflow-hidden rounded-lg border border-[var(--os-theme-border)] [&>button]:rounded-none [&>button]:border-0",
      )}
      style={{
        gap: node.attached ? 1 : (node.gap ?? 6),
        ...(node.modifier ? modifierStyle(node.modifier) : undefined),
      }}
    >
      {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "btngrp")))}
    </div>
  );
});

export const DropdownButtonNodeView = memo(function DropdownButtonNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "dropdownbutton" }>;
  instanceId: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  return (
    <div
      ref={rootRef}
      className="relative inline-flex"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <button
        type="button"
        disabled={node.disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className={cn("os-button inline-flex items-center gap-1.5", buttonToneClass(node.tone))}
      >
        <RenderIcon name={node.icon} size={14} />
        <span>{node.label}</span>
        <ChevronDown className="size-3.5" aria-hidden />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute left-0 top-full z-40 mt-1 min-w-44 rounded-lg border border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-1 shadow-lg"
        >
          {node.items.map((item, index) => (
            <button
              key={childKey(node.items, index, "item")}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                dispatchToolEvent(instanceId, "click", node.id, item.id);
              }}
              className={cn(
                "flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-[12.5px] hover:bg-[var(--os-theme-secondary)]",
                item.danger ? "text-[var(--os-theme-danger)]" : "text-[var(--os-theme-text)]",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
});

export const SplitButtonNodeView = memo(function SplitButtonNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "splitbutton" }>;
  instanceId: string;
}) {
  const [open, setOpen] = useState(false);
  const toneCls = buttonToneClass(node.tone);
  const rootRef = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  return (
    <div
      ref={rootRef}
      className="relative inline-flex"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <div className="inline-flex overflow-hidden rounded-lg">
        <button
          type="button"
          disabled={node.disabled}
          onClick={() => dispatchToolEvent(instanceId, "click", node.id, "")}
          className={cn("os-button rounded-r-none", toneCls)}
        >
          {node.label}
        </button>
        <button
          type="button"
          disabled={node.disabled}
          aria-label="Mở menu tùy chọn"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn("os-button rounded-l-none border-l border-white/20 px-2", toneCls)}
        >
          <ChevronDown className="size-3.5" aria-hidden />
        </button>
      </div>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-40 mt-1 min-w-44 rounded-lg border border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-1 shadow-lg"
        >
          {node.items.map((item, index) => (
            <button
              key={childKey(node.items, index, "item")}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                dispatchToolEvent(instanceId, "click", node.id, item.id);
              }}
              className={cn(
                "flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-[12.5px] hover:bg-[var(--os-theme-secondary)]",
                item.danger ? "text-[var(--os-theme-danger)]" : "text-[var(--os-theme-text)]",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
});

export const IconButtonNodeView = memo(function IconButtonNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "iconbutton" }>;
  instanceId: string;
}) {
  return (
    <button
      type="button"
      disabled={node.disabled || node.loading}
      aria-label={node.label}
      title={node.label}
      onClick={() => dispatchToolEvent(instanceId, "click", node.id, "")}
      className={cn(
        "os-button inline-flex shrink-0 items-center justify-center p-0",
        buttonToneClass(node.tone ?? "ghost"),
        buttonSizeClass(node.size),
        node.size === "sm" ? "size-7" : node.size === "lg" ? "size-10" : "size-8",
      )}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.loading ? (
        <span className="os-spinner size-3.5" aria-hidden />
      ) : (
        <RenderIcon name={node.icon} size={node.size === "sm" ? 13 : node.size === "lg" ? 18 : 15} />
      )}
    </button>
  );
});

export const FabNodeView = memo(function FabNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "fab" }>;
  instanceId: string;
}) {
  const posClass =
    node.position === "bottom-left"
      ? "fixed bottom-4 left-4 z-40"
      : node.position === "inline"
        ? "relative"
        : "fixed bottom-4 right-4 z-40";
  return (
    <button
      type="button"
      aria-label={node.label || "Tạo mới"}
      onClick={() => dispatchToolEvent(instanceId, "click", node.id, "")}
      className={cn(
        "os-button inline-flex items-center gap-2 rounded-full px-4 py-2.5 shadow-lg",
        buttonToneClass(node.tone ?? "primary"),
        posClass,
      )}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <RenderIcon name={node.icon ?? "plus"} size={16} />
      {node.label ? <span>{node.label}</span> : null}
    </button>
  );
});

export const ToggleButtonNodeView = memo(function ToggleButtonNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "togglebutton" }>;
  instanceId: string;
}) {
  return (
    <button
      type="button"
      disabled={node.disabled}
      aria-pressed={node.pressed}
      onClick={() => dispatchToolEvent(instanceId, "change", node.id, node.pressed ? "0" : "1")}
      className={cn(
        "os-button inline-flex items-center gap-1.5",
        node.pressed ? "os-button-primary" : "os-button-outline",
      )}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <RenderIcon name={node.icon} size={14} />
      <span>{node.label}</span>
    </button>
  );
});

export const LinkNodeView = memo(function LinkNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "link" }>;
  instanceId: string;
}) {
  const safeHref =
    node.href && (node.href.startsWith("https://") || node.href.startsWith("http://"))
      ? node.href
      : undefined;
  if (safeHref && !node.disabled) {
    return (
      <a
        href={safeHref}
        target={node.external === false ? undefined : "_blank"}
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--os-theme-primary)] underline underline-offset-2 hover:opacity-80"
        style={node.modifier ? modifierStyle(node.modifier) : undefined}
      >
        <span>{node.label}</span>
        {node.external === false ? null : <ExternalLink className="size-3" aria-hidden />}
      </a>
    );
  }
  return (
    <button
      type="button"
      disabled={node.disabled}
      onClick={() => node.id && dispatchToolEvent(instanceId, "click", node.id, node.href ?? "")}
      className="os-button os-button-link"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.label}
    </button>
  );
});

export const ChipNodeView = memo(function ChipNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "chip" }>;
  instanceId: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-medium transition-colors",
        node.selected
          ? "border-[var(--os-theme-accent)] bg-[var(--os-theme-accent-soft)] text-[var(--os-theme-accent)]"
          : "border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] text-[var(--os-theme-text)]",
      )}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.id ? (
        <button
          type="button"
          onClick={() => dispatchToolEvent(instanceId, "click", node.id!, node.label)}
          className="inline-flex items-center gap-1 bg-transparent text-inherit"
        >
          <RenderIcon name={node.icon} size={12} />
          <span>{node.label}</span>
        </button>
      ) : (
        <span>{node.label}</span>
      )}
      {node.removable && node.id ? (
        <button
          type="button"
          aria-label={`Xóa ${node.label}`}
          onClick={() => dispatchToolEvent(instanceId, "click", `${node.id}:remove`, node.label)}
          className="grid size-3.5 place-items-center rounded-full hover:bg-black/10"
        >
          <X className="size-2.5" aria-hidden />
        </button>
      ) : null}
    </span>
  );
});

export const ActionMenuNodeView = memo(function ActionMenuNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "actionmenu" }>;
  instanceId: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  return (
    <div
      ref={rootRef}
      className="relative inline-flex"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <button
        type="button"
        aria-label={node.label || "Menu thao tác"}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className="os-button os-button-ghost os-button-sm px-1.5"
      >
        <MoreVertical className="size-4" aria-hidden />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-40 mt-1 min-w-40 rounded-lg border border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-1 shadow-lg"
        >
          {node.items.map((item, index) => (
            <button
              key={childKey(node.items, index, "item")}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                dispatchToolEvent(instanceId, "click", node.id, item.id);
              }}
              className={cn(
                "flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--os-theme-secondary)]",
                item.danger ? "text-[var(--os-theme-danger)]" : "text-[var(--os-theme-text)]",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
});

export const TooltipNodeView = memo(function TooltipNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "tooltip" }>;
  renderChild: RenderChildFn;
}) {
  const posStyle =
    node.position === "bottom"
      ? { top: "calc(100% + 6px)", left: "50%", transform: "translateX(-50%)" }
      : node.position === "left"
        ? { right: "calc(100% + 6px)", top: "50%", transform: "translateY(-50%)" }
        : node.position === "right"
          ? { left: "calc(100% + 6px)", top: "50%", transform: "translateY(-50%)" }
          : { bottom: "calc(100% + 6px)", left: "50%", transform: "translateX(-50%)" };
  return (
    <span className="os-tooltip-wrap">
      {renderChild(node.child, "tooltip-child")}
      <span role="tooltip" className="os-tooltip-bubble" style={posStyle}>
        {node.text}
      </span>
    </span>
  );
});
