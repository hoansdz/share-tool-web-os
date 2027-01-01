import type { AutolangNativeFunc } from "autolang-compiler";
import type { HostAPI } from "../contracts/host-api";
import { asNumber, asString, asStringList } from "./native-spec";
import { render } from "./os-api";
import { buildCleanModifier, parseCleanModifier, uiApi } from "./ui-api";

import { createDesignSystemUiMethods } from "./widget-handles-ds";

export const WIDGET_HANDLE_PREFIX = "@wh:";
export const NOOP_WIDGET_HANDLE = "@wh:0";
export const MAX_WIDGET_HANDLES = 20_000;

export function isWidgetHandle(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(WIDGET_HANDLE_PREFIX);
}

/**
 * Stores UI widget objects on the TypeScript host so Autolang scripts only
 * pass compact handle strings (e.g. `@wh:12`) across the WASM boundary instead
 * of copying and re-parsing nested JSON strings on every composition step.
 */
export class WidgetHandlePool {
  private builtMenus = new Set<string>();
  private shownMenus = new Set<string>();
  private pool: unknown[] = [];
  private handleChars = 0;
  private lastSerializedBytes = 0;
  private skipAlloc = false;
  private skippedAllocs = 0;

  reset(): void {
    this.pool = [];
    this.handleChars = 0;
    this.lastSerializedBytes = 0;
    this.skipAlloc = false;
    this.skippedAllocs = 0;
  }

  /**
   * When enabled (typically after a widget callback finishes handling an event
   * during pass 1 of `onBuild()`), builders return `NOOP_WIDGET_HANDLE` without
   * allocating JS objects or resolving children/modifiers.
   */
  setSkipAlloc(skip: boolean): void {
    this.skipAlloc = skip;
  }

  isSkipAlloc(): boolean {
    return this.skipAlloc;
  }

  alloc(node: unknown): string {
    if (this.skipAlloc) {
      this.skippedAllocs += 1;
      return NOOP_WIDGET_HANDLE;
    }
    if (this.pool.length >= MAX_WIDGET_HANDLES) {
      throw new Error(`Widget handle limit exceeded (max ${MAX_WIDGET_HANDLES})`);
    }
    this.pool.push(node);
    const handle = `${WIDGET_HANDLE_PREFIX}${this.pool.length}`;
    this.handleChars += handle.length;
    return handle;
  }

  /** Menus report clicks as (menu id, item id); remember which ids are menus. */
  trackMenu(id: string): void {
    this.builtMenus.add(id);
  }

  commitMenus(): void {
    this.shownMenus = this.builtMenus;
    this.builtMenus = new Set();
  }

  isMenu(id: string): boolean {
    return this.shownMenus.has(id);
  }

  resolveNode(raw: string): unknown {
    if (raw === NOOP_WIDGET_HANDLE) return null;
    if (isWidgetHandle(raw)) {
      const idx = Number.parseInt(raw.slice(WIDGET_HANDLE_PREFIX.length), 10) - 1;
      if (!Number.isInteger(idx) || idx < 0 || idx >= this.pool.length) {
        throw new Error(`Invalid widget handle: ${raw}`);
      }
      return this.pool[idx];
    }
    return JSON.parse(raw) as unknown;
  }

  resolveChildren(items: string[]): unknown[] {
    if (this.skipAlloc) return [];
    return items.map((item) => this.resolveNode(item));
  }

  resolveModifier(raw: string): Record<string, unknown> | undefined {
    if (this.skipAlloc) return undefined;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === NOOP_WIDGET_HANDLE) return undefined;
    if (isWidgetHandle(trimmed)) {
      const obj = this.resolveNode(trimmed);
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return undefined;
      const rec = obj as Record<string, unknown>;
      return Object.keys(rec).length > 0 ? rec : undefined;
    }
    return parseCleanModifier(trimmed);
  }

  resolveSchemaObject(widgetOrRoot: string): { ok: true; schema: unknown } | { ok: false; raw: string } {
    const trimmed = widgetOrRoot.trim();
    if (trimmed === "") {
      return { ok: true, schema: { root: { type: "column", gap: 14, children: [] } } };
    }
    let resolved: unknown;
    try {
      resolved = this.resolveNode(trimmed);
    } catch {
      return { ok: false, raw: widgetOrRoot };
    }
    if (resolved && typeof resolved === "object" && !Array.isArray(resolved) && (resolved as { root?: unknown }).root !== undefined) {
      return { ok: true, schema: resolved };
    }
    return { ok: true, schema: { root: resolved } };
  }

  resolveSchemaJson(widgetOrRoot: string): string {
    const trimmed = widgetOrRoot.trim();
    if (trimmed === "") {
      const empty = uiApi.page([]);
      this.lastSerializedBytes = empty.length;
      return empty;
    }
    let resolved: unknown;
    try {
      resolved = this.resolveNode(trimmed);
    } catch {
      this.lastSerializedBytes = widgetOrRoot.length;
      return widgetOrRoot;
    }
    const json =
      resolved && typeof resolved === "object" && !Array.isArray(resolved) && (resolved as { root?: unknown }).root !== undefined
        ? JSON.stringify(resolved)
        : JSON.stringify({ root: resolved });
    this.lastSerializedBytes = json.length;
    return json;
  }

  stats(): {
    nodeCount: number;
    handleCharsAllocated: number;
    lastSerializedBytes: number;
    skippedAllocs: number;
  } {
    return {
      nodeCount: this.pool.length,
      handleCharsAllocated: this.handleChars,
      lastSerializedBytes: this.lastSerializedBytes,
      skippedAllocs: this.skippedAllocs,
    };
  }
}

function clampInt(value: number, min: number, max: number): number {
  const n = asNumber(value);
  const safe = Number.isFinite(n) ? Math.trunc(n) : min;
  return Math.min(max, Math.max(min, safe));
}

function toInt(value: number): number {
  const n = asNumber(value);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

function toFraction(value: number): number {
  const n = asNumber(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function withModifier(node: Record<string, unknown>, pool: WidgetHandlePool, modifierRaw: string): Record<string, unknown> {
  const mod = pool.resolveModifier(modifierRaw);
  if (mod) node.modifier = mod;
  return node;
}

/** `Items` rows are strings or `ListItem(...)` handles. */
function listRows(pool: WidgetHandlePool, items: string[]): unknown[] {
  if (pool.isSkipAlloc()) return [];
  return items.map((raw) => {
    if (!isWidgetHandle(raw)) return raw;
    const item = pool.resolveNode(raw) as { title?: unknown } | null;
    return typeof item?.title === "string" ? item : raw;
  });
}

/**
 * Create native bindings for `UI_SPECS` backed by a `WidgetHandlePool`.
 * Every builder emits the identical `UISchema` structure as `uiApi`, while
 * keeping intermediate nodes as JS objects in the pool instead of JSON strings.
 */
export function createHandleUiMethods(
  host: HostAPI,
  pool: WidgetHandlePool,
): Record<string, AutolangNativeFunc> {
  const alloc = (node: Record<string, unknown>, modifierRaw = "") =>
    pool.isSkipAlloc() ? NOOP_WIDGET_HANDLE : pool.alloc(modifierRaw ? withModifier(node, pool, modifierRaw) : node);

  const typedInput: AutolangNativeFunc = (id, label, value, inputType = "text", placeholder = "", min = 0, max = 0, step = 1, modifier = "") => {
      const kind = asString(inputType);
      const safeType =
        kind === "password" || kind === "number" || kind === "date" || kind === "time"
          ? kind
          : "text";
      const node: Record<string, unknown> = {
        type: "input",
        id: asString(id),
        label: asString(label),
        value: asString(value),
        inputType: safeType,
        placeholder: asString(placeholder),
      };
      if (safeType === "number") {
        const minNum = Number(min);
        const maxNum = Number(max);
        const stepNum = Number(step);
        // 0/0 means "no limits"; a max at or below min is ignored.
        const hasMax = Number.isFinite(maxNum) && maxNum > (Number.isFinite(minNum) ? minNum : 0);
        if (Number.isFinite(minNum) && (minNum !== 0 || hasMax)) node.min = minNum;
        if (hasMax) node.max = maxNum;
        if (Number.isFinite(stepNum) && stepNum > 0) {
          node.step = stepNum;
        }
      }
      return alloc(node, asString(modifier));
    };

  const base: Record<string, AutolangNativeFunc> = {
    ui_skip_alloc: (enabled) => {
      pool.setSkipAlloc(asNumber(enabled) === 1);
    },
    ui_quote: (value) => uiApi.quote(asString(value)),
    ui_strings: (values) => uiApi.strings(asStringList(values)),
    ui_children: (nodes) => (pool.isSkipAlloc() ? "[]" : JSON.stringify(pool.resolveChildren(asStringList(nodes)))),
    ui_cells: (values) => (pool.isSkipAlloc() ? NOOP_WIDGET_HANDLE : pool.alloc(asStringList(values))),
    ui_flag: (value) => uiApi.flag(asNumber(value)),
    ui_modifier: (
      padding = -1,
      fill = -1,
      width = -1,
      rounded = -1,
      align = "",
      background = "",
      color = "",
      textAlign = "",
      fontSize = -1,
      fontWeight = "",
      height = -1,
      margin = -1,
      border = -1,
      borderColor = "",
      shadow = -1,
      opacity = -1,
      fillMaxWidth = false,
      fillMaxHeight = false,
      aspectRatio = -1,
    ) => {
      const bounded = (n: unknown, max: number, min = 0) => {
        const numVal = asNumber(n);
        return numVal >= 0 ? clampInt(numVal, min, max) : undefined;
      };
      const opacityVal = asNumber(opacity);
      const aspectVal = asNumber(aspectRatio);

      const clean = buildCleanModifier({
        padding: bounded(padding, 64),
        fill: bounded(fill, 4),
        width: bounded(width, 2000),
        rounded: bounded(rounded, 999),
        align: asString(align) || undefined,
        background: asString(background) || undefined,
        color: asString(color) || undefined,
        textAlign: asString(textAlign) || undefined,
        fontSize: bounded(fontSize, 120, 8),
        fontWeight: asString(fontWeight) || undefined,
        height: bounded(height, 2000),
        margin: bounded(margin, 64),
        border: bounded(border, 16),
        borderColor: asString(borderColor) || undefined,
        shadow: bounded(shadow, 64),
        opacity: opacityVal >= 0 ? Math.min(1, opacityVal) : undefined,
        fillMaxWidth: Boolean(fillMaxWidth) || undefined,
        fillMaxHeight: Boolean(fillMaxHeight) || undefined,
        aspectRatio: aspectVal > 0 ? Math.max(0.01, Math.min(100, aspectVal)) : undefined,
      });
      return Object.keys(clean).length === 0 ? "" : pool.alloc(clean);
    },

    ui_title: (value, modifier = "") =>
      alloc({ type: "text", variant: "h1", value: asString(value) }, asString(modifier)),
    ui_heading: (value, modifier = "") =>
      alloc({ type: "text", variant: "h2", value: asString(value) }, asString(modifier)),
    ui_text: (value, modifier = "") =>
      alloc({ type: "text", variant: "body", value: asString(value) }, asString(modifier)),
    ui_muted: (value, modifier = "") =>
      alloc({ type: "text", variant: "muted", value: asString(value) }, asString(modifier)),

    ui_row: (children, gap = 8, modifier = "") =>
      alloc({ type: "row", gap: toInt(gap as number), children: pool.resolveChildren(asStringList(children)) }, asString(modifier)),
    ui_row_gap: (gap, children, modifier = "") =>
      alloc({ type: "row", gap: toInt(gap as number), children: pool.resolveChildren(asStringList(children)) }, asString(modifier)),
    ui_col: (children, gap = 10, modifier = "") =>
      alloc({ type: "column", gap: toInt(gap as number), children: pool.resolveChildren(asStringList(children)) }, asString(modifier)),
    ui_col_gap: (gap, children, modifier = "") =>
      alloc({ type: "column", gap: toInt(gap as number), children: pool.resolveChildren(asStringList(children)) }, asString(modifier)),
    ui_card: (title, children, modifier = "") =>
      alloc({ type: "card", title: asString(title), children: pool.resolveChildren(asStringList(children)) }, asString(modifier)),
    ui_card_sub: (title, subtitle, children, modifier = "") =>
      alloc({ type: "card", title: asString(title), subtitle: asString(subtitle), children: pool.resolveChildren(asStringList(children)) }, asString(modifier)),
    ui_panel: (children, modifier = "") =>
      alloc({ type: "card", children: pool.resolveChildren(asStringList(children)) }, asString(modifier)),
    ui_divider: (modifier = "") => alloc({ type: "divider" }, asString(modifier)),

    ui_button: (id, label, tone = "primary", modifier = "") =>
      alloc({ type: "button", id: asString(id), label: asString(label), tone: asString(tone) }, asString(modifier)),
    ui_input: (id, label, value, placeholder = "", modifier = "") =>
      alloc({ type: "input", id: asString(id), label: asString(label), value: asString(value), placeholder: asString(placeholder) }, asString(modifier)),
    ui_input_typed: typedInput,
    ui_textarea: (id, label, value, rows = 8, placeholder = "", modifier = "") =>
      alloc({ type: "textarea", id: asString(id), label: asString(label), value: asString(value), rows: toInt(rows as number), placeholder: asString(placeholder) }, asString(modifier)),
    ui_select: (id, label, value, options, modifier = "") =>
      alloc({ type: "select", id: asString(id), label: asString(label), value: asString(value), options: asStringList(options) }, asString(modifier)),
    ui_checkbox: (id, label, checked, modifier = "") =>
      alloc({ type: "checkbox", id: asString(id), label: asString(label), checked: asNumber(checked) === 1 }, asString(modifier)),
    ui_switch: (id, label, checked, modifier = "") =>
      alloc({ type: "switch", id: asString(id), label: asString(label), checked: asNumber(checked) === 1 }, asString(modifier)),
    ui_number_input: (id, label, value, placeholder = "", min = 0, max = 0, step = 1, modifier = "") =>
      typedInput(id, label, String(asNumber(value)), "number", placeholder, min, max, step, modifier),
    ui_slider: (id, label, value, min = 0, max = 100, step = 1, modifier = "") => {
      const safeMin = Number.isFinite(Number(min)) ? Number(min) : 0;
      const rawMax = Number.isFinite(Number(max)) ? Number(max) : 100;
      const safeMax = rawMax > safeMin ? rawMax : safeMin + 100;
      const rawStep = Number(step);
      const safeStep = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 1;
      return alloc(
        {
          type: "slider",
          id: asString(id),
          label: asString(label),
          value: Number.isFinite(Number(value)) ? Number(value) : safeMin,
          min: safeMin,
          max: safeMax,
          step: safeStep,
        },
        asString(modifier),
      );
    },
    ui_radio_group: (id, label, value, options, modifier = "") =>
      alloc(
        {
          type: "radiogroup",
          id: asString(id),
          label: asString(label),
          value: asString(value),
          options: asStringList(options),
        },
        asString(modifier),
      ),

    ui_badge: (label, tone = "info", modifier = "") =>
      alloc({ type: "badge", label: asString(label), tone: asString(tone) }, asString(modifier)),
    ui_stat: (label, value, hint = "", tone = "info", modifier = "") =>
      alloc({ type: "stat", label: asString(label), value: asString(value), hint: asString(hint), tone: asString(tone) }, asString(modifier)),
    ui_alert: (tone, title, message, modifier = "") =>
      alloc({ type: "alert", tone: asString(tone), title: asString(title), message: asString(message) }, asString(modifier)),
    ui_code: (value, modifier = "") =>
      alloc({ type: "code", value: asString(value) }, asString(modifier)),
    ui_list: (items, modifier = "") =>
      alloc({ type: "list", items: listRows(pool, asStringList(items)) }, asString(modifier)),
    ui_list_id: (id, items, modifier = "") =>
      alloc({ type: "list", id: asString(id), items: listRows(pool, asStringList(items)) }, asString(modifier)),
    ui_list_item: (title, subtitle = "", meta = "", badge = "", tone = "info", id = "", clickId = "") => {
      const out: Record<string, string> = { title: asString(title) };
      const cleanId = asString(id);
      const cleanSub = asString(subtitle);
      const cleanMeta = asString(meta);
      const cleanBadge = asString(badge);
      if (cleanId) out.id = cleanId;
      if (asString(clickId)) out.clickId = asString(clickId);
      if (cleanSub) out.subtitle = cleanSub;
      if (cleanMeta) out.meta = cleanMeta;
      if (cleanBadge) {
        out.badge = cleanBadge;
        out.tone = asString(tone) || "info";
      }
      return pool.alloc(out);
    },
    ui_lazy_list: (id, items, pageSize = 40, height = 340, searchable = 1, modifier = "") => {
      const parsedItems = asStringList(items).map((raw) => {
        if (isWidgetHandle(raw)) {
          const obj = pool.resolveNode(raw);
          if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof (obj as { title?: unknown }).title === "string") {
            return obj;
          }
        }
        const trimmed = raw.trim();
        if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
          try {
            const obj = JSON.parse(trimmed) as Record<string, unknown>;
            if (obj && typeof obj === "object" && typeof obj.title === "string") return obj;
          } catch {
            /* plain string item */
          }
        }
        return raw;
      });
      return alloc(
        {
          type: "list",
          id: asString(id),
          items: parsedItems,
          lazy: true,
          pageSize: clampInt(asNumber(pageSize) || 40, 10, 200),
          height: clampInt(asNumber(height) || 340, 120, 900),
          searchable: asNumber(searchable) === 1,
        },
        asString(modifier),
      );
    },
    ui_lazy_table: (id, caption, columns, rows, pageSize = 40, height = 340, searchable = 1, modifier = "") =>
      alloc(
        {
          type: "table",
          id: asString(id),
          caption: asString(caption),
          columns: asStringList(columns),
          rows: pool.resolveChildren(asStringList(rows)),
          lazy: true,
          pageSize: clampInt(asNumber(pageSize) || 40, 10, 200),
          height: clampInt(asNumber(height) || 340, 120, 900),
          searchable: asNumber(searchable) === 1,
        },
        asString(modifier),
      ),
    ui_grid: (columns, children, gap = 10, modifier = "") =>
      alloc(
        {
          type: "grid",
          columns: clampInt(asNumber(columns), 1, 6),
          gap: clampInt(asNumber(gap), 0, 32),
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_scroll: (height, children, modifier = "") =>
      alloc(
        {
          type: "scroll",
          height: clampInt(asNumber(height), 100, 900),
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_collapsible: (title, children, defaultOpen = 1, subtitle = "", modifier = "") => {
      const sub = asString(subtitle);
      return alloc(
        {
          type: "collapsible",
          title: asString(title),
          ...(sub ? { subtitle: sub } : {}),
          defaultOpen: asNumber(defaultOpen) === 1,
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      );
    },
    ui_progress: (value, modifier = "") =>
      alloc({ type: "progress", value: toFraction(asNumber(value)) }, asString(modifier)),
    ui_progress_percent: (percent, modifier = "") =>
      alloc({ type: "progress", value: toFraction(asNumber(percent) / 100) }, asString(modifier)),
    ui_table: (caption, columns, rows, modifier = "") =>
      alloc(
        {
          type: "table",
          caption: asString(caption),
          columns: asStringList(columns),
          rows: pool.resolveChildren(asStringList(rows)),
        },
        asString(modifier),
      ),
    ui_table_id: (id, caption, columns, rows, modifier = "") =>
      alloc(
        {
          type: "table",
          id: asString(id),
          caption: asString(caption),
          columns: asStringList(columns),
          rows: pool.resolveChildren(asStringList(rows)),
        },
        asString(modifier),
      ),
    ui_image: (src, alt = "", fit = "contain", modifier = "") =>
      alloc({ type: "image", src: asString(src), alt: asString(alt), fit: asString(fit) }, asString(modifier)),
    ui_webview: (url, title = "", height = 360, modifier = "") =>
      alloc(
        {
          type: "webview",
          url: asString(url),
          title: asString(title),
          height: clampInt(asNumber(height), 120, 900),
        },
        asString(modifier),
      ),
    ui_menu_item: (id, label, danger = 0) =>
      pool.alloc({ id: asString(id), label: asString(label), danger: asNumber(danger) === 1 }),
    ui_context_menu: (nodeRaw, items) => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      const rawStr = asString(nodeRaw);
      try {
        const node = pool.resolveNode(rawStr);
        if (!node || typeof node !== "object" || Array.isArray(node)) return rawStr;
        const parsedItems = asStringList(items)
          .map((raw) => {
            try {
              return pool.resolveNode(raw) as Record<string, unknown>;
            } catch {
              return null;
            }
          })
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item && typeof item.id === "string" && typeof item.label === "string"),
          );
        return pool.alloc({ ...(node as Record<string, unknown>), contextMenu: parsedItems });
      } catch {
        return rawStr;
      }
    },
    ui_on_right_click: (nodeRaw) => {
      if (pool.isSkipAlloc()) return NOOP_WIDGET_HANDLE;
      const rawStr = asString(nodeRaw);
      try {
        const node = pool.resolveNode(rawStr);
        if (!node || typeof node !== "object" || Array.isArray(node)) return rawStr;
        return pool.alloc({ ...(node as Record<string, unknown>), rightClick: true });
      } catch {
        return rawStr;
      }
    },
    ui_tab: (id, label) => pool.alloc({ id: asString(id), label: asString(label) }),
    ui_tab_matched: (tabs, eventNode) => {
      const evt = asString(eventNode);
      if (!evt) return "";
      for (const raw of asStringList(tabs)) {
        try {
          const parsed = pool.resolveNode(raw) as { id?: unknown };
          if (parsed && typeof parsed.id === "string" && parsed.id === evt) {
            return parsed.id;
          }
        } catch {
          /* ignore malformed tab */
        }
      }
      return "";
    },
    ui_tabs: (id, tabs, active, content, modifier = "", closable = 0) =>
      alloc(
        {
          type: "tabs",
          id: asString(id),
          tabs: pool.resolveChildren(asStringList(tabs)),
          active: asString(active),
          ...(asNumber(closable) === 1 ? { closable: true } : {}),
          content: pool.resolveNode(asString(content)),
        },
        asString(modifier),
      ),
    ui_code_editor: (id, value, language = "txt", height = 380, wrap = 0, fontSize = 12, readOnly = 0, label = "", modifier = "") => {
      const lbl = asString(label);
      return alloc(
        {
          type: "codeeditor",
          id: asString(id),
          value: asString(value),
          language: asString(language) || "txt",
          height: clampInt(asNumber(height), 120, 1200),
          fontSize: clampInt(asNumber(fontSize), 10, 24),
          wrap: asNumber(wrap) === 1,
          lineNumbers: true,
          highlight: true,
          readOnly: asNumber(readOnly) === 1,
          ...(lbl ? { label: lbl } : {}),
        },
        asString(modifier),
      );
    },
    ui_split: (first, second, ratio = 28, direction = "horizontal", height = 460, gap = 8, modifier = "") =>
      alloc(
        {
          type: "split",
          direction: asString(direction) === "vertical" ? "vertical" : "horizontal",
          ratio: clampInt(asNumber(ratio), 15, 85),
          gap: clampInt(asNumber(gap), 0, 32),
          height: clampInt(asNumber(height), 120, 1200),
          first: pool.resolveNode(asString(first)),
          second: pool.resolveNode(asString(second)),
        },
        asString(modifier),
      ),
    ui_tree_node: (id, label, children = [], kind = "file", expanded = 1, badge = "") => {
      const nodeId = asString(id);
      const nodeLabel = asString(label);
      const childList = asStringList(children);
      const cleanBadge = asString(badge);
      const out: Record<string, unknown> = {
        id: nodeId,
        label: nodeLabel,
        kind: asString(kind) === "dir" ? "dir" : "file",
        expanded: asNumber(expanded) === 1,
      };
      if (cleanBadge) out.badge = cleanBadge;
      if (childList.length > 0) {
        out.children = childList.map((raw, index) => {
          try {
            const value = pool.resolveNode(raw) as { id?: unknown; label?: unknown };
            if (typeof value?.id !== "string" || typeof value?.label !== "string") throw new Error();
            return value;
          } catch {
            throw new Error(`TreeNode "${nodeId}": invalid child JSON at index ${index} (${raw.length} chars)`);
          }
        });
      }
      return pool.alloc(out);
    },
    ui_tree: (id, nodes, selected = "", height = 380, emptyText = "", modifier = "") => {
      const sel = asString(selected);
      const empty = asString(emptyText);
      return alloc(
        {
          type: "tree",
          id: asString(id),
          nodes: pool.resolveChildren(asStringList(nodes)),
          ...(sel ? { selected: sel } : {}),
          height: clampInt(asNumber(height), 100, 1000),
          ...(empty ? { emptyText: empty } : {}),
        },
        asString(modifier),
      );
    },
    ui_file_picker: (id, label, value, mode = "file", startDir = "", placeholder = "", height = 320, emptyText = "", modifier = "") => {
      const rawMode = asString(mode);
      const safeMode = rawMode === "dir" || rawMode === "save" ? rawMode : "file";
      const start = asString(startDir);
      const lab = asString(label);
      const ph = asString(placeholder);
      const empty = asString(emptyText);
      return alloc(
        {
          type: "filepicker",
          id: asString(id),
          mode: safeMode,
          value: asString(value),
          ...(start ? { startDir: start } : {}),
          ...(lab ? { label: lab } : {}),
          ...(ph ? { placeholder: ph } : {}),
          ...(empty ? { emptyText: empty } : {}),
          height: clampInt(asNumber(height), 120, 900),
        },
        asString(modifier),
      );
    },
    ui_markdown: (value, modifier = "") =>
      alloc({ type: "markdown", value: asString(value) }, asString(modifier)),
    ui_toolbar: (children, gap = 6, modifier = "") =>
      alloc(
        {
          type: "toolbar",
          gap: clampInt(asNumber(gap), 0, 24),
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_statusbar: (items, modifier = "") =>
      alloc({ type: "statusbar", items: asStringList(items) }, asString(modifier)),
    ui_spacer: (modifier = "") => alloc({ type: "spacer" }, asString(modifier)),
    ui_modal: (title, closeId, open, children, modifier = "") =>
      alloc(
        {
          type: "modal",
          title: asString(title),
          closeId: asString(closeId),
          open: asNumber(open) === 1,
          children: pool.resolveChildren(asStringList(children)),
        },
        asString(modifier),
      ),
    ui_page: (children, modifier = "") =>
      alloc(
        {
          root: withModifier(
            { type: "column", gap: 14, children: pool.resolveChildren(asStringList(children)) },
            pool,
            asString(modifier),
          ),
        },
      ),
    ui_scaffold: (body, topBar = "", bottomBar = "", gap = 10, modifier = "") => {
      const parts = [asString(topBar), asString(body), asString(bottomBar)].filter((p) => p.trim() !== "");
      const children =
        parts.length > 0 ? pool.resolveChildren(parts) : [{ type: "text", variant: "muted", value: "" }];
      return alloc({ type: "column", gap: toInt(gap as number), children }, asString(modifier));
    },

    ui_render: (widget) => {
      pool.commitMenus();
      const raw = asString(widget);
      if (host.ui.renderSchema) {
        const resolved = pool.resolveSchemaObject(raw);
        if (resolved.ok) {
          host.ui.renderSchema(resolved.schema);
          return;
        }
        render(host, resolved.raw);
        return;
      }
      render(host, pool.resolveSchemaJson(raw));
    },
    ui_clicked: (id) => host.ui.eventType() === "click" && host.ui.eventNode() === asString(id),
    ui_changed: (id) => host.ui.eventType() === "change" && host.ui.eventNode() === asString(id),
    ui_right_clicked: (id) => host.ui.eventType() === "contextmenu" && host.ui.eventNode() === asString(id),
    ui_menu_picked: (id) =>
      host.ui.eventType() === "click" && pool.isMenu(host.ui.eventNode()) && host.ui.eventValue() === asString(id),
    ui_resized: () => host.ui.eventType() === "resize",
    ui_viewport_width: () => {
      if (host.ui.eventType() === "resize") {
        try {
          const parsed = JSON.parse(host.ui.eventValue()) as { width?: unknown };
          if (typeof parsed.width === "number") return Math.round(parsed.width);
        } catch {
          /* fall back to cached viewport */
        }
      }
      return host.ui.viewport?.()?.width ?? 0;
    },
    ui_viewport_height: () => {
      if (host.ui.eventType() === "resize") {
        try {
          const parsed = JSON.parse(host.ui.eventValue()) as { height?: unknown };
          if (typeof parsed.height === "number") return Math.round(parsed.height);
        } catch {
          /* fall back to cached viewport */
        }
      }
      return host.ui.viewport?.()?.height ?? 0;
    },
    ui_value: () => host.ui.eventValue(),
    ui_event_node: () => host.ui.eventNode(),
    ui_event_type: () => host.ui.eventType(),
  };

  const aliases: Record<string, string> = {
    Render: "ui_render",
    Page: "ui_page",
    Scaffold: "ui_scaffold",
    Modifier: "ui_modifier",
    Title: "ui_title",
    Heading: "ui_heading",
    Text: "ui_text",
    Muted: "ui_muted",
    Row: "ui_row",
    RowGap: "ui_row_gap",
    Column: "ui_col",
    ColumnGap: "ui_col_gap",
    Card: "ui_card",
    CardSub: "ui_card_sub",
    Panel: "ui_panel",
    Divider: "ui_divider",
    Badge: "ui_badge",
    Stat: "ui_stat",
    Alert: "ui_alert",
    Code: "ui_code",
    Items: "ui_list",
    ItemsId: "ui_list_id",
    ListItem: "ui_list_item",
    Grid: "ui_grid",
    Scroll: "ui_scroll",
    Collapsible: "ui_collapsible",
    Progress: "ui_progress",
    ProgressPercent: "ui_progress_percent",
    Table: "ui_table",
    TableId: "ui_table_id",
    Cells: "ui_cells",
    Image: "ui_image",
    WebView: "ui_webview",
    ContextMenu: "ui_context_menu",
    OnRightClick: "ui_on_right_click",
    Tab: "ui_tab",
    Split: "ui_split",
    TreeNode: "ui_tree_node",
    FilePicker: "ui_file_picker",
    Markdown: "ui_markdown",
    Toolbar: "ui_toolbar",
    StatusBar: "ui_statusbar",
    Spacer: "ui_spacer",
    Clicked: "ui_clicked",
    Changed: "ui_changed",
    RightClicked: "ui_right_clicked",
    Resized: "ui_resized",
    ViewportWidth: "ui_viewport_width",
    ViewportHeight: "ui_viewport_height",
    Value: "ui_value",
    EventNode: "ui_event_node",
    EventType: "ui_event_type",
  };

  for (const [aliasName, target] of Object.entries(aliases)) {
    base[aliasName] = base[target];
  }

  Object.assign(base, createDesignSystemUiMethods(pool, alloc));

  // Also return double-underscore prefixed keys used by @native("__ui_*")
  const out: Record<string, AutolangNativeFunc> = { ...base };
  for (const [key, fn] of Object.entries(base)) {
    if (key.startsWith("ui_")) {
      out[`__${key}`] = fn;
    }
  }
  return out;
}
