import type { AutolangNativeFunc } from "autolang-compiler";
import { asNumber, asString, asStringList } from "./native-spec";
import { buildCleanModifier } from "./ui-api";
import { isWidgetHandle, NOOP_WIDGET_HANDLE, type WidgetHandlePool } from "./widget-handles";

type AllocFn = (node: Record<string, unknown>, modifierRaw?: string) => string;

function resolveJsonArray(pool: WidgetHandlePool, rawItems: string[]): unknown[] {
  return rawItems.map((raw) => {
    try {
      return pool.resolveNode(raw);
    } catch {
      return raw;
    }
  });
}

/** Menu entries may be `MenuItem(...)` handles or plain strings; a string is both the label and the value sent to onSelect. */
function resolveMenuItems(pool: WidgetHandlePool, rawItems: string[]): unknown[] {
  return resolveJsonArray(pool, rawItems).map((item) => (typeof item === "string" ? { id: item, label: item } : item));
}

/** Columns may be `GridColumn(...)` handles or plain labels. Keys must be unique, so a repeated label gets its position added. */
function resolveGridColumns(pool: WidgetHandlePool, rawItems: string[]): unknown[] {
  const seen = new Set<string>();
  return rawItems.map((raw, index) => {
    const col = isWidgetHandle(raw) ? (pool.resolveNode(raw) as Record<string, unknown> | null) : { key: raw, label: raw };
    if (!col) return { key: `c${index}`, label: " " };
    let key = (String(col.key ?? "") || `c${index}`).slice(0, 60);
    if (seen.has(key)) key = `${key}-${index}`;
    seen.add(key);
    return { ...col, key, label: String(col.label ?? "") || " " };
  });
}

function parseJsonOr<T>(raw: string, fallback: T): T {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return fallback;
  }
}

/**
 * Host-side WidgetHandlePool builders for WebOS Design System widgets.
 * All intermediate nodes stay as JS objects in `pool` across the WASM boundary.
 */
export function createDesignSystemUiMethods(
  pool: WidgetHandlePool,
  alloc: AllocFn,
): Record<string, AutolangNativeFunc> {
  return {
    // Extended Button & Input
    ui_button_ext: (id, label, tone = "primary", disabled = 0, loading = 0, icon = "", size = "md", modifier = "") => {
      const node: Record<string, unknown> = {
        type: "button",
        id: asString(id),
        label: asString(label),
        tone: asString(tone) || "primary",
      };
      if (asNumber(disabled) === 1) node.disabled = true;
      if (asNumber(loading) === 1) node.loading = true;
      const ic = asString(icon);
      if (ic) node.icon = ic;
      const sz = asString(size);
      if (sz === "sm" || sz === "lg") node.size = sz;
      return alloc(node, asString(modifier));
    },
    ui_input_ext: (
      id,
      label,
      value,
      placeholder = "",
      required = 0,
      disabled = 0,
      error = "",
      helperText = "",
      maxLength = 0,
      prefixIcon = "",
      suffixIcon = "",
      modifier = "",
    ) => {
      const node: Record<string, unknown> = {
        type: "input",
        id: asString(id),
        label: asString(label),
        value: asString(value),
        placeholder: asString(placeholder),
      };
      if (asNumber(required) === 1) node.required = true;
      if (asNumber(disabled) === 1) node.disabled = true;
      const err = asString(error);
      if (err) node.error = err;
      const helper = asString(helperText);
      if (helper) node.helperText = helper;
      const ml = Math.trunc(asNumber(maxLength));
      if (ml > 0) node.maxLength = ml;
      const pi = asString(prefixIcon);
      if (pi) node.prefixIcon = pi;
      const si = asString(suffixIcon);
      if (si) node.suffixIcon = si;
      return alloc(node, asString(modifier));
    },

    // Modifier(...): the base keys in their original order, then the layout/interaction keys.
    ui_modifier_ext: (
      padding = -1, fill = -1, width = -1, rounded = -1, align = "", background = "", color = "", textAlign = "",
      fontSize = -1, fontWeight = "", height = -1, margin = -1, border = -1, borderColor = "", shadow = -1, opacity = -1,
      fillMaxWidth = false, fillMaxHeight = false, aspectRatio = -1,
      minWidth = -1, maxWidth = -1, minHeight = -1, maxHeight = -1, paddingHorizontal = -1, paddingVertical = -1,
      overflow = "", cursor = "", visible = 1, disabled = 0, fontFamily = "", noWrap = 0,
    ) => {
      if (pool.isSkipAlloc()) return "";
      const bounded = (value: unknown, max: number, min = 0) => {
        const n = Math.trunc(asNumber(value));
        return asNumber(value) >= 0 ? Math.min(max, Math.max(min, n)) : undefined;
      };
      const text = (value: unknown) => asString(value) || undefined;
      const alpha = asNumber(opacity);
      const aspect = asNumber(aspectRatio);
      // "visible" and "default" are the CSS defaults; sending them would override a widget's own scrolling or pointer.
      const ov = asString(overflow);
      const cu = asString(cursor);
      const clean = buildCleanModifier({
        padding: bounded(padding, 64),
        fill: bounded(fill, 4),
        width: bounded(width, 2000),
        rounded: bounded(rounded, 999),
        align: text(align),
        background: text(background),
        color: text(color),
        textAlign: text(textAlign),
        fontSize: bounded(fontSize, 120, 8),
        fontWeight: text(fontWeight),
        height: bounded(height, 2000),
        margin: bounded(margin, 64),
        border: bounded(border, 16),
        borderColor: text(borderColor),
        shadow: bounded(shadow, 64),
        opacity: alpha >= 0 ? Math.min(1, alpha) : undefined,
        fillMaxWidth: Boolean(fillMaxWidth) || undefined,
        fillMaxHeight: Boolean(fillMaxHeight) || undefined,
        aspectRatio: aspect > 0 ? Math.min(100, Math.max(0.01, aspect)) : undefined,
        minWidth: bounded(minWidth, 2000),
        maxWidth: bounded(maxWidth, 2000),
        minHeight: bounded(minHeight, 2000),
        maxHeight: bounded(maxHeight, 2000),
        paddingHorizontal: bounded(paddingHorizontal, 64),
        paddingVertical: bounded(paddingVertical, 64),
        overflow: ov && ov !== "visible" ? ov : undefined,
        cursor: cu && cu !== "default" ? cu : undefined,
        visible: asNumber(visible) === 0 ? false : undefined,
        disabled: asNumber(disabled) === 1 || undefined,
        fontFamily: text(fontFamily),
        noWrap: asNumber(noWrap) === 1 || undefined,
      });
      return Object.keys(clean).length === 0 ? "" : pool.alloc(clean);
    },

    // 1. Navigation helpers & nodes
    ui_nav_item: (id, label, icon = "", badge = "", group = "", disabled = 0) => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      const out: Record<string, unknown> = { id: asString(id), label: asString(label) };
      const ic = asString(icon);
      const bg = asString(badge);
      const gr = asString(group);
      if (ic) out.icon = ic;
      if (bg) out.badge = bg;
      if (gr) out.group = gr;
      if (asNumber(disabled) === 1) out.disabled = true;
      return pool.alloc(out);
    },
    ui_sidebar: (id, title, subtitle, selected, items, collapsed = 0, footer = "", modifier = "") => {
      const node: Record<string, unknown> = {
        type: "sidebar",
        id: asString(id),
        selected: asString(selected),
        items: resolveJsonArray(pool, asStringList(items)),
      };
      const t = asString(title);
      const st = asString(subtitle);
      const ft = asString(footer);
      if (t) node.title = t;
      if (st) node.subtitle = st;
      if (ft) node.footer = ft;
      if (asNumber(collapsed) === 1) node.collapsed = true;
      return alloc(node, asString(modifier));
    },
    ui_nav_rail: (id, selected, items, modifier = "") =>
      alloc(
        {
          type: "navigationrail",
          id: asString(id),
          selected: asString(selected),
          items: resolveJsonArray(pool, asStringList(items)),
        },
        asString(modifier),
      ),
    ui_bottom_nav: (id, selected, items, modifier = "") =>
      alloc(
        {
          type: "bottomnavigation",
          id: asString(id),
          selected: asString(selected),
          items: resolveJsonArray(pool, asStringList(items)),
        },
        asString(modifier),
      ),
    ui_drawer: (title, closeId, open, side, children, modifier = "") =>
      alloc(
        {
          type: "drawer",
          title: asString(title),
          closeId: asString(closeId),
          open: asNumber(open) === 1,
          side: asString(side) === "right" ? "right" : "left",
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_appbar: (title, subtitle, backId, menuId, actions, modifier = "") => {
      const node: Record<string, unknown> = { type: "appbar", title: asString(title) };
      const st = asString(subtitle);
      const bid = asString(backId);
      const mid = asString(menuId);
      if (st) node.subtitle = st;
      if (bid) node.backId = bid;
      if (mid) node.menuId = mid;
      const acts = asStringList(actions);
      if (acts.length > 0) node.actions = pool.resolveChildren(acts);
      return alloc(node, asString(modifier));
    },
    ui_menu_def: (id, label, items) => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      return pool.alloc({
        id: asString(id),
        label: asString(label),
        items: resolveJsonArray(pool, asStringList(items)),
      });
    },
    ui_menubar: (id, menus, modifier = "") => {
      pool.trackMenu(asString(id));
      return alloc(
        { type: "menubar", id: asString(id), menus: resolveJsonArray(pool, asStringList(menus)) },
        asString(modifier),
      );
    },
    ui_segmented: (id, options, value, modifier = "") =>
      alloc(
        {
          type: "segmentedcontrol",
          id: asString(id),
          options: asStringList(options),
          value: asString(value),
        },
        asString(modifier),
      ),
    ui_breadcrumb_item: (id, label) => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      return pool.alloc({ id: asString(id), label: asString(label) });
    },
    ui_breadcrumb: (id, items, modifier = "") => {
      const bid = asString(id);
      return alloc(
        {
          type: "breadcrumb",
          ...(bid ? { id: bid } : {}),
          items: resolveJsonArray(pool, asStringList(items)),
        },
        asString(modifier),
      );
    },
    ui_pagination: (id, page, totalPages, pageSize = 0, totalItems = -1, modifier = "") => {
      const node: Record<string, unknown> = {
        type: "pagination",
        id: asString(id),
        page: Math.max(1, Math.trunc(asNumber(page))),
        totalPages: Math.max(1, Math.trunc(asNumber(totalPages))),
      };
      const ps = Math.trunc(asNumber(pageSize));
      const ti = Math.trunc(asNumber(totalItems));
      if (ps > 0) node.pageSize = ps;
      if (ti >= 0) node.totalItems = ti;
      return alloc(node, asString(modifier));
    },
    ui_step_item: (id, label, description = "") => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      const out: Record<string, unknown> = { id: asString(id), label: asString(label) };
      const desc = asString(description);
      if (desc) out.description = desc;
      return pool.alloc(out);
    },
    ui_stepper: (id, steps, activeStep, modifier = "") => {
      const sid = asString(id);
      return alloc(
        {
          type: "stepper",
          ...(sid ? { id: sid } : {}),
          steps: resolveJsonArray(pool, asStringList(steps)),
          activeStep: Math.max(0, Math.trunc(asNumber(activeStep))),
        },
        asString(modifier),
      );
    },

    // 2. Layout
    ui_stack: (children, align = "stretch", justify = "start", modifier = "") =>
      alloc(
        {
          type: "stack",
          align: asString(align) || "stretch",
          justify: asString(justify) || "start",
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_wrap: (children, gap = 8, align = "center", modifier = "") =>
      alloc(
        {
          type: "wrap",
          gap: Math.max(0, Math.min(32, Math.trunc(asNumber(gap)))),
          align: asString(align) || "center",
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_center: (children, modifier = "") =>
      alloc(
        { type: "center", children: pool.resolveChildren(asStringList(children)) },
        asString(modifier),
      ),
    ui_align: (children, align = "start", verticalAlign = "start", modifier = "") =>
      alloc(
        {
          type: "align",
          align: asString(align) || "start",
          verticalAlign: asString(verticalAlign) || "start",
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_box: (children, modifier = "") =>
      alloc(
        { type: "box", children: pool.resolveChildren(asStringList(children)) },
        asString(modifier),
      ),
    ui_aspect_ratio: (ratio, child, modifier = "") =>
      alloc(
        {
          type: "aspectratio",
          ratio: Math.max(0.1, Math.min(20, asNumber(ratio) || 1)),
          child: pool.resolveNode(asString(child)),
        },
        asString(modifier),
      ),
    ui_responsive_layout: (desktop, tablet = "", mobile = "", modifier = "") => {
      const node: Record<string, unknown> = {
        type: "responsivelayout",
        desktop: pool.resolveNode(asString(desktop)),
      };
      const t = asString(tablet);
      const m = asString(mobile);
      if (t) node.tablet = pool.resolveNode(t);
      if (m) node.mobile = pool.resolveNode(m);
      return alloc(node, asString(modifier));
    },
    ui_modal_ext: (title, closeId, open = 0, children = [], footer = [], maxWidth = 0, maxHeight = "", scrollable = 1, modifier = "") => {
      const node: Record<string, unknown> = {
        type: "modal",
        title: asString(title),
        closeId: asString(closeId),
        open: asNumber(open) === 1,
        children: pool.resolveChildren(asStringList(children)),
      };
      const foot = asStringList(footer);
      if (foot.length > 0) node.footer = pool.resolveChildren(foot);
      const mw = Math.trunc(asNumber(maxWidth));
      if (mw >= 200 && mw <= 1400) node.maxWidth = mw;
      const mh = asString(maxHeight).trim();
      if (/^\d{1,4}(?:px|vh|%|rem)$/.test(mh)) node.maxHeight = mh;
      if (asNumber(scrollable) === 0) node.scrollable = false;
      return alloc(node, asString(modifier));
    },
    ui_textarea_ext: (id, label, value, rows = 8, placeholder = "", error = "", helperText = "", disabled = 0, readOnly = 0, monospace = 0, dark = 0, modifier = "") => {
      const node: Record<string, unknown> = {
        type: "textarea",
        id: asString(id),
        value: asString(value),
        rows: Math.max(2, Math.min(40, Math.trunc(asNumber(rows)))),
      };
      if (asString(label)) node.label = asString(label);
      if (asString(placeholder)) node.placeholder = asString(placeholder);
      if (asString(error)) node.error = asString(error);
      if (asString(helperText)) node.helperText = asString(helperText);
      if (asNumber(disabled) === 1) node.disabled = true;
      if (asNumber(readOnly) === 1) node.readOnly = true;
      if (asNumber(monospace) === 1) node.monospace = true;
      if (asNumber(dark) === 1) node.dark = true;
      return alloc(node, asString(modifier));
    },
    ui_statusbar_ext: (items = [], rightItems = [], dotColor = "", modifier = "") => {
      const node: Record<string, unknown> = {
        type: "statusbar",
        items: asStringList(items),
      };
      const ri = asStringList(rightItems);
      if (ri.length > 0) node.rightItems = ri;
      const dc = asString(dotColor);
      if (dc) node.dotColor = dc;
      return alloc(node, asString(modifier));
    },
    ui_row_ext: (id = "", gap = 8, noWrap = 0, clickable = 0, children = [], modifier = "") => {
      const node: Record<string, unknown> = {
        type: "row",
        gap: Math.max(0, Math.min(32, Math.trunc(asNumber(gap)))),
        children: pool.resolveChildren(asStringList(children)),
      };
      if (asString(id)) node.id = asString(id);
      if (asNumber(noWrap) === 1) node.noWrap = true;
      if (asNumber(clickable) === 1) node.clickable = true;
      return alloc(node, asString(modifier));
    },
    ui_column_ext: (id = "", gap = 10, clickable = 0, children = [], modifier = "") => {
      const node: Record<string, unknown> = {
        type: "column",
        gap: Math.max(0, Math.min(32, Math.trunc(asNumber(gap)))),
        children: pool.resolveChildren(asStringList(children)),
      };
      if (asString(id)) node.id = asString(id);
      if (asNumber(clickable) === 1) node.clickable = true;
      return alloc(node, asString(modifier));
    },
    ui_card_ext: (id = "", title = "", subtitle = "", clickable = 0, children = [], modifier = "") => {
      const node: Record<string, unknown> = {
        type: "card",
        children: pool.resolveChildren(asStringList(children)),
      };
      if (asString(id)) node.id = asString(id);
      if (asString(title)) node.title = asString(title);
      if (asString(subtitle)) node.subtitle = asString(subtitle);
      if (asNumber(clickable) === 1) node.clickable = true;
      return alloc(node, asString(modifier));
    },
    ui_toolbar_ext: (gap = 8, noWrap = 0, children = [], modifier = "") => {
      const node: Record<string, unknown> = {
        type: "toolbar",
        gap: Math.max(0, Math.min(24, Math.trunc(asNumber(gap)))),
        children: pool.resolveChildren(asStringList(children)),
      };
      if (asNumber(noWrap) === 1) node.noWrap = true;
      return alloc(node, asString(modifier));
    },
    ui_editor_action: (label, snippet, icon = "", tooltip = "") => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      const out: Record<string, unknown> = {
        label: asString(label),
        snippet: asString(snippet),
      };
      if (asString(icon)) out.icon = asString(icon);
      if (asString(tooltip)) out.tooltip = asString(tooltip);
      return pool.alloc(out);
    },

    ui_adaptive_scaffold: (id, title, subtitle, navigation, selected, body, topBar = "", bottomBar = "", actions = [], sidebarFooter = [], activeBar = 0, modifier = "") => {
      const node: Record<string, unknown> = {
        type: "adaptivescaffold",
        id: asString(id),
        title: asString(title),
        navigation: resolveJsonArray(pool, asStringList(navigation)),
        selected: asString(selected),
        body: pool.resolveNode(asString(body)),
      };
      const st = asString(subtitle);
      const tb = asString(topBar);
      const bb = asString(bottomBar);
      if (st) node.subtitle = st;
      if (tb) node.topBar = pool.resolveNode(tb);
      if (bb) node.bottomBar = pool.resolveNode(bb);
      const acts = asStringList(actions);
      if (acts.length > 0) node.actions = pool.resolveChildren(acts);
      const sf = asStringList(sidebarFooter);
      if (sf.length > 0) node.sidebarFooter = pool.resolveChildren(sf);
      if (asNumber(activeBar) === 1) node.activeBar = true;
      return alloc(node, asString(modifier));
    },
    ui_resizable_split: (first, second, ratio = 30, direction = "horizontal", height = 460, gap = 8, minFirstWidth = 0, maxFirstWidth = 0, modifier = "") => {
      const node: Record<string, unknown> = {
        type: "resizablesplit",
        direction: asString(direction) === "vertical" ? "vertical" : "horizontal",
        ratio: Math.max(10, Math.min(90, Math.trunc(asNumber(ratio)))),
        height: Math.max(120, Math.min(1200, Math.trunc(asNumber(height)))),
        gap: Math.max(0, Math.min(32, Math.trunc(asNumber(gap)))),
        first: pool.resolveNode(asString(first)),
        second: pool.resolveNode(asString(second)),
      };
      const minW = Math.trunc(asNumber(minFirstWidth));
      const maxW = Math.trunc(asNumber(maxFirstWidth));
      if (minW >= 80 && minW <= 1200) node.minFirstWidth = minW;
      if (maxW >= 120 && maxW <= 1600) node.maxFirstWidth = maxW;
      return alloc(node, asString(modifier));
    },
    ui_section: (title, subtitle, children, actions = [], modifier = "") => {
      const node: Record<string, unknown> = {
        type: "section",
        title: asString(title),
        children: pool.resolveChildren(asStringList(children)),
      };
      const st = asString(subtitle);
      if (st) node.subtitle = st;
      const acts = asStringList(actions);
      if (acts.length > 0) node.actions = pool.resolveChildren(acts);
      return alloc(node, asString(modifier));
    },
    ui_sticky_header: (children, offset = 0, modifier = "") =>
      alloc(
        {
          type: "stickyheader",
          offset: Math.max(0, Math.min(200, Math.trunc(asNumber(offset)))),
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),

    // 3. Actions
    ui_icon: (name, size = 16, color = "", label = "", modifier = "") => {
      const node: Record<string, unknown> = {
        type: "icon",
        name: asString(name),
        size: Math.max(10, Math.min(96, Math.trunc(asNumber(size)))),
      };
      const c = asString(color);
      const l = asString(label);
      if (c) node.color = c;
      if (l) node.label = l;
      return alloc(node, asString(modifier));
    },
    ui_icon_button: (id, icon, label, tone = "ghost", size = "md", disabled = 0, loading = 0, modifier = "") =>
      alloc(
        {
          type: "iconbutton",
          id: asString(id),
          icon: asString(icon),
          label: asString(label),
          tone: asString(tone) || "ghost",
          size: asString(size) || "md",
          ...(asNumber(disabled) === 1 ? { disabled: true } : {}),
          ...(asNumber(loading) === 1 ? { loading: true } : {}),
        },
        asString(modifier),
      ),
    ui_button_group: (children, attached = 0, gap = 6, modifier = "") =>
      alloc(
        {
          type: "buttongroup",
          attached: asNumber(attached) === 1,
          gap: Math.max(0, Math.min(24, Math.trunc(asNumber(gap)))),
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_dropdown_button: (id, label, items, tone = "outline", icon = "", disabled = 0, modifier = "") => {
      pool.trackMenu(asString(id));
      return alloc(
        {
          type: "dropdownbutton",
          id: asString(id),
          label: asString(label),
          items: resolveMenuItems(pool, asStringList(items)),
          tone: asString(tone) || "outline",
          ...(asString(icon) ? { icon: asString(icon) } : {}),
          ...(asNumber(disabled) === 1 ? { disabled: true } : {}),
        },
        asString(modifier),
      );
    },
    ui_split_button: (id, label, items, tone = "primary", disabled = 0, modifier = "") => {
      pool.trackMenu(asString(id));
      return alloc(
        {
          type: "splitbutton",
          id: asString(id),
          label: asString(label),
          items: resolveMenuItems(pool, asStringList(items)),
          tone: asString(tone) || "primary",
          ...(asNumber(disabled) === 1 ? { disabled: true } : {}),
        },
        asString(modifier),
      );
    },
    ui_fab: (id, icon = "plus", label = "", position = "bottom-right", tone = "primary", modifier = "") =>
      alloc(
        {
          type: "fab",
          id: asString(id),
          icon: asString(icon) || "plus",
          ...(asString(label) ? { label: asString(label) } : {}),
          position: asString(position) || "bottom-right",
          tone: asString(tone) || "primary",
        },
        asString(modifier),
      ),
    ui_toggle_button: (id, label, pressed, icon = "", disabled = 0, modifier = "") =>
      alloc(
        {
          type: "togglebutton",
          id: asString(id),
          label: asString(label),
          pressed: asNumber(pressed) === 1,
          ...(asString(icon) ? { icon: asString(icon) } : {}),
          ...(asNumber(disabled) === 1 ? { disabled: true } : {}),
        },
        asString(modifier),
      ),
    ui_link: (id, label, href = "", external = 1, disabled = 0, modifier = "") =>
      alloc(
        {
          type: "link",
          ...(asString(id) ? { id: asString(id) } : {}),
          label: asString(label),
          ...(asString(href) ? { href: asString(href) } : {}),
          external: asNumber(external) === 1,
          ...(asNumber(disabled) === 1 ? { disabled: true } : {}),
        },
        asString(modifier),
      ),
    ui_chip: (id, label, selected = 0, removable = 0, tone = "info", icon = "", modifier = "") =>
      alloc(
        {
          type: "chip",
          ...(asString(id) ? { id: asString(id) } : {}),
          label: asString(label),
          selected: asNumber(selected) === 1,
          removable: asNumber(removable) === 1,
          tone: asString(tone) || "info",
          ...(asString(icon) ? { icon: asString(icon) } : {}),
        },
        asString(modifier),
      ),
    ui_action_menu: (id, items, label = "", modifier = "") => {
      pool.trackMenu(asString(id));
      return alloc(
        {
          type: "actionmenu",
          id: asString(id),
          items: resolveMenuItems(pool, asStringList(items)),
          ...(asString(label) ? { label: asString(label) } : {}),
        },
        asString(modifier),
      );
    },
    ui_tooltip: (text, child, position = "top", modifier = "") =>
      alloc(
        {
          type: "tooltip",
          text: asString(text),
          child: pool.resolveNode(asString(child)),
          position: asString(position) || "top",
        },
        asString(modifier),
      ),

    // 4. Forms
    ui_form: (children, gap = 12, modifier = "") =>
      alloc(
        {
          type: "form",
          gap: Math.max(0, Math.min(32, Math.trunc(asNumber(gap)))),
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_form_field: (label, child, required = 0, helperText = "", error = "", modifier = "") =>
      alloc(
        {
          type: "formfield",
          label: asString(label),
          child: pool.resolveNode(asString(child)),
          ...(asNumber(required) === 1 ? { required: true } : {}),
          ...(asString(helperText) ? { helperText: asString(helperText) } : {}),
          ...(asString(error) ? { error: asString(error) } : {}),
        },
        asString(modifier),
      ),
    ui_search_bar: (id, value, placeholder = "", debounceMs = 150, clearable = 1, shortcut = "", modifier = "") =>
      alloc(
        {
          type: "searchbar",
          id: asString(id),
          value: asString(value),
          ...(asString(placeholder) ? { placeholder: asString(placeholder) } : {}),
          debounceMs: Math.max(0, Math.min(2000, Math.trunc(asNumber(debounceMs)))),
          clearable: asNumber(clearable) === 1,
          ...(asString(shortcut) ? { shortcut: asString(shortcut) } : {}),
        },
        asString(modifier),
      ),
    ui_autocomplete: (id, label, value, options, placeholder = "", error = "", helperText = "", modifier = "") =>
      alloc(
        {
          type: "autocomplete",
          id: asString(id),
          label: asString(label),
          value: asString(value),
          options: asStringList(options),
          ...(asString(placeholder) ? { placeholder: asString(placeholder) } : {}),
          ...(asString(error) ? { error: asString(error) } : {}),
          ...(asString(helperText) ? { helperText: asString(helperText) } : {}),
        },
        asString(modifier),
      ),
    ui_combobox: (id, label, value, options, placeholder = "", error = "", helperText = "", modifier = "") =>
      alloc(
        {
          type: "combobox",
          id: asString(id),
          label: asString(label),
          value: asString(value),
          options: asStringList(options),
          ...(asString(placeholder) ? { placeholder: asString(placeholder) } : {}),
          ...(asString(error) ? { error: asString(error) } : {}),
          ...(asString(helperText) ? { helperText: asString(helperText) } : {}),
        },
        asString(modifier),
      ),
    ui_multi_select: (id, label, values, options, placeholder = "", modifier = "") =>
      alloc(
        {
          type: "multiselect",
          id: asString(id),
          label: asString(label),
          values: asStringList(values),
          options: asStringList(options),
          ...(asString(placeholder) ? { placeholder: asString(placeholder) } : {}),
        },
        asString(modifier),
      ),
    ui_tag_input: (id, label, tags, placeholder = "", maxTags = 0, modifier = "") =>
      alloc(
        {
          type: "taginput",
          id: asString(id),
          label: asString(label),
          tags: asStringList(tags),
          ...(asString(placeholder) ? { placeholder: asString(placeholder) } : {}),
          ...(Math.trunc(asNumber(maxTags)) > 0 ? { maxTags: Math.trunc(asNumber(maxTags)) } : {}),
        },
        asString(modifier),
      ),
    ui_color_picker: (id, label, value, presets = [], modifier = "") => {
      const p = asStringList(presets);
      return alloc(
        {
          type: "colorpicker",
          id: asString(id),
          label: asString(label),
          value: asString(value),
          ...(p.length > 0 ? { presets: p } : {}),
        },
        asString(modifier),
      );
    },
    ui_date_range_picker: (id, label, start, end, modifier = "") =>
      alloc(
        {
          type: "daterangepicker",
          id: asString(id),
          label: asString(label),
          start: asString(start),
          end: asString(end),
        },
        asString(modifier),
      ),
    ui_rating: (id, label, value, max = 5, readOnly = 0, modifier = "") =>
      alloc(
        {
          type: "rating",
          id: asString(id),
          label: asString(label),
          value: Math.max(0, Math.min(10, asNumber(value))),
          max: Math.max(1, Math.min(10, Math.trunc(asNumber(max)))),
          readOnly: asNumber(readOnly) === 1,
        },
        asString(modifier),
      ),
    ui_file_dropzone: (id, label, hint = "", accept = "", multiple = 0, modifier = "") =>
      alloc(
        {
          type: "filedropzone",
          id: asString(id),
          label: asString(label),
          ...(asString(hint) ? { hint: asString(hint) } : {}),
          ...(asString(accept) ? { accept: asString(accept) } : {}),
          multiple: asNumber(multiple) === 1,
        },
        asString(modifier),
      ),
    ui_rich_text_editor: (id, label, value, placeholder = "", height = 220, extraActions = [], trailingActions = [], modifier = "") => {
      const node: Record<string, unknown> = {
        type: "richtexteditor",
        id: asString(id),
        label: asString(label),
        value: asString(value),
        ...(asString(placeholder) ? { placeholder: asString(placeholder) } : {}),
        height: Math.max(120, Math.min(900, Math.trunc(asNumber(height)))),
      };
      const ea = asStringList(extraActions);
      if (ea.length > 0) node.extraActions = resolveJsonArray(pool, ea);
      const ta = asStringList(trailingActions);
      if (ta.length > 0) node.trailingActions = pool.resolveChildren(ta);
      return alloc(node, asString(modifier));
    },

    // 5. Data Display
    ui_grid_column: (label, key = "", sortable = 1, editable = 1, width = 0) => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      const w = Math.trunc(asNumber(width));
      return pool.alloc({
        key: asString(key) || asString(label),
        label: asString(label),
        ...(asNumber(sortable) === 0 ? { sortable: false } : {}),
        ...(asNumber(editable) === 0 ? { editable: false } : {}),
        ...(w > 0 ? { width: Math.max(40, Math.min(800, w)) } : {}),
      });
    },
    ui_datagrid: (id, caption, columns, rows, sortable = 1, filterable = 1, editable = 0, pageSize = 25, height = 380, rightClick = 0, modifier = "") =>
      alloc(
        {
          type: "datagrid",
          id: asString(id),
          ...(asString(caption) ? { caption: asString(caption) } : {}),
          columns: resolveGridColumns(pool, asStringList(columns)),
          rows: pool.resolveChildren(asStringList(rows)),
          sortable: asNumber(sortable) === 1,
          filterable: asNumber(filterable) === 1,
          editable: asNumber(editable) === 1,
          pageSize: Math.max(5, Math.min(200, Math.trunc(asNumber(pageSize)))),
          height: Math.max(120, Math.min(900, Math.trunc(asNumber(height)))),
          ...(asNumber(rightClick) === 1 ? { rightClick: true } : {}),
        },
        asString(modifier),
      ),
    ui_calendar_event: (id, title, date, time = "", endTime = "", tone = "info", description = "") => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      const ev: Record<string, unknown> = {
        id: asString(id),
        title: asString(title),
        date: asString(date),
        tone: asString(tone) || "info",
      };
      if (asString(time)) ev.time = asString(time);
      if (asString(endTime)) ev.endTime = asString(endTime);
      if (asString(description)) ev.description = asString(description);
      return pool.alloc(ev);
    },
    ui_calendar: (id, month, selectedDate = "", events = [], showNavigation = 1, modifier = "") =>
      alloc(
        {
          type: "calendar",
          id: asString(id),
          month: asString(month),
          ...(asString(selectedDate) ? { selectedDate: asString(selectedDate) } : {}),
          events: resolveJsonArray(pool, asStringList(events)),
          ...(asNumber(showNavigation) === 0 ? { showNavigation: false } : {}),
        },
        asString(modifier),
      ),
    ui_week_calendar: (id, weekStart, selectedDate = "", events = [], modifier = "") =>
      alloc(
        {
          type: "weekcalendar",
          id: asString(id),
          weekStart: asString(weekStart),
          ...(asString(selectedDate) ? { selectedDate: asString(selectedDate) } : {}),
          events: resolveJsonArray(pool, asStringList(events)),
        },
        asString(modifier),
      ),
    ui_agenda: (id, items, emptyText = "", modifier = "") =>
      alloc(
        {
          type: "agenda",
          ...(asString(id) ? { id: asString(id) } : {}),
          items: resolveJsonArray(pool, asStringList(items)),
          ...(asString(emptyText) ? { emptyText: asString(emptyText) } : {}),
        },
        asString(modifier),
      ),
    ui_timeline_item: (title, time = "", description = "", tone = "info", id = "") => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      return pool.alloc({
        ...(asString(id) ? { id: asString(id) } : {}),
        title: asString(title),
        ...(asString(time) ? { time: asString(time) } : {}),
        ...(asString(description) ? { description: asString(description) } : {}),
        tone: asString(tone) || "info",
      });
    },
    ui_timeline: (items, modifier = "") =>
      alloc(
        { type: "timeline", items: resolveJsonArray(pool, asStringList(items)) },
        asString(modifier),
      ),
    ui_kanban: (id, columnsJson, modifier = "") =>
      alloc(
        {
          type: "kanban",
          id: asString(id),
          columns: parseJsonOr(asString(columnsJson), []),
        },
        asString(modifier),
      ),
    ui_avatar: (name, src = "", size = "md", status = "", modifier = "") =>
      alloc(
        {
          type: "avatar",
          name: asString(name),
          ...(asString(src) ? { src: asString(src) } : {}),
          size: asString(size) || "md",
          ...(asString(status) ? { status: asString(status) } : {}),
        },
        asString(modifier),
      ),
    ui_tag: (id, label, tone = "info", removable = 0, modifier = "") =>
      alloc(
        {
          type: "tag",
          ...(asString(id) ? { id: asString(id) } : {}),
          label: asString(label),
          tone: asString(tone) || "info",
          removable: asNumber(removable) === 1,
        },
        asString(modifier),
      ),
    ui_key_value: (label, value, mono = 0, copyable = 0, modifier = "") =>
      alloc(
        {
          type: "keyvalue",
          label: asString(label),
          value: asString(value),
          mono: asNumber(mono) === 1,
          copyable: asNumber(copyable) === 1,
        },
        asString(modifier),
      ),
    ui_description_list: (itemsJson, columns = 2, modifier = "") =>
      alloc(
        {
          type: "descriptionlist",
          items: parseJsonOr(asString(itemsJson), []),
          columns: Math.max(1, Math.min(4, Math.trunc(asNumber(columns)))),
        },
        asString(modifier),
      ),
    ui_accordion: (itemsJson, allowMultiple = 0, modifier = "") =>
      alloc(
        {
          type: "accordion",
          items: parseJsonOr(asString(itemsJson), []),
          allowMultiple: asNumber(allowMultiple) === 1,
        },
        asString(modifier),
      ),
    ui_empty_state: (title, description = "", actionLabel = "", actionId = "", modifier = "") =>
      alloc(
        {
          type: "emptystate",
          title: asString(title),
          ...(asString(description) ? { description: asString(description) } : {}),
          ...(asString(actionLabel) ? { actionLabel: asString(actionLabel) } : {}),
          ...(asString(actionId) ? { actionId: asString(actionId) } : {}),
        },
        asString(modifier),
      ),
    ui_skeleton: (variant = "text", lines = 3, height = 0, width = 0, modifier = "") =>
      alloc(
        {
          type: "skeleton",
          variant: asString(variant) || "text",
          lines: Math.max(1, Math.min(20, Math.trunc(asNumber(lines)))),
          ...(Math.trunc(asNumber(height)) > 0 ? { height: Math.trunc(asNumber(height)) } : {}),
          ...(Math.trunc(asNumber(width)) > 0 ? { width: Math.trunc(asNumber(width)) } : {}),
        },
        asString(modifier),
      ),
    ui_virtual_list: (id, items, itemHeight = 48, height = 340, emptyText = "", modifier = "") =>
      alloc(
        {
          type: "virtuallist",
          id: asString(id),
          items: resolveJsonArray(pool, asStringList(items)),
          itemHeight: Math.max(28, Math.min(160, Math.trunc(asNumber(itemHeight)))),
          height: Math.max(120, Math.min(900, Math.trunc(asNumber(height)))),
          ...(asString(emptyText) ? { emptyText: asString(emptyText) } : {}),
        },
        asString(modifier),
      ),

    // 6. Feedback & Overlay
    ui_spinner: (size = "md", label = "", modifier = "") =>
      alloc(
        {
          type: "spinner",
          size: asString(size) || "md",
          ...(asString(label) ? { label: asString(label) } : {}),
        },
        asString(modifier),
      ),
    ui_loading_overlay: (open, label = "", child = "", modifier = "") =>
      alloc(
        {
          type: "loadingoverlay",
          open: asNumber(open) === 1,
          ...(asString(label) ? { label: asString(label) } : {}),
          ...(asString(child) ? { child: pool.resolveNode(asString(child)) } : {}),
        },
        asString(modifier),
      ),
    ui_snackbar: (id, open, message, actionLabel = "", tone = "info", modifier = "") =>
      alloc(
        {
          type: "snackbar",
          id: asString(id),
          open: asNumber(open) === 1,
          message: asString(message),
          ...(asString(actionLabel) ? { actionLabel: asString(actionLabel) } : {}),
          tone: asString(tone) || "info",
        },
        asString(modifier),
      ),
    ui_popover: (id, triggerLabel, children, open = 0, notify = 0, modifier = "") =>
      alloc(
        {
          type: "popover",
          id: asString(id),
          triggerLabel: asString(triggerLabel),
          open: asNumber(open) === 1,
          ...(asNumber(notify) === 1 ? { notify: true } : {}),
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_bottom_sheet: (title, closeId, open, children, modifier = "") =>
      alloc(
        {
          type: "bottomsheet",
          title: asString(title),
          closeId: asString(closeId),
          open: asNumber(open) === 1,
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_side_sheet: (title, closeId, open, side, width, children, modifier = "") =>
      alloc(
        {
          type: "sidesheet",
          title: asString(title),
          closeId: asString(closeId),
          open: asNumber(open) === 1,
          side: asString(side) === "left" ? "left" : "right",
          width: Math.max(200, Math.min(800, Math.trunc(asNumber(width)))),
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_banner: (tone, title, message, dismissId = "", actionLabel = "", actionId = "", modifier = "") =>
      alloc(
        {
          type: "banner",
          tone: asString(tone) || "info",
          ...(asString(title) ? { title: asString(title) } : {}),
          message: asString(message),
          ...(asString(dismissId) ? { dismissId: asString(dismissId) } : {}),
          ...(asString(actionLabel) ? { actionLabel: asString(actionLabel) } : {}),
          ...(asString(actionId) ? { actionId: asString(actionId) } : {}),
        },
        asString(modifier),
      ),
    ui_confirm_dialog: (title, message, open, confirmId, cancelId, confirmLabel = "Xác nhận", cancelLabel = "Hủy", danger = 0, modifier = "") =>
      alloc(
        {
          type: "confirmdialog",
          title: asString(title),
          message: asString(message),
          open: asNumber(open) === 1,
          confirmId: asString(confirmId),
          cancelId: asString(cancelId),
          confirmLabel: asString(confirmLabel) || "Xác nhận",
          cancelLabel: asString(cancelLabel) || "Hủy",
          danger: asNumber(danger) === 1,
        },
        asString(modifier),
      ),
    ui_progress_ring: (value, size = 64, strokeWidth = 6, label = "", tone = "info", modifier = "") =>
      alloc(
        {
          type: "progressring",
          value: Math.min(1, Math.max(0, asNumber(value))),
          size: Math.max(24, Math.min(240, Math.trunc(asNumber(size)))),
          strokeWidth: Math.max(2, Math.min(24, Math.trunc(asNumber(strokeWidth)))),
          ...(asString(label) ? { label: asString(label) } : {}),
          tone: asString(tone) || "info",
        },
        asString(modifier),
      ),

    // 7. Chart & Graphics
    ui_chart: (chartType, title, seriesJson, labels = [], height = 200, value = 0, max = 0, unit = "", showLegend = 1, modifier = "") =>
      alloc(
        {
          type: "chart",
          chartType: asString(chartType) || "bar",
          ...(asString(title) ? { title: asString(title) } : {}),
          series: parseJsonOr(asString(seriesJson), []),
          labels: asStringList(labels),
          height: Math.max(40, Math.min(800, Math.trunc(asNumber(height)))),
          value: asNumber(value),
          // 0 = scale to the data (a gauge falls back to 100).
          ...(asNumber(max) > 0 ? { max: asNumber(max) } : {}),
          ...(asString(unit) ? { unit: asString(unit) } : {}),
          showLegend: asNumber(showLegend) === 1,
        },
        asString(modifier),
      ),
    ui_canvas: (width, height, commandsJson, modifier = "") =>
      alloc(
        {
          type: "canvas",
          width: Math.max(32, Math.min(2000, Math.trunc(asNumber(width)))),
          height: Math.max(32, Math.min(2000, Math.trunc(asNumber(height)))),
          commands: parseJsonOr(asString(commandsJson), []),
        },
        asString(modifier),
      ),
  };
}
