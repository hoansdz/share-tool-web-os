"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import type { UISchema } from "@/runtime/contracts/ui";

interface WidgetTreeNode {
  path: string;
  depth: number;
  type: string;
  label: string;
  id?: string;
  props: Array<[string, string]>;
  childCount: number;
  raw: Record<string, unknown>;
}

const CHILD_KEYS = new Set([
  "children", "child", "content", "first", "second", "body", "topBar", "bottomBar", "node", "desktop", "tablet",
  "mobile", "actions", "footer", "sidebarFooter", "trailingActions",
]);

function summarizeNode(raw: Record<string, unknown>): string {
  for (const key of ["label", "title", "value", "caption", "name", "placeholder"]) {
    const val = raw[key];
    if (typeof val === "string" && val.trim()) {
      const clipped = val.length > 36 ? `${val.slice(0, 36)}...` : val;
      return clipped;
    }
  }
  return "";
}

function formatPropValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.length} mục]`;
  return JSON.stringify(value);
}

function isNodeRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && typeof (value as Record<string, unknown>).type === "string");
}

function flattenWidgetTree(root: unknown): WidgetTreeNode[] {
  const nodes: WidgetTreeNode[] = [];

  const visit = (value: unknown, path: string, depth: number) => {
    if (!isNodeRecord(value)) return;
    const type = String(value.type);
    const props: Array<[string, string]> = [];
    const childEntries: Array<{ key: string; node: Record<string, unknown> }> = [];

    for (const [k, v] of Object.entries(value)) {
      if (k === "type") continue;
      if (CHILD_KEYS.has(k)) {
        if (Array.isArray(v)) {
          v.forEach((child, idx) => {
            if (isNodeRecord(child)) {
              childEntries.push({ key: `${k}[${idx}]`, node: child });
            }
          });
          continue;
        }
        if (isNodeRecord(v)) {
          childEntries.push({ key: k, node: v });
          continue;
        }
      }
      if (v !== undefined) {
        props.push([k, formatPropValue(v)]);
      }
    }

    nodes.push({
      path,
      depth,
      type,
      label: summarizeNode(value),
      id: typeof value.id === "string" && value.id ? value.id : undefined,
      props,
      childCount: childEntries.length,
      raw: value,
    });

    childEntries.forEach((entry) => {
      visit(entry.node, `${path}.${entry.key}`, depth + 1);
    });
  };

  visit(root, "root", 0);
  return nodes;
}

interface StudioWidgetInspectorProps {
  schema: UISchema | null;
  appName?: string | null;
}

export function StudioWidgetInspector({ schema, appName }: StudioWidgetInspectorProps) {
  const nodes = useMemo(() => (schema ? flattenWidgetTree(schema) : []), [schema]);
  const [selectedPath, setSelectedPath] = useState<string>("root");

  const selected = nodes.find((n) => n.path === selectedPath) ?? nodes[0] ?? null;

  if (!schema || nodes.length === 0) {
    return (
      <p className="px-2 py-3 text-[11px] text-[var(--os-muted)]">
        Chưa có cấu trúc giao diện để kiểm tra. Hãy bấm Chạy để khởi động ứng dụng rồi mở lại mục Inspector.
      </p>
    );
  }

  return (
    <div className="grid h-full min-h-0 gap-2 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="os-scroll min-h-0 overflow-auto rounded border border-[var(--os-line-soft)] bg-[var(--os-field-bg)] p-1">
        <div className="flex items-center justify-between border-b border-[var(--os-line-soft)] px-2 py-1 text-[10px] text-[var(--os-muted)]">
          <span>Cây thành phần{appName ? ` — ${appName}` : ""}</span>
          <span className="font-mono">{nodes.length} nút</span>
        </div>
        <div className="py-1">
          {nodes.map((node) => (
            <button
              key={node.path}
              type="button"
              onClick={() => setSelectedPath(node.path)}
              style={{ paddingLeft: `${8 + Math.min(node.depth, 8) * 12}px` }}
              className={cn(
                "flex w-full items-center gap-1.5 rounded px-2 py-1 text-left font-mono text-[11px]",
                selected?.path === node.path
                  ? "bg-[var(--os-accent)]/14 text-[var(--os-accent)]"
                  : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
              )}
            >
              <span className="font-semibold">{node.type}</span>
              {node.id ? <span className="text-[10px] text-[var(--os-muted)]">#{node.id}</span> : null}
              {node.label ? (
                <span className="min-w-0 flex-1 truncate font-sans text-[10px] text-[var(--os-muted)]">
                  {node.label}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </div>

      <div className="os-scroll min-h-0 overflow-auto rounded border border-[var(--os-line-soft)] bg-[var(--os-field-bg)] p-2 text-[11px]">
        {selected ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between border-b border-[var(--os-line-soft)] pb-1">
              <span className="font-mono font-semibold text-[var(--os-fg)]">{selected.type}</span>
              <span className="font-mono text-[10px] text-[var(--os-muted)]">{selected.childCount} con</span>
            </div>
            {selected.props.length === 0 ? (
              <p className="text-[10px] text-[var(--os-muted)]">Không có thuộc tính riêng.</p>
            ) : (
              <div className="space-y-1">
                {selected.props.map(([key, val]) => (
                  <div key={key} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2 font-mono text-[10px]">
                    <span className="truncate text-[var(--os-muted)]">{key}</span>
                    <span className="break-all text-[var(--os-fg)]">{val}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
