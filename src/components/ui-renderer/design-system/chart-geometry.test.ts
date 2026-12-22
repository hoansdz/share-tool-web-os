import { describe, expect, it } from "vitest";
import { chartLabelX, chartRange, formatChartValue } from "./chart-geometry";

describe("chart geometry", () => {
  it("scales to the data, also for values below 1", () => {
    expect(chartRange([0.2, 0.5]).max).toBe(0.5);
    expect(chartRange([240, 380]).max).toBe(380);
  });

  it("never lets data leave the plot because of a smaller declared max", () => {
    expect(chartRange([240, 380], 100).max).toBe(380);
    expect(chartRange([20], 100).max).toBe(100);
  });

  it("includes negative values and survives empty or all-zero data", () => {
    expect(chartRange([-5, 10])).toEqual({ min: -5, max: 10, span: 15 });
    expect(chartRange([-5, -1]).max).toBe(0);
    expect(chartRange([]).span).toBe(1);
    expect(chartRange([0, 0]).span).toBe(1);
  });

  it("puts bar labels under their group and line labels under their point", () => {
    expect([0, 1].map((i) => chartLabelX("bar", i, 2, 10, 100))).toEqual([35, 85]);
    expect([0, 1].map((i) => chartLabelX("line", i, 2, 10, 100))).toEqual([10, 110]);
    expect(chartLabelX("line", 0, 1, 10, 100)).toBe(60);
  });

  it("keeps printed values short", () => {
    expect(formatChartValue(99.33333333)).toBe("99.33");
    expect(formatChartValue(5)).toBe("5");
  });
});
