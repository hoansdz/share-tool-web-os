import { modifierSchema } from "../contracts/ui";
import {
  asNumber,
  asString,
  asStringList,
  intParam,
  doubleParam,
  stringListParam,
  stringParam,
  type NativeSpec,
} from "./native-spec";
import { render } from "./os-api";

/**
 * The UI kit app authors call as `ui_*`. This is the real implementation:
 * pure TypeScript that builds declarative schema JSON. Autolang only sees the
 * generated `@native` declarations, so a builder can never drift from the
 * renderer contract in `contracts/ui.ts`.
 *
 * Nodes are composed from strings (already-serialized children), which keeps
 * `Row([...])` / `Table(rows)` cheap and matches the original API.
 */
export const uiApi = {
  /** JSON-quote a user string, including its surrounding quotes. */
  quote(value: string): string {
    return JSON.stringify(value);
  },

  /** JSON array of strings, escaped. */
  strings(values: string[]): string {
    return JSON.stringify(values);
  },

  /** JSON array of already-serialized nodes. */
  children(nodes: string[]): string {
    return `[${nodes.join(",")}]`;
  },

  /** One table row: a JSON array of escaped cell strings. */
  cells(values: string[]): string {
    return JSON.stringify(values);
  },

  /** JSON boolean from the Autolang `1` / `0` convention. */
  flag(value: number): string {
    return value === 1 ? "true" : "false";
  },

  /**
   * Compose-style layout modifier. `-1` means "leave this dimension alone", so
   * `Modifier()` on its own is a no-op and never adds a wrapper node.
   */
  modifier(
    padding = -1, fill = -1, width = -1, rounded = -1, align = "",
    background = "", color = "", textAlign = "", fontSize = -1, fontWeight = "",
    height = -1, margin = -1, border = -1, borderColor = "", shadow = -1,
    opacity = -1, fillMaxWidth = false, fillMaxHeight = false, aspectRatio = -1,
  ): string {
    const bounded = (n: number, max: number, min = 0) => n >= 0 ? Number(uiApi.clamp(n, min, max)) : undefined;
    return JSON.stringify(buildCleanModifier({
      padding: bounded(padding, 64), fill: bounded(fill, 4), width: bounded(width, 2000),
      rounded: bounded(rounded, 999), align: align || undefined,
      background: background || undefined, color: color || undefined, textAlign: textAlign || undefined,
      fontSize: bounded(fontSize, 120, 8), fontWeight: fontWeight || undefined,
      height: bounded(height, 2000), margin: bounded(margin, 64), border: bounded(border, 16),
      borderColor: borderColor || undefined, shadow: bounded(shadow, 64),
      opacity: opacity >= 0 ? Math.min(1, opacity) : undefined,
      fillMaxWidth: fillMaxWidth || undefined, fillMaxHeight: fillMaxHeight || undefined,
      aspectRatio: aspectRatio > 0 ? Math.max(0.01, Math.min(100, aspectRatio)) : undefined,
    }));
  },

  /* ------------------------------ text ------------------------------ */

  title(value: string, modifier = ""): string {
    return `{"type":"text","variant":"h1","value":${uiApi.quote(value)}${modifierField(modifier)}}`;
  },

  heading(value: string, modifier = ""): string {
    return `{"type":"text","variant":"h2","value":${uiApi.quote(value)}${modifierField(modifier)}}`;
  },

  text(value: string, modifier = ""): string {
    return `{"type":"text","variant":"body","value":${uiApi.quote(value)}${modifierField(modifier)}}`;
  },

  muted(value: string, modifier = ""): string {
    return `{"type":"text","variant":"muted","value":${uiApi.quote(value)}${modifierField(modifier)}}`;
  },

  /* ----------------------------- layout ----------------------------- */

  row(children: string[], modifier = ""): string {
    return uiApi.rowGap(8, children, modifier);
  },

  rowGap(gap: number, children: string[], modifier = ""): string {
    return `{"type":"row","gap":${uiApi.integer(gap)},"children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  col(children: string[], modifier = ""): string {
    return uiApi.colGap(10, children, modifier);
  },

  colGap(gap: number, children: string[], modifier = ""): string {
    return `{"type":"column","gap":${uiApi.integer(gap)},"children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  card(title: string, children: string[], modifier = ""): string {
    return `{"type":"card","title":${uiApi.quote(title)},"children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  cardSub(title: string, subtitle: string, children: string[], modifier = ""): string {
    return `{"type":"card","title":${uiApi.quote(title)},"subtitle":${uiApi.quote(subtitle)},"children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  panel(children: string[], modifier = ""): string {
    return `{"type":"card","children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  divider(modifier = ""): string {
    return `{"type":"divider"${modifierField(modifier)}}`;
  },

  /* ---------------------------- controls ---------------------------- */

  button(id: string, label: string, tone = "primary", modifier = ""): string {
    return `{"type":"button","id":${uiApi.quote(id)},"label":${uiApi.quote(label)},"tone":${uiApi.quote(tone)}${modifierField(modifier)}}`;
  },

  input(id: string, label: string, value: string, placeholder = "", modifier = ""): string {
    return `{"type":"input","id":${uiApi.quote(id)},"label":${uiApi.quote(label)},"value":${uiApi.quote(value)},"placeholder":${uiApi.quote(placeholder)}${modifierField(modifier)}}`;
  },

  textarea(
    id: string,
    label: string,
    value: string,
    rows = 8,
    placeholder = "",
    modifier = "",
  ): string {
    return `{"type":"textarea","id":${uiApi.quote(id)},"label":${uiApi.quote(label)},"value":${uiApi.quote(value)},"rows":${uiApi.integer(rows)},"placeholder":${uiApi.quote(placeholder)}${modifierField(modifier)}}`;
  },

  select(id: string, label: string, value: string, options: string[], modifier = ""): string {
    return `{"type":"select","id":${uiApi.quote(id)},"label":${uiApi.quote(label)},"value":${uiApi.quote(value)},"options":${uiApi.strings(options)}${modifierField(modifier)}}`;
  },

  checkbox(id: string, label: string, checked: number, modifier = ""): string {
    return `{"type":"checkbox","id":${uiApi.quote(id)},"label":${uiApi.quote(label)},"checked":${uiApi.flag(checked)}${modifierField(modifier)}}`;
  },

  /* -------------------------- data display -------------------------- */

  badge(label: string, tone = "info", modifier = ""): string {
    return `{"type":"badge","label":${uiApi.quote(label)},"tone":${uiApi.quote(tone)}${modifierField(modifier)}}`;
  },

  stat(label: string, value: string, hint = "", tone = "info", modifier = ""): string {
    return `{"type":"stat","label":${uiApi.quote(label)},"value":${uiApi.quote(value)},"hint":${uiApi.quote(hint)},"tone":${uiApi.quote(tone)}${modifierField(modifier)}}`;
  },

  alert(tone: string, title: string, message: string, modifier = ""): string {
    return `{"type":"alert","tone":${uiApi.quote(tone)},"title":${uiApi.quote(title)},"message":${uiApi.quote(message)}${modifierField(modifier)}}`;
  },

  code(value: string, modifier = ""): string {
    return `{"type":"code","value":${uiApi.quote(value)}${modifierField(modifier)}}`;
  },

  list(items: string[], modifier = ""): string {
    return `{"type":"list","items":${uiApi.strings(items)}${modifierField(modifier)}}`;
  },

  listId(id: string, items: string[], modifier = ""): string {
    return `{"type":"list","id":${uiApi.quote(id)},"items":${uiApi.strings(items)}${modifierField(modifier)}}`;
  },

  listItem(title: string, subtitle = "", meta = "", badge = "", tone = "info", id = "", clickId = ""): string {
    const out: Record<string, string> = { title };
    if (id) out.id = id;
    if (clickId) out.clickId = clickId;
    if (subtitle) out.subtitle = subtitle;
    if (meta) out.meta = meta;
    if (badge) {
      out.badge = badge;
      out.tone = tone || "info";
    }
    return JSON.stringify(out);
  },

  lazyList(
    id: string,
    items: string[],
    pageSize = 40,
    height = 340,
    searchable = 1,
    modifier = "",
  ): string {
    const parsedItems = items.map((raw) => {
      const trimmed = raw.trim();
      if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
        try {
          const obj = JSON.parse(trimmed) as Record<string, unknown>;
          if (obj && typeof obj === "object" && typeof obj.title === "string") {
            return obj;
          }
        } catch {
          /* treat as plain string item */
        }
      }
      return raw;
    });
    const safePage = Math.min(200, Math.max(10, Math.trunc(asNumber(pageSize) || 40)));
    const safeHeight = Math.min(900, Math.max(120, Math.trunc(asNumber(height) || 340)));
    return `{"type":"list","id":${uiApi.quote(id)},"items":${JSON.stringify(parsedItems)},"lazy":true,"pageSize":${safePage},"height":${safeHeight},"searchable":${uiApi.flag(searchable)}${modifierField(modifier)}}`;
  },

  lazyTable(
    id: string,
    caption: string,
    columns: string[],
    rows: string[],
    pageSize = 40,
    height = 340,
    searchable = 1,
    modifier = "",
  ): string {
    const safePage = Math.min(200, Math.max(10, Math.trunc(asNumber(pageSize) || 40)));
    const safeHeight = Math.min(900, Math.max(120, Math.trunc(asNumber(height) || 340)));
    return `{"type":"table","id":${uiApi.quote(id)},"caption":${uiApi.quote(caption)},"columns":${uiApi.strings(columns)},"rows":${uiApi.children(rows)},"lazy":true,"pageSize":${safePage},"height":${safeHeight},"searchable":${uiApi.flag(searchable)}${modifierField(modifier)}}`;
  },

  grid(columns: number, children: string[], gap = 10, modifier = ""): string {
    const cols = uiApi.clamp(columns, 1, 6);
    const safeGap = uiApi.clamp(gap, 0, 32);
    return `{"type":"grid","columns":${cols},"gap":${safeGap},"children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  scroll(height: number, children: string[], modifier = ""): string {
    const safeHeight = uiApi.clamp(height, 100, 900);
    return `{"type":"scroll","height":${safeHeight},"children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  collapsible(
    title: string,
    children: string[],
    defaultOpen = 1,
    subtitle = "",
    modifier = "",
  ): string {
    const sub = subtitle ? `,"subtitle":${uiApi.quote(subtitle)}` : "";
    return `{"type":"collapsible","title":${uiApi.quote(title)}${sub},"defaultOpen":${uiApi.flag(defaultOpen)},"children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  /** `value` is a 0..1 fraction. */
  progress(value: number, modifier = ""): string {
    return `{"type":"progress","value":${uiApi.fraction(value)}${modifierField(modifier)}}`;
  },

  progressPercent(percent: number, modifier = ""): string {
    return uiApi.progress(percent / 100, modifier);
  },

  /** `rows` are already-serialized cell arrays, usually from `ui_cells`. */
  table(caption: string, columns: string[], rows: string[], modifier = ""): string {
    return `{"type":"table","caption":${uiApi.quote(caption)},"columns":${uiApi.strings(columns)},"rows":${uiApi.children(rows)}${modifierField(modifier)}}`;
  },

  tableId(id: string, caption: string, columns: string[], rows: string[], modifier = ""): string {
    return `{"type":"table","id":${uiApi.quote(id)},"caption":${uiApi.quote(caption)},"columns":${uiApi.strings(columns)},"rows":${uiApi.children(rows)}${modifierField(modifier)}}`;
  },

  image(src: string, alt = "", fit = "contain", modifier = ""): string {
    return `{"type":"image","src":${uiApi.quote(src)},"alt":${uiApi.quote(alt)},"fit":${uiApi.quote(fit)}${modifierField(modifier)}}`;
  },

  webview(url: string, title = "", height = 360, modifier = ""): string {
    const safeHeight = uiApi.clamp(height, 120, 900);
    return `{"type":"webview","url":${uiApi.quote(url)},"title":${uiApi.quote(title)},"height":${safeHeight}${modifierField(modifier)}}`;
  },

  menuItem(id: string, label: string, danger = 0): string {
    return `{"id":${uiApi.quote(id)},"label":${uiApi.quote(label)},"danger":${uiApi.flag(danger)}}`;
  },

  contextMenu(nodeJson: string, items: string[]): string {
    try {
      const node = JSON.parse(nodeJson) as Record<string, unknown>;
      if (!node || typeof node !== "object" || Array.isArray(node)) return nodeJson;
      const parsedItems = items
        .map((raw) => {
          try {
            return JSON.parse(raw) as Record<string, unknown>;
          } catch {
            return null;
          }
        })
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item.id === "string" && typeof item.label === "string"));
      return JSON.stringify({ ...node, contextMenu: parsedItems });
    } catch {
      return nodeJson;
    }
  },

  onRightClick(nodeJson: string): string {
    try {
      const node = JSON.parse(nodeJson) as Record<string, unknown>;
      if (!node || typeof node !== "object" || Array.isArray(node)) return nodeJson;
      return JSON.stringify({ ...node, rightClick: true });
    } catch {
      return nodeJson;
    }
  },

  /* --------------------------- tabs + page --------------------------- */

  tabMatched(tabs: string[], eventNode: string): string {
    if (!eventNode) return "";
    for (const raw of tabs) {
      try {
        const parsed = JSON.parse(raw) as { id?: unknown };
        if (parsed && typeof parsed.id === "string" && parsed.id === eventNode) {
          return parsed.id;
        }
      } catch {
        /* ignore malformed tab */
      }
    }
    return "";
  },

  tab(id: string, label: string): string {
    return `{"id":${uiApi.quote(id)},"label":${uiApi.quote(label)}}`;
  },

  tabs(id: string, tabs: string[], active: string, content: string, modifier = "", closable = 0): string {
    const closeFlag = asNumber(closable) === 1 ? `,"closable":true` : "";
    return `{"type":"tabs","id":${uiApi.quote(id)},"tabs":${uiApi.children(tabs)},"active":${uiApi.quote(active)}${closeFlag},"content":${content}${modifierField(modifier)}}`;
  },

  codeEditor(
    id: string,
    value: string,
    language = "txt",
    height = 380,
    wrap = 0,
    fontSize = 12,
    readOnly = 0,
    label = "",
    modifier = "",
  ): string {
    const safeHeight = uiApi.clamp(height, 120, 1200);
    const safeFont = uiApi.clamp(fontSize, 10, 24);
    const lbl = label ? `,"label":${uiApi.quote(label)}` : "";
    return `{"type":"codeeditor","id":${uiApi.quote(id)},"value":${uiApi.quote(value)},"language":${uiApi.quote(language || "txt")},"height":${safeHeight},"fontSize":${safeFont},"wrap":${uiApi.flag(wrap)},"lineNumbers":true,"highlight":true,"readOnly":${uiApi.flag(readOnly)}${lbl}${modifierField(modifier)}}`;
  },

  split(
    first: string,
    second: string,
    ratio = 28,
    direction = "horizontal",
    height = 460,
    gap = 8,
    modifier = "",
  ): string {
    const safeRatio = uiApi.clamp(ratio, 15, 85);
    const safeHeight = uiApi.clamp(height, 120, 1200);
    const safeGap = uiApi.clamp(gap, 0, 32);
    const dir = direction === "vertical" ? "vertical" : "horizontal";
    return `{"type":"split","direction":${uiApi.quote(dir)},"ratio":${safeRatio},"gap":${safeGap},"height":${safeHeight},"first":${first},"second":${second}${modifierField(modifier)}}`;
  },

  treeNode(
    id: string,
    label: string,
    children: string[] = [],
    kind = "file",
    expanded = 1,
    badge = "",
  ): string {
    const out: Record<string, unknown> = {
      id,
      label,
      kind: kind === "dir" ? "dir" : "file",
      expanded: asNumber(expanded) === 1,
    };
    if (badge) out.badge = badge;
    if (children.length > 0) {
      out.children = children.map((raw, index) => {
        try {
          const value = JSON.parse(raw);
          if (typeof value?.id !== "string" || typeof value?.label !== "string") throw new Error();
          return value;
        } catch {
          throw new Error(`TreeNode "${id}": invalid child JSON at index ${index} (${raw.length} chars)`);
        }
      });
    }
    return JSON.stringify(out);
  },

  tree(
    id: string,
    nodes: string[],
    selected = "",
    height = 380,
    emptyText = "",
    modifier = "",
  ): string {
    const safeHeight = uiApi.clamp(height, 100, 1000);
    const sel = selected ? `,"selected":${uiApi.quote(selected)}` : "";
    const empty = emptyText ? `,"emptyText":${uiApi.quote(emptyText)}` : "";
    return `{"type":"tree","id":${uiApi.quote(id)},"nodes":${uiApi.children(nodes)}${sel},"height":${safeHeight}${empty}${modifierField(modifier)}}`;
  },

  markdown(value: string, modifier = ""): string {
    return `{"type":"markdown","value":${uiApi.quote(value)}${modifierField(modifier)}}`;
  },

  filePicker(
    id: string,
    label: string,
    value: string,
    mode = "file",
    startDir = "",
    placeholder = "",
    height = 320,
    emptyText = "",
    modifier = "",
  ): string {
    const safeMode = mode === "dir" || mode === "save" ? mode : "file";
    const safeHeight = uiApi.clamp(height, 120, 900);
    const start = startDir ? `,"startDir":${uiApi.quote(startDir)}` : "";
    const lab = label ? `,"label":${uiApi.quote(label)}` : "";
    const ph = placeholder ? `,"placeholder":${uiApi.quote(placeholder)}` : "";
    const empty = emptyText ? `,"emptyText":${uiApi.quote(emptyText)}` : "";
    return `{"type":"filepicker","id":${uiApi.quote(id)},"mode":${uiApi.quote(safeMode)},"value":${uiApi.quote(value)}${start}${lab}${ph}${empty},"height":${safeHeight}${modifierField(modifier)}}`;
  },

  toolbar(children: string[], gap = 6, modifier = ""): string {
    const safeGap = uiApi.clamp(gap, 0, 24);
    return `{"type":"toolbar","gap":${safeGap},"children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  statusBar(items: string[], modifier = ""): string {
    return `{"type":"statusbar","items":${uiApi.strings(items)}${modifierField(modifier)}}`;
  },

  spacer(modifier = ""): string {
    return `{"type":"spacer"${modifierField(modifier)}}`;
  },

  modal(title: string, closeId: string, open: number, children: string[], modifier = ""): string {
    return `{"type":"modal","title":${uiApi.quote(title)},"closeId":${uiApi.quote(closeId)},"open":${uiApi.flag(open)},"children":${uiApi.children(children)}${modifierField(modifier)}}`;
  },

  page(children: string[], modifier = ""): string {
    return `{"root":{"type":"column","gap":14,"children":${uiApi.children(children)}${modifierField(modifier)}}}`;
  },

  scaffold(body: string, topBar = "", bottomBar = "", gap = 10, modifier = ""): string {
    const parts = [topBar, body, bottomBar].filter((part) => part.trim() !== "");
    return uiApi.colGap(gap, parts.length > 0 ? parts : [uiApi.muted("")], modifier);
  },

  renderWidgetSchema(widgetOrRoot: string): string {
    const trimmed = widgetOrRoot.trim();
    if (trimmed === "") return uiApi.page([]);
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as { root?: unknown };
        if (parsed && typeof parsed === "object" && parsed.root !== undefined) {
          return trimmed;
        }
      } catch {
        /* fall through and let validator diagnose malformed JSON if any */
      }
    }
    return `{"root":${widgetOrRoot}}`;
  },

  /* --------------------------- primitives --------------------------- */

  integer(value: number): string {
    const n = asNumber(value);
    return String(Number.isFinite(n) ? Math.trunc(n) : 0);
  },

  fraction(value: number): string {
    const n = asNumber(value);
    if (!Number.isFinite(n)) return "0";
    return String(Math.min(1, Math.max(0, n)));
  },

  clamp(value: number, min: number, max: number): string {
    const n = asNumber(value);
    const safe = Number.isFinite(n) ? Math.trunc(n) : min;
    return String(Math.min(max, Math.max(min, safe)));
  },
};

export function buildCleanModifier(source: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(modifierSchema.shape)) {
    if (source[key] === undefined) continue;
    const checked = schema.safeParse(source[key]);
    if (checked.success) result[key] = checked.data;
  }
  return result;
}

export function parseCleanModifier(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;

  const clean = buildCleanModifier(parsed as Record<string, unknown>);
  return Object.keys(clean).length === 0 ? undefined : clean;
}

/**
 * Splice a `Modifier(...)` blob into a node. Only whitelisted style keys are
 * kept and the result is re-serialized, so a hand-built modifier string can
 * never inject other fields into the node.
 */
export function modifierField(raw: string): string {
  const clean = parseCleanModifier(raw);
  return clean ? `,"modifier":${JSON.stringify(clean)}` : "";
}

type Args = readonly unknown[];
const str = (args: Args, index: number): string => asString(args[index]);
const num = (args: Args, index: number): number => asNumber(args[index]);
const int = (args: Args, index: number): number => asNumber(args[index]);
const list = (args: Args, index: number): string[] => asStringList(args[index]);

const builder = (
  name: string,
  params: NativeSpec["params"],
  handler: (args: Args) => string,
): NativeSpec => ({
  name,
  params,
  returns: "String",
  handler: (_host, args) => handler(args),
});

/** Trailing `modifier` parameter shared by every builder. */
const MODIFIER_PARAM = stringParam("modifier", "");

/**
 * Native specs for the whole UI kit. `ui_*` names stay stable so every app
 * written against the old library keeps compiling unchanged.
 */
export const UI_SPECS_BASE: readonly NativeSpec[] = [
  builder("ui_quote", [stringParam("value")], (a) => uiApi.quote(str(a, 0))),
  builder("ui_strings", [stringListParam("values")], (a) => uiApi.strings(list(a, 0))),
  builder("ui_children", [stringListParam("nodes")], (a) => uiApi.children(list(a, 0))),
  builder("ui_cells", [stringListParam("values")], (a) => uiApi.cells(list(a, 0))),
  builder("ui_flag", [intParam("value")], (a) => uiApi.flag(int(a, 0))),
  builder(
    "ui_modifier",
    [
      intParam("padding", -1),
      intParam("fill", -1),
      intParam("width", -1),
      intParam("rounded", -1),
      stringParam("align", ""),
      stringParam("background", ""), stringParam("color", ""), stringParam("textAlign", ""),
      intParam("fontSize", -1), stringParam("fontWeight", ""), intParam("height", -1),
      intParam("margin", -1), intParam("border", -1), stringParam("borderColor", ""), intParam("shadow", -1),
      { name: "opacity", type: "Double", default: "-1.0" },
      { name: "fillMaxWidth", type: "Boolean", default: "false" },
      { name: "fillMaxHeight", type: "Boolean", default: "false" },
      { name: "aspectRatio", type: "Double", default: "-1.0" },
    ],
    (a) => uiApi.modifier(int(a, 0), int(a, 1), int(a, 2), int(a, 3), str(a, 4),
      str(a, 5), str(a, 6), str(a, 7), int(a, 8), str(a, 9),
      int(a, 10), int(a, 11), int(a, 12), str(a, 13), int(a, 14),
      num(a, 15), Boolean(a[16]), Boolean(a[17]), num(a, 18)),
  ),

  builder("ui_title", [stringParam("value"), MODIFIER_PARAM], (a) =>
    uiApi.title(str(a, 0), str(a, 1)),
  ),
  builder("ui_heading", [stringParam("value"), MODIFIER_PARAM], (a) =>
    uiApi.heading(str(a, 0), str(a, 1)),
  ),
  builder("ui_text", [stringParam("value"), MODIFIER_PARAM], (a) =>
    uiApi.text(str(a, 0), str(a, 1)),
  ),
  builder("ui_muted", [stringParam("value"), MODIFIER_PARAM], (a) =>
    uiApi.muted(str(a, 0), str(a, 1)),
  ),

  builder(
    "ui_row",
    [stringListParam("children"), intParam("gap", 8), MODIFIER_PARAM],
    (a) => uiApi.rowGap(int(a, 1), list(a, 0), str(a, 2)),
  ),
  builder(
    "ui_row_gap",
    [intParam("gap"), stringListParam("children"), MODIFIER_PARAM],
    (a) => uiApi.rowGap(int(a, 0), list(a, 1), str(a, 2)),
  ),
  builder(
    "ui_col",
    [stringListParam("children"), intParam("gap", 10), MODIFIER_PARAM],
    (a) => uiApi.colGap(int(a, 1), list(a, 0), str(a, 2)),
  ),
  builder(
    "ui_col_gap",
    [intParam("gap"), stringListParam("children"), MODIFIER_PARAM],
    (a) => uiApi.colGap(int(a, 0), list(a, 1), str(a, 2)),
  ),
  builder("ui_card", [stringParam("title"), stringListParam("children"), MODIFIER_PARAM], (a) =>
    uiApi.card(str(a, 0), list(a, 1), str(a, 2)),
  ),
  builder(
    "ui_card_sub",
    [stringParam("title"), stringParam("subtitle"), stringListParam("children"), MODIFIER_PARAM],
    (a) => uiApi.cardSub(str(a, 0), str(a, 1), list(a, 2), str(a, 3)),
  ),
  builder("ui_panel", [stringListParam("children"), MODIFIER_PARAM], (a) =>
    uiApi.panel(list(a, 0), str(a, 1)),
  ),
  builder("ui_divider", [MODIFIER_PARAM], (a) => uiApi.divider(str(a, 0))),

  builder(
    "ui_button",
    [stringParam("id"), stringParam("label"), stringParam("tone", "primary"), MODIFIER_PARAM],
    (a) => uiApi.button(str(a, 0), str(a, 1), str(a, 2), str(a, 3)),
  ),
  builder(
    "ui_input",
    [
      stringParam("id"),
      stringParam("label"),
      stringParam("value"),
      stringParam("placeholder", ""),
      MODIFIER_PARAM,
    ],
    (a) => uiApi.input(str(a, 0), str(a, 1), str(a, 2), str(a, 3), str(a, 4)),
  ),
  builder(
    "ui_textarea",
    [
      stringParam("id"),
      stringParam("label"),
      stringParam("value"),
      intParam("rows", 8),
      stringParam("placeholder", ""),
      MODIFIER_PARAM,
    ],
    (a) => uiApi.textarea(str(a, 0), str(a, 1), str(a, 2), int(a, 3), str(a, 4), str(a, 5)),
  ),
  builder(
    "ui_select",
    [
      stringParam("id"),
      stringParam("label"),
      stringParam("value"),
      stringListParam("options"),
      MODIFIER_PARAM,
    ],
    (a) => uiApi.select(str(a, 0), str(a, 1), str(a, 2), list(a, 3), str(a, 4)),
  ),
  builder(
    "ui_checkbox",
    [stringParam("id"), stringParam("label"), intParam("checked"), MODIFIER_PARAM],
    (a) => uiApi.checkbox(str(a, 0), str(a, 1), int(a, 2), str(a, 3)),
  ),

  builder("ui_badge", [stringParam("label"), stringParam("tone", "info"), MODIFIER_PARAM], (a) =>
    uiApi.badge(str(a, 0), str(a, 1), str(a, 2)),
  ),
  builder(
    "ui_stat",
    [
      stringParam("label"),
      stringParam("value"),
      stringParam("hint", ""),
      stringParam("tone", "info"),
      MODIFIER_PARAM,
    ],
    (a) => uiApi.stat(str(a, 0), str(a, 1), str(a, 2), str(a, 3), str(a, 4)),
  ),
  builder(
    "ui_alert",
    [stringParam("tone"), stringParam("title"), stringParam("message"), MODIFIER_PARAM],
    (a) => uiApi.alert(str(a, 0), str(a, 1), str(a, 2), str(a, 3)),
  ),
  builder("ui_code", [stringParam("value"), MODIFIER_PARAM], (a) =>
    uiApi.code(str(a, 0), str(a, 1)),
  ),
  builder("ui_list", [stringListParam("items"), MODIFIER_PARAM], (a) =>
    uiApi.list(list(a, 0), str(a, 1)),
  ),
  builder("ui_list_id", [stringParam("id"), stringListParam("items"), MODIFIER_PARAM], (a) =>
    uiApi.listId(str(a, 0), list(a, 1), str(a, 2)),
  ),
  builder(
    "ui_list_item",
    [
      stringParam("title"),
      stringParam("subtitle", ""),
      stringParam("meta", ""),
      stringParam("badge", ""),
      stringParam("tone", "info"),
      stringParam("id", ""),
      stringParam("clickId", ""),
    ],
    (a) => uiApi.listItem(str(a, 0), str(a, 1), str(a, 2), str(a, 3), str(a, 4), str(a, 5), str(a, 6)),
  ),
  builder(
    "ui_lazy_list",
    [
      stringParam("id"),
      stringListParam("items"),
      intParam("pageSize", 40),
      intParam("height", 340),
      intParam("searchable", 1),
      MODIFIER_PARAM,
    ],
    (a) => uiApi.lazyList(str(a, 0), list(a, 1), int(a, 2), int(a, 3), int(a, 4), str(a, 5)),
  ),
  builder(
    "ui_lazy_table",
    [
      stringParam("id"),
      stringParam("caption"),
      stringListParam("columns"),
      stringListParam("rows"),
      intParam("pageSize", 40),
      intParam("height", 340),
      intParam("searchable", 1),
      MODIFIER_PARAM,
    ],
    (a) =>
      uiApi.lazyTable(
        str(a, 0),
        str(a, 1),
        list(a, 2),
        list(a, 3),
        int(a, 4),
        int(a, 5),
        int(a, 6),
        str(a, 7),
      ),
  ),
  builder(
    "ui_grid",
    [intParam("columns"), stringListParam("children"), intParam("gap", 10), MODIFIER_PARAM],
    (a) => uiApi.grid(int(a, 0), list(a, 1), int(a, 2), str(a, 3)),
  ),
  builder(
    "ui_scroll",
    [intParam("height"), stringListParam("children"), MODIFIER_PARAM],
    (a) => uiApi.scroll(int(a, 0), list(a, 1), str(a, 2)),
  ),
  builder(
    "ui_collapsible",
    [
      stringParam("title"),
      stringListParam("children"),
      intParam("defaultOpen", 1),
      stringParam("subtitle", ""),
      MODIFIER_PARAM,
    ],
    (a) => uiApi.collapsible(str(a, 0), list(a, 1), int(a, 2), str(a, 3), str(a, 4)),
  ),
  builder("ui_progress", [doubleParam("value"), MODIFIER_PARAM], (a) =>
    uiApi.progress(num(a, 0), str(a, 1)),
  ),
  builder("ui_progress_percent", [intParam("percent"), MODIFIER_PARAM], (a) =>
    uiApi.progressPercent(int(a, 0), str(a, 1)),
  ),
  builder(
    "ui_table",
    [stringParam("caption"), stringListParam("columns"), stringListParam("rows"), MODIFIER_PARAM],
    (a) => uiApi.table(str(a, 0), list(a, 1), list(a, 2), str(a, 3)),
  ),
  builder(
    "ui_table_id",
    [stringParam("id"), stringParam("caption"), stringListParam("columns"), stringListParam("rows"), MODIFIER_PARAM],
    (a) => uiApi.tableId(str(a, 0), str(a, 1), list(a, 2), list(a, 3), str(a, 4)),
  ),
  builder(
    "ui_image",
    [stringParam("src"), stringParam("alt", ""), stringParam("fit", "contain"), MODIFIER_PARAM],
    (a) => uiApi.image(str(a, 0), str(a, 1), str(a, 2), str(a, 3)),
  ),
  builder(
    "ui_webview",
    [stringParam("url"), stringParam("title", ""), intParam("height", 360), MODIFIER_PARAM],
    (a) => uiApi.webview(str(a, 0), str(a, 1), int(a, 2), str(a, 3)),
  ),
  builder("ui_menu_item", [stringParam("id"), stringParam("label"), intParam("danger", 0)], (a) =>
    uiApi.menuItem(str(a, 0), str(a, 1), int(a, 2)),
  ),
  builder("ui_context_menu", [stringParam("node"), stringListParam("items")], (a) =>
    uiApi.contextMenu(str(a, 0), list(a, 1)),
  ),
  builder("ui_on_right_click", [stringParam("node")], (a) => uiApi.onRightClick(str(a, 0))),

  builder("ui_tab", [stringParam("id"), stringParam("label")], (a) => uiApi.tab(str(a, 0), str(a, 1))),
  builder("ui_tab_matched", [stringListParam("tabs"), stringParam("eventNode")], (a) =>
    uiApi.tabMatched(list(a, 0), str(a, 1)),
  ),
  builder(
    "ui_tabs",
    [
      stringParam("id"),
      stringListParam("tabs"),
      stringParam("active"),
      stringParam("content"),
      MODIFIER_PARAM,
      intParam("closable", 0),
    ],
    (a) => uiApi.tabs(str(a, 0), list(a, 1), str(a, 2), str(a, 3), str(a, 4), int(a, 5)),
  ),
  builder(
    "ui_code_editor",
    [
      stringParam("id"),
      stringParam("value"),
      stringParam("language", "txt"),
      intParam("height", 380),
      intParam("wrap", 0),
      intParam("fontSize", 12),
      intParam("readOnly", 0),
      stringParam("label", ""),
      MODIFIER_PARAM,
    ],
    (a) =>
      uiApi.codeEditor(
        str(a, 0),
        str(a, 1),
        str(a, 2),
        int(a, 3),
        int(a, 4),
        int(a, 5),
        int(a, 6),
        str(a, 7),
        str(a, 8),
      ),
  ),
  builder(
    "ui_split",
    [
      stringParam("first"),
      stringParam("second"),
      intParam("ratio", 28),
      stringParam("direction", "horizontal"),
      intParam("height", 460),
      intParam("gap", 8),
      MODIFIER_PARAM,
    ],
    (a) => uiApi.split(str(a, 0), str(a, 1), int(a, 2), str(a, 3), int(a, 4), int(a, 5), str(a, 6)),
  ),
  builder(
    "ui_tree_node",
    [
      stringParam("id"),
      stringParam("label"),
      stringListParam("children"),
      stringParam("kind", "file"),
      intParam("expanded", 1),
      stringParam("badge", ""),
    ],
    (a) => uiApi.treeNode(str(a, 0), str(a, 1), list(a, 2), str(a, 3), int(a, 4), str(a, 5)),
  ),
  builder(
    "ui_tree",
    [
      stringParam("id"),
      stringListParam("nodes"),
      stringParam("selected", ""),
      intParam("height", 380),
      stringParam("emptyText", ""),
      MODIFIER_PARAM,
    ],
    (a) => uiApi.tree(str(a, 0), list(a, 1), str(a, 2), int(a, 3), str(a, 4), str(a, 5)),
  ),
  builder(
    "ui_file_picker",
    [
      stringParam("id"),
      stringParam("label"),
      stringParam("value"),
      stringParam("mode", "file"),
      stringParam("startDir", ""),
      stringParam("placeholder", ""),
      intParam("height", 320),
      stringParam("emptyText", ""),
      MODIFIER_PARAM,
    ],
    (a) =>
      uiApi.filePicker(
        str(a, 0),
        str(a, 1),
        str(a, 2),
        str(a, 3),
        str(a, 4),
        str(a, 5),
        int(a, 6),
        str(a, 7),
        str(a, 8),
      ),
  ),
  builder("ui_markdown", [stringParam("value"), MODIFIER_PARAM], (a) => uiApi.markdown(str(a, 0), str(a, 1))),
  builder(
    "ui_toolbar",
    [stringListParam("children"), intParam("gap", 6), MODIFIER_PARAM],
    (a) => uiApi.toolbar(list(a, 0), int(a, 1), str(a, 2)),
  ),
  builder("ui_statusbar", [stringListParam("items"), MODIFIER_PARAM], (a) => uiApi.statusBar(list(a, 0), str(a, 1))),
  builder("ui_spacer", [MODIFIER_PARAM], (a) => uiApi.spacer(str(a, 0))),
  builder(
    "ui_modal",
    [stringParam("title"), stringParam("closeId"), intParam("open"), stringListParam("children"), MODIFIER_PARAM],
    (a) => uiApi.modal(str(a, 0), str(a, 1), int(a, 2), list(a, 3), str(a, 4)),
  ),
  builder("ui_page", [stringListParam("children"), MODIFIER_PARAM], (a) =>
    uiApi.page(list(a, 0), str(a, 1)),
  ),
  builder(
    "ui_scaffold",
    [stringParam("body"), stringParam("topBar", ""), stringParam("bottomBar", ""), intParam("gap", 10), MODIFIER_PARAM],
    (a) => uiApi.scaffold(str(a, 0), str(a, 1), str(a, 2), int(a, 3), str(a, 4)),
  ),

  {
    name: "ui_render",
    params: [stringParam("widget")],
    returns: "Void",
    doc: "Render a root Widget node (Column, Scaffold, Page, Card, Split, ...).",
    handler: (host, a) => render(host, uiApi.renderWidgetSchema(str(a, 0))),
  },
  {
    name: "ui_clicked",
    params: [stringParam("id")],
    returns: "Boolean",
    doc: "True when this run was a click on the given node id.",
    handler: (host, a) => host.ui.eventType() === "click" && host.ui.eventNode() === asString(a[0]),
  },
  {
    name: "ui_changed",
    params: [stringParam("id")],
    returns: "Boolean",
    doc: "True when this run was a change on the given node id.",
    handler: (host, a) =>
      host.ui.eventType() === "change" && host.ui.eventNode() === asString(a[0]),
  },
  {
    name: "ui_right_clicked",
    params: [stringParam("id")],
    returns: "Boolean",
    doc: "True when this run was a right-click / contextmenu action on the given node id.",
    handler: (host, a) =>
      host.ui.eventType() === "contextmenu" && host.ui.eventNode() === asString(a[0]),
  },
  {
    name: "ui_resized",
    params: [],
    returns: "Boolean",
    doc: "True when this run was triggered by a window resize event.",
    handler: (host) => host.ui.eventType() === "resize",
  },
  {
    name: "ui_viewport_width",
    params: [],
    returns: "Int",
    doc: "Last known viewport width in px (0 before first resize measurement).",
    handler: (host) => {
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
  },
  {
    name: "ui_viewport_height",
    params: [],
    returns: "Int",
    doc: "Last known viewport height in px (0 before first resize measurement).",
    handler: (host) => {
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
  },
  {
    name: "ui_value",
    params: [],
    returns: "String",
    doc: "Shorthand for the current change event value.",
    handler: (host) => host.ui.eventValue(),
  },
  {
    name: "ui_event_node",
    params: [],
    returns: "String",
    doc: "Id of the node that triggered the current event.",
    handler: (host) => host.ui.eventNode(),
  },
  {
    name: "ui_event_type",
    params: [],
    returns: "String",
    doc: 'Current event type ("click", "change", or "").',
    handler: (host) => host.ui.eventType(),
  },
];

const baseByName = new Map(UI_SPECS_BASE.map((spec) => [spec.name, spec]));

function alias(name: string, target: string): NativeSpec {
  const spec = baseByName.get(target);
  if (!spec) throw new Error(`unknown ui native: ${target}`);
  return { ...spec, name, doc: `Compose-style alias of ${target}.` };
}

/**
 * Capitalized Compose-like surface. Same handlers as `ui_*`; only the names
 * differ, so both stay in sync automatically.
 */
export const COMPOSE_UI_SPECS: readonly NativeSpec[] = [
  alias("Render", "ui_render"),
  alias("Page", "ui_page"),
  alias("Scaffold", "ui_scaffold"),
  alias("Modifier", "ui_modifier"),

  alias("Title", "ui_title"),
  alias("Heading", "ui_heading"),
  alias("Text", "ui_text"),
  alias("Muted", "ui_muted"),

  alias("Row", "ui_row"),
  alias("Column", "ui_col"),
  alias("Card", "ui_card"),
  alias("CardSub", "ui_card_sub"),
  alias("Panel", "ui_panel"),
  alias("Divider", "ui_divider"),

  alias("Badge", "ui_badge"),
  alias("Stat", "ui_stat"),
  alias("Alert", "ui_alert"),
  alias("Code", "ui_code"),
  alias("Items", "ui_list"),
  alias("ListItem", "ui_list_item"),
  alias("Grid", "ui_grid"),
  alias("Scroll", "ui_scroll"),
  alias("Collapsible", "ui_collapsible"),
  alias("Progress", "ui_progress"),
  alias("ProgressPercent", "ui_progress_percent"),
  alias("Table", "ui_table"),
  alias("Cells", "ui_cells"),
  alias("Image", "ui_image"),
  alias("WebView", "ui_webview"),
  alias("ContextMenu", "ui_context_menu"),
  alias("OnRightClick", "ui_on_right_click"),

  alias("Tab", "ui_tab"),
  alias("Split", "ui_split"),
  alias("TreeNode", "ui_tree_node"),
  alias("FilePicker", "ui_file_picker"),
  alias("Markdown", "ui_markdown"),
  alias("Toolbar", "ui_toolbar"),
  alias("StatusBar", "ui_statusbar"),
  alias("Spacer", "ui_spacer"),

  alias("Clicked", "ui_clicked"),
  alias("Changed", "ui_changed"),
  alias("RightClicked", "ui_right_clicked"),
  alias("Resized", "ui_resized"),
  alias("ViewportWidth", "ui_viewport_width"),
  alias("ViewportHeight", "ui_viewport_height"),
  alias("Value", "ui_value"),
  alias("EventNode", "ui_event_node"),
  alias("EventType", "ui_event_type"),
];

/** Full UI library: stable `ui_*` names plus the Compose-style aliases. */
export const UI_SPECS: readonly NativeSpec[] = [...UI_SPECS_BASE, ...COMPOSE_UI_SPECS];
