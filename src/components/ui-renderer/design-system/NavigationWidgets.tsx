"use client";

import { childKey } from "../child-key";
import { memo, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Menu, X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { UINavigationItem, UINode } from "@/runtime/contracts/ui";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { modifierStyle } from "../modifier-style";
import { ModalLayer, useDismiss } from "./overlay";
import { RenderIcon } from "./icons";
import type { RenderChildFn } from "./types";

function groupNavigationItems(items: readonly UINavigationItem[]) {
  const groups: Array<{ label: string; items: UINavigationItem[] }> = [];
  for (const item of items) {
    const label = item.group ?? "";
    const last = groups[groups.length - 1];
    if (last && last.label === label) {
      last.items.push(item);
    } else {
      groups.push({ label, items: [item] });
    }
  }
  return groups;
}

export const SidebarNodeView = memo(function SidebarNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "sidebar" }>;
  instanceId: string;
}) {
  const groups = groupNavigationItems(node.items);
  return (
    <nav
      aria-label={node.title || "Điều hướng"}
      className={cn("os-nav-sidebar", node.collapsed && "os-nav-sidebar-collapsed")}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.title && !node.collapsed ? (
        <div className="px-2 pb-1.5 pt-0.5">
          <div className="truncate text-[14px] font-bold tracking-tight text-[var(--os-theme-text)]">
            {node.title}
          </div>
          {node.subtitle ? (
            <div className="truncate text-[11px] text-[var(--os-theme-text-muted)]">
              {node.subtitle}
            </div>
          ) : null}
        </div>
      ) : null}
      {node.title && !node.collapsed ? (
        <hr className="my-1 border-[var(--os-theme-border-soft)]" />
      ) : null}
      <div className="flex flex-1 flex-col gap-0.5">
        {groups.map((group, gi) => (
          <div key={`${group.label}-${gi}`} className="flex flex-col gap-0.5">
            {group.label && !node.collapsed ? (
              <div className="os-nav-group-label">{group.label}</div>
            ) : null}
            {group.items.map((item, index) => {
              const active = item.id === node.selected;
              return (
                <button
                  key={childKey(group.items, index, "item")}
                  type="button"
                  disabled={item.disabled}
                  aria-current={active ? "page" : undefined}
                  title={node.collapsed ? item.label : undefined}
                  onClick={() => dispatchToolEvent(instanceId, "click", node.id, item.id)}
                  className={cn("os-nav-item", active && "os-nav-item-active", node.collapsed && "justify-center px-0")}
                >
                  <RenderIcon name={item.icon} size={15} className="shrink-0" />
                  {!node.collapsed ? <span className="min-w-0 flex-1 truncate">{item.label}</span> : null}
                  {!node.collapsed && item.badge ? (
                    <span className="os-nav-badge">{item.badge}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {node.footer && !node.collapsed ? (
        <div className="mt-2 border-t border-[var(--os-theme-border-soft)] px-2 pt-2 text-[11px] text-[var(--os-theme-text-muted)]">
          {node.footer}
        </div>
      ) : null}
    </nav>
  );
});

export const NavigationRailNodeView = memo(function NavigationRailNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "navigationrail" }>;
  instanceId: string;
}) {
  return (
    <nav
      aria-label="Thanh điều hướng thu gọn"
      className="os-nav-rail"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.items.map((item, index) => {
        const active = item.id === node.selected;
        return (
          <button
            key={childKey(node.items, index, "item")}
            type="button"
            disabled={item.disabled}
            aria-label={item.label}
            aria-current={active ? "page" : undefined}
            title={item.label}
            onClick={() => dispatchToolEvent(instanceId, "click", node.id, item.id)}
            className={cn(
              "relative flex w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-2 text-[10px] font-medium transition-colors",
              active
                ? "bg-[var(--os-theme-accent-soft)] text-[var(--os-theme-accent)] font-semibold"
                : "text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)] hover:text-[var(--os-theme-text)]",
            )}
          >
            <RenderIcon name={item.icon ?? "layers"} size={16} />
            <span className="max-w-full truncate">{item.label}</span>
            {item.badge ? (
              <span className="absolute right-1 top-1 rounded-full bg-[var(--os-theme-accent)] px-1 text-[9px] font-bold text-white">
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
});

export const BottomNavigationNodeView = memo(function BottomNavigationNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "bottomnavigation" }>;
  instanceId: string;
}) {
  return (
    <nav
      aria-label="Điều hướng dưới cùng"
      className="os-bottom-nav"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.items.map((item, index) => {
        const active = item.id === node.selected;
        return (
          <button
            key={childKey(node.items, index, "item")}
            type="button"
            disabled={item.disabled}
            aria-current={active ? "page" : undefined}
            onClick={() => dispatchToolEvent(instanceId, "click", node.id, item.id)}
            className={cn("os-bottom-nav-item", active && "os-bottom-nav-item-active")}
          >
            <RenderIcon name={item.icon ?? "layers"} size={16} />
            <span className="max-w-full truncate">{item.label}</span>
            {item.badge ? (
              <span className="absolute right-2 top-1 rounded-full bg-[var(--os-theme-accent)] px-1 text-[9px] font-bold leading-tight text-white">
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
});

export const DrawerNodeView = memo(function DrawerNodeView({
  node,
  instanceId,
  renderChild,
}: {
  node: Extract<UINode, { type: "drawer" }>;
  instanceId: string;
  renderChild: RenderChildFn;
}) {
  if (!node.open) return null;
  const side = node.side === "right" ? "right" : "left";
  return (
    <ModalLayer
      className="fixed inset-0 z-50 flex bg-slate-950/35"
      style={{ justifyContent: side === "right" ? "flex-end" : "flex-start" }}
      label={node.title || "Ngăn điều hướng"}
      onEscape={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
      onBackdropClick={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
    >
      <div
        className="flex h-full w-72 max-w-[85vw] flex-col gap-3 border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-3.5 shadow-xl"
        style={{
          borderRightWidth: side === "left" ? 1 : 0,
          borderLeftWidth: side === "right" ? 1 : 0,
          ...(node.modifier ? modifierStyle(node.modifier) : undefined),
        }}
      >
        <div className="flex items-center justify-between border-b border-[var(--os-theme-border-soft)] pb-2">
          <strong className="truncate text-[13px] font-semibold text-[var(--os-theme-text)]">
            {node.title || "Menu"}
          </strong>
          <button
            type="button"
            aria-label="Đóng ngăn"
            onClick={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
            className="grid size-6 place-items-center rounded text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)] hover:text-[var(--os-theme-text)]"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
        <div className="os-scroll flex flex-1 flex-col gap-2 overflow-auto">
          {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "drawer")))}
        </div>
      </div>
    </ModalLayer>
  );
});

export const AppBarNodeView = memo(function AppBarNodeView({
  node,
  instanceId,
  renderChild,
}: {
  node: Extract<UINode, { type: "appbar" }>;
  instanceId: string;
  renderChild: RenderChildFn;
}) {
  return (
    <header
      className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] px-3 py-2"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.menuId ? (
        <button
          type="button"
          aria-label="Mở menu"
          onClick={() => dispatchToolEvent(instanceId, "click", node.menuId!, "")}
          className="grid size-8 shrink-0 place-items-center rounded-lg border border-transparent text-[var(--os-theme-text)] hover:bg-[var(--os-theme-secondary)]"
        >
          <Menu className="size-4" aria-hidden />
        </button>
      ) : null}
      {node.backId ? (
        <button
          type="button"
          aria-label="Quay lại"
          onClick={() => dispatchToolEvent(instanceId, "click", node.backId!, "")}
          className="grid size-8 shrink-0 place-items-center rounded-lg border border-transparent text-[var(--os-theme-text)] hover:bg-[var(--os-theme-secondary)]"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </button>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-bold tracking-tight text-[var(--os-theme-text)]">
          {node.title}
        </div>
        {node.subtitle ? (
          <div className="truncate text-[11px] text-[var(--os-theme-text-muted)]">
            {node.subtitle}
          </div>
        ) : null}
      </div>
      {node.actions && node.actions.length > 0 ? (
        <div className="flex shrink-0 items-center gap-1.5">
          {node.actions.map((action, i) => renderChild(action, childKey(node.actions, i, "appbar-act")))}
        </div>
      ) : null}
    </header>
  );
});

export const MenuBarNodeView = memo(function MenuBarNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "menubar" }>;
  instanceId: string;
}) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const rootRef = useDismiss<HTMLDivElement>(openMenuId !== null, () => setOpenMenuId(null));
  return (
    <div
      ref={rootRef}
      className="relative flex flex-wrap items-center gap-1 rounded-lg border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] px-2 py-1"
      role="menubar"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.menus.map((menu, index) => {
        const isOpen = openMenuId === menu.id;
        return (
          <div key={childKey(node.menus, index, "menu")} className="relative">
            <button
              type="button"
              role="menuitem"
              aria-expanded={isOpen}
              onClick={() => setOpenMenuId(isOpen ? null : menu.id)}
              className={cn(
                "rounded px-2.5 py-1 text-[12px] font-medium text-[var(--os-theme-text)] hover:bg-[var(--os-theme-secondary)]",
                isOpen && "bg-[var(--os-theme-secondary)]",
              )}
            >
              {menu.label}
            </button>
            {isOpen ? (
              <div
                role="menu"
                className="absolute left-0 top-full z-40 mt-1 min-w-44 rounded-lg border border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-1 shadow-lg"
              >
                {menu.items.map((item, index) => (
                  <button
                    key={childKey(menu.items, index, "item")}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenuId(null);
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
      })}
    </div>
  );
});

export const SegmentedControlNodeView = memo(function SegmentedControlNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "segmentedcontrol" }>;
  instanceId: string;
}) {
  return (
    <div
      className="os-segmented"
      role="radiogroup"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.options.map((option, idx) => {
        const active = option === node.value;
        return (
          <button
            key={`${option}#${idx}`}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => dispatchToolEvent(instanceId, "change", node.id, option)}
            className={cn("os-segmented-btn", active && "os-segmented-btn-active")}
          >
            {option}
          </button>
        );
      })}
    </div>
  );
});

export const BreadcrumbNodeView = memo(function BreadcrumbNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "breadcrumb" }>;
  instanceId: string;
}) {
  return (
    <nav aria-label="Đường dẫn" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      <ol className="flex flex-wrap items-center gap-1 text-[12px]">
        {node.items.map((item, idx) => {
          const isLast = idx === node.items.length - 1;
          return (
            <li key={childKey(node.items, idx, "item")} className="inline-flex items-center gap-1">
              {idx > 0 ? <span className="text-[var(--os-theme-text-muted)]">/</span> : null}
              {isLast ? (
                <span className="font-semibold text-[var(--os-theme-text)]" aria-current="page">
                  {item.label}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => node.id && dispatchToolEvent(instanceId, "click", node.id, item.id)}
                  className="rounded px-1 text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)] hover:text-[var(--os-theme-text)]"
                >
                  {item.label}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
});

export const PaginationNodeView = memo(function PaginationNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "pagination" }>;
  instanceId: string;
}) {
  const page = Math.max(1, Math.min(node.totalPages, node.page));
  const go = (next: number) => {
    const safe = Math.max(1, Math.min(node.totalPages, next));
    if (safe !== page) dispatchToolEvent(instanceId, "change", node.id, String(safe));
  };
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--os-theme-text-muted)]"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <span>
        Trang {page} / {node.totalPages}
        {node.totalItems !== undefined ? ` · ${node.totalItems} mục` : ""}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={page <= 1}
          aria-label="Trang trước"
          onClick={() => go(page - 1)}
          className="os-button os-button-outline os-button-sm"
        >
          <ChevronLeft className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          disabled={page >= node.totalPages}
          aria-label="Trang sau"
          onClick={() => go(page + 1)}
          className="os-button os-button-outline os-button-sm"
        >
          <ChevronRight className="size-3.5" aria-hidden />
        </button>
      </div>
    </div>
  );
});

export const StepperNodeView = memo(function StepperNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "stepper" }>;
  instanceId: string;
}) {
  return (
    <ol
      className="flex flex-wrap items-start gap-2"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.steps.map((step, idx) => {
        const done = idx < node.activeStep;
        const active = idx === node.activeStep;
        return (
          <li key={childKey(node.steps, idx, "step")} className="flex min-w-[120px] flex-1 items-start gap-2">
            <button
              type="button"
              onClick={() => node.id && dispatchToolEvent(instanceId, "click", node.id, step.id)}
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold transition-colors",
                done
                  ? "bg-[var(--os-theme-success)] text-white"
                  : active
                    ? "bg-[var(--os-theme-primary)] text-white"
                    : "bg-[var(--os-theme-secondary)] text-[var(--os-theme-text-muted)]",
              )}
            >
              {idx + 1}
            </button>
            <div className="min-w-0">
              <div
                className={cn(
                  "truncate text-[12px]",
                  active ? "font-semibold text-[var(--os-theme-text)]" : "text-[var(--os-theme-text-muted)]",
                )}
              >
                {step.label}
              </div>
              {step.description ? (
                <div className="text-[11px] text-[var(--os-theme-text-muted)]">{step.description}</div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
});
