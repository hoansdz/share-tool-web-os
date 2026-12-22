import type { UIChartType } from "@/runtime/contracts/ui";

export interface ChartRange {
  min: number;
  max: number;
  span: number;
}

/** Vertical range that always contains every value and zero. A declared `max` can only extend it. */
export function chartRange(values: readonly number[], declaredMax?: number): ChartRange {
  let min = 0;
  let max = declaredMax !== undefined && declaredMax > 0 ? declaredMax : 0;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (max === min) max = min + 1;
  return { min, max, span: max - min };
}

/** Horizontal centre of one label: under its group for bars, under its point for lines. */
export function chartLabelX(chartType: UIChartType, index: number, count: number, pad: number, innerWidth: number): number {
  if (chartType === "bar") return pad + ((index + 0.5) * innerWidth) / Math.max(1, count);
  return pad + (count <= 1 ? innerWidth / 2 : (index / (count - 1)) * innerWidth);
}

/** At most two decimals, so 99.33333333333333 stays readable. */
export function formatChartValue(value: number): string {
  return String(Math.round(value * 100) / 100);
}
