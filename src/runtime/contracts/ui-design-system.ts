import { z } from "zod";

/**
 * Shared semantic design tokens and high-level Autolang UI contract types.
 * Kept separate from `ui.ts` so the base contract stays concise and readable.
 */

export const THEME_TOKENS = [
  "surface",
  "background",
  "primary",
  "secondary",
  "text",
  "text-muted",
  "border",
  "danger",
  "success",
  "warning",
  "accent",
] as const;

export type UIThemeToken = (typeof THEME_TOKENS)[number];

export type UIExtendedButtonTone =
  | "primary"
  | "secondary"
  | "ghost"
  | "outline"
  | "danger"
  | "success"
  | "link";

export type UIButtonSize = "sm" | "md" | "lg";
export type UIOverflow = "visible" | "hidden" | "auto" | "scroll";
export type UICursor = "default" | "pointer" | "text" | "move" | "not-allowed";

export type UINavigationItem = {
  id: string;
  label: string;
  icon?: string;
  badge?: string;
  group?: string;
  disabled?: boolean;
};

export type UIBreadcrumbItem = {
  id: string;
  label: string;
};

export type UIStepItem = {
  id: string;
  label: string;
  description?: string;
};

export type UIMenuDefinition = {
  id: string;
  label: string;
  items: Array<{ id: string; label: string; danger?: boolean }>;
};

export type UICalendarEvent = {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  time?: string; // HH:mm
  endTime?: string;
  tone?: "info" | "warn" | "error";
  description?: string;
};

export type UITimelineItem = {
  id?: string;
  title: string;
  time?: string;
  description?: string;
  tone?: "info" | "warn" | "error";
};

export type UIKanbanCard = {
  id: string;
  title: string;
  subtitle?: string;
  badge?: string;
  tone?: "info" | "warn" | "error";
};

export type UIKanbanColumn = {
  id: string;
  title: string;
  cards: UIKanbanCard[];
};

export type UIDataColumn = {
  key: string;
  label: string;
  sortable?: boolean;
  editable?: boolean;
  width?: number;
};

export type UIDescriptionItem = {
  label: string;
  value: string;
};

export type UIAccordionItem = {
  id: string;
  title: string;
  subtitle?: string;
  content: string;
  defaultOpen?: boolean;
};

export type UIChartType =
  | "line"
  | "bar"
  | "pie"
  | "donut"
  | "area"
  | "sparkline"
  | "gauge";

export type UIChartSeries = {
  name: string;
  data: number[];
  color?: string;
};

export type UICanvasCommand =
  | { kind: "rect"; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; radius?: number }
  | { kind: "circle"; cx: number; cy: number; r: number; fill?: string; stroke?: string }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number; stroke?: string; strokeWidth?: number }
  | { kind: "text"; x: number; y: number; text: string; fill?: string; fontSize?: number }
  | { kind: "polyline"; points: Array<[number, number]>; stroke?: string; fill?: string; strokeWidth?: number };

export const THEME_PAINT_MAP: Record<string, string> = {
  "theme:surface": "var(--os-theme-surface)",
  "theme:background": "var(--os-theme-background)",
  "theme:primary": "var(--os-theme-primary)",
  "theme:secondary": "var(--os-theme-secondary)",
  "theme:text": "var(--os-theme-text)",
  "theme:text-muted": "var(--os-theme-text-muted)",
  "theme:border": "var(--os-theme-border)",
  "theme:danger": "var(--os-theme-danger)",
  "theme:success": "var(--os-theme-success)",
  "theme:warning": "var(--os-theme-warning)",
  "theme:accent": "var(--os-theme-accent)",
};

export function resolvePaint(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return THEME_PAINT_MAP[value.toLowerCase()] ?? value;
}

const REQUIRED_ID = z.string().min(1).max(64);
const OPTIONAL_ID = z.string().min(1).max(64).optional();
const TONE = z.enum(["info", "warn", "error"]);
const SAFE_PAINT = z.string().regex(
  /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|theme:(?:surface|background|primary|secondary|text|text-muted|border|danger|success|warning|accent)|transparent|black|white|red|green|blue|gray|orange|purple|yellow)$/i,
);

export const buttonToneSchema = z.enum([
  "primary",
  "secondary",
  "ghost",
  "outline",
  "danger",
  "success",
  "link",
]);

export const buttonSizeSchema = z.enum(["sm", "md", "lg"]);

export const navigationItemSchema = z.object({
  id: REQUIRED_ID,
  label: z.string().min(1).max(80),
  icon: z.string().max(40).optional(),
  badge: z.string().max(24).optional(),
  group: z.string().max(60).optional(),
  disabled: z.boolean().optional(),
});

export const breadcrumbItemSchema = z.object({
  id: REQUIRED_ID,
  label: z.string().min(1).max(80),
});

export const stepItemSchema = z.object({
  id: REQUIRED_ID,
  label: z.string().min(1).max(80),
  description: z.string().max(200).optional(),
});

export const menuItemSchema = z.object({
  id: REQUIRED_ID,
  label: z.string().min(1).max(80),
  danger: z.boolean().optional(),
});

export const menuDefinitionSchema = z.object({
  id: REQUIRED_ID,
  label: z.string().min(1).max(60),
  items: z.array(menuItemSchema).max(24),
});

export const calendarEventSchema = z.object({
  id: REQUIRED_ID,
  title: z.string().min(1).max(160),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().max(16).optional(),
  endTime: z.string().max(16).optional(),
  tone: TONE.optional(),
  description: z.string().max(400).optional(),
});

export const timelineItemSchema = z.object({
  id: OPTIONAL_ID,
  title: z.string().min(1).max(160),
  time: z.string().max(64).optional(),
  description: z.string().max(400).optional(),
  tone: TONE.optional(),
});

export const kanbanCardSchema = z.object({
  id: REQUIRED_ID,
  title: z.string().min(1).max(160),
  subtitle: z.string().max(240).optional(),
  badge: z.string().max(40).optional(),
  tone: TONE.optional(),
});

export const kanbanColumnSchema = z.object({
  id: REQUIRED_ID,
  title: z.string().min(1).max(80),
  cards: z.array(kanbanCardSchema).max(200),
});

export const dataColumnSchema = z.object({
  key: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  sortable: z.boolean().optional(),
  editable: z.boolean().optional(),
  width: z.number().int().min(40).max(800).optional(),
});

export const descriptionItemSchema = z.object({
  label: z.string().min(1).max(100),
  value: z.string().max(500),
});

export const accordionItemSchema = z.object({
  id: REQUIRED_ID,
  title: z.string().min(1).max(160),
  subtitle: z.string().max(240).optional(),
  content: z.string().max(5000),
  defaultOpen: z.boolean().optional(),
});

export const chartSeriesSchema = z.object({
  name: z.string().min(1).max(80),
  data: z.array(z.number().finite()).max(200),
  color: SAFE_PAINT.optional(),
});

export const canvasCommandSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("rect"),
    x: z.number().finite(),
    y: z.number().finite(),
    w: z.number().finite().min(0),
    h: z.number().finite().min(0),
    fill: SAFE_PAINT.optional(),
    stroke: SAFE_PAINT.optional(),
    radius: z.number().min(0).max(200).optional(),
  }),
  z.object({
    kind: z.literal("circle"),
    cx: z.number().finite(),
    cy: z.number().finite(),
    r: z.number().finite().min(0),
    fill: SAFE_PAINT.optional(),
    stroke: SAFE_PAINT.optional(),
  }),
  z.object({
    kind: z.literal("line"),
    x1: z.number().finite(),
    y1: z.number().finite(),
    x2: z.number().finite(),
    y2: z.number().finite(),
    stroke: SAFE_PAINT.optional(),
    strokeWidth: z.number().min(0).max(32).optional(),
  }),
  z.object({
    kind: z.literal("text"),
    x: z.number().finite(),
    y: z.number().finite(),
    text: z.string().max(300),
    fill: SAFE_PAINT.optional(),
    fontSize: z.number().min(6).max(96).optional(),
  }),
  z.object({
    kind: z.literal("polyline"),
    points: z.array(z.tuple([z.number().finite(), z.number().finite()])).max(300),
    stroke: SAFE_PAINT.optional(),
    fill: SAFE_PAINT.optional(),
    strokeWidth: z.number().min(0).max(32).optional(),
  }),
]);
