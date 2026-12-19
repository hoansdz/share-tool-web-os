import { joinParts } from "../../sdk/source-slice";
import { dsEnum, dsFun, uiNative } from "./ui-slice";

export const UI_CHART_SOURCE = joinParts(
  dsEnum("ChartType"),
  dsFun("__chartTypeStr"),
  uiNative("__ui_chart"),
  dsFun("Chart"),
  dsFun("LineChart"),
  dsFun("BarChart"),
  dsFun("PieChart"),
  dsFun("DonutChart"),
  dsFun("AreaChart"),
  dsFun("Sparkline"),
  dsFun("Gauge"),
);
