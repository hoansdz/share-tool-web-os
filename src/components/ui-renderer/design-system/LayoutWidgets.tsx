"use client";

import { childKey } from "../child-key";
import { memo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Menu, X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { UINode } from "@/runtime/contracts/ui";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { modifierStyle } from "../modifier-style";
import { ModalLayer } from "./overlay";
import { RenderIcon } from "./icons";
import type { RenderChildFn } from "./types";

const ALIGN_MAP = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
} as const;

export const StackNodeView = memo(function StackNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "stack" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div
      className="relative grid min-w-0"
      style={{
        alignItems: ALIGN_MAP[node.align ?? "stretch"],
        justifyItems: node.justify ? ALIGN_MAP[node.justify] : "stretch",
        ...(node.modifier ? modifierStyle(node.modifier) : undefined),
      }}
    >
      {node.children.map((child, i) => (
        <div key={childKey(node.children, i, "stack")} style={{ gridArea: "1 / 1" }} className="min-w-0">
          {renderChild(child, childKey(node.children, i, "stack-child"))}
        </div>
      ))}
    </div>
  );
});

export const WrapNodeView = memo(function WrapNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "wrap" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div
      className="flex min-w-0 flex-wrap"
      style={{
        gap: node.gap ?? 8,
        alignItems: ALIGN_MAP[node.align ?? "center"],
        ...(node.modifier ? modifierStyle(node.modifier) : undefined),
      }}
    >
      {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "wrap")))}
    </div>
  );
});

export const CenterNodeView = memo(function CenterNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "center" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div
      className="flex min-w-0 flex-col items-center justify-center text-center"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "center")))}
    </div>
  );
});

export const AlignNodeView = memo(function AlignNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "align" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div
      className="flex min-w-0 flex-col"
      style={{
        alignItems: ALIGN_MAP[node.align ?? "start"],
        justifyContent: node.verticalAlign ? ALIGN_MAP[node.verticalAlign] : undefined,
        ...(node.modifier ? modifierStyle(node.modifier) : undefined),
      }}
    >
      {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "align")))}
    </div>
  );
});

export const BoxNodeView = memo(function BoxNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "box" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div
      className="flex min-w-0 flex-col"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "box")))}
    </div>
  );
});

export const AspectRatioNodeView = memo(function AspectRatioNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "aspectratio" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div
      className="relative w-full overflow-hidden"
      style={{
        aspectRatio: node.ratio,
        ...(node.modifier ? modifierStyle(node.modifier) : undefined),
      }}
    >
      {renderChild(node.child, "aspect-child")}
    </div>
  );
});

export const ResponsiveLayoutNodeView = memo(function ResponsiveLayoutNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "responsivelayout" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div className="min-w-0" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {/* A size without its own layout reuses a larger one, which must not be mounted twice. */}
      <div className={cn("os-resp os-resp-desktop", !node.tablet && "os-resp-tablet", !node.tablet && !node.mobile && "os-resp-mobile")}>
        {renderChild(node.desktop, "resp-desktop")}
      </div>
      {node.tablet ? (
        <div className={cn("os-resp os-resp-tablet", !node.mobile && "os-resp-mobile")}>
          {renderChild(node.tablet, "resp-tablet")}
        </div>
      ) : null}
      {node.mobile ? <div className="os-resp os-resp-mobile">{renderChild(node.mobile, "resp-mobile")}</div> : null}
    </div>
  );
});

export const AdaptiveScaffoldNodeView = memo(function AdaptiveScaffoldNodeView({
  node,
  instanceId,
  renderChild,
}: {
  node: Extract<UINode, { type: "adaptivescaffold" }>;
  instanceId: string;
  renderChild: RenderChildFn;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const selectNav = (navId: string) => {
    setDrawerOpen(false);
    dispatchToolEvent(instanceId, "click", node.id, navId);
  };

  const hasMoreMobileNav = node.navigation.length > 5;
  const mobileNavItems = hasMoreMobileNav ? node.navigation.slice(0, 4) : node.navigation;
  const overflowActive = hasMoreMobileNav && node.navigation.slice(4).some((item) => item.id === node.selected);

  return (
    <div
      className="os-adaptive-root flex min-h-0 min-w-0 flex-1 flex-col"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {/* CSS shows the navigation for the current size. The body is mounted once, so its
          inputs, focus and scroll position survive a resize. */}
      <div className="os-adaptive-layout min-h-0 min-w-0 flex-1 items-stretch">
        {/* Desktop: full Sidebar */}
        <nav aria-label={node.title} className="os-adaptive-desktop os-nav-sidebar">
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
          <hr className="my-1 border-[var(--os-theme-border-soft)]" />
          <div className="flex flex-1 flex-col gap-0.5">
            {node.navigation.map((item, index) => {
              const active = item.id === node.selected;
              return (
                <button
                  key={childKey(node.navigation, index, "item")}
                  type="button"
                  data-nav-id={item.id}
                  disabled={item.disabled}
                  aria-current={active ? "page" : undefined}
                  onClick={() => selectNav(item.id)}
                  className={cn(
                    "os-nav-item",
                    active && (node.activeBar ? "os-nav-item-active os-nav-item-bar" : "os-nav-item-active"),
                  )}
                >
                  <RenderIcon name={item.icon} size={15} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.badge ? <span className="os-nav-badge">{item.badge}</span> : null}
                </button>
              );
            })}
          </div>
          {node.sidebarFooter && node.sidebarFooter.length > 0 ? (
            <div className="os-nav-sidebar-footer mt-auto flex flex-col gap-1 border-t border-[var(--os-theme-border-soft)] pt-2">
              {node.sidebarFooter.map((foot, i) => renderChild(foot, childKey(node.sidebarFooter, i, "sb-foot")))}
            </div>
          ) : null}
        </nav>

        {/* Tablet: NavigationRail */}
        <nav aria-label={node.title} className="os-adaptive-tablet os-nav-rail">
          {node.navigation.map((item, index) => {
            const active = item.id === node.selected;
            return (
              <button
                key={childKey(node.navigation, index, "item")}
                type="button"
                data-nav-id={item.id}
                disabled={item.disabled}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                title={item.label}
                onClick={() => selectNav(item.id)}
                className={cn(
                  "relative flex w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-2 text-[10px] font-medium",
                  active
                    ? "bg-[var(--os-theme-accent-soft)] text-[var(--os-theme-accent)] font-semibold"
                    : "text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)]",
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

        {/* Mobile: AppBar (with drawer button) above the body, BottomNavigation below */}
        <header className="os-adaptive-mobile flex items-center gap-2 rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] px-2.5 py-2">
          <button
            type="button"
            aria-label="Mở điều hướng"
            onClick={() => setDrawerOpen(true)}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--os-theme-text)] hover:bg-[var(--os-theme-secondary)]"
          >
            <Menu className="size-4" aria-hidden />
          </button>
          <div className="min-w-0 flex-1 truncate text-[14px] font-bold text-[var(--os-theme-text)]">
            {node.title}
          </div>
          {node.actions && node.actions.length > 0 ? (
            <div className="flex shrink-0 items-center gap-1">
              {node.actions.map((act, i) => renderChild(act, childKey(node.actions, i, "ad-act")))}
            </div>
          ) : null}
        </header>

        <div className="os-adaptive-main flex min-h-0 min-w-0 flex-1 flex-col gap-2.5">
          {node.topBar ? renderChild(node.topBar, "adaptive-topbar") : null}
          <div className="min-h-0 min-w-0 flex-1">{renderChild(node.body, "adaptive-body")}</div>
        </div>

        <nav aria-label="Điều hướng di động" className="os-adaptive-mobile os-bottom-nav">
          {mobileNavItems.map((item, index) => {
            const active = item.id === node.selected;
            return (
              <button
                key={childKey(mobileNavItems, index, "item")}
                type="button"
                data-nav-id={item.id}
                disabled={item.disabled}
                aria-current={active ? "page" : undefined}
                onClick={() => selectNav(item.id)}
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
          {hasMoreMobileNav ? (
            <button
              type="button"
              aria-label="Thêm mục điều hướng"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
              className={cn("os-bottom-nav-item", overflowActive && "os-bottom-nav-item-active")}
            >
              <Menu className="size-4" aria-hidden />
              <span className="max-w-full truncate">Thêm</span>
            </button>
          ) : null}
        </nav>
      </div>

      {node.bottomBar ? (
        <div className="os-adaptive-bottombar shrink-0">
          {renderChild(node.bottomBar, "adaptive-bottombar")}
        </div>
      ) : null}

      {drawerOpen ? (
        <ModalLayer
          className="fixed inset-0 z-50 flex bg-slate-950/35"
          label={node.title}
          onEscape={() => setDrawerOpen(false)}
        >
          <div className="flex h-full w-72 max-w-[85vw] flex-col gap-2 bg-[var(--os-theme-surface)] p-3 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--os-theme-border-soft)] pb-2">
              <strong className="truncate text-[14px] font-bold text-[var(--os-theme-text)]">
                {node.title}
              </strong>
              <button
                type="button"
                aria-label="Đóng điều hướng"
                onClick={() => setDrawerOpen(false)}
                className="grid size-7 place-items-center rounded text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)]"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <div className="flex flex-col gap-1">
              {node.navigation.map((item, index) => {
                const active = item.id === node.selected;
                return (
                  <button
                    key={childKey(node.navigation, index, "item")}
                    type="button"
                    data-nav-id={item.id}
                    disabled={item.disabled}
                    onClick={() => selectNav(item.id)}
                    className={cn("os-nav-item", active && "os-nav-item-active")}
                  >
                    <RenderIcon name={item.icon} size={15} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.badge ? <span className="os-nav-badge">{item.badge}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng nền"
            className="flex-1 bg-transparent"
            onClick={() => setDrawerOpen(false)}
          />
        </ModalLayer>
      ) : null}
    </div>
  );
});

export const ResizableSplitNodeView = memo(function ResizableSplitNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "resizablesplit" }>;
  renderChild: RenderChildFn;
}) {
  const vertical = node.direction === "vertical";
  const minRatio = node.minRatio ?? 15;
  const maxRatio = node.maxRatio ?? 85;
  const requested = Math.min(maxRatio, Math.max(minRatio, node.ratio ?? 30));
  const [ratio, setRatio] = useState(requested);
  // Follow the app when it asks for another ratio; otherwise keep what the user dragged.
  const [lastRequested, setLastRequested] = useState(requested);
  if (requested !== lastRequested) {
    setLastRequested(requested);
    setRatio(requested);
  }
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const raw = vertical
      ? ((clientY - rect.top) / Math.max(1, rect.height)) * 100
      : ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    setRatio(Math.min(maxRatio, Math.max(minRatio, raw)));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    updateFromPointer(e.clientX, e.clientY);
  };
  const onPointerUp = () => {
    dragging.current = false;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = 3;
    if ((!vertical && e.key === "ArrowLeft") || (vertical && e.key === "ArrowUp")) {
      e.preventDefault();
      setRatio((r) => Math.max(minRatio, r - step));
    }
    if ((!vertical && e.key === "ArrowRight") || (vertical && e.key === "ArrowDown")) {
      e.preventDefault();
      setRatio((r) => Math.min(maxRatio, r + step));
    }
  };

  return (
    <div
      ref={containerRef}
      className={cn("flex min-w-0", vertical ? "flex-col" : "os-rsplit-horizontal flex-row")}
      style={{
        gap: Math.max(0, (node.gap ?? 8) - 4),
        // A ratio only works against a definite height, so stacked panes need `height`.
        ...(node.height ? (vertical ? { height: node.height } : { minHeight: node.height }) : {}),
        ...(node.modifier ? modifierStyle(node.modifier) : undefined),
      }}
    >
      <div
        className={cn("os-rsplit-first min-w-0", vertical && "os-scroll min-h-0 overflow-auto")}
        style={
          vertical
            ? { flex: `0 0 ${ratio}%` }
            : {
                flex: `0 0 ${ratio}%`,
                ...(node.minFirstWidth ?? node.first.modifier?.minWidth !== undefined
                  ? { minWidth: node.minFirstWidth ?? node.first.modifier?.minWidth }
                  : {}),
                ...(node.maxFirstWidth ?? node.first.modifier?.maxWidth !== undefined
                  ? { maxWidth: node.maxFirstWidth ?? node.first.modifier?.maxWidth }
                  : {}),
              }
        }
      >
        {renderChild(node.first, "rsplit-first")}
      </div>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation={vertical ? "horizontal" : "vertical"}
        aria-label="Kéo để thay đổi kích thước"
        aria-valuemin={minRatio}
        aria-valuemax={maxRatio}
        aria-valuenow={Math.round(ratio)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        className={cn("os-resize-handle", vertical && "os-resize-handle-vertical")}
      >
        <span className="os-resize-grip" aria-hidden />
      </div>
      <div className={cn("min-w-0 flex-1", vertical && "os-scroll min-h-0 overflow-auto")}>{renderChild(node.second, "rsplit-second")}</div>
    </div>
  );
});

export const SectionNodeView = memo(function SectionNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "section" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <section
      className="flex min-w-0 flex-col gap-2.5"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--os-theme-border-soft)] pb-1.5">
        <div className="min-w-0">
          <h3 className="truncate text-[14px] font-semibold text-[var(--os-theme-text)]">
            {node.title}
          </h3>
          {node.subtitle ? (
            <p className="truncate text-[11.5px] text-[var(--os-theme-text-muted)]">
              {node.subtitle}
            </p>
          ) : null}
        </div>
        {node.actions && node.actions.length > 0 ? (
          <div className="flex shrink-0 items-center gap-1.5">
            {node.actions.map((act, i) => renderChild(act, childKey(node.actions, i, "sec-act")))}
          </div>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "sec")))}
      </div>
    </section>
  );
});

export const StickyHeaderNodeView = memo(function StickyHeaderNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "stickyheader" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div
      className="sticky z-20 bg-[var(--os-theme-background)]/95 py-1.5 backdrop-blur-sm"
      style={{
        top: node.offset ?? 0,
        ...(node.modifier ? modifierStyle(node.modifier) : undefined),
      }}
    >
      {node.children.map((child, i) => renderChild(child, childKey(node.children, i, "sticky")))}
    </div>
  );
});
