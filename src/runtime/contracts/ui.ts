import type { EventTarget } from "./event-target";
import { z } from "zod";
import {
  accordionItemSchema,
  breadcrumbItemSchema,
  buttonSizeSchema,
  buttonToneSchema,
  calendarEventSchema,
  canvasCommandSchema,
  chartSeriesSchema,
  dataColumnSchema,
  descriptionItemSchema,
  kanbanColumnSchema,
  menuDefinitionSchema,
  menuItemSchema,
  navigationItemSchema,
  stepItemSchema,
  timelineItemSchema,
  type UIAccordionItem,
  type UIBreadcrumbItem,
  type UIButtonSize,
  type UICalendarEvent,
  type UICanvasCommand,
  type UIChartSeries,
  type UIChartType,
  type UICursor,
  type UIDataColumn,
  type UIDescriptionItem,
  type UIExtendedButtonTone,
  type UIKanbanColumn,
  type UIMenuDefinition,
  type UINavigationItem,
  type UIOverflow,
  type UIStepItem,
  type UITimelineItem,
} from "./ui-design-system";

export * from "./ui-design-system";

/**
 * Declarative UI contract. Tools never touch the DOM: they send this JSON to
 * os.ui.render() and the OS renders it with trusted React components.
 */
export type UITextVariant = "h1" | "h2" | "body" | "muted";
export type UITone = "info" | "warn" | "error";
export type UIButtonTone = UIExtendedButtonTone;
export type UICardTone = "default" | "accent";

export type UITab = { id: string; label: string };
export type UIModifierAlign = "start" | "center" | "end" | "stretch";

export type UITreeNode = {
  id: string;
  label: string;
  kind?: "dir" | "file";
  expanded?: boolean;
  badge?: string;
  children?: UITreeNode[];
};

export type UIContextMenuItem = {
  id: string;
  label: string;
  danger?: boolean;
};

export type UIListItem =
  | string
  | {
      id?: string;
      /** Set when the row has its own click handler; its clicks go here, not to the list. */
      clickId?: string;
      title: string;
      subtitle?: string;
      meta?: string;
      badge?: string;
      tone?: UITone;
    };

/**
 * Compose-style layout modifier. `Modifier(...)` in the app API serializes to
 * this shape and the renderer applies it on the node it is attached to, so the
 * layout stays declarative and fully bounded by the validator.
 */
export type UIModifier = z.infer<typeof modifierSchema>;
export type UIEditorAction = {
  label: string;
  snippet: string;
  icon?: string;
  tooltip?: string;
};

export type UINode =
  | { type: "text"; id?: string; value: string; variant?: UITextVariant; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | {
      type: "button";
      id: string;
      label: string;
      disabled?: boolean;
      loading?: boolean;
      icon?: string;
      size?: UIButtonSize;
      tone?: UIButtonTone;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "input";
      id: string;
      value: string;
      placeholder?: string;
      label?: string;
      inputType?: "text" | "password" | "number" | "date" | "time";
      min?: number;
      max?: number;
      step?: number;
      required?: boolean;
      disabled?: boolean;
      error?: string;
      helperText?: string;
      maxLength?: number;
      prefixIcon?: string;
      suffixIcon?: string;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "switch";
      id: string;
      label: string;
      checked: boolean;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "slider";
      id: string;
      label?: string;
      value: number;
      min?: number;
      max?: number;
      step?: number;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "radiogroup";
      id: string;
      label?: string;
      value: string;
      options: string[];
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "textarea";
      id: string;
      value: string;
      placeholder?: string;
      rows?: number;
      label?: string;
      error?: string;
      helperText?: string;
      disabled?: boolean;
      readOnly?: boolean;
      monospace?: boolean;
      dark?: boolean;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | { type: "select"; id: string; value: string; options: string[]; label?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "checkbox"; id: string; label: string; checked: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "row"; id?: string; gap?: number; noWrap?: boolean; clickable?: boolean; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "column"; id?: string; gap?: number; clickable?: boolean; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | {
      type: "card";
      id?: string;
      title?: string;
      subtitle?: string;
      tone?: UICardTone;
      clickable?: boolean;
      children: UINode[];
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | { type: "tabs"; id: string; tabs: UITab[]; active: string; closable?: boolean; content: UINode; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | {
      type: "table";
      id?: string;
      caption?: string;
      columns: string[];
      rows: string[][];
      lazy?: boolean;
      pageSize?: number;
      height?: number;
      searchable?: boolean;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "stat";
      id?: string;
      label: string;
      value: string;
      hint?: string;
      tone?: UITone;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | { type: "badge"; id?: string; label: string; tone?: UITone; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "alert"; id?: string; tone: UITone; title: string; message: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "progress"; id?: string; value: number; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "divider"; id?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | {
      type: "list";
      id?: string;
      items: UIListItem[];
      lazy?: boolean;
      pageSize?: number;
      height?: number;
      searchable?: boolean;
      emptyText?: string;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | { type: "code"; id?: string; value: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | {
      type: "grid";
      id?: string;
      columns?: number;
      gap?: number;
      children: UINode[];
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "scroll";
      id?: string;
      height?: number;
      children: UINode[];
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "collapsible";
      id?: string;
      title: string;
      subtitle?: string;
      defaultOpen?: boolean;
      children: UINode[];
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "image";
      id?: string;
      src: string;
      alt?: string;
      fit?: "contain" | "cover" | "fill" | "none" | "scale-down";
      modifier?: UIModifier;
    }
  | {
      type: "webview";
      id?: string;
      url: string;
      title?: string;
      height?: number;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "codeeditor";
      id: string;
      value: string;
      language?: string;
      label?: string;
      placeholder?: string;
      height?: number;
      fontSize?: number;
      wrap?: boolean;
      lineNumbers?: boolean;
      highlight?: boolean;
      readOnly?: boolean;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "split";
      id?: string;
      direction?: "horizontal" | "vertical";
      ratio?: number;
      gap?: number;
      height?: number;
      first: UINode;
      second: UINode;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "tree";
      id: string;
      nodes: UITreeNode[];
      selected?: string;
      height?: number;
      emptyText?: string;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "filepicker";
      id: string;
      mode?: "file" | "dir" | "save";
      value: string;
      startDir?: string;
      label?: string;
      placeholder?: string;
      height?: number;
      emptyText?: string;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | {
      type: "markdown";
      id?: string;
      value: string;
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  | { type: "toolbar"; id?: string; gap?: number; noWrap?: boolean; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "statusbar"; id?: string; items: string[]; rightItems?: string[]; dotColor?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "spacer"; id?: string; modifier?: UIModifier }
  | {
      type: "modal";
      id?: string;
      title: string;
      open: boolean;
      closeId: string;
      maxWidth?: number;
      maxHeight?: string;
      scrollable?: boolean;
      footer?: UINode[];
      children: UINode[];
      contextMenu?: UIContextMenuItem[];
      rightClick?: boolean;
      modifier?: UIModifier;
    }
  // 1. Navigation
  | { type: "sidebar"; id: string; title?: string; subtitle?: string; selected: string; items: UINavigationItem[]; collapsed?: boolean; footer?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "navigationrail"; id: string; selected: string; items: UINavigationItem[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "bottomnavigation"; id: string; selected: string; items: UINavigationItem[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "drawer"; id?: string; title?: string; open: boolean; closeId: string; side?: "left" | "right"; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "appbar"; id?: string; title: string; subtitle?: string; backId?: string; menuId?: string; actions?: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "menubar"; id: string; menus: UIMenuDefinition[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "segmentedcontrol"; id: string; options: string[]; value: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "breadcrumb"; id?: string; items: UIBreadcrumbItem[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "pagination"; id: string; page: number; totalPages: number; pageSize?: number; totalItems?: number; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "stepper"; id?: string; steps: UIStepItem[]; activeStep: number; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  // 2. Layout
  | { type: "stack"; id?: string; align?: UIModifierAlign; justify?: "start" | "center" | "end"; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "wrap"; id?: string; gap?: number; align?: UIModifierAlign; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "center"; id?: string; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "align"; id?: string; align?: UIModifierAlign; verticalAlign?: "start" | "center" | "end"; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "box"; id?: string; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "aspectratio"; id?: string; ratio: number; child: UINode; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "responsivelayout"; id?: string; desktop: UINode; tablet?: UINode; mobile?: UINode; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "adaptivescaffold"; id: string; title: string; subtitle?: string; navigation: UINavigationItem[]; selected: string; body: UINode; topBar?: UINode; bottomBar?: UINode; actions?: UINode[]; sidebarFooter?: UINode[]; activeBar?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "resizablesplit"; id?: string; direction?: "horizontal" | "vertical"; ratio?: number; minRatio?: number; maxRatio?: number; minFirstWidth?: number; maxFirstWidth?: number; gap?: number; height?: number; first: UINode; second: UINode; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "section"; id?: string; title: string; subtitle?: string; actions?: UINode[]; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "stickyheader"; id?: string; offset?: number; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  // 3. Actions
  | { type: "icon"; id?: string; name: string; size?: number; color?: string; label?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "iconbutton"; id: string; icon: string; label: string; tone?: UIButtonTone; size?: UIButtonSize; disabled?: boolean; loading?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "buttongroup"; id?: string; attached?: boolean; gap?: number; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "dropdownbutton"; id: string; label: string; items: UIContextMenuItem[]; tone?: UIButtonTone; icon?: string; disabled?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "splitbutton"; id: string; label: string; items: UIContextMenuItem[]; tone?: UIButtonTone; disabled?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "fab"; id: string; icon?: string; label?: string; position?: "bottom-right" | "bottom-left" | "inline"; tone?: UIButtonTone; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "togglebutton"; id: string; label: string; pressed: boolean; icon?: string; disabled?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "link"; id?: string; label: string; href?: string; external?: boolean; disabled?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "chip"; id?: string; label: string; selected?: boolean; removable?: boolean; tone?: UITone; icon?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "actionmenu"; id: string; items: UIContextMenuItem[]; label?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "tooltip"; id?: string; text: string; child: UINode; position?: "top" | "bottom" | "left" | "right"; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  // 4. Forms
  | { type: "form"; id?: string; gap?: number; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "formfield"; id?: string; label: string; required?: boolean; helperText?: string; error?: string; child: UINode; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "searchbar"; id: string; value: string; placeholder?: string; debounceMs?: number; clearable?: boolean; shortcut?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "autocomplete"; id: string; label?: string; value: string; options: string[]; placeholder?: string; error?: string; helperText?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "combobox"; id: string; label?: string; value: string; options: string[]; placeholder?: string; error?: string; helperText?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "multiselect"; id: string; label?: string; values: string[]; options: string[]; placeholder?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "taginput"; id: string; label?: string; tags: string[]; placeholder?: string; maxTags?: number; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "colorpicker"; id: string; label?: string; value: string; presets?: string[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "daterangepicker"; id: string; label?: string; start: string; end: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "rating"; id: string; label?: string; value: number; max?: number; readOnly?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "filedropzone"; id: string; label?: string; hint?: string; accept?: string; multiple?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "richtexteditor"; id: string; label?: string; value: string; placeholder?: string; height?: number; extraActions?: UIEditorAction[]; trailingActions?: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  // 5. Data Display
  | { type: "datagrid"; id: string; caption?: string; columns: UIDataColumn[]; rows: string[][]; sortable?: boolean; filterable?: boolean; editable?: boolean; pageSize?: number; height?: number; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "calendar"; id: string; month: string; selectedDate?: string; events?: UICalendarEvent[]; showNavigation?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "weekcalendar"; id: string; weekStart: string; selectedDate?: string; events?: UICalendarEvent[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "agenda"; id?: string; items: UICalendarEvent[]; emptyText?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "timeline"; id?: string; items: UITimelineItem[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "kanban"; id: string; columns: UIKanbanColumn[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "avatar"; id?: string; name: string; src?: string; size?: "sm" | "md" | "lg"; status?: "online" | "offline" | "busy"; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "tag"; id?: string; label: string; tone?: UITone; removable?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "keyvalue"; id?: string; label: string; value: string; mono?: boolean; copyable?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "descriptionlist"; id?: string; items: UIDescriptionItem[]; columns?: number; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "accordion"; id?: string; items: UIAccordionItem[]; allowMultiple?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "emptystate"; id?: string; title: string; description?: string; actionLabel?: string; actionId?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "skeleton"; id?: string; variant?: "text" | "card" | "avatar" | "rect"; lines?: number; height?: number; width?: number; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "virtuallist"; id: string; items: UIListItem[]; itemHeight?: number; height?: number; emptyText?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  // 6. Feedback & Overlay
  | { type: "spinner"; id?: string; size?: "sm" | "md" | "lg"; label?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "loadingoverlay"; id?: string; open: boolean; label?: string; child?: UINode; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "snackbar"; id: string; open: boolean; message: string; actionLabel?: string; tone?: UITone; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "popover"; id: string; triggerLabel: string; open?: boolean; notify?: boolean; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "bottomsheet"; id?: string; title?: string; open: boolean; closeId: string; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "sidesheet"; id?: string; title?: string; open: boolean; closeId: string; side?: "left" | "right"; width?: number; children: UINode[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "banner"; id?: string; tone: UITone; title?: string; message: string; dismissId?: string; actionLabel?: string; actionId?: string; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "confirmdialog"; id?: string; title: string; message: string; open: boolean; confirmId: string; cancelId: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "progressring"; id?: string; value: number; size?: number; strokeWidth?: number; label?: string; tone?: UITone; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  // 7. Chart & Graphics
  | { type: "chart"; id?: string; chartType: UIChartType; title?: string; series: UIChartSeries[]; labels?: string[]; height?: number; value?: number; max?: number; unit?: string; showLegend?: boolean; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier }
  | { type: "canvas"; id?: string; width: number; height: number; commands: UICanvasCommand[]; contextMenu?: UIContextMenuItem[]; rightClick?: boolean; modifier?: UIModifier };

export type UISchema = { root: UINode };

const OPTIONAL_ID = z.string().min(1).max(64).optional();
const REQUIRED_ID = z.string().min(1).max(64);
const OPTIONAL_LABEL = z.string().max(200).optional();
const TONE = z.enum(["info", "warn", "error"]);

const paint = z.string().regex(/^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|theme:(?:surface|background|primary|secondary|text|text-muted|border|danger|success|warning|accent)|transparent|black|white|red|green|blue|gray|orange|purple|yellow)$/i);
export const modifierSchema = z
  .object({
    padding: z.number().int().min(0).max(64).optional(),
    paddingHorizontal: z.number().int().min(0).max(64).optional(),
    paddingVertical: z.number().int().min(0).max(64).optional(),
    width: z.number().int().min(0).max(2000).optional(),
    minWidth: z.number().int().min(0).max(2000).optional(),
    maxWidth: z.number().int().min(0).max(2000).optional(),
    fill: z.number().int().min(0).max(4).optional(),
    rounded: z.number().int().min(0).max(999).optional(),
    radius: z.number().int().min(0).max(999).optional(),
    align: z.enum(["start", "center", "end", "stretch"]).optional(),
    background: paint.optional(),
    color: paint.optional(),
    textAlign: z.enum(["left", "center", "right", "start", "end", "justify"]).optional(),
    fontSize: z.number().int().min(8).max(120).optional(),
    fontWeight: z.enum(["normal", "bold", "lighter", "bolder", "100", "200", "300", "400", "500", "600", "700", "800", "900"]).optional(),
    fontFamily: z.enum(["sans", "mono", "serif"]).optional(),
    noWrap: z.boolean().optional(),
    height: z.number().int().min(0).max(2000).optional(),
    minHeight: z.number().int().min(0).max(2000).optional(),
    maxHeight: z.number().int().min(0).max(2000).optional(),
    margin: z.number().int().min(0).max(64).optional(),
    border: z.number().int().min(0).max(16).optional(),
    borderColor: paint.optional(),
    shadow: z.number().int().min(0).max(64).optional(),
    opacity: z.number().min(0).max(1).optional(),
    fillMaxWidth: z.boolean().optional(),
    fillMaxHeight: z.boolean().optional(),
    aspectRatio: z.number().min(0.01).max(100).optional(),
    overflow: z.enum(["visible", "hidden", "auto", "scroll"] as const satisfies readonly UIOverflow[]).optional(),
    cursor: z.enum(["default", "pointer", "text", "move", "not-allowed"] as const satisfies readonly UICursor[]).optional(),
    visible: z.boolean().optional(),
    disabled: z.boolean().optional(),
  });
const MODIFIER = modifierSchema.optional();

const CONTEXT_MENU = z
  .array(
    z.object({
      id: REQUIRED_ID,
      label: z.string().min(1).max(80),
      danger: z.boolean().optional(),
    }),
  )
  .max(16)
  .optional();

export type AssetEntry = { mime: string; data: string };

export function isInlineImage(src: string) {
  return /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/]+={0,2}$/i.test(src);
}

const ASSET_IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif)$/i;

export function isAssetImage(src: string): boolean {
  if (!src.startsWith("asset:")) return false;
  const relPath = src.slice("asset:".length);
  if (relPath.length === 0 || relPath.length > 512) return false;
  if (relPath.startsWith("/") || relPath.endsWith("/")) return false;
  if (relPath.includes("\\") || relPath.includes("..")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(relPath)) return false;

  const segments = relPath.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") return false;
    if (segment.trim() !== segment) return false;
  }
  const fileName = segments[segments.length - 1];
  return ASSET_IMAGE_EXT_RE.test(fileName) && !/^\.(?:png|jpe?g|gif|webp|avif)$/i.test(fileName);
}

export function imageOrigin(src: string): string | null {
  if (src.length > 2048) return null;
  try {
    const url = new URL(src);
    return url.protocol === "https:" && !url.username && !url.password ? url.origin : null;
  } catch {
    return null;
  }
}

const HTTP_URL = z
  .string()
  .min(8)
  .max(2048)
  .refine((raw) => {
    try {
      const parsed = new URL(raw);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "WebView only allows http/https URLs");

const uiTreeNodeSchema: z.ZodType<UITreeNode> = z.lazy(() =>
  z.object({
    id: z.string().min(1).max(256),
    label: z.string().min(1).max(160),
    kind: z.enum(["dir", "file"]).optional(),
    expanded: z.boolean().optional(),
    badge: z.string().max(32).optional(),
    children: z.array(uiTreeNodeSchema).max(200).optional(),
  }),
);

export const uiNodeSchema: z.ZodType<UINode> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({
      type: z.literal("text"),
      id: OPTIONAL_ID,
      value: z.string().max(10_000),
      variant: z.enum(["h1", "h2", "body", "muted"]).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("button"),
      id: REQUIRED_ID,
      label: z.string().max(200),
      disabled: z.boolean().optional(),
      loading: z.boolean().optional(),
      icon: z.string().max(40).optional(),
      size: buttonSizeSchema.optional(),
      tone: buttonToneSchema.optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("input"),
      id: REQUIRED_ID,
      value: z.string().max(10_000),
      placeholder: z.string().max(200).optional(),
      label: OPTIONAL_LABEL,
      inputType: z.enum(["text", "password", "number", "date", "time"]).optional(),
      min: z.number().finite().optional(),
      max: z.number().finite().optional(),
      step: z.number().positive().finite().optional(),
      required: z.boolean().optional(),
      disabled: z.boolean().optional(),
      error: z.string().max(300).optional(),
      helperText: z.string().max(300).optional(),
      maxLength: z.number().int().min(1).max(100_000).optional(),
      prefixIcon: z.string().max(40).optional(),
      suffixIcon: z.string().max(40).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("switch"),
      id: REQUIRED_ID,
      label: z.string().min(1).max(200),
      checked: z.boolean(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("slider"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      value: z.number().finite(),
      min: z.number().finite().optional(),
      max: z.number().finite().optional(),
      step: z.number().positive().finite().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("radiogroup"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      value: z.string().max(200),
      options: z.array(z.string().max(120)).min(1).max(50),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("textarea"),
      id: REQUIRED_ID,
      value: z.string().max(100_000),
      placeholder: z.string().max(200).optional(),
      rows: z.number().int().min(2).max(40).optional(),
      label: OPTIONAL_LABEL,
      error: z.string().max(300).optional(),
      helperText: z.string().max(300).optional(),
      disabled: z.boolean().optional(),
      readOnly: z.boolean().optional(),
      monospace: z.boolean().optional(),
      dark: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("select"),
      id: REQUIRED_ID,
      value: z.string().max(200),
      options: z.array(z.string().max(120)).min(1).max(50),
      label: OPTIONAL_LABEL,
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("checkbox"),
      id: REQUIRED_ID,
      label: z.string().min(1).max(200),
      checked: z.boolean(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("row"),
      id: OPTIONAL_ID,
      gap: z.number().min(0).max(32).optional(),
      noWrap: z.boolean().optional(),
      clickable: z.boolean().optional(),
      children: z.array(uiNodeSchema).max(64),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("column"),
      id: OPTIONAL_ID,
      gap: z.number().min(0).max(32).optional(),
      clickable: z.boolean().optional(),
      children: z.array(uiNodeSchema).max(64),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("card"),
      id: OPTIONAL_ID,
      title: z.string().max(120).optional(),
      subtitle: z.string().max(240).optional(),
      tone: z.enum(["default", "accent"]).optional(),
      clickable: z.boolean().optional(),
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("tabs"),
      id: REQUIRED_ID,
      tabs: z
        .array(
          z.object({
            id: REQUIRED_ID,
            label: z.string().min(1).max(60),
          }),
        )
        .min(1)
        .max(24),
      active: z.string().max(64),
      closable: z.boolean().optional(),
      content: uiNodeSchema,
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("table"),
      id: OPTIONAL_ID,
      caption: z.string().max(200).optional(),
      columns: z.array(z.string().max(120)).min(1).max(12),
      rows: z.array(z.array(z.string().max(500)).max(12)).max(2_000),
      lazy: z.boolean().optional(),
      pageSize: z.number().int().min(10).max(200).optional(),
      height: z.number().int().min(120).max(900).optional(),
      searchable: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("stat"),
      id: OPTIONAL_ID,
      label: z.string().min(1).max(80),
      value: z.string().min(1).max(40),
      hint: z.string().max(160).optional(),
      tone: TONE.optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("badge"),
      id: OPTIONAL_ID,
      label: z.string().max(64),
      tone: TONE.optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("alert"),
      id: OPTIONAL_ID,
      tone: TONE,
      title: z.string().min(1).max(120),
      message: z.string().max(2000),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("progress"),
      id: OPTIONAL_ID,
      value: z.number().min(0).max(1),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("divider"),
      id: OPTIONAL_ID,
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("list"),
      id: OPTIONAL_ID,
      items: z
        .array(
          z.union([
            z.string().max(500),
            z.object({
              id: OPTIONAL_ID,
              clickId: OPTIONAL_ID,
              title: z.string().max(200),
              subtitle: z.string().max(400).optional(),
              meta: z.string().max(80).optional(),
              badge: z.string().max(64).optional(),
              tone: TONE.optional(),
            }),
          ]),
        )
        .max(2_000),
      lazy: z.boolean().optional(),
      pageSize: z.number().int().min(10).max(200).optional(),
      height: z.number().int().min(120).max(900).optional(),
      searchable: z.boolean().optional(),
      emptyText: z.string().max(200).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("code"),
      id: OPTIONAL_ID,
      value: z.string().max(20_000),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("grid"),
      id: OPTIONAL_ID,
      columns: z.number().int().min(1).max(6).optional(),
      gap: z.number().int().min(0).max(32).optional(),
      children: z.array(uiNodeSchema).max(64),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("scroll"),
      id: OPTIONAL_ID,
      height: z.number().int().min(100).max(900).optional(),
      children: z.array(uiNodeSchema).max(64),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("collapsible"),
      id: OPTIONAL_ID,
      title: z.string().min(1).max(160),
      subtitle: z.string().max(240).optional(),
      defaultOpen: z.boolean().optional(),
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("image"),
      id: OPTIONAL_ID,
      src: z
        .string()
        .max(400_000)
        .refine((src) => isInlineImage(src) || isAssetImage(src) || imageOrigin(src) !== null),
      alt: z.string().max(512).optional(),
      fit: z.enum(["contain", "cover", "fill", "none", "scale-down"]).optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("webview"),
      id: OPTIONAL_ID,
      url: HTTP_URL,
      title: z.string().max(120).optional(),
      height: z.number().int().min(120).max(900).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("codeeditor"),
      id: REQUIRED_ID,
      value: z.string().max(250_000),
      language: z.string().max(24).optional(),
      label: OPTIONAL_LABEL,
      placeholder: z.string().max(200).optional(),
      height: z.number().int().min(120).max(1200).optional(),
      fontSize: z.number().int().min(10).max(24).optional(),
      wrap: z.boolean().optional(),
      lineNumbers: z.boolean().optional(),
      highlight: z.boolean().optional(),
      readOnly: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("split"),
      id: OPTIONAL_ID,
      direction: z.enum(["horizontal", "vertical"]).optional(),
      ratio: z.number().min(15).max(85).optional(),
      gap: z.number().min(0).max(32).optional(),
      height: z.number().int().min(120).max(1200).optional(),
      first: uiNodeSchema,
      second: uiNodeSchema,
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("tree"),
      id: REQUIRED_ID,
      nodes: z.array(uiTreeNodeSchema).max(500),
      selected: z.string().max(256).optional(),
      height: z.number().int().min(100).max(1000).optional(),
      emptyText: z.string().max(200).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("markdown"),
      id: OPTIONAL_ID,
      value: z.string().max(60_000),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("filepicker"),
      id: REQUIRED_ID,
      mode: z.enum(["file", "dir", "save"]).optional(),
      value: z.string().max(512),
      startDir: z.string().max(512).optional(),
      label: OPTIONAL_LABEL,
      placeholder: z.string().max(200).optional(),
      height: z.number().int().min(120).max(900).optional(),
      emptyText: z.string().max(200).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("toolbar"),
      id: OPTIONAL_ID,
      gap: z.number().min(0).max(24).optional(),
      noWrap: z.boolean().optional(),
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("statusbar"),
      id: OPTIONAL_ID,
      items: z.array(z.string().max(500)).max(16),
      rightItems: z.array(z.string().max(500)).max(16).optional(),
      dotColor: paint.optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("spacer"),
      id: OPTIONAL_ID,
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("modal"),
      id: OPTIONAL_ID,
      title: z.string().min(1).max(120),
      open: z.boolean(),
      closeId: REQUIRED_ID,
      maxWidth: z.number().int().min(200).max(1400).optional(),
      maxHeight: z.string().regex(/^\d{1,4}(?:px|vh|%|rem)$/).optional(),
      scrollable: z.boolean().optional(),
      footer: z.array(uiNodeSchema).max(12).optional(),
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    // 1. Navigation
    z.object({
      type: z.literal("sidebar"),
      id: REQUIRED_ID,
      title: z.string().max(120).optional(),
      subtitle: z.string().max(160).optional(),
      selected: z.string().max(64),
      items: z.array(navigationItemSchema).max(64),
      collapsed: z.boolean().optional(),
      footer: z.string().max(120).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("navigationrail"),
      id: REQUIRED_ID,
      selected: z.string().max(64),
      items: z.array(navigationItemSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("bottomnavigation"),
      id: REQUIRED_ID,
      selected: z.string().max(64),
      items: z.array(navigationItemSchema).max(8),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("drawer"),
      id: OPTIONAL_ID,
      title: z.string().max(120).optional(),
      open: z.boolean(),
      closeId: REQUIRED_ID,
      side: z.enum(["left", "right"]).optional(),
      children: z.array(uiNodeSchema).max(64),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("appbar"),
      id: OPTIONAL_ID,
      title: z.string().max(160),
      subtitle: z.string().max(200).optional(),
      backId: OPTIONAL_ID,
      menuId: OPTIONAL_ID,
      actions: z.array(uiNodeSchema).max(16).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("menubar"),
      id: REQUIRED_ID,
      menus: z.array(menuDefinitionSchema).max(16),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("segmentedcontrol"),
      id: REQUIRED_ID,
      options: z.array(z.string().min(1).max(60)).min(1).max(12),
      value: z.string().max(60),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("breadcrumb"),
      id: OPTIONAL_ID,
      items: z.array(breadcrumbItemSchema).min(1).max(16),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("pagination"),
      id: REQUIRED_ID,
      page: z.number().int().min(1).max(1_000_000),
      totalPages: z.number().int().min(1).max(1_000_000),
      pageSize: z.number().int().min(1).max(1000).optional(),
      totalItems: z.number().int().min(0).max(10_000_000).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("stepper"),
      id: OPTIONAL_ID,
      steps: z.array(stepItemSchema).min(1).max(12),
      activeStep: z.number().int().min(0).max(12),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    // 2. Layout
    z.object({
      type: z.literal("stack"),
      id: OPTIONAL_ID,
      align: z.enum(["start", "center", "end", "stretch"]).optional(),
      justify: z.enum(["start", "center", "end"]).optional(),
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("wrap"),
      id: OPTIONAL_ID,
      gap: z.number().min(0).max(32).optional(),
      align: z.enum(["start", "center", "end", "stretch"]).optional(),
      children: z.array(uiNodeSchema).max(64),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("center"),
      id: OPTIONAL_ID,
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("align"),
      id: OPTIONAL_ID,
      align: z.enum(["start", "center", "end", "stretch"]).optional(),
      verticalAlign: z.enum(["start", "center", "end"]).optional(),
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("box"),
      id: OPTIONAL_ID,
      children: z.array(uiNodeSchema).max(64),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("aspectratio"),
      id: OPTIONAL_ID,
      ratio: z.number().min(0.1).max(20),
      child: uiNodeSchema,
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("responsivelayout"),
      id: OPTIONAL_ID,
      desktop: uiNodeSchema,
      tablet: uiNodeSchema.optional(),
      mobile: uiNodeSchema.optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("adaptivescaffold"),
      id: REQUIRED_ID,
      title: z.string().max(120),
      subtitle: z.string().max(160).optional(),
      navigation: z.array(navigationItemSchema).max(64),
      selected: z.string().max(64),
      body: uiNodeSchema,
      topBar: uiNodeSchema.optional(),
      bottomBar: uiNodeSchema.optional(),
      actions: z.array(uiNodeSchema).max(12).optional(),
      sidebarFooter: z.array(uiNodeSchema).max(12).optional(),
      activeBar: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("resizablesplit"),
      id: OPTIONAL_ID,
      direction: z.enum(["horizontal", "vertical"]).optional(),
      ratio: z.number().min(10).max(90).optional(),
      minRatio: z.number().min(10).max(80).optional(),
      maxRatio: z.number().min(20).max(90).optional(),
      minFirstWidth: z.number().int().min(80).max(1200).optional(),
      maxFirstWidth: z.number().int().min(120).max(1600).optional(),
      gap: z.number().min(0).max(32).optional(),
      height: z.number().int().min(120).max(1200).optional(),
      first: uiNodeSchema,
      second: uiNodeSchema,
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("section"),
      id: OPTIONAL_ID,
      title: z.string().min(1).max(160),
      subtitle: z.string().max(240).optional(),
      actions: z.array(uiNodeSchema).max(12).optional(),
      children: z.array(uiNodeSchema).max(64),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("stickyheader"),
      id: OPTIONAL_ID,
      offset: z.number().int().min(0).max(200).optional(),
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    // 3. Actions
    z.object({
      type: z.literal("icon"),
      id: OPTIONAL_ID,
      name: z.string().min(1).max(40),
      size: z.number().int().min(10).max(96).optional(),
      color: paint.optional(),
      label: z.string().max(120).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("iconbutton"),
      id: REQUIRED_ID,
      icon: z.string().min(1).max(40),
      label: z.string().min(1).max(120),
      tone: buttonToneSchema.optional(),
      size: buttonSizeSchema.optional(),
      disabled: z.boolean().optional(),
      loading: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("buttongroup"),
      id: OPTIONAL_ID,
      attached: z.boolean().optional(),
      gap: z.number().min(0).max(24).optional(),
      children: z.array(uiNodeSchema).max(24),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("dropdownbutton"),
      id: REQUIRED_ID,
      label: z.string().min(1).max(120),
      items: z.array(menuItemSchema).min(1).max(24),
      tone: buttonToneSchema.optional(),
      icon: z.string().max(40).optional(),
      disabled: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("splitbutton"),
      id: REQUIRED_ID,
      label: z.string().min(1).max(120),
      items: z.array(menuItemSchema).min(1).max(24),
      tone: buttonToneSchema.optional(),
      disabled: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("fab"),
      id: REQUIRED_ID,
      icon: z.string().max(40).optional(),
      label: z.string().max(80).optional(),
      position: z.enum(["bottom-right", "bottom-left", "inline"]).optional(),
      tone: buttonToneSchema.optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("togglebutton"),
      id: REQUIRED_ID,
      label: z.string().max(120),
      pressed: z.boolean(),
      icon: z.string().max(40).optional(),
      disabled: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("link"),
      id: OPTIONAL_ID,
      label: z.string().min(1).max(200),
      href: z.string().max(2048).optional(),
      external: z.boolean().optional(),
      disabled: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("chip"),
      id: OPTIONAL_ID,
      label: z.string().min(1).max(80),
      selected: z.boolean().optional(),
      removable: z.boolean().optional(),
      tone: TONE.optional(),
      icon: z.string().max(40).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("actionmenu"),
      id: REQUIRED_ID,
      items: z.array(menuItemSchema).min(1).max(24),
      label: z.string().max(80).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("tooltip"),
      id: OPTIONAL_ID,
      text: z.string().min(1).max(300),
      child: uiNodeSchema,
      position: z.enum(["top", "bottom", "left", "right"]).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    // 4. Forms
    z.object({
      type: z.literal("form"),
      id: OPTIONAL_ID,
      gap: z.number().min(0).max(32).optional(),
      children: z.array(uiNodeSchema).max(64),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("formfield"),
      id: OPTIONAL_ID,
      label: z.string().max(160),
      required: z.boolean().optional(),
      helperText: z.string().max(300).optional(),
      error: z.string().max(300).optional(),
      child: uiNodeSchema,
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("searchbar"),
      id: REQUIRED_ID,
      value: z.string().max(500),
      placeholder: z.string().max(200).optional(),
      debounceMs: z.number().int().min(0).max(2000).optional(),
      clearable: z.boolean().optional(),
      shortcut: z.string().max(24).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("autocomplete"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      value: z.string().max(500),
      options: z.array(z.string().max(160)).max(200),
      placeholder: z.string().max(200).optional(),
      error: z.string().max(300).optional(),
      helperText: z.string().max(300).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("combobox"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      value: z.string().max(500),
      options: z.array(z.string().max(160)).max(200),
      placeholder: z.string().max(200).optional(),
      error: z.string().max(300).optional(),
      helperText: z.string().max(300).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("multiselect"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      values: z.array(z.string().max(120)).max(100),
      options: z.array(z.string().max(120)).max(200),
      placeholder: z.string().max(200).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("taginput"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      tags: z.array(z.string().max(80)).max(100),
      placeholder: z.string().max(200).optional(),
      maxTags: z.number().int().min(1).max(100).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("colorpicker"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      value: z.string().max(32),
      presets: z.array(z.string().max(32)).max(24).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("daterangepicker"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      start: z.string().max(32),
      end: z.string().max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("rating"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      value: z.number().min(0).max(10),
      max: z.number().int().min(1).max(10).optional(),
      readOnly: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("filedropzone"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      hint: z.string().max(240).optional(),
      accept: z.string().max(200).optional(),
      multiple: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("richtexteditor"),
      id: REQUIRED_ID,
      label: OPTIONAL_LABEL,
      value: z.string().max(100_000),
      placeholder: z.string().max(200).optional(),
      height: z.number().int().min(120).max(900).optional(),
      extraActions: z
        .array(
          z.object({
            label: z.string().min(1).max(60),
            snippet: z.string().max(1000),
            icon: z.string().max(40).optional(),
            tooltip: z.string().max(120).optional(),
          }),
        )
        .max(16)
        .optional(),
      trailingActions: z.array(uiNodeSchema).max(8).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    // 5. Data Display
    z.object({
      type: z.literal("datagrid"),
      id: REQUIRED_ID,
      caption: z.string().max(200).optional(),
      columns: z.array(dataColumnSchema).min(1).max(20),
      rows: z.array(z.array(z.string().max(500)).max(20)).max(2000),
      sortable: z.boolean().optional(),
      filterable: z.boolean().optional(),
      editable: z.boolean().optional(),
      pageSize: z.number().int().min(5).max(200).optional(),
      height: z.number().int().min(120).max(900).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("calendar"),
      id: REQUIRED_ID,
      month: z.string().regex(/^\d{4}-\d{2}$/),
      selectedDate: z.string().max(16).optional(),
      events: z.array(calendarEventSchema).max(500).optional(),
      showNavigation: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("weekcalendar"),
      id: REQUIRED_ID,
      weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      selectedDate: z.string().max(16).optional(),
      events: z.array(calendarEventSchema).max(500).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("agenda"),
      id: OPTIONAL_ID,
      items: z.array(calendarEventSchema).max(500),
      emptyText: z.string().max(200).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("timeline"),
      id: OPTIONAL_ID,
      items: z.array(timelineItemSchema).max(200),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("kanban"),
      id: REQUIRED_ID,
      columns: z.array(kanbanColumnSchema).min(1).max(12),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("avatar"),
      id: OPTIONAL_ID,
      name: z.string().max(120),
      src: z.string().max(400_000).optional(),
      size: z.enum(["sm", "md", "lg"]).optional(),
      status: z.enum(["online", "offline", "busy"]).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("tag"),
      id: OPTIONAL_ID,
      label: z.string().min(1).max(80),
      tone: TONE.optional(),
      removable: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("keyvalue"),
      id: OPTIONAL_ID,
      label: z.string().min(1).max(120),
      value: z.string().max(1000),
      mono: z.boolean().optional(),
      copyable: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("descriptionlist"),
      id: OPTIONAL_ID,
      items: z.array(descriptionItemSchema).max(100),
      columns: z.number().int().min(1).max(4).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("accordion"),
      id: OPTIONAL_ID,
      items: z.array(accordionItemSchema).max(64),
      allowMultiple: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("emptystate"),
      id: OPTIONAL_ID,
      title: z.string().min(1).max(160),
      description: z.string().max(400).optional(),
      actionLabel: z.string().max(80).optional(),
      actionId: OPTIONAL_ID,
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("skeleton"),
      id: OPTIONAL_ID,
      variant: z.enum(["text", "card", "avatar", "rect"]).optional(),
      lines: z.number().int().min(1).max(20).optional(),
      height: z.number().int().min(8).max(800).optional(),
      width: z.number().int().min(8).max(2000).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("virtuallist"),
      id: REQUIRED_ID,
      items: z
        .array(
          z.union([
            z.string().max(500),
            z.object({
              id: OPTIONAL_ID,
              clickId: OPTIONAL_ID,
              title: z.string().max(200),
              subtitle: z.string().max(400).optional(),
              meta: z.string().max(80).optional(),
              badge: z.string().max(64).optional(),
              tone: TONE.optional(),
            }),
          ]),
        )
        .max(10_000),
      itemHeight: z.number().int().min(28).max(160).optional(),
      height: z.number().int().min(120).max(900).optional(),
      emptyText: z.string().max(200).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    // 6. Feedback & Overlay
    z.object({
      type: z.literal("spinner"),
      id: OPTIONAL_ID,
      size: z.enum(["sm", "md", "lg"]).optional(),
      label: z.string().max(160).optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("loadingoverlay"),
      id: OPTIONAL_ID,
      open: z.boolean(),
      label: z.string().max(160).optional(),
      child: uiNodeSchema.optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("snackbar"),
      id: REQUIRED_ID,
      open: z.boolean(),
      message: z.string().max(300),
      actionLabel: z.string().max(60).optional(),
      tone: TONE.optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("popover"),
      id: REQUIRED_ID,
      triggerLabel: z.string().min(1).max(120),
      open: z.boolean().optional(),
      /** The app has an open/close callback, so changes are sent to it. */
      notify: z.boolean().optional(),
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("bottomsheet"),
      id: OPTIONAL_ID,
      title: z.string().max(120).optional(),
      open: z.boolean(),
      closeId: REQUIRED_ID,
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("sidesheet"),
      id: OPTIONAL_ID,
      title: z.string().max(120).optional(),
      open: z.boolean(),
      closeId: REQUIRED_ID,
      side: z.enum(["left", "right"]).optional(),
      width: z.number().int().min(200).max(800).optional(),
      children: z.array(uiNodeSchema).max(32),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("banner"),
      id: OPTIONAL_ID,
      tone: TONE,
      title: z.string().max(160).optional(),
      message: z.string().max(1000),
      dismissId: OPTIONAL_ID,
      actionLabel: z.string().max(80).optional(),
      actionId: OPTIONAL_ID,
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("confirmdialog"),
      id: OPTIONAL_ID,
      title: z.string().min(1).max(160),
      message: z.string().max(1000),
      open: z.boolean(),
      confirmId: REQUIRED_ID,
      cancelId: REQUIRED_ID,
      confirmLabel: z.string().max(80).optional(),
      cancelLabel: z.string().max(80).optional(),
      danger: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("progressring"),
      id: OPTIONAL_ID,
      value: z.number().min(0).max(1),
      size: z.number().int().min(24).max(240).optional(),
      strokeWidth: z.number().int().min(2).max(24).optional(),
      label: z.string().max(80).optional(),
      tone: TONE.optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    // 7. Chart & Graphics
    z.object({
      type: z.literal("chart"),
      id: OPTIONAL_ID,
      chartType: z.enum(["line", "bar", "pie", "donut", "area", "sparkline", "gauge"]),
      title: z.string().max(160).optional(),
      series: z.array(chartSeriesSchema).max(12),
      labels: z.array(z.string().max(64)).max(200).optional(),
      height: z.number().int().min(40).max(800).optional(),
      value: z.number().finite().optional(),
      max: z.number().finite().optional(),
      unit: z.string().max(24).optional(),
      showLegend: z.boolean().optional(),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
    z.object({
      type: z.literal("canvas"),
      id: OPTIONAL_ID,
      width: z.number().int().min(32).max(2000),
      height: z.number().int().min(32).max(2000),
      commands: z.array(canvasCommandSchema).max(500),
      contextMenu: CONTEXT_MENU,
      rightClick: z.boolean().optional(),
      modifier: MODIFIER,
    }),
  ]),
);

export const uiSchemaSchema = z.object({ root: uiNodeSchema });

export type ToolEvent = {
  type:
    | "click"
    | "change"
    | "contextmenu"
    | "resize"
    | "focus"
    | "blur"
    | "openfile"
    | "filechanged"
    | "close"
    | "timer"
    | "shortcut"
    | "themechanged"
    | "appresult"
    | "dialogresult"
    | "asyncresult";
  nodeId: string;
  value?: string;
  /** Cửa sổ phát sinh sự kiện (tùy chọn để tương thích ngược). */
  windowId?: string;
  /** Widget được bấm trông thế nào trên màn hình lúc đó, để tìm lại khi màn hình đã đổi. */
  target?: EventTarget;
  seq: number;
};

export const toolEventSchema = z.object({
  type: z.enum([
    "click",
    "change",
    "contextmenu",
    "resize",
    "focus",
    "blur",
    "openfile",
    "filechanged",
    "close",
    "timer",
    "shortcut",
    "themechanged",
    "appresult",
    "dialogresult",
    "asyncresult",
  ]),
  nodeId: z.string().min(1).max(64),
  value: z.string().max(100_000).optional(),
  windowId: z.string().min(1).max(128).optional(),
  target: z
    .object({
      face: z.string(),
      context: z.string().nullable(),
      index: z.number().int().nonnegative(),
      shape: z.string(),
    })
    .optional(),
  seq: z.number().int().nonnegative(),
});

/* Hard caps so a malicious or buggy tool cannot freeze the renderer. */
export const UI_MAX_JSON_BYTES = 512 * 1024;
export const UI_MAX_NODES = 1200;
export const UI_MAX_DEPTH = 28;

export type UIValidation =
  /** `repairs` lists display texts that were empty or too long and got adjusted. */
  | { ok: true; schema: UISchema; repairs?: string[] }
  | { ok: false; error: string };

function inspect(node: UINode, depth: number, counter: { n: number }): string | null {
  counter.n += 1;
  if (counter.n > UI_MAX_NODES) return "UI schema has too many nodes";
  if (depth > UI_MAX_DEPTH) return "UI schema is nested too deeply";

  if (
    node.type === "row" ||
    node.type === "column" ||
    node.type === "card" ||
    node.type === "grid" ||
    node.type === "scroll" ||
    node.type === "collapsible" ||
    node.type === "toolbar" ||
    node.type === "modal" ||
    node.type === "drawer" ||
    node.type === "stack" ||
    node.type === "wrap" ||
    node.type === "center" ||
    node.type === "align" ||
    node.type === "box" ||
    node.type === "section" ||
    node.type === "stickyheader" ||
    node.type === "buttongroup" ||
    node.type === "form" ||
    node.type === "popover" ||
    node.type === "bottomsheet" ||
    node.type === "sidesheet"
  ) {
    for (const child of node.children) {
      const err = inspect(child, depth + 1, counter);
      if (err) return err;
    }
  }
  if (
    (node.type === "appbar" || node.type === "section" || node.type === "adaptivescaffold") &&
    node.actions
  ) {
    for (const action of node.actions) {
      const err = inspect(action, depth + 1, counter);
      if (err) return err;
    }
  }
  if (node.type === "split" || node.type === "resizablesplit") {
    const err1 = inspect(node.first, depth + 1, counter);
    if (err1) return err1;
    const err2 = inspect(node.second, depth + 1, counter);
    if (err2) return err2;
  }
  if (node.type === "tabs") {
    const err = inspect(node.content, depth + 1, counter);
    if (err) return err;
  }
  if (node.type === "aspectratio" || node.type === "tooltip" || node.type === "formfield") {
    const err = inspect(node.child, depth + 1, counter);
    if (err) return err;
  }
  if (node.type === "loadingoverlay" && node.child) {
    const err = inspect(node.child, depth + 1, counter);
    if (err) return err;
  }
  if (node.type === "responsivelayout") {
    const errD = inspect(node.desktop, depth + 1, counter);
    if (errD) return errD;
    if (node.tablet) {
      const errT = inspect(node.tablet, depth + 1, counter);
      if (errT) return errT;
    }
    if (node.mobile) {
      const errM = inspect(node.mobile, depth + 1, counter);
      if (errM) return errM;
    }
  }
  if (node.type === "modal" && node.footer) {
    for (const foot of node.footer) {
      const err = inspect(foot, depth + 1, counter);
      if (err) return err;
    }
  }
  if (node.type === "richtexteditor" && node.trailingActions) {
    for (const act of node.trailingActions) {
      const err = inspect(act, depth + 1, counter);
      if (err) return err;
    }
  }
  if (node.type === "adaptivescaffold") {
    const errB = inspect(node.body, depth + 1, counter);
    if (errB) return errB;
    if (node.topBar) {
      const errT = inspect(node.topBar, depth + 1, counter);
      if (errT) return errT;
    }
    if (node.bottomBar) {
      const errBt = inspect(node.bottomBar, depth + 1, counter);
      if (errBt) return errBt;
    }
    if (node.sidebarFooter) {
      for (const foot of node.sidebarFooter) {
        const errF = inspect(foot, depth + 1, counter);
        if (errF) return errF;
      }
    }
  }
  return null;
}

function precheckShape(parsed: unknown): string | null {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: parsed, depth: 0 }];
  let nodes = 0;
  while (stack.length > 0) {
    const { value, depth } = stack.pop()!;
    if (!value || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object") stack.push({ value: item, depth });
      }
      continue;
    }
    const record = value as Record<string, unknown>;
    const isNode = typeof record.type === "string";
    const nextDepth = isNode ? depth + 1 : depth;
    if (nextDepth > UI_MAX_DEPTH) return "UI schema is nested too deeply";
    if (isNode) {
      nodes += 1;
      if (nodes > UI_MAX_NODES) return "UI schema has too many nodes";
    }
    for (const child of Object.values(record)) {
      if (child && typeof child === "object") stack.push({ value: child, depth: nextDepth });
    }
  }
  return null;
}

/** Text shown to the user. `value` counts only on these node types: elsewhere it is user data or an id. */
const DISPLAY_TEXT_KEYS = new Set([
  "label", "title", "subtitle", "description", "message", "hint", "placeholder", "badge", "caption", "text",
]);
const DISPLAY_VALUE_TYPES = new Set(["text", "heading", "muted"]);

/**
 * App data can leave a label empty or make it too long. That must not take the whole window down,
 * so such text is blanked or shortened on a copy. Returns null when anything else is wrong.
 */
function repairDisplayText(parsed: unknown, issues: readonly z.core.$ZodIssue[]): { schema: unknown; repairs: string[] } | null {
  const schema: unknown = structuredClone(parsed);
  const repairs: string[] = [];
  for (const issue of issues) {
    if ((issue.code !== "too_small" && issue.code !== "too_big") || issue.origin !== "string") return null;
    const key = issue.path[issue.path.length - 1];
    if (typeof key !== "string") return null;
    let owner: unknown = schema;
    for (const part of issue.path.slice(0, -1)) {
      if (!owner || typeof owner !== "object") return null;
      owner = (owner as Record<PropertyKey, unknown>)[part];
    }
    if (!owner || typeof owner !== "object") return null;
    const record = owner as Record<string, unknown>;
    const text = record[key];
    const isDisplay = DISPLAY_TEXT_KEYS.has(key) || (key === "value" && DISPLAY_VALUE_TYPES.has(String(record.type)));
    if (!isDisplay || typeof text !== "string") return null;
    record[key] = issue.code === "too_small"
      ? text.padEnd(Number(issue.minimum), " ")
      : `${text.slice(0, Math.max(0, Number(issue.maximum) - 1))}…`;
    repairs.push(`${issue.path.join(".")}: ${issue.message}`);
  }
  return { schema, repairs };
}

export function validateUiSchema(parsed: unknown): UIValidation {
  try {
    const shapeError = precheckShape(parsed);
    if (shapeError) return { ok: false, error: shapeError };

    let result = uiSchemaSchema.safeParse(parsed);
    let repairs: string[] | undefined;
    if (!result.success) {
      const repaired = repairDisplayText(parsed, result.error.issues);
      const retried = repaired ? uiSchemaSchema.safeParse(repaired.schema) : null;
      if (repaired && retried?.success) {
        result = retried;
        repairs = repaired.repairs;
      }
    }
    if (!result.success) {
      const issue = result.error.issues[0];
      const path = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return {
        ok: false,
        error: `UI schema failed validation (${path}${issue?.message ?? "invalid schema"})`,
      };
    }

    const err = inspect(result.data.root, 0, { n: 0 });
    if (err) return { ok: false, error: err };

    return repairs ? { ok: true, schema: result.data, repairs } : { ok: true, schema: result.data };
  } catch {
    return { ok: false, error: "UI schema could not be validated" };
  }
}

/** Single entry point used by the shell for every ui.render message. */
export function validateUiJson(raw: unknown): UIValidation {
  if (typeof raw !== "string") return { ok: false, error: "UI schema must be a JSON string" };
  if (raw.length > UI_MAX_JSON_BYTES) return { ok: false, error: "UI schema exceeds size limit" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "UI schema is not valid JSON" };
  }

  return validateUiSchema(parsed);
}
