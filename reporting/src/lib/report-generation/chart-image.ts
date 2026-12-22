import type { EChartsOption } from "echarts";
import { getLogger } from "@/lib/logging/logger";
/**
 * Chart image rendering for generated artifacts: ECharts SSR → SVG → sharp → PNG.
 *
 * Lives apart from the report worker so anything that needs a chart picture (the
 * worker's Excel/PDF artifacts, the Intelligent UI export) does not have to load the
 * worker's email, notification and RBAC dependencies to get one.
 */

/** The ECharts series each cartesian chart type draws with; an area chart is a filled line. */
const CARTESIAN_SERIES = { bar: "bar", line: "line", area: "line", scatter: "scatter" } as const;

function cartesianSeriesType(
  chartType: string
): (typeof CARTESIAN_SERIES)[keyof typeof CARTESIAN_SERIES] {
  if (Object.hasOwn(CARTESIAN_SERIES, chartType)) {
    return CARTESIAN_SERIES[chartType as keyof typeof CARTESIAN_SERIES];
  }
  throw new Error(`No chart image for chart type "${chartType}"`);
}

export async function renderChartPng(
  rows: Record<string, unknown>[],
  columns: string[],
  chartType: string,
  metrics: string[],
  dimensions: string[]
): Promise<Buffer | null> {
  if (chartType === "none" || rows.length === 0) return null;

  try {
    const echarts = await import("echarts");

    const chart = echarts.init(null, null, {
      renderer: "svg",
      ssr: true,
      width: 900,
      height: 450,
    });

    const xCol = dimensions[0] ?? columns[0];
    const yCols = metrics.length > 0 ? metrics : columns.filter((c) => c !== xCol);

    // A cell that is empty or not a number is a gap in the series, never a zero.
    const valueOf = (cell: unknown): number | null => {
      if (cell === null || cell === undefined || cell === "") return null;
      const n = Number(cell);
      return Number.isFinite(n) ? n : null;
    };

    const option: EChartsOption = {
      backgroundColor: "#ffffff",
      tooltip: { trigger: "axis" },
      legend: { data: yCols, top: 10 },
      grid: { top: 50, bottom: 30, left: 60, right: 20 },
      xAxis: { type: "category", data: rows.map((r) => String(r[xCol] ?? "")) },
      yAxis: { type: "value" },
      series:
        chartType === "pie"
          ? []
          : yCols.map((col) => ({
              name: col,
              type: cartesianSeriesType(chartType),
              data: rows.map((r) => valueOf(r[col])),
              areaStyle: chartType === "area" ? {} : undefined,
            })),
    };

    if (chartType === "pie") {
      const yCol = yCols[0] ?? columns[1];
      option.xAxis = undefined;
      option.yAxis = undefined;
      option.grid = undefined;
      option.series = [
        {
          type: "pie",
          radius: "60%",
          data: rows.slice(0, 20).flatMap((r) => {
            const value = yCol ? valueOf(r[yCol]) : null;
            return value === null ? [] : [{ name: String(r[xCol] ?? ""), value }];
          }),
        },
      ];
    }

    chart.setOption(option);
    const svgStr = chart.renderToSVGString();
    chart.dispose();

    // Convert SVG → PNG using sharp (prebuilt binaries, works on Alpine)
    const sharp = (await import("sharp")).default;
    const pngBuffer = await sharp(Buffer.from(svgStr)).resize(1800, 900).png().toBuffer();

    return pngBuffer;
  } catch (err) {
    getLogger("report").event("report.worker.degraded", {
      what: "Chart rendering failed, reports will be generated without charts",
      err: err,
    });
    return null;
  }
}
