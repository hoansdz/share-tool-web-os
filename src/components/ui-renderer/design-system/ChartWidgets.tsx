"use client";

import { memo } from "react";
import { cn } from "@/lib/cn";
import { resolvePaint, type UINode } from "@/runtime/contracts/ui";
import { modifierStyle } from "../modifier-style";
import { chartLabelX, chartRange, formatChartValue } from "./chart-geometry";

const DEFAULT_COLORS = [
  "#4f46e5",
  "#0ea5e9",
  "#16a34a",
  "#d97706",
  "#dc2626",
  "#8b5cf6",
];

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polar(cx, cy, r, endAngle);
  const end = polar(cx, cy, r, startAngle);
  const large = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${large} 0 ${end.x} ${end.y}`;
}

export const ChartNodeView = memo(function ChartNodeView({
  node,
}: {
  node: Extract<UINode, { type: "chart" }>;
}) {
  const height = node.height ?? (node.chartType === "sparkline" ? 48 : 200);
  const w = 420;
  const pad = node.chartType === "sparkline" ? 4 : 28;
  const series = node.series;
  const allVals = series.flatMap((s) => s.data);
  const { min: minVal, max: maxVal, span } = chartRange(allVals, node.max);
  const labels = node.labels ?? [];

  if (node.chartType === "gauge") {
    const gaugeMax = node.max !== undefined && node.max > 0 ? node.max : 100;
    const val = Math.max(0, Math.min(gaugeMax, node.value ?? (allVals[0] ?? 0)));
    const pct = val / gaugeMax;
    const angle = -135 + pct * 270;
    return (
      <div
        className="flex flex-col items-center rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] p-3"
        style={node.modifier ? modifierStyle(node.modifier) : undefined}
      >
        {node.title ? <div className="mb-1 text-[13px] font-semibold text-[var(--os-theme-text)]">{node.title}</div> : null}
        <svg viewBox="0 0 200 166" className="w-full max-w-[220px]" style={{ height: Math.min(height, 150) }}>
          <path d={arcPath(100, 105, 72, -135, 135)} fill="none" stroke="var(--os-theme-border-soft)" strokeWidth="14" strokeLinecap="round" />
          {pct > 0 ? (
            <path d={arcPath(100, 105, 72, -135, angle)} fill="none" stroke="var(--os-theme-primary)" strokeWidth="14" strokeLinecap="round" />
          ) : null}
          <text x="100" y="98" textAnchor="middle" className="fill-[var(--os-theme-text)] text-[22px] font-bold">
            {formatChartValue(val)}{node.unit ?? ""}
          </text>
          <text x="100" y="116" textAnchor="middle" className="fill-[var(--os-theme-text-muted)] text-[10px]">
            / {formatChartValue(gaugeMax)}{node.unit ?? ""}
          </text>
        </svg>
      </div>
    );
  }

  if (node.chartType === "pie" || node.chartType === "donut") {
    const values = series[0]?.data ?? [];
    const total = values.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    let acc = 0;
    const r = 64;
    const cx = 100;
    const cy = 90;
    return (
      <div
        className="flex flex-col gap-2 rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] p-3"
        style={node.modifier ? modifierStyle(node.modifier) : undefined}
      >
        {node.title ? <div className="text-[13px] font-semibold text-[var(--os-theme-text)]">{node.title}</div> : null}
        <div className="flex flex-wrap items-center justify-center gap-4">
          <svg viewBox="0 0 200 180" style={{ height: Math.min(height, 190) }}>
            {values.map((raw, i) => {
              const v = Math.max(0, raw);
              const start = (acc / total) * 360;
              acc += v;
              const end = (acc / total) * 360;
              const color = DEFAULT_COLORS[i % DEFAULT_COLORS.length];
              if (node.chartType === "donut") {
                return (
                  <path
                    key={i}
                    d={arcPath(cx, cy, r - 12, start, Math.min(start + 359.9, end))}
                    fill="none"
                    stroke={color}
                    strokeWidth="22"
                  />
                );
              }
              const s = polar(cx, cy, r, start);
              const e = polar(cx, cy, r, Math.min(start + 359.9, end));
              const large = end - start <= 180 ? 0 : 1;
              return (
                <path
                  key={i}
                  d={`M ${cx} ${cy} L ${s.x} ${s.y} A ${r} ${r} 0 ${large} 1 ${e.x} ${e.y} Z`}
                  fill={color}
                />
              );
            })}
          </svg>
          {node.showLegend !== false ? (
            <div className="flex flex-col gap-1 text-[12px]">
              {values.map((v, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span
                    className="inline-block size-2.5 rounded-sm"
                    style={{ background: DEFAULT_COLORS[i % DEFAULT_COLORS.length] }}
                  />
                  <span className="text-[var(--os-theme-text)]">{labels[i] ?? `Mục ${i + 1}`}</span>
                  <span className="ml-auto font-mono text-[11px] text-[var(--os-theme-text-muted)]">
                    {formatChartValue(v)}{node.unit ?? ""}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const maxLen = Math.max(1, ...series.map((s) => s.data.length), labels.length);
  const innerW = w - pad * 2;
  const innerH = Math.max(1, height - pad * 2);
  const zeroY = pad + innerH - ((0 - minVal) / span) * innerH;

  return (
    <div
      className={cn(
        "flex flex-col gap-2",
        node.chartType !== "sparkline" &&
          "rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] p-3",
      )}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.title ? (
        <div className="text-[13px] font-semibold text-[var(--os-theme-text)]">{node.title}</div>
      ) : null}
      <svg viewBox={`0 0 ${w} ${height}`} className="w-full" style={{ height }}>
        {node.chartType === "bar" ? (
          series.map((s, si) => {
            const color = resolvePaint(s.color) ?? DEFAULT_COLORS[si % DEFAULT_COLORS.length];
            const groupW = innerW / maxLen;
            const barW = Math.max(4, (groupW * 0.72) / Math.max(1, series.length));
            return s.data.map((v, i) => {
              const bh = (Math.abs(v) / span) * innerH;
              const x = pad + i * groupW + groupW * 0.14 + si * barW;
              const y = v >= 0 ? zeroY - bh : zeroY;
              return <rect key={`${si}-${i}`} x={x} y={y} width={barW - 1} height={bh} rx={3} fill={color} />;
            });
          })
        ) : (
          series.map((s, si) => {
            const color = resolvePaint(s.color) ?? DEFAULT_COLORS[si % DEFAULT_COLORS.length];
            const pts = s.data.map((v, i) => {
              const x = chartLabelX(node.chartType, i, s.data.length, pad, innerW);
              const y = pad + innerH - ((v - minVal) / span) * innerH;
              return `${x},${y}`;
            });
            const poly = pts.join(" ");
            return (
              <g key={si}>
                {node.chartType === "area" && pts.length > 1 ? (
                  <polygon
                    points={`${pad},${zeroY} ${poly} ${pad + innerW},${zeroY}`}
                    fill={color}
                    fillOpacity="0.18"
                  />
                ) : null}
                <polyline fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" points={poly} />
                {pts.length === 1 ? (
                  <circle cx={pts[0].split(",")[0]} cy={pts[0].split(",")[1]} r="3" fill={color} />
                ) : null}
              </g>
            );
          })
        )}
        {node.chartType !== "sparkline" && labels.length > 0
          ? labels.map((lbl, i) => {
              const x = chartLabelX(node.chartType, i, node.chartType === "bar" ? maxLen : labels.length, pad, innerW);
              return (
                <text
                  key={i}
                  x={x}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-[var(--os-theme-text-muted)] text-[10px]"
                >
                  {lbl}
                </text>
              );
            })
          : null}
      </svg>
      {node.showLegend !== false && series.length > 1 && node.chartType !== "sparkline" ? (
        <div className="flex flex-wrap gap-3 text-[11.5px]">
          {series.map((s, i) => (
            <span key={i} className="inline-flex items-center gap-1.5 text-[var(--os-theme-text-muted)]">
              <span
                className="inline-block size-2.5 rounded-sm"
                style={{ background: resolvePaint(s.color) ?? DEFAULT_COLORS[i % DEFAULT_COLORS.length] }}
              />
              {s.name}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
});

export const CanvasNodeView = memo(function CanvasNodeView({
  node,
}: {
  node: Extract<UINode, { type: "canvas" }>;
}) {
  return (
    <svg
      viewBox={`0 0 ${node.width} ${node.height}`}
      className="max-w-full rounded-lg border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)]"
      style={{ width: node.width, height: node.height, ...(node.modifier ? modifierStyle(node.modifier) : undefined) }}
    >
      {node.commands.map((cmd, idx) => {
        if (cmd.kind === "rect") {
          return (
            <rect
              key={idx}
              x={cmd.x}
              y={cmd.y}
              width={cmd.w}
              height={cmd.h}
              rx={cmd.radius}
              fill={resolvePaint(cmd.fill) ?? "none"}
              stroke={resolvePaint(cmd.stroke)}
            />
          );
        }
        if (cmd.kind === "circle") {
          return (
            <circle
              key={idx}
              cx={cmd.cx}
              cy={cmd.cy}
              r={cmd.r}
              fill={resolvePaint(cmd.fill) ?? "none"}
              stroke={resolvePaint(cmd.stroke)}
            />
          );
        }
        if (cmd.kind === "line") {
          return (
            <line
              key={idx}
              x1={cmd.x1}
              y1={cmd.y1}
              x2={cmd.x2}
              y2={cmd.y2}
              stroke={resolvePaint(cmd.stroke) ?? "currentColor"}
              strokeWidth={cmd.strokeWidth ?? 1.5}
            />
          );
        }
        if (cmd.kind === "text") {
          return (
            <text
              key={idx}
              x={cmd.x}
              y={cmd.y}
              fill={resolvePaint(cmd.fill) ?? "var(--os-theme-text)"}
              fontSize={cmd.fontSize ?? 13}
            >
              {cmd.text}
            </text>
          );
        }
        return (
          <polyline
            key={idx}
            points={cmd.points.map(([x, y]) => `${x},${y}`).join(" ")}
            stroke={resolvePaint(cmd.stroke) ?? "currentColor"}
            fill={resolvePaint(cmd.fill) ?? "none"}
            strokeWidth={cmd.strokeWidth ?? 2}
          />
        );
      })}
    </svg>
  );
});
