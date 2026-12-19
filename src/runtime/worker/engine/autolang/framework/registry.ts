import { SDK_MODULES } from "../sdk/registry";
import { FRAMEWORK_CORE_SOURCE } from "./core";
import { FRAMEWORK_TERMINAL_SOURCE } from "./terminal";
import { extractNativeNames, type AutolangModuleDef } from "./types";
import { UI_BASIC_SOURCE } from "./ui/basic";
import { UI_CALENDAR_SOURCE } from "./ui/calendar";
import { UI_CANVAS_SOURCE } from "./ui/canvas";
import { UI_CHART_SOURCE } from "./ui/chart";
import { UI_DATA_SOURCE } from "./ui/data";
import { UI_EDITOR_SOURCE } from "./ui/editor";
import { UI_FORMS_SOURCE } from "./ui/forms";
import { UI_INPUT_SOURCE } from "./ui/input";
import { UI_LAYOUT_SOURCE } from "./ui/layout";
import { UI_MEDIA_SOURCE } from "./ui/media";
import { UI_NAVIGATION_SOURCE } from "./ui/navigation";
import { UI_OVERLAY_SOURCE } from "./ui/overlay";

function appMod(
  id: string,
  autoImport: boolean,
  description: string,
  deps: readonly string[],
  source: string,
): AutolangModuleDef {
  return {
    id,
    autoImport,
    description,
    category: "app",
    deps,
    source,
    nativeNames: extractNativeNames(source),
  };
}

function uiMod(
  id: string,
  autoImport: boolean,
  description: string,
  deps: readonly string[],
  source: string,
): AutolangModuleDef {
  return {
    id,
    autoImport,
    description,
    category: "ui",
    deps,
    source,
    nativeNames: extractNativeNames(source),
  };
}

/**
 * Single registry for all Autolang application framework and UI modules.
 * Default modules (`app/core`, `ui/basic`, `ui/layout`, `ui/input`) are always
 * available via `autoImport: true`. Specialized modules require explicit `@import`.
 */
export const FRAMEWORK_MODULES: readonly AutolangModuleDef[] = [
  appMod("app/core", true, "Lớp Application, Widget, vòng đời, callback và rememberSaveable", ["os/core"], FRAMEWORK_CORE_SOURCE),
  uiMod("ui/basic", true, "Văn bản, nút bấm, biểu tượng, huy hiệu, Stat, Alert, Code, Items, Progress, Divider, Spacer và Action/Feedback cơ bản", ["app/core", "os/core"], UI_BASIC_SOURCE),
  uiMod("ui/layout", true, "Row, Column, Grid, Card, Panel, Scroll, Scaffold, Toolbar, StatusBar, Modifier, ModifierEx, AdaptiveScaffold, ResizableSplit, Split", ["app/core", "ui/basic"], UI_LAYOUT_SOURCE),
  uiMod("ui/input", true, "Input, TextArea, Checkbox, Switch, Select", ["app/core", "ui/basic"], UI_INPUT_SOURCE),

  appMod("app/terminal", false, "TerminalApplication và các hàm dòng lệnh CLI", [], FRAMEWORK_TERMINAL_SOURCE),
  uiMod("ui/navigation", false, "Tabs, Tab, Sidebar, NavigationRail, BottomNavigation, AppBar, MenuBar, SegmentedControl, Breadcrumb, Pagination, Stepper", ["app/core", "os/core"], UI_NAVIGATION_SOURCE),
  uiMod("ui/forms", false, "DatePicker, TimePicker, NumberInput, PasswordInput, Slider, RadioGroup, Form, FormField, SearchBar, Autocomplete, ComboBox, MultiSelect, TagInput, ColorPicker, DateRangePicker, Rating, FileDropZone, RichTextEditor", ["app/core", "os/core"], UI_FORMS_SOURCE),
  uiMod("ui/data", false, "Table, TableId, Cells, LazyTable, LazyList, Tree, TreeNode, TreeNodeKind, DataGrid, Kanban, VirtualList", ["app/core", "os/core"], UI_DATA_SOURCE),
  uiMod("ui/overlay", false, "Modal, ContextMenu, OnRightClick, MenuItem, Drawer, Popover, BottomSheet, SideSheet, Snackbar, ConfirmDialog", ["app/core", "os/core"], UI_OVERLAY_SOURCE),
  uiMod("ui/editor", false, "CodeEditor, Markdown", ["app/core", "os/core"], UI_EDITOR_SOURCE),
  uiMod("ui/calendar", false, "CalendarEvent, Calendar, WeekCalendar, Agenda, TimelineItem, Timeline", ["app/core", "os/core"], UI_CALENDAR_SOURCE),
  uiMod("ui/chart", false, "ChartType, Chart, LineChart, BarChart, PieChart, DonutChart, AreaChart, Sparkline, Gauge", ["app/core", "os/core"], UI_CHART_SOURCE),
  uiMod("ui/canvas", false, "Canvas vector an toàn", ["app/core", "os/core"], UI_CANVAS_SOURCE),
  uiMod("ui/media", false, "ImageFit, Image, WebView", ["app/core", "os/core"], UI_MEDIA_SOURCE),
];

/** Unified registry shared across compiler, autocomplete, docs, and MCP. */
export const ALL_AUTOLANG_MODULES: readonly AutolangModuleDef[] = [
  ...SDK_MODULES.filter((m) => m.autoImport),
  ...FRAMEWORK_MODULES.filter((m) => m.autoImport),
  ...SDK_MODULES.filter((m) => !m.autoImport),
  ...FRAMEWORK_MODULES.filter((m) => !m.autoImport),
];

export const DEFAULT_AUTOLANG_MODULE_IDS: readonly string[] = ALL_AUTOLANG_MODULES
  .filter((m) => m.autoImport)
  .map((m) => m.id);

export const SPECIALIZED_AUTOLANG_MODULE_IDS: readonly string[] = ALL_AUTOLANG_MODULES
  .filter((m) => !m.autoImport)
  .map((m) => m.id);

export function getAutolangModule(id: string): AutolangModuleDef | undefined {
  return ALL_AUTOLANG_MODULES.find((m) => m.id === id);
}

/** Combined source of all modules (used by docs/LSP metadata indexers and MCP resource). */
export function buildAllModulesSourceText(): string {
  return ALL_AUTOLANG_MODULES.map((m) => `// === module: ${m.id} (autoImport=${m.autoImport}) ===\n${m.source}`).join("\n\n");
}
