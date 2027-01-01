"use client";

import { childKey } from "./child-key";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { ChevronDown, ChevronRight, ExternalLink, FileCode2, Folder, FolderOpen, RefreshCw, X } from "lucide-react";
import { SystemFilePicker } from "@/apps/native/SystemFilePicker";
import { useShellStore } from "@/store/shell-store";
import { isPathAllowed, normalizeVirtualPath } from "@/runtime/worker/host/PathSandbox";
import { CodeSurface } from "@/components/editor/CodeSurface";
import { useContextMenu } from "@/components/shell/ContextMenu";
import { cn } from "@/lib/cn";
import { osFs, type FsEntry } from "@/lib/os-fs";
import { HOME, dirname, displayPath, isInside, joinPath, normalizeFsPath } from "@/lib/path";
import { useLazyList } from "@/lib/use-lazy-list";
import { resolvePaint, type AssetEntry, type UIContextMenuItem, type UINode, type UISchema, type UITextVariant, type UITreeNode } from "@/runtime/contracts/ui";
import { extractFontAssets } from "@/runtime/shell/app-assets";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { MarkdownNode } from "@/components/editor/MarkdownNode";
import { editorChanges } from "@/runtime/shell/editor-changes";
import { ImageNode } from "./ImageNode";
import { ModalLayer } from "./design-system/overlay";
import { modifierStyle } from "./modifier-style";
import { RenderIcon } from "./design-system/icons";
import { buttonSizeClass, buttonToneClass } from "./design-system/types";
import {
  AppBarNodeView,
  BottomNavigationNodeView,
  BreadcrumbNodeView,
  DrawerNodeView,
  MenuBarNodeView,
  NavigationRailNodeView,
  PaginationNodeView,
  SegmentedControlNodeView,
  SidebarNodeView,
  StepperNodeView,
} from "./design-system/NavigationWidgets";
import {
  AdaptiveScaffoldNodeView,
  AlignNodeView,
  AspectRatioNodeView,
  BoxNodeView,
  CenterNodeView,
  ResizableSplitNodeView,
  ResponsiveLayoutNodeView,
  SectionNodeView,
  StackNodeView,
  StickyHeaderNodeView,
  WrapNodeView,
} from "./design-system/LayoutWidgets";
import {
  ActionMenuNodeView,
  ButtonGroupNodeView,
  ChipNodeView,
  DropdownButtonNodeView,
  FabNodeView,
  IconButtonNodeView,
  LinkNodeView,
  SplitButtonNodeView,
  ToggleButtonNodeView,
  TooltipNodeView,
} from "./design-system/ActionWidgets";
import {
  AutocompleteNodeView,
  ColorPickerNodeView,
  DateRangePickerNodeView,
  FileDropZoneNodeView,
  FormFieldNodeView,
  FormNodeView,
  MultiSelectNodeView,
  RatingNodeView,
  RichTextEditorNodeView,
  SearchBarNodeView,
  TagInputNodeView,
} from "./design-system/FormWidgets";
import {
  AccordionNodeView,
  AgendaNodeView,
  AvatarNodeView,
  CalendarNodeView,
  DataGridNodeView,
  DescriptionListNodeView,
  EmptyStateNodeView,
  KanbanNodeView,
  KeyValueNodeView,
  SkeletonNodeView,
  TagNodeView,
  TimelineNodeView,
  VirtualListNodeView,
  WeekCalendarNodeView,
} from "./design-system/DataDisplayWidgets";
import {
  BannerNodeView,
  BottomSheetNodeView,
  ConfirmDialogNodeView,
  LoadingOverlayNodeView,
  PopoverNodeView,
  ProgressRingNodeView,
  SideSheetNodeView,
  SnackbarNodeView,
  SpinnerNodeView,
} from "./design-system/FeedbackWidgets";
import { CanvasNodeView, ChartNodeView } from "./design-system/ChartWidgets";

const FIELD_DEBOUNCE_MS = 80;

const TEXT_TAG: Record<UITextVariant, "h1" | "h2" | "p"> = {
  h1: "h1",
  h2: "h2",
  body: "p",
  muted: "p",
};

/**
 * Inputs are locally controlled for zero-latency typing; events are coalesced
 * and sent to the worker on an 80ms debounce, then re-synced from the schema.
 */
function useFieldValue(instanceId: string, nodeId: string, externalValue: string) {
  const [value, setValue] = useState(externalValue);
  // True from the first keystroke until blur: a late echo must not replace newer
  // text, but a focused field nobody is typing in still follows the app.
  const editing = useRef(false);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!editing.current) setValue(externalValue);
  }, [externalValue]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onChange = (next: string) => {
    setValue(next);
    editing.current = true;
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (!dirty.current) return;
      dirty.current = false;
      dispatchToolEvent(instanceId, "change", nodeId, next);
    }, FIELD_DEBOUNCE_MS);
  };

  const flush = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!dirty.current) return;
    dirty.current = false;
    dispatchToolEvent(instanceId, "change", nodeId, value);
  };

  return {
    value,
    onChange,
    onBlur: () => {
      editing.current = false;
      flush();
    },
  };
}

function FieldLabel({ htmlFor, children }: { htmlFor: string; children: string }) {
  return (
    <label htmlFor={htmlFor} className="os-field-label">
      {children}
    </label>
  );
}

function fieldStyle({ background, color, textAlign, fontWeight, fontSize, rounded, border, borderColor }: Parameters<typeof modifierStyle>[0]) {
  return modifierStyle({ background, color, textAlign, fontWeight, fontSize, rounded, border, borderColor });
}

const InputNode = memo(function InputNode({ node, instanceId }: { node: Extract<UINode, { type: "input" }>; instanceId: string }) {
  const field = useFieldValue(instanceId, node.id, node.value);
  const domId = useId();
  return (
    <div className="os-field-wrap">
      {node.label ? (
        <label htmlFor={domId} className="os-field-label">
          {node.label}
          {node.required ? <span className="ml-0.5 text-[var(--os-theme-danger)]">*</span> : null}
        </label>
      ) : null}
      <div className="relative flex min-w-0 items-center">
        {node.prefixIcon ? (
          <span className="pointer-events-none absolute left-2.5 text-[var(--os-theme-text-muted)]">
            <RenderIcon name={node.prefixIcon} size={14} />
          </span>
        ) : null}
        <input
          id={domId}
          data-field-id={node.id}
          type={node.inputType ?? "text"}
          min={node.inputType === "number" ? node.min : undefined}
          max={node.inputType === "number" ? node.max : undefined}
          step={node.inputType === "number" ? node.step : undefined}
          required={node.required}
          disabled={node.disabled}
          maxLength={node.maxLength}
          aria-invalid={node.error ? true : undefined}
          aria-label={node.label || node.placeholder || "Nhập văn bản"}
          style={node.modifier && fieldStyle(node.modifier)}
          className={cn(
            "os-field w-full",
            (node.inputType === "date" || node.inputType === "time") && "min-h-[34px] tabular-nums",
            node.prefixIcon && "pl-8",
            node.suffixIcon && "pr-8",
            node.error && "border-[var(--os-theme-danger)]",
          )}
          value={field.value}
          placeholder={node.placeholder}
          onChange={(event) => field.onChange(event.target.value)}
          onBlur={field.onBlur}
          spellCheck={false}
          autoComplete="off"
        />
        {node.suffixIcon ? (
          <span className="pointer-events-none absolute right-2.5 text-[var(--os-theme-text-muted)]">
            <RenderIcon name={node.suffixIcon} size={14} />
          </span>
        ) : null}
      </div>
      {node.error ? (
        <span role="alert" className="text-[11px] text-[var(--os-theme-danger)]">
          {node.error}
        </span>
      ) : node.helperText ? (
        <span className="text-[11px] text-[var(--os-theme-text-muted)]">
          {node.helperText}
        </span>
      ) : null}
    </div>
  );
});

const TextareaNode = memo(function TextareaNode({ node, instanceId }: { node: Extract<UINode, { type: "textarea" }>; instanceId: string }) {
  const field = useFieldValue(instanceId, node.id, node.value);
  const domId = useId();
  return (
    <div className="os-field-wrap">
      {node.label ? <FieldLabel htmlFor={domId}>{node.label}</FieldLabel> : null}
      <textarea
        id={domId}
        aria-label={node.label || node.placeholder || "Nhập văn bản"}
        aria-invalid={node.error ? true : undefined}
        disabled={node.disabled}
        readOnly={node.readOnly}
        style={node.modifier && fieldStyle(node.modifier)}
        className={cn(
          "os-field os-scroll resize-y leading-relaxed",
          node.monospace && "os-textarea-mono",
          node.dark && "os-textarea-dark",
          node.error && "border-[var(--os-theme-danger)]",
        )}
        rows={node.rows ?? 8}
        value={field.value}
        placeholder={node.placeholder}
        onChange={(event) => field.onChange(event.target.value)}
        onBlur={field.onBlur}
        spellCheck={false}
      />
      {node.error ? (
        <span role="alert" className="text-[11px] text-[var(--os-theme-danger)]">
          {node.error}
        </span>
      ) : node.helperText ? (
        <span className="text-[11px] text-[var(--os-theme-text-muted)]">{node.helperText}</span>
      ) : null}
    </div>
  );
});

const SelectNode = memo(function SelectNode({ node, instanceId }: { node: Extract<UINode, { type: "select" }>; instanceId: string }) {
  const domId = useId();
  return (
    <div className="os-field-wrap">
      {node.label ? <FieldLabel htmlFor={domId}>{node.label}</FieldLabel> : null}
      <select
        id={domId}
        aria-label={node.label || undefined}
        style={node.modifier && fieldStyle(node.modifier)}
        className="os-field os-select"
        value={node.value}
        onChange={(event) => dispatchToolEvent(instanceId, "change", node.id, event.target.value)}
      >
        {node.options.map((option, index) => (
          <option key={`${option}-${index}`} value={option}>
            {option}
          </option>
        ))}
      </select>
    </div>
  );
});

const CheckboxNode = memo(function CheckboxNode({ node, instanceId }: { node: Extract<UINode, { type: "checkbox" }>; instanceId: string }) {
  const [checked, setChecked] = useState(node.checked);
  const domId = useId();
  useEffect(() => setChecked(node.checked), [node.checked]);
  return (
    <div className="os-checkbox-wrap">
      <input
        id={domId}
        type="checkbox"
        className="os-checkbox"
        checked={checked}
        onChange={(event) => {
          setChecked(event.target.checked);
          dispatchToolEvent(instanceId, "change", node.id, event.target.checked ? "1" : "0");
        }}
      />
      <label htmlFor={domId} className="os-checkbox-label">
        {node.label}
      </label>
    </div>
  );
});

const SwitchNode = memo(function SwitchNode({ node, instanceId }: { node: Extract<UINode, { type: "switch" }>; instanceId: string }) {
  const [checked, setChecked] = useState(node.checked);
  const domId = useId();
  useEffect(() => setChecked(node.checked), [node.checked]);
  const toggle = () => {
    const next = !checked;
    setChecked(next);
    dispatchToolEvent(instanceId, "change", node.id, next ? "1" : "0");
  };
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <label htmlFor={domId} className="os-checkbox-label cursor-pointer">
        {node.label}
      </label>
      <button
        id={domId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={node.label}
        onClick={toggle}
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-[var(--os-line)] transition-colors",
          checked ? "bg-[var(--os-accent)]" : "bg-[var(--os-surface-soft)]",
        )}
      >
        <span
          className={cn(
            "pointer-events-none inline-block size-3.5 rounded-full bg-white shadow transition-transform",
            checked ? "translate-x-4" : "translate-x-0.5",
          )}
        />
      </button>
    </div>
  );
});

const SliderNode = memo(function SliderNode({ node, instanceId }: { node: Extract<UINode, { type: "slider" }>; instanceId: string }) {
  const [value, setValue] = useState(String(node.value));
  const domId = useId();
  useEffect(() => setValue(String(node.value)), [node.value]);
  return (
    <div className="os-field-wrap">
      <div className="flex items-center justify-between gap-2">
        {node.label ? <FieldLabel htmlFor={domId}>{node.label}</FieldLabel> : <span />}
        <span className="text-[11px] tabular-nums text-[var(--os-muted)]">{value}</span>
      </div>
      <input
        id={domId}
        type="range"
        min={node.min ?? 0}
        max={node.max ?? 100}
        step={node.step ?? 1}
        value={value}
        aria-label={node.label || "Thanh trượt"}
        className="w-full accent-[var(--os-accent)]"
        onChange={(event) => {
          setValue(event.target.value);
          dispatchToolEvent(instanceId, "change", node.id, event.target.value);
        }}
      />
    </div>
  );
});

const RadioGroupNode = memo(function RadioGroupNode({ node, instanceId }: { node: Extract<UINode, { type: "radiogroup" }>; instanceId: string }) {
  const groupId = useId();
  return (
    <fieldset className="os-field-wrap" aria-label={node.label || "Nhóm lựa chọn"}>
      {node.label ? <legend className="os-field-label mb-1">{node.label}</legend> : null}
      <div className="flex flex-col gap-1.5">
        {node.options.map((option, index) => {
          const itemId = `${groupId}-${index}`;
          const checked = node.value === option;
          return (
            <label key={`${option}-${index}`} htmlFor={itemId} className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--os-fg)]">
              <input
                id={itemId}
                type="radio"
                name={groupId}
                value={option}
                checked={checked}
                className="accent-[var(--os-accent)]"
                onChange={() => dispatchToolEvent(instanceId, "change", node.id, option)}
              />
              <span>{option}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
});

const TabsNode = memo(function TabsNode({
  node,
  instanceId,
  allowedOrigins,
}: {
  node: Extract<UINode, { type: "tabs" }>;
  instanceId: string;
  allowedOrigins?: readonly string[];
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.max(
    0,
    node.tabs.findIndex((tab) => tab.id === node.active),
  );

  const activate = (index: number) => {
    const tab = node.tabs[(index + node.tabs.length) % node.tabs.length];
    if (tab) dispatchToolEvent(instanceId, "click", tab.id, tab.id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next = -1;
    if (event.key === "ArrowRight") next = activeIndex + 1;
    if (event.key === "ArrowLeft") next = activeIndex - 1;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = node.tabs.length - 1;
    if (next < 0) return;
    event.preventDefault();
    const index = (next + node.tabs.length) % node.tabs.length;
    activate(index);
    refs.current[index]?.focus();
  };

  return (
    <div className="min-w-0">
      <div role="tablist" aria-label={node.id} className="os-tablist os-scroll overflow-x-auto" onKeyDown={onKeyDown}>
        {node.tabs.map((tab, index) => (
          <div
            key={childKey(node.tabs, index, "tab")}
            className={cn("inline-flex shrink-0 items-center", index === activeIndex && "os-tab-active-wrap")}
          >
            <button
              ref={(element) => {
                refs.current[index] = element;
              }}
              id={`${instanceId}-${tab.id}`}
              role="tab"
              type="button"
              aria-selected={index === activeIndex}
              aria-controls={`${instanceId}-${node.id}-panel`}
              tabIndex={index === activeIndex ? 0 : -1}
              className={cn("os-tab", index === activeIndex && "os-tab-active", node.closable && "pr-1.5")}
              onClick={() => activate(index)}
            >
              <span>{tab.label}</span>
            </button>
            {node.closable ? (
              <button
                type="button"
                aria-label={`Đóng ${tab.label}`}
                onClick={(event) => {
                  event.stopPropagation();
                  dispatchToolEvent(instanceId, "click", `${node.id}:close`, tab.id);
                }}
                className="mr-1 grid size-4 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line)] hover:text-[var(--os-fg)]"
              >
                <X className="size-2.5" aria-hidden />
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${instanceId}-${node.id}-panel`}
        aria-labelledby={`${instanceId}-${node.tabs[activeIndex]?.id ?? ""}`}
        className="pt-2.5"
      >
        <NodeView key={node.active} node={node.content} instanceId={instanceId} allowedOrigins={allowedOrigins} />
      </div>
    </div>
  );
});

const CodeEditorNode = memo(function CodeEditorNode({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "codeeditor" }>;
  instanceId: string;
}) {
  const domId = useId();
  const cancelEdit = useRef<(() => void) | null>(null);
  const [cursor, setCursor] = useState({ line: 1, col: 1, lineCount: 1 });
  const height = Math.min(1200, Math.max(120, node.height ?? 380));

  useEffect(() => () => cancelEdit.current?.(), [instanceId, node.id]);

  const onChangeText = useCallback(
    (next: string) => {
      cancelEdit.current?.();
      cancelEdit.current = editorChanges.schedule(instanceId, node.id, () => {
        dispatchToolEvent(instanceId, "change", node.id, next);
      }, FIELD_DEBOUNCE_MS);
    },
    [instanceId, node.id],
  );

  return (
    <div className="os-field-wrap min-w-0" onBlur={() => editorChanges.flush(instanceId, node.id)}>
      {node.label ? <FieldLabel htmlFor={domId}>{node.label}</FieldLabel> : null}
      <div className="flex flex-col overflow-hidden rounded-lg border border-[var(--os-line)] bg-[var(--os-field-bg)]" style={{ height }}>
        <CodeSurface
          bufferKey={`${instanceId}:${node.id}`}
          initialText={node.value}
          language={node.language ?? "txt"}
          fontSize={node.fontSize ?? 12}
          wrap={Boolean(node.wrap)}
          lineNumbers={node.lineNumbers ?? true}
          highlight={node.highlight ?? true}
          readOnly={Boolean(node.readOnly)}
          placeholder={node.placeholder}
          ariaLabel={node.label ?? "Trình soạn thảo mã nguồn"}
          onChangeText={onChangeText}
          onCursorChange={setCursor}
        />
        <div className="flex shrink-0 items-center gap-3 border-t border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-2.5 py-1 font-mono text-[10px] text-[var(--os-muted)]">
          <span>
            Ln {cursor.line}, Col {cursor.col}
          </span>
          <span>{cursor.lineCount} dòng</span>
          <span className="ml-auto uppercase">{node.language ?? "txt"}</span>
        </div>
      </div>
    </div>
  );
});

function filePickerHomeDir(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return HOME;
  try {
    const abs =
      trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("/")
        ? normalizeFsPath(trimmed)
        : joinPath(HOME, trimmed);
    return isInside(abs, HOME) ? abs : null;
  } catch {
    return null;
  }
}

function filePickerInitialDir(node: Extract<UINode, { type: "filepicker" }>): string {
  if (node.startDir) {
    const start = filePickerHomeDir(node.startDir);
    if (start) return start;
  }
  if (node.value) {
    const valueDir = filePickerHomeDir(node.value);
    if (valueDir) {
      return (node.mode ?? "file") === "dir" ? valueDir : dirname(valueDir);
    }
  }
  return HOME;
}

function filePickerHomeRelative(abs: string): string {
  if (abs === HOME) return "";
  return abs.startsWith(`${HOME}/`) ? abs.slice(HOME.length + 1) : "";
}

/**
 * Declarative file/folder picker. It browses the shared `~/` tree through
 * `osFs` (the shell owns permissions) and sends `change` with a home-relative
 * path, so sandboxed apps never see an absolute host path.
 */
const FilePickerNode = memo(function FilePickerNode({
  node,
  instanceId,
  onOpenMenu,
}: {
  node: Extract<UINode, { type: "filepicker" }>;
  instanceId: string;
  onOpenMenu?: (event: ReactMouseEvent<HTMLElement>, items: UIContextMenuItem[], targetValue: string) => void;
}) {
  const mode = node.mode ?? "file";
  const [dialog, setDialog] = useState(false);
  const permission = useShellStore(state => state.apps[state.instances[instanceId]?.appId]?.permissions.fs);
  const allowed = useCallback((path: string, navigating: boolean) => {
    if (!permission || !(mode === "save" ? permission.write : permission.read)) return false;
    try {
      const rel = normalizeVirtualPath(filePickerHomeRelative(path), { allowEmpty: true });
      return isPathAllowed(rel,permission.paths) || (navigating && (!rel || permission.paths.some(p => p.startsWith(rel + "/"))));
    } catch { return false; }
  }, [mode,permission]);
  const domId = useId();
  const height = Math.min(900, Math.max(120, node.height ?? 320));
  const [currentDir, setCurrentDir] = useState(() => filePickerInitialDir(node));
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [selected, setSelected] = useState(node.value ?? "");

  useEffect(() => {
    setSelected(node.value ?? "");
  }, [node.value]);

  const startProp = node.startDir ?? "";
  useEffect(() => {
    if (!startProp) return;
    const resolved = filePickerHomeDir(startProp);
    if (resolved) setCurrentDir(resolved);
  }, [startProp]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setListError(null);
    if (!allowed(currentDir,true)) {
      setEntries([]);
      setLoading(false);
      setListError("Không có quyền duyệt thư mục.");
      return;
    }
    void osFs
      .list(currentDir)
      .then((list) => {
        if (cancelled) return;
        const sorted = list.filter(e => allowed(e.path,e.kind === "dir")).sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
          return a.name.localeCompare(b.name, "vi");
        });
        setEntries(sorted);
      })
      .catch((cause) => {
        if (cancelled) return;
        setEntries([]);
        setListError(cause instanceof Error ? cause.message : "Không đọc được thư mục.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentDir, refreshKey, allowed]);

  const selectCurrentDirectory = () => {
    if (!allowed(currentDir,false)) return;
    const rel = filePickerHomeRelative(currentDir);
    setSelected(rel);
    dispatchToolEvent(instanceId, "change", node.id, rel);
  };

  const openEntry = (entry: FsEntry) => {
    const target = filePickerHomeDir(entry.path);
    if (!target) return;
    if (entry.kind === "dir") {
      setCurrentDir(target);
      return;
    }
    if (mode === "save") { setSelected(filePickerHomeRelative(target)); setDialog(true); return; }
    if (mode !== "file" || !allowed(target,false)) return;
    const rel = filePickerHomeRelative(target);
    setSelected(rel);
    dispatchToolEvent(instanceId, "change", node.id, rel);
  };

  const contextMenuHandler = (rel: string) =>
    node.contextMenu && node.contextMenu.length > 0 && onOpenMenu
      ? (event: ReactMouseEvent<HTMLButtonElement>) => {
          event.preventDefault();
          event.stopPropagation();
          onOpenMenu(event, node.contextMenu!, rel);
        }
      : node.rightClick
        ? (event: ReactMouseEvent<HTMLButtonElement>) => {
            event.preventDefault();
            event.stopPropagation();
            dispatchToolEvent(instanceId, "contextmenu", node.id, rel);
          }
        : undefined;

  return (
    <div className="os-field-wrap min-w-0">
      {node.label ? <FieldLabel htmlFor={domId}>{node.label}</FieldLabel> : null}
      <div className="flex min-w-0 items-center gap-2">
        <input
          id={domId}
          aria-label={node.label || "Đường dẫn đã chọn"}
          className="os-field min-w-0 flex-1 font-mono text-[11.5px]"
          value={selected}
          placeholder={node.placeholder ?? (mode === "dir" ? "Chưa chọn thư mục" : "Chưa chọn tệp")}
          readOnly
          spellCheck={false}
          autoComplete="off"
        />
        <button
          type="button"
          className="os-button os-button-outline os-button-sm shrink-0"
          onClick={() => setDialog(true)}
        >
          {mode === "dir" ? "Chọn thư mục…" : mode === "save" ? "Lưu thành…" : "Chọn tệp…"}
        </button>
      </div>
      {dialog && <SystemFilePicker saving={mode === "save"} folder={mode === "dir"}
        startDir={currentDir} initialPath={selected ? filePickerHomeDir(selected) ?? undefined : undefined}
        allowed={allowed} close={() => setDialog(false)}
        onPick={async path => {
          if (!allowed(path,false)) return false;
          const rel = filePickerHomeRelative(path);
          setSelected(rel);
          setCurrentDir(mode === "dir" ? path : dirname(path));
          dispatchToolEvent(instanceId, "change", node.id, rel);
          return true;
        }}/>}
      <div className="mt-1.5 flex min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--os-line)] bg-[var(--os-card-bg)]">
        <div className="flex min-w-0 items-center gap-1.5 border-b border-[var(--os-line-soft)] bg-[var(--os-surface-strong)] px-2.5 py-2">
          <button
            type="button"
            disabled={currentDir === HOME}
            onClick={() => setCurrentDir(dirname(currentDir))}
            className="rounded-md border border-[var(--os-line)] bg-[var(--os-field-bg)] px-2 py-0.5 text-[11px] text-[var(--os-fg)] transition-colors hover:bg-[var(--os-line-soft)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Lên
          </button>
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--os-muted)]" title={displayPath(currentDir)}>
            {displayPath(currentDir)}
          </span>
          {mode === "dir" ? (
            <button
              type="button"
              onClick={selectCurrentDirectory}
              className="shrink-0 rounded-md border border-[var(--os-accent)]/40 bg-[var(--os-accent)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--os-accent)] transition-colors hover:bg-[var(--os-accent)]/20"
            >
              Chọn thư mục này
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Tải lại thư mục"
            title="Tải lại thư mục"
            onClick={() => setRefreshKey((key) => key + 1)}
            className="grid size-6 shrink-0 place-items-center rounded-md text-[var(--os-muted)] transition-colors hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
          >
            <RefreshCw className="size-3.5" aria-hidden />
          </button>
        </div>
        <div
          className="os-scroll overflow-auto p-1"
          style={{ maxHeight: height, minHeight: Math.min(height, 140) }}
        >
          {loading ? (
            <p className="px-2 py-3 text-center text-[11px] text-[var(--os-muted)]">Đang tải…</p>
          ) : listError ? (
            <p className="px-2 py-3 text-center text-[11px] text-[#b91c1c]" role="alert">
              {listError}
            </p>
          ) : entries.length === 0 ? (
            <p className="px-2 py-3 text-center text-[11px] text-[var(--os-muted)]">
              {node.emptyText ?? (mode === "dir" ? "Thư mục trống." : "Không có tệp nào.")}
            </p>
          ) : (
            entries.map((entry) => {
              const rel = filePickerHomeRelative(entry.path);
              const isSelected = rel !== "" && rel === selected;
              const fileDisabled = mode === "dir" && entry.kind === "file";
              return (
                <button
                  key={entry.path}
                  type="button"
                  aria-pressed={entry.kind === "file" ? isSelected : undefined}
                  aria-disabled={fileDisabled || undefined}
                  onClick={() => openEntry(entry)}
                  onContextMenu={contextMenuHandler(rel)}
                  className={cn(
                    "flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] transition-colors",
                    isSelected
                      ? "bg-[var(--os-accent)]/14 font-medium text-[var(--os-accent)]"
                      : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
                    fileDisabled && "cursor-default opacity-45",
                  )}
                >
                  {entry.kind === "dir" ? (
                    <Folder className="size-3.5 shrink-0 text-[var(--os-accent)]" aria-hidden />
                  ) : (
                    <FileCode2 className="size-3.5 shrink-0 text-[var(--os-muted)]" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});

const TreeNodeView = memo(function TreeNodeView({
  node,
  instanceId,
  onOpenMenu,
}: {
  node: Extract<UINode, { type: "tree" }>;
  instanceId: string;
  onOpenMenu?: (event: ReactMouseEvent<HTMLElement>, items: UIContextMenuItem[], targetValue: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const height = Math.min(1000, Math.max(100, node.height ?? 380));

  const toggle = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderBranch = (items: readonly UITreeNode[], depth: number): ReactNode =>
    items.map((item, index) => {
      const isDir = item.kind === "dir" || (item.children && item.children.length > 0);
      const isExpanded = (item.expanded ?? true) && !collapsed.has(item.id);
      const isSelected = node.selected === item.id;
      return (
        <div key={childKey(items, index, "item")}>
          <button
            type="button"
            onClick={() => {
              if (isDir) toggle(item.id);
              dispatchToolEvent(instanceId, "click", node.id, item.id);
            }}
            onContextMenu={
              node.contextMenu && node.contextMenu.length > 0 && onOpenMenu
                ? (event) => onOpenMenu(event, node.contextMenu!, item.id)
                : node.rightClick
                  ? (event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      dispatchToolEvent(instanceId, "contextmenu", node.id, item.id);
                    }
                  : undefined
            }
            style={{ paddingLeft: 8 + depth * 12 }}
            className={cn(
              "flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] transition-colors",
              isSelected
                ? "bg-[var(--os-accent)]/14 font-medium text-[var(--os-accent)]"
                : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
            )}
          >
            {isDir ? (
              <>
                {isExpanded ? <ChevronDown className="size-3 shrink-0" aria-hidden /> : <ChevronRight className="size-3 shrink-0" aria-hidden />}
                {isExpanded ? <FolderOpen className="size-3.5 shrink-0 text-[var(--os-accent)]" aria-hidden /> : <Folder className="size-3.5 shrink-0 text-[var(--os-muted)]" aria-hidden />}
              </>
            ) : (
              <>
                <span className="w-3 shrink-0" aria-hidden />
                <FileCode2 className="size-3.5 shrink-0 text-[var(--os-muted)]" aria-hidden />
              </>
            )}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.badge ? (
              <span className="shrink-0 rounded bg-[var(--os-line-soft)] px-1 font-mono text-[9px] text-[var(--os-muted)]">
                {item.badge}
              </span>
            ) : null}
          </button>
          {isDir && isExpanded && item.children ? renderBranch(item.children, depth + 1) : null}
        </div>
      );
    });

  return (
    <div
      className="os-scroll overflow-auto rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-1.5"
      style={{ maxHeight: height, minHeight: Math.min(height, 140) }}
    >
      {node.nodes.length === 0 ? (
        <p className="px-2 py-3 text-center text-[11px] text-[var(--os-muted)]">
          {node.emptyText ?? "Không có mục nào."}
        </p>
      ) : (
        renderBranch(node.nodes, 0)
      )}
    </div>
  );
});

function isWebViewAllowed(rawUrl: string, allowedOrigins?: readonly string[]): { ok: boolean; reason?: string; parsed?: URL } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Địa chỉ WebView không hợp lệ." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "WebView chỉ hỗ trợ giao thức http hoặc https." };
  }
  if (typeof window !== "undefined" && parsed.origin === window.location.origin) {
    return { ok: false, reason: "Không cho phép nhúng lại chính cửa sổ WebOS bên trong ứng dụng cách ly." };
  }
  const origins = allowedOrigins ?? [];
  if (origins.includes("*") || origins.includes(parsed.origin)) {
    return { ok: true, parsed };
  }
  return {
    ok: false,
    parsed,
    reason: `Tên miền ${parsed.origin} chưa được cấp phép trong permissions.net.allowedOrigins của manifest.`,
  };
}

const WebViewNode = memo(function WebViewNode({
  node,
  allowedOrigins,
}: {
  node: Extract<UINode, { type: "webview" }>;
  allowedOrigins?: readonly string[];
}) {
  const [reloadKey, setReloadKey] = useState(0);
  const check = isWebViewAllowed(node.url, allowedOrigins);

  if (!check.ok || !check.parsed) {
    return (
      <div className={cn("os-alert os-tone-warn")} role="status">
        <strong className="os-alert-title">WebView bị chặn theo quyền ứng dụng</strong>
        <span className="os-alert-message">{check.reason}</span>
      </div>
    );
  }

  const height = Math.min(900, Math.max(120, node.height ?? 360));
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-[var(--os-line)] bg-[var(--os-card-bg)]">
      <div className="flex items-center gap-2 border-b border-[var(--os-line-soft)] px-2.5 py-1.5 text-[11px]">
        <span className="truncate font-medium text-[var(--os-fg)]">{node.title || check.parsed.hostname}</span>
        <span className="hidden truncate font-mono text-[10px] text-[var(--os-muted)] sm:inline">
          {check.parsed.origin}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            title="Tải lại WebView"
            aria-label="Tải lại WebView"
            className="grid size-6 place-items-center rounded border border-[var(--os-line)] bg-[var(--os-field-bg)] text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
            onClick={() => setReloadKey((k) => k + 1)}
          >
            <RefreshCw className="size-3" aria-hidden />
          </button>
          <a
            href={check.parsed.href}
            target="_blank"
            rel="noopener noreferrer"
            title="Mở trong tab mới"
            aria-label="Mở trong tab mới"
            className="grid size-6 place-items-center rounded border border-[var(--os-line)] bg-[var(--os-field-bg)] text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
          >
            <ExternalLink className="size-3" aria-hidden />
          </a>
        </div>
      </div>
      <iframe
        key={`${check.parsed.href}:${reloadKey}`}
        src={check.parsed.href}
        title={node.title || check.parsed.hostname}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        referrerPolicy="no-referrer"
        className="w-full border-0 bg-white"
        style={{ height }}
      />
    </div>
  );
});

type OpenMenuFn = (event: ReactMouseEvent<HTMLElement>, items: UIContextMenuItem[], targetValue: string) => void;

const ListNodeView = memo(function ListNodeView({
  node,
  instanceId,
  onOpenMenu,
}: {
  node: Extract<UINode, { type: "list" }>;
  instanceId: string;
  onOpenMenu: OpenMenuFn;
}) {
  const [query, setQuery] = useState("");
  const indexed = useMemo(
    () =>
      node.items.map((raw, originalIndex) => {
        if (typeof raw === "string") {
          return { originalIndex, id: undefined, clickId: undefined, title: raw, subtitle: undefined, meta: undefined, badge: undefined, tone: undefined };
        }
        return { originalIndex, ...raw };
      }),
    [node.items],
  );

  const filterItem = useCallback(
    (entry: (typeof indexed)[number], needle: string) =>
      `${entry.title} ${entry.subtitle ?? ""} ${entry.meta ?? ""} ${entry.badge ?? ""}`.toLowerCase().includes(needle),
    [],
  );

  const useLazy = Boolean(node.lazy || node.searchable || indexed.length > 60);
  const lazy = useLazyList(indexed, {
    pageSize: node.pageSize ?? (useLazy ? 40 : indexed.length || 40),
    query: node.searchable ? query : "",
    filter: filterItem,
  });

  const rows = useLazy ? lazy.visible : indexed;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {node.searchable ? (
        <div className="flex items-center gap-2">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm trong danh sách..."
            aria-label="Tìm trong danh sách"
            className="os-field flex-1"
            spellCheck={false}
          />
          <span className="shrink-0 text-[10px] text-[var(--os-muted)]">
            {lazy.visibleCount}/{lazy.totalCount}
          </span>
        </div>
      ) : null}

      <div
        className={cn(
          "min-w-0",
          (node.height || useLazy) && "os-scroll overflow-auto rounded-lg border border-[var(--os-line)]",
        )}
        style={node.height ? { maxHeight: node.height } : useLazy ? { maxHeight: 360 } : undefined}
      >
        {rows.length === 0 ? (
          <p className="px-3 py-6 text-center text-[11px] text-[var(--os-muted)]">
            {node.emptyText || "Không có mục nào."}
          </p>
        ) : (
          <ul className="os-list">
            {rows.map((item) => {
              const targetVal = item.id ?? String(item.originalIndex);
              return (
                <li
                  key={`${node.id ?? "list"}-${item.originalIndex}`}
                  className={cn(
                    "break-words",
                    (item.clickId || node.id) && "cursor-pointer hover:bg-[var(--os-line-soft)]",
                  )}
                  onClick={
                    item.clickId || node.id
                      ? () => dispatchToolEvent(instanceId, "click", (item.clickId ?? node.id)!, targetVal)
                      : undefined
                  }
                  onContextMenu={
                    node.contextMenu?.length
                      ? (event) => onOpenMenu(event, node.contextMenu!, targetVal)
                      : node.rightClick && node.id
                        ? (event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            dispatchToolEvent(instanceId, "contextmenu", node.id!, targetVal);
                          }
                        : undefined
                  }
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-[var(--os-fg)]">{item.title}</div>
                      {item.subtitle ? (
                        <div className="mt-0.5 text-[10px] text-[var(--os-muted)]">{item.subtitle}</div>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {item.badge ? (
                        <span className={cn("os-badge", `os-tone-${item.tone ?? "info"}`)}>{item.badge}</span>
                      ) : null}
                      {item.meta ? (
                        <span className="font-mono text-[10px] text-[var(--os-muted)]">{item.meta}</span>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {useLazy && lazy.hasMore ? (
          <div ref={lazy.sentinelRef} className="flex items-center justify-center border-t border-[var(--os-line-soft)] py-1.5">
            <button
              type="button"
              onClick={lazy.loadMore}
              className="rounded px-2 py-0.5 text-[10px] font-medium text-[var(--os-accent)] hover:bg-[var(--os-line-soft)]"
            >
              Tải thêm ({lazy.totalCount - lazy.visibleCount} mục còn lại)
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
});

const TableNodeView = memo(function TableNodeView({
  node,
  instanceId,
  onOpenMenu,
}: {
  node: Extract<UINode, { type: "table" }>;
  instanceId: string;
  onOpenMenu: OpenMenuFn;
}) {
  const [query, setQuery] = useState("");
  const indexed = useMemo(
    () => node.rows.map((cells, originalIndex) => ({ originalIndex, cells })),
    [node.rows],
  );
  const filterRow = useCallback(
    (entry: (typeof indexed)[number], needle: string) =>
      entry.cells.some((cell) => cell.toLowerCase().includes(needle)),
    [],
  );

  const useLazy = Boolean(node.lazy || node.searchable || indexed.length > 60);
  const lazy = useLazyList(indexed, {
    pageSize: node.pageSize ?? (useLazy ? 40 : indexed.length || 40),
    query: node.searchable ? query : "",
    filter: filterRow,
  });

  const rows = useLazy ? lazy.visible : indexed;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {node.searchable ? (
        <div className="flex items-center gap-2">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Lọc dữ liệu bảng..."
            aria-label="Lọc bảng"
            className="os-field flex-1"
            spellCheck={false}
          />
          <span className="shrink-0 text-[10px] text-[var(--os-muted)]">
            {lazy.visibleCount}/{lazy.totalCount}
          </span>
        </div>
      ) : null}

      <div
        className="os-scroll max-w-full overflow-auto rounded-lg border border-[var(--os-line)]"
        style={node.height ? { maxHeight: node.height } : useLazy ? { maxHeight: 380 } : undefined}
      >
        <table className="os-table">
          {node.caption ? <caption className="os-table-caption">{node.caption}</caption> : null}
          <thead>
            <tr>
              {node.columns.map((column, index) => (
                <th key={`${column}-${index}`} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={`row-${row.originalIndex}`}
                className={node.id ? "cursor-pointer hover:bg-[var(--os-line-soft)]" : undefined}
                onClick={
                  node.id
                    ? () => dispatchToolEvent(instanceId, "click", node.id!, String(row.originalIndex))
                    : undefined
                }
                onContextMenu={
                  node.contextMenu?.length
                    ? (event) => onOpenMenu(event, node.contextMenu!, String(row.originalIndex))
                    : node.rightClick && node.id
                      ? (event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          dispatchToolEvent(instanceId, "contextmenu", node.id!, String(row.originalIndex));
                        }
                      : undefined
                }
              >
                {row.cells.map((cell, cellIndex) => (
                  <td key={`cell-${row.originalIndex}-${cellIndex}`}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {useLazy && lazy.hasMore ? (
          <div ref={lazy.sentinelRef} className="flex items-center justify-center border-t border-[var(--os-line-soft)] py-1.5">
            <button
              type="button"
              onClick={lazy.loadMore}
              className="rounded px-2 py-0.5 text-[10px] font-medium text-[var(--os-accent)] hover:bg-[var(--os-line-soft)]"
            >
              Tải thêm ({lazy.totalCount - lazy.visibleCount} dòng còn lại)
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
});

const CollapsibleNodeView = memo(function CollapsibleNodeView({
  node,
  instanceId,
  allowedOrigins,
}: {
  node: Extract<UINode, { type: "collapsible" }>;
  instanceId: string;
  allowedOrigins?: readonly string[];
}) {
  const [open, setOpen] = useState(node.defaultOpen ?? true);
  return (
    <section className="rounded-lg border border-[var(--os-line)] bg-[var(--os-card-bg)]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-[var(--os-line-soft)]"
      >
        {open ? <ChevronDown className="size-3.5 shrink-0" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0" aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-semibold text-[var(--os-fg)]">{node.title}</span>
          {node.subtitle ? (
            <span className="block truncate text-[10px] text-[var(--os-muted)]">{node.subtitle}</span>
          ) : null}
        </span>
      </button>
      {open ? (
        <div className="flex min-w-0 flex-col gap-2.5 border-t border-[var(--os-line-soft)] p-3">
          {node.children.map((child, index) => (
            <NodeView
              key={childKey(node.children, index, "coll")}
              node={child}
              instanceId={instanceId}
              allowedOrigins={allowedOrigins}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
});

function renderNode(
  node: UINode,
  instanceId: string,
  allowedOrigins: readonly string[] | undefined,
  onOpenMenu: OpenMenuFn,
): ReactNode {
  switch (node.type) {
    case "text": {
      const Tag = TEXT_TAG[node.variant ?? "body"];
      return <Tag style={node.modifier && modifierStyle(node.modifier)} className={cn("os-text", `os-text-${node.variant ?? "body"}`)}>{node.value}</Tag>;
    }

    case "button":
      return (
        <button
          type="button"
          disabled={node.disabled || node.loading}
          style={node.modifier && {
            ...modifierStyle(node.modifier),
            justifyContent: node.modifier.textAlign === "left" || node.modifier.textAlign === "start"
              ? "flex-start" : node.modifier.textAlign === "right" || node.modifier.textAlign === "end" ? "flex-end" : undefined,
          }}
          className={cn(
            "os-button inline-flex items-center justify-center gap-1.5",
            buttonToneClass(node.tone),
            buttonSizeClass(node.size),
          )}
          onClick={() => dispatchToolEvent(instanceId, "click", node.id)}
        >
          {node.loading ? (
            <span className="os-spinner size-3.5" aria-hidden />
          ) : (
            <RenderIcon name={node.icon} size={14} className="shrink-0" />
          )}
          <span>{node.label}</span>
        </button>
      );

    case "input":
      return <InputNode node={node} instanceId={instanceId} />;

    case "textarea":
      return <TextareaNode node={node} instanceId={instanceId} />;

    case "select":
      return <SelectNode node={node} instanceId={instanceId} />;

    case "checkbox":
      return <CheckboxNode node={node} instanceId={instanceId} />;

    case "switch":
      return <SwitchNode node={node} instanceId={instanceId} />;

    case "slider":
      return <SliderNode node={node} instanceId={instanceId} />;

    case "radiogroup":
      return <RadioGroupNode node={node} instanceId={instanceId} />;

    case "row": {
      const clickProps =
        node.clickable && node.id
          ? {
              role: "button" as const,
              tabIndex: 0,
              onClick: () => dispatchToolEvent(instanceId, "click", node.id!, ""),
              onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  dispatchToolEvent(instanceId, "click", node.id!, "");
                }
              },
            }
          : {};
      return (
        <div
          className={cn(
            "os-row flex min-w-0 items-center",
            node.noWrap ? "os-row-nowrap flex-nowrap overflow-x-auto" : "flex-wrap",
            node.clickable && node.id && "os-clickable-container cursor-pointer",
          )}
          style={{ gap: node.gap ?? 8, ...modifierStyle(node.modifier ?? {}) }}
          {...clickProps}
        >
          {node.children.map((child, index) => (
            <NodeView key={childKey(node.children, index, node.type)} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          ))}
        </div>
      );
    }

    case "column": {
      const clickProps =
        node.clickable && node.id
          ? {
              role: "button" as const,
              tabIndex: 0,
              onClick: () => dispatchToolEvent(instanceId, "click", node.id!, ""),
              onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  dispatchToolEvent(instanceId, "click", node.id!, "");
                }
              },
            }
          : {};
      return (
        <div
          className={cn("os-column flex min-w-0 flex-col", node.clickable && node.id && "os-clickable-container cursor-pointer")}
          style={{ gap: node.gap ?? 10, ...modifierStyle(node.modifier ?? {}) }}
          {...clickProps}
        >
          {node.children.map((child, index) => (
            <NodeView key={childKey(node.children, index, node.type)} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          ))}
        </div>
      );
    }

    case "card": {
      const clickProps =
        node.clickable && node.id
          ? {
              role: "button" as const,
              tabIndex: 0,
              onClick: () => dispatchToolEvent(instanceId, "click", node.id!, ""),
              onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  dispatchToolEvent(instanceId, "click", node.id!, "");
                }
              },
            }
          : {};
      return (
        <section
          style={node.modifier && modifierStyle(node.modifier)}
          className={cn("os-card", node.tone === "accent" && "os-card-accent", node.clickable && node.id && "os-clickable-container cursor-pointer")}
          {...clickProps}
        >
          {node.title ? <h3 className="os-card-title">{node.title}</h3> : null}
          {node.subtitle ? <p className="os-card-subtitle">{node.subtitle}</p> : null}
          <div className="flex min-w-0 flex-col gap-2.5">
            {node.children.map((child, index) => (
              <NodeView key={childKey(node.children, index, node.type)} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
            ))}
          </div>
        </section>
      );
    }

    case "tabs":
      return <TabsNode node={node} instanceId={instanceId} allowedOrigins={allowedOrigins} />;

    case "table":
      return <TableNodeView node={node} instanceId={instanceId} onOpenMenu={onOpenMenu} />;

    case "stat":
      return (
        <div className={cn("os-stat", `os-tone-${node.tone ?? "info"}`)}>
          <span className="os-kicker">{node.label}</span>
          <strong className="os-stat-value">{node.value}</strong>
          {node.hint ? <span className="os-stat-hint">{node.hint}</span> : null}
        </div>
      );

    case "badge":
      return (
        <span className={cn("os-badge", `os-tone-${node.tone ?? "info"}`)} aria-live="polite">
          {node.label}
        </span>
      );

    case "alert":
      return (
        <div
          className={cn("os-alert", `os-tone-${node.tone}`)}
          role={node.tone === "error" ? "alert" : "status"}
        >
          <strong className="os-alert-title">{node.title}</strong>
          <span className="os-alert-message">{node.message}</span>
        </div>
      );

    case "progress":
      return (
        <div
          className="os-progress"
          role="progressbar"
          aria-label="Tiến trình"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(node.value * 100)}
        >
          <div className="os-progress-fill" style={{ width: `${Math.min(1, Math.max(0, node.value)) * 100}%` }} />
        </div>
      );

    case "divider":
      return <hr className="os-divider" />;

    case "list":
      return <ListNodeView node={node} instanceId={instanceId} onOpenMenu={onOpenMenu} />;

    case "grid": {
      const cols = Math.min(6, Math.max(1, node.columns ?? 2));
      return (
        <div
          className="os-grid grid min-w-0"
          data-cols={cols}
          style={{
            ...modifierStyle(node.modifier ?? {}),
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gap: node.gap ?? 10,
          }}
        >
          {node.children.map((child, index) => (
            <NodeView
              key={childKey(node.children, index, "grid")}
              node={child}
              instanceId={instanceId}
              allowedOrigins={allowedOrigins}
            />
          ))}
        </div>
      );
    }

    case "scroll":
      return (
        <div
          className="os-scroll-pane os-scroll flex min-w-0 flex-col gap-2 overflow-auto rounded-lg border border-[var(--os-line-soft)] p-2"
          style={{ maxHeight: Math.min(900, Math.max(100, node.height ?? 300)) }}
        >
          {node.children.map((child, index) => (
            <NodeView
              key={childKey(node.children, index, "scroll")}
              node={child}
              instanceId={instanceId}
              allowedOrigins={allowedOrigins}
            />
          ))}
        </div>
      );

    case "collapsible":
      return <CollapsibleNodeView node={node} instanceId={instanceId} allowedOrigins={allowedOrigins} />;

    case "code":
      return (
        <pre className="os-code os-scroll">
          <code translate="no">{node.value}</code>
        </pre>
      );

    case "image":
      return <BundledImageNode key={node.src} node={node} allowedOrigins={allowedOrigins} />;

    case "webview":
      return <WebViewNode node={node} allowedOrigins={allowedOrigins} />;

    case "codeeditor":
      return <CodeEditorNode node={node} instanceId={instanceId} />;

    case "split": {
      const vertical = node.direction === "vertical";
      const ratio = Math.min(85, Math.max(15, node.ratio ?? 28));
      const height = node.height ? Math.min(1200, Math.max(120, node.height)) : undefined;
      return (
        <div
          className={cn("os-split flex min-w-0", vertical ? "flex-col" : "os-split-horizontal")}
          style={{ gap: node.gap ?? 8, ...(height ? { minHeight: height } : {}) }}
        >
          <div className="min-w-0" style={vertical ? { flexBasis: `${ratio}%` } : { flex: `0 0 ${ratio}%` }}>
            <NodeView node={node.first} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          </div>
          <div className="min-w-0 flex-1">
            <NodeView node={node.second} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          </div>
        </div>
      );
    }

    case "tree":
      return <TreeNodeView node={node} instanceId={instanceId} onOpenMenu={onOpenMenu} />;

    case "filepicker":
      return <FilePickerNode node={node} instanceId={instanceId} onOpenMenu={onOpenMenu} />;

    case "markdown":
      return <MarkdownNode value={node.value} />;

    case "toolbar":
      return (
        <div
          className={cn(
            "os-widget-toolbar flex min-w-0 items-center rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-2 py-1.5",
            node.noWrap ? "os-row-nowrap flex-nowrap overflow-x-auto" : "flex-wrap",
          )}
          style={{ gap: node.gap ?? 6 }}
        >
          {node.children.map((child, index) => (
            <NodeView
              key={childKey(node.children, index, "toolbar")}
              node={child}
              instanceId={instanceId}
              allowedOrigins={allowedOrigins}
            />
          ))}
        </div>
      );

    case "statusbar": {
      const dotBg = resolvePaint(node.dotColor);
      return (
        <div className="os-widget-status flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-2 font-mono text-xs leading-relaxed text-[var(--os-muted)]">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            {dotBg ? (
              <span
                className="os-statusbar-dot shrink-0 rounded-full"
                style={{ width: 8, height: 8, background: dotBg }}
                aria-hidden
              />
            ) : null}
            {node.items.map((item, index) => (
              <span key={index} className="break-words">
                {item}
              </span>
            ))}
          </div>
          {node.rightItems && node.rightItems.length > 0 ? (
            <div className="ml-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              {node.rightItems.map((item, index) => (
                <span key={index} className="break-words">
                  {item}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      );
    }

    case "spacer":
      return <span className="flex-1" aria-hidden />;

    case "modal":
      if (!node.open) return null;
      return (
        <ModalLayer
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4"
          label={node.title}
          onEscape={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
        >
          <div
            className="os-modal flex w-full flex-col overflow-hidden rounded-xl border border-[var(--os-line)] bg-[var(--os-surface-strong)] shadow-xl"
            style={{
              maxWidth: node.maxWidth ?? 580,
              maxHeight: node.maxHeight ?? "85vh",
            }}
          >
            <div className="os-modal-header flex shrink-0 items-center justify-between border-b border-[var(--os-line-soft)] px-4 py-3">
              <h3 className="text-[14px] font-semibold text-[var(--os-fg)]">{node.title}</h3>
              <button
                type="button"
                aria-label="Đóng hộp thoại"
                onClick={() => dispatchToolEvent(instanceId, "click", node.closeId, "")}
                className="grid size-6 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <div
              className={cn(
                "os-modal-body flex min-h-0 flex-1 flex-col gap-2.5 px-4 py-3",
                node.scrollable !== false && "os-scroll overflow-y-auto",
              )}
            >
              {node.children.map((child, index) => (
                <NodeView
                  key={childKey(node.children, index, "modal")}
                  node={child}
                  instanceId={instanceId}
                  allowedOrigins={allowedOrigins}
                />
              ))}
            </div>
            {node.footer && node.footer.length > 0 ? (
              <div className="os-modal-footer flex shrink-0 items-center gap-2 border-t border-[var(--os-line-soft)] bg-[var(--os-theme-background)] px-4 py-2.5">
                {node.footer.map((child, index) => (
                  <NodeView
                    key={childKey(node.footer, index, "modal-footer")}
                    node={child}
                    instanceId={instanceId}
                    allowedOrigins={allowedOrigins}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </ModalLayer>
      );

    // 1. Navigation
    case "sidebar":
      return <SidebarNodeView node={node} instanceId={instanceId} />;
    case "navigationrail":
      return <NavigationRailNodeView node={node} instanceId={instanceId} />;
    case "bottomnavigation":
      return <BottomNavigationNodeView node={node} instanceId={instanceId} />;
    case "drawer":
      return (
        <DrawerNodeView
          node={node}
          instanceId={instanceId}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "appbar":
      return (
        <AppBarNodeView
          node={node}
          instanceId={instanceId}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "menubar":
      return <MenuBarNodeView node={node} instanceId={instanceId} />;
    case "segmentedcontrol":
      return <SegmentedControlNodeView node={node} instanceId={instanceId} />;
    case "breadcrumb":
      return <BreadcrumbNodeView node={node} instanceId={instanceId} />;
    case "pagination":
      return <PaginationNodeView node={node} instanceId={instanceId} />;
    case "stepper":
      return <StepperNodeView node={node} instanceId={instanceId} />;

    // 2. Layout
    case "stack":
      return (
        <StackNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "wrap":
      return (
        <WrapNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "center":
      return (
        <CenterNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "align":
      return (
        <AlignNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "box":
      return (
        <BoxNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "aspectratio":
      return (
        <AspectRatioNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "responsivelayout":
      return (
        <ResponsiveLayoutNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "adaptivescaffold":
      return (
        <AdaptiveScaffoldNodeView
          node={node}
          instanceId={instanceId}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "resizablesplit":
      return (
        <ResizableSplitNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "section":
      return (
        <SectionNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "stickyheader":
      return (
        <StickyHeaderNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );

    // 3. Actions
    case "icon":
      return <RenderIcon name={node.name} size={node.size ?? 16} color={node.color} label={node.label} />;
    case "iconbutton":
      return <IconButtonNodeView node={node} instanceId={instanceId} />;
    case "buttongroup":
      return (
        <ButtonGroupNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "dropdownbutton":
      return <DropdownButtonNodeView node={node} instanceId={instanceId} />;
    case "splitbutton":
      return <SplitButtonNodeView node={node} instanceId={instanceId} />;
    case "fab":
      return <FabNodeView node={node} instanceId={instanceId} />;
    case "togglebutton":
      return <ToggleButtonNodeView node={node} instanceId={instanceId} />;
    case "link":
      return <LinkNodeView node={node} instanceId={instanceId} />;
    case "chip":
      return <ChipNodeView node={node} instanceId={instanceId} />;
    case "actionmenu":
      return <ActionMenuNodeView node={node} instanceId={instanceId} />;
    case "tooltip":
      return (
        <TooltipNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );

    // 4. Forms
    case "form":
      return (
        <FormNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "formfield":
      return (
        <FormFieldNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "searchbar":
      return <SearchBarNodeView node={node} instanceId={instanceId} />;
    case "autocomplete":
    case "combobox":
      return <AutocompleteNodeView node={node} instanceId={instanceId} />;
    case "multiselect":
      return <MultiSelectNodeView node={node} instanceId={instanceId} />;
    case "taginput":
      return <TagInputNodeView node={node} instanceId={instanceId} />;
    case "colorpicker":
      return <ColorPickerNodeView node={node} instanceId={instanceId} />;
    case "daterangepicker":
      return <DateRangePickerNodeView node={node} instanceId={instanceId} />;
    case "rating":
      return <RatingNodeView node={node} instanceId={instanceId} />;
    case "filedropzone":
      return <FileDropZoneNodeView node={node} instanceId={instanceId} />;
    case "richtexteditor":
      return (
        <RichTextEditorNodeView
          node={node}
          instanceId={instanceId}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );

    // 5. Data Display
    case "datagrid":
      return <DataGridNodeView node={node} instanceId={instanceId} onOpenMenu={onOpenMenu} />;
    case "calendar":
      return <CalendarNodeView node={node} instanceId={instanceId} />;
    case "weekcalendar":
      return <WeekCalendarNodeView node={node} instanceId={instanceId} />;
    case "agenda":
      return <AgendaNodeView node={node} instanceId={instanceId} />;
    case "timeline":
      return <TimelineNodeView node={node} />;
    case "kanban":
      return <KanbanNodeView node={node} instanceId={instanceId} />;
    case "avatar":
      return <AvatarNodeView node={node} />;
    case "tag":
      return <TagNodeView node={node} instanceId={instanceId} />;
    case "keyvalue":
      return <KeyValueNodeView node={node} />;
    case "descriptionlist":
      return <DescriptionListNodeView node={node} />;
    case "accordion":
      return <AccordionNodeView node={node} />;
    case "emptystate":
      return <EmptyStateNodeView node={node} instanceId={instanceId} />;
    case "skeleton":
      return <SkeletonNodeView node={node} />;
    case "virtuallist":
      return <VirtualListNodeView node={node} instanceId={instanceId} />;

    // 6. Feedback & Overlay
    case "spinner":
      return <SpinnerNodeView node={node} />;
    case "loadingoverlay":
      return (
        <LoadingOverlayNodeView
          node={node}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "snackbar":
      return <SnackbarNodeView node={node} instanceId={instanceId} />;
    case "popover":
      return (
        <PopoverNodeView
          node={node}
          instanceId={instanceId}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "bottomsheet":
      return (
        <BottomSheetNodeView
          node={node}
          instanceId={instanceId}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "sidesheet":
      return (
        <SideSheetNodeView
          node={node}
          instanceId={instanceId}
          renderChild={(child, key) => (
            <NodeView key={key} node={child} instanceId={instanceId} allowedOrigins={allowedOrigins} />
          )}
        />
      );
    case "banner":
      return <BannerNodeView node={node} instanceId={instanceId} />;
    case "confirmdialog":
      return <ConfirmDialogNodeView node={node} instanceId={instanceId} />;
    case "progressring":
      return <ProgressRingNodeView node={node} />;

    // 7. Chart & Graphics
    case "chart":
      return <ChartNodeView node={node} />;
    case "canvas":
      return <CanvasNodeView node={node} />;
  }
  return null;
}

/**
 * One schema node. A `modifier` wraps the rendered node in a flex column, which
 * lets `fill` stretch the node to its share of the parent and keeps
 * padding/width/align from leaking into the node's own layout.
 */
const NodeView = memo(function NodeView({
  node,
  instanceId,
  allowedOrigins,
}: {
  node: UINode;
  instanceId: string;
  allowedOrigins?: readonly string[];
}) {
  const { openContextMenu } = useContextMenu();

  const openDeclarativeMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>, items: UIContextMenuItem[], targetValue: string) => {
      event.preventDefault();
      event.stopPropagation();
      openContextMenu({
        x: event.clientX,
        y: event.clientY,
        ariaLabel: "Tùy chọn thành phần",
        items: items.map((item) => ({
          id: item.id,
          label: item.label,
          danger: item.danger,
          onSelect: () => dispatchToolEvent(instanceId, "contextmenu", item.id, targetValue),
        })),
      });
    },
    [instanceId, openContextMenu],
  );

  const content = renderNode(node, instanceId, allowedOrigins, openDeclarativeMenu);
  const handlesOwnContextMenu =
    node.type === "list" || node.type === "table" || node.type === "datagrid" || node.type === "tree" || node.type === "filepicker";

  const nodeContextMenu = "contextMenu" in node ? node.contextMenu : undefined;
  const nodeRightClick = "rightClick" in node ? node.rightClick : undefined;

  const handleContextMenu =
    !handlesOwnContextMenu && nodeContextMenu && nodeContextMenu.length > 0
      ? (event: ReactMouseEvent<HTMLDivElement>) =>
          openDeclarativeMenu(event, nodeContextMenu, node.id ?? "")
      : !handlesOwnContextMenu && nodeRightClick && node.id
        ? (event: ReactMouseEvent<HTMLDivElement>) => {
            event.preventDefault();
            event.stopPropagation();
            dispatchToolEvent(instanceId, "contextmenu", node.id!, "");
          }
        : undefined;

  const direct = ["image", "text", "button", "card", "row", "column", "grid"].includes(node.type);
  if ((!node.modifier || direct) && !handleContextMenu) return content;
  return (
    <div
      className="flex min-w-0 flex-col"
      data-widget={node.type}
      style={!direct && node.modifier ? modifierStyle(node.modifier) : undefined}
      onContextMenu={handleContextMenu}
    >
      {content}
    </div>
  );
});

const AssetsContext = createContext<Readonly<Record<string, AssetEntry>> | undefined>(undefined);
const SAFE_FONT_DATA_MIME_RE = /^font\/(woff2|woff|ttf|otf)$/i;

const BundledImageNode = memo(function BundledImageNode({
  node,
  allowedOrigins,
}: {
  node: Extract<UINode, { type: "image" }>;
  allowedOrigins?: readonly string[];
}) {
  const assets = useContext(AssetsContext);
  return <ImageNode node={node} allowedOrigins={allowedOrigins} assets={assets} />;
});

function useBundledFonts(assets?: Readonly<Record<string, AssetEntry>>): void {
  useEffect(() => {
    if (!assets) return;
    if (typeof FontFace === "undefined" || typeof document === "undefined" || !document.fonts) {
      return;
    }
    const fontAssets = extractFontAssets(assets);
    if (fontAssets.length === 0) return;

    const loadedFaces: FontFace[] = [];
    let cancelled = false;

    for (const font of fontAssets) {
      if (!SAFE_FONT_DATA_MIME_RE.test(font.mime)) continue;
      try {
        const source = `url("data:${font.mime};base64,${font.data}")`;
        const face = new FontFace(font.family, source);
        document.fonts.add(face);
        loadedFaces.push(face);
        void face.load().catch(() => {
          if (!cancelled) {
            try {
              document.fonts.delete(face);
            } catch {
              /* ignore cleanup errors */
            }
          }
        });
      } catch {
        /* ignore invalid font payloads */
      }
    }

    return () => {
      cancelled = true;
      for (const face of loadedFaces) {
        try {
          document.fonts.delete(face);
        } catch {
          /* ignore cleanup errors */
        }
      }
    };
  }, [assets]);
}

export const SchemaRenderer = memo(function SchemaRenderer({
  instanceId,
  schema,
  allowedOrigins,
  assets,
}: {
  instanceId: string;
  schema: UISchema;
  allowedOrigins?: readonly string[];
  assets?: Readonly<Record<string, AssetEntry>>;
}) {
  useBundledFonts(assets);
  return (
    <AssetsContext.Provider value={assets}>
      <div className="os-schema os-scroll flex h-full min-h-0 flex-col overflow-auto">
        <NodeView node={schema.root} instanceId={instanceId} allowedOrigins={allowedOrigins} />
      </div>
    </AssetsContext.Provider>
  );
});
