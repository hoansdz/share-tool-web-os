import { defineAutolangModule } from "../define";

export const UI_CHART = defineAutolangModule({
  id: "ui/chart",
  category: "ui",
  autoImport: false,
  description: "ChartType, Chart, Sparkline, Gauge",
  deps: ["app/core", "os/core"],
  source: `enum ChartType {
    LINE,
    BAR,
    PIE,
    DONUT,
    AREA,
    SPARKLINE,
    GAUGE
}

fun __chartTypeStr(ct: ChartType): String {
    return when (ct) {
        ChartType.LINE -> "line"
        ChartType.PIE -> "pie"
        ChartType.DONUT -> "donut"
        ChartType.AREA -> "area"
        ChartType.SPARKLINE -> "sparkline"
        ChartType.GAUGE -> "gauge"
        else -> "bar"
    }
}

@native("__ui_chart")
fun __ui_chart(chartType: String, title: String, seriesJson: String, labels: String[], height: Int, value: Double, max: Double, unit: String, showLegend: Int, modifier: String): String

fun Chart(
    chartType: ChartType,
    seriesJson: String,
    labels: String[] = [],
    title: String = "",
    height: Int = 200,
    value: Double = 0.0,
    max: Double = 0.0,
    unit: String = "",
    showLegend: Bool = true,
    modifier: String = ""
): Widget {
    val legFlag = if (showLegend) 1 else 0
    return __ui_chart(__chartTypeStr(chartType), title, seriesJson, labels, height, value, max, unit, legFlag, modifier)
}

fun Sparkline(seriesJson: String, height: Int = 48, modifier: String = ""): Widget {
    return Chart(ChartType.SPARKLINE, seriesJson, [], "", height, 0.0, 0.0, "", false, modifier)
}

fun Gauge(value: Double, max: Double = 100.0, unit: String = "%", title: String = "", height: Int = 150, modifier: String = ""): Widget {
    return Chart(ChartType.GAUGE, "[]", [], title, height, value, max, unit, false, modifier)
}`,
});
