"use client";

import { memo, useEffect, useId, useRef, useState } from "react";
import { Bold, Italic, Search, Star, Upload, X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { UINode } from "@/runtime/contracts/ui";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { modifierStyle } from "../modifier-style";
import { RenderIcon } from "./icons";
import type { RenderChildFn } from "./types";

export const FormNodeView = memo(function FormNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "form" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <form
      onSubmit={(e) => e.preventDefault()}
      className="flex min-w-0 flex-col"
      style={{
        gap: node.gap ?? 12,
        ...(node.modifier ? modifierStyle(node.modifier) : undefined),
      }}
    >
      {node.children.map((child, i) => renderChild(child, child.id ?? `form-${i}`))}
    </form>
  );
});

export const FormFieldNodeView = memo(function FormFieldNodeView({
  node,
  renderChild,
}: {
  node: Extract<UINode, { type: "formfield" }>;
  renderChild: RenderChildFn;
}) {
  return (
    <div className="os-field-wrap" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      <div className="os-field-label">
        {node.label}
        {node.required ? <span className="ml-0.5 text-[var(--os-theme-danger)]">*</span> : null}
      </div>
      {renderChild(node.child, "formfield-child")}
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

export const SearchBarNodeView = memo(function SearchBarNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "searchbar" }>;
  instanceId: string;
}) {
  const [value, setValue] = useState(node.value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const delay = node.debounceMs ?? 150;

  useEffect(() => setValue(node.value), [node.value]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const emit = (next: string) => {
    setValue(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      dispatchToolEvent(instanceId, "change", node.id, next);
    }, delay);
  };

  return (
    <div
      className="relative flex min-w-0 items-center"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <input
        type="search"
        value={value}
        placeholder={node.placeholder ?? "Tìm kiếm..."}
        aria-label={node.placeholder ?? "Tìm kiếm"}
        onChange={(e) => emit(e.target.value)}
        className={cn("os-field w-full", node.shortcut ? "pr-24" : "pr-14")}
        spellCheck={false}
      />
      <div className="absolute right-1.5 flex items-center gap-1">
        {node.clearable !== false && value ? (
          <button
            type="button"
            aria-label="Xóa tìm kiếm"
            onClick={() => {
              if (timer.current) clearTimeout(timer.current);
              setValue("");
              dispatchToolEvent(instanceId, "change", node.id, "");
            }}
            className="grid size-6 place-items-center rounded text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)]"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        ) : null}
        {node.shortcut ? (
          <button
            type="button"
            aria-label={`Phím tắt ${node.shortcut}`}
            onClick={() => dispatchToolEvent(instanceId, "click", `${node.id}:shortcut`, "")}
            className="os-search-shortcut rounded border border-[var(--os-theme-border)] bg-[var(--os-theme-secondary)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--os-theme-text-muted)] transition-colors hover:text-[var(--os-theme-text)]"
          >
            {node.shortcut}
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Tìm"
          onClick={() => dispatchToolEvent(instanceId, "change", node.id, value)}
          className="grid size-6 place-items-center rounded text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)]"
        >
          <Search className="size-3.5" aria-hidden />
        </button>
      </div>
    </div>
  );
});

export const AutocompleteNodeView = memo(function AutocompleteNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "autocomplete" | "combobox" }>;
  instanceId: string;
}) {
  const domId = useId();
  const listId = useId();
  const [value, setValue] = useState(node.value);
  useEffect(() => setValue(node.value), [node.value]);
  return (
    <div className="os-field-wrap" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {node.label ? <label htmlFor={domId} className="os-field-label">{node.label}</label> : null}
      <input
        id={domId}
        list={listId}
        value={value}
        placeholder={node.placeholder}
        className="os-field"
        onChange={(e) => {
          setValue(e.target.value);
          dispatchToolEvent(instanceId, "change", node.id, e.target.value);
        }}
        spellCheck={false}
      />
      <datalist id={listId}>
        {node.options.map((opt, idx) => (
          <option key={`${opt}-${idx}`} value={opt} />
        ))}
      </datalist>
      {node.error ? (
        <span role="alert" className="text-[11px] text-[var(--os-theme-danger)]">{node.error}</span>
      ) : node.helperText ? (
        <span className="text-[11px] text-[var(--os-theme-text-muted)]">{node.helperText}</span>
      ) : null}
    </div>
  );
});

export const MultiSelectNodeView = memo(function MultiSelectNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "multiselect" }>;
  instanceId: string;
}) {
  const selected = new Set(node.values);
  const toggle = (opt: string) => {
    const next = new Set(selected);
    if (next.has(opt)) next.delete(opt);
    else next.add(opt);
    dispatchToolEvent(instanceId, "change", node.id, JSON.stringify([...next]));
  };
  return (
    <div className="os-field-wrap" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {node.label ? <span className="os-field-label">{node.label}</span> : null}
      <div className="flex flex-wrap gap-1.5 rounded-lg border border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-2">
        {node.options.map((opt) => {
          const active = selected.has(opt);
          return (
            <button
              key={opt}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(opt)}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-[12px] font-medium transition-colors",
                active
                  ? "border-[var(--os-theme-accent)] bg-[var(--os-theme-accent-soft)] text-[var(--os-theme-accent)]"
                  : "border-[var(--os-theme-border)] bg-transparent text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)]",
              )}
            >
              {opt}
            </button>
          );
        })}
      </div>
    </div>
  );
});

export const TagInputNodeView = memo(function TagInputNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "taginput" }>;
  instanceId: string;
}) {
  const [draft, setDraft] = useState("");
  const addTag = () => {
    const clean = draft.trim();
    if (!clean) return;
    if (node.maxTags && node.tags.length >= node.maxTags) return;
    if (!node.tags.includes(clean)) {
      dispatchToolEvent(instanceId, "change", node.id, JSON.stringify([...node.tags, clean]));
    }
    setDraft("");
  };
  const removeTag = (tag: string) => {
    dispatchToolEvent(
      instanceId,
      "change",
      node.id,
      JSON.stringify(node.tags.filter((t) => t !== tag)),
    );
  };
  return (
    <div className="os-field-wrap" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {node.label ? <span className="os-field-label">{node.label}</span> : null}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] p-1.5">
        {node.tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--os-theme-secondary)] px-2 py-0.5 text-[12px] text-[var(--os-theme-text)]"
          >
            {tag}
            <button
              type="button"
              aria-label={`Xóa thẻ ${tag}`}
              onClick={() => removeTag(tag)}
              className="grid size-3.5 place-items-center rounded-full hover:bg-black/10"
            >
              <X className="size-2.5" aria-hidden />
            </button>
          </span>
        ))}
        <input
          value={draft}
          placeholder={node.placeholder ?? "Nhập rồi nhấn Enter..."}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              addTag();
            }
          }}
          className="min-w-[120px] flex-1 bg-transparent px-1 py-0.5 text-[12.5px] outline-none"
        />
      </div>
    </div>
  );
});

export const ColorPickerNodeView = memo(function ColorPickerNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "colorpicker" }>;
  instanceId: string;
}) {
  const domId = useId();
  const presets = node.presets ?? ["#0a6cf0", "#4f46e5", "#16a34a", "#d97706", "#dc2626", "#0f172a"];
  return (
    <div className="os-field-wrap" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {node.label ? <label htmlFor={domId} className="os-field-label">{node.label}</label> : null}
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={domId}
          type="color"
          value={/^#[\da-f]{6}$/i.test(node.value) ? node.value : "#4f46e5"}
          onChange={(e) => dispatchToolEvent(instanceId, "change", node.id, e.target.value)}
          className="h-8 w-10 cursor-pointer rounded border border-[var(--os-theme-border)] bg-transparent p-0.5"
        />
        <span className="font-mono text-[12px] text-[var(--os-theme-text-muted)]">{node.value}</span>
        <div className="flex items-center gap-1">
          {presets.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Chọn màu ${c}`}
              onClick={() => dispatchToolEvent(instanceId, "change", node.id, c)}
              className={cn(
                "size-5 rounded-full border",
                node.value.toLowerCase() === c.toLowerCase()
                  ? "border-[var(--os-theme-text)] ring-2 ring-[var(--os-theme-accent)]/40"
                  : "border-[var(--os-theme-border)]",
              )}
              style={{ background: c }}
            />
          ))}
        </div>
      </div>
    </div>
  );
});

export const DateRangePickerNodeView = memo(function DateRangePickerNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "daterangepicker" }>;
  instanceId: string;
}) {
  const emit = (start: string, end: string) => {
    dispatchToolEvent(instanceId, "change", node.id, JSON.stringify({ start, end }));
  };
  return (
    <div className="os-field-wrap" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {node.label ? <span className="os-field-label">{node.label}</span> : null}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="date"
          aria-label="Từ ngày"
          value={node.start}
          onChange={(e) => emit(e.target.value, node.end)}
          className="os-field flex-1"
        />
        <span className="text-[12px] text-[var(--os-theme-text-muted)]">đến</span>
        <input
          type="date"
          aria-label="Đến ngày"
          value={node.end}
          onChange={(e) => emit(node.start, e.target.value)}
          className="os-field flex-1"
        />
      </div>
    </div>
  );
});

export const RatingNodeView = memo(function RatingNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "rating" }>;
  instanceId: string;
}) {
  const max = Math.max(1, Math.min(10, node.max ?? 5));
  return (
    <div className="os-field-wrap" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {node.label ? <span className="os-field-label">{node.label}</span> : null}
      <div className="flex items-center gap-1" role="radiogroup" aria-label={node.label || "Đánh giá"}>
        {Array.from({ length: max }, (_, i) => i + 1).map((score) => {
          const filled = score <= node.value;
          return (
            <button
              key={score}
              type="button"
              disabled={node.readOnly}
              aria-label={`${score} sao`}
              onClick={() => dispatchToolEvent(instanceId, "change", node.id, String(score))}
              className="rounded p-0.5 text-[var(--os-theme-warning)] hover:bg-[var(--os-theme-secondary)] disabled:cursor-default"
            >
              <Star
                className="size-4"
                fill={filled ? "currentColor" : "none"}
                aria-hidden
              />
            </button>
          );
        })}
        <span className="ml-1 text-[11.5px] text-[var(--os-theme-text-muted)]">
          {node.value}/{max}
        </span>
      </div>
    </div>
  );
});

export const FileDropZoneNodeView = memo(function FileDropZoneNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "filedropzone" }>;
  instanceId: string;
}) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const handleNames = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const names = Array.from(files).map((f) => f.name);
    dispatchToolEvent(instanceId, "change", node.id, JSON.stringify(names));
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        handleNames(e.dataTransfer.files);
      }}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-5 text-center transition-colors",
        dragging
          ? "border-[var(--os-theme-accent)] bg-[var(--os-theme-accent-soft)]"
          : "border-[var(--os-theme-border)] bg-[var(--os-theme-surface)]",
      )}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <div className="text-[13px] font-medium text-[var(--os-theme-text)]">
        {node.label || "Kéo thả tệp vào đây"}
      </div>
      {node.hint ? (
        <div className="text-[11.5px] text-[var(--os-theme-text-muted)]">{node.hint}</div>
      ) : null}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="os-button os-button-outline os-button-sm inline-flex items-center gap-1.5"
      >
        <Upload className="size-3.5" aria-hidden />
        <span>Chọn tệp</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={node.accept}
        multiple={node.multiple}
        className="hidden"
        onChange={(e) => handleNames(e.target.files)}
      />
    </div>
  );
});

export const RichTextEditorNodeView = memo(function RichTextEditorNodeView({
  node,
  instanceId,
  renderChild,
}: {
  node: Extract<UINode, { type: "richtexteditor" }>;
  instanceId: string;
  renderChild?: RenderChildFn;
}) {
  const [value, setValue] = useState(node.value);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => setValue(node.value), [node.value]);

  const wrap = (prefix: string, suffix = prefix) => {
    const el = taRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end);
    const next = `${value.slice(0, start)}${prefix}${selected}${suffix}${value.slice(end)}`;
    setValue(next);
    dispatchToolEvent(instanceId, "change", node.id, next);
  };

  const insertAtCursor = (snippet: string) => {
    const el = taRef.current;
    const start = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const next = `${value.slice(0, start)}${snippet}${value.slice(end)}`;
    setValue(next);
    dispatchToolEvent(instanceId, "change", node.id, next);
    if (el) {
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + snippet.length;
        el.setSelectionRange(pos, pos);
      });
    }
  };

  return (
    <div className="os-field-wrap" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {node.label ? <span className="os-field-label">{node.label}</span> : null}
      <div className="overflow-hidden rounded-lg border border-[var(--os-theme-border)] bg-[var(--os-theme-surface)]">
        <div className="os-rte-toolbar flex flex-nowrap items-center gap-1 overflow-x-auto border-b border-[var(--os-theme-border-soft)] bg-[var(--os-theme-secondary)] px-2 py-1">
          <button
            type="button"
            aria-label="In đậm"
            onClick={() => wrap("**")}
            className="grid size-6 shrink-0 place-items-center rounded hover:bg-[var(--os-theme-surface)]"
          >
            <Bold className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="In nghiêng"
            onClick={() => wrap("*")}
            className="grid size-6 shrink-0 place-items-center rounded hover:bg-[var(--os-theme-surface)]"
          >
            <Italic className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => wrap("## ", "")}
            className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold hover:bg-[var(--os-theme-surface)]"
          >
            H2
          </button>
          <button
            type="button"
            onClick={() => wrap("- ", "")}
            className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--os-theme-surface)]"
          >
            Danh sách
          </button>
          {node.extraActions && node.extraActions.length > 0 ? (
            <>
              <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--os-theme-border)]" aria-hidden />
              {node.extraActions.map((act, idx) => (
                <button
                  key={`${act.label}-${idx}`}
                  type="button"
                  title={act.tooltip || act.label}
                  onClick={() => insertAtCursor(act.snippet)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] text-[var(--os-theme-text)] hover:bg-[var(--os-theme-surface)]"
                >
                  {act.icon ? <RenderIcon name={act.icon} size={12} className="shrink-0" /> : null}
                  <span>{act.label}</span>
                </button>
              ))}
            </>
          ) : null}
          {node.trailingActions && node.trailingActions.length > 0 && renderChild ? (
            <div className="ml-auto flex shrink-0 items-center gap-1 pl-2">
              {node.trailingActions.map((child, idx) => renderChild(child, child.id ?? `rte-act-${idx}`))}
            </div>
          ) : null}
        </div>
        <textarea
          ref={taRef}
          value={value}
          placeholder={node.placeholder ?? "Soạn thảo nội dung..."}
          onChange={(e) => {
            setValue(e.target.value);
            dispatchToolEvent(instanceId, "change", node.id, e.target.value);
          }}
          className="os-scroll w-full resize-y bg-transparent p-3 text-[13px] leading-relaxed outline-none"
          style={{ minHeight: Math.min(900, Math.max(120, node.height ?? 200)) }}
        />
      </div>
    </div>
  );
});
