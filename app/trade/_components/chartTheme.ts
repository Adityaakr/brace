import { cssToken } from "../../_lib/theme";

/**
 * The price chart's colours, read from the theme's CSS tokens (lightweight-charts
 * draws on a canvas, so it cannot use var() itself). The fallbacks are the dark
 * theme's values, used only before the page has styles.
 */
export type ChartPalette = {
  text: string;
  grid: string;
  axis: string;
  cross: string;
  label: string;
  up: string;
  down: string;
  liq: string;
  stop: string;
  accent: string;
  entry: string;
};

export const DARK_CHART: ChartPalette = {
  text: "#8b8b90",
  grid: "rgba(255, 255, 255, 0.035)",
  axis: "rgba(255, 255, 255, 0.07)",
  cross: "rgba(255, 255, 255, 0.25)",
  label: "#26262a",
  up: "#58cf6e",
  down: "#ff6b6b",
  liq: "#ff8b73",
  stop: "#eb9f2d",
  accent: "#c39dff",
  entry: "rgba(255, 255, 255, 0.7)",
};

let probe: CanvasRenderingContext2D | null | undefined;

/** Normalises any CSS colour (space-separated rgb(), color-mix() results, names) to #rrggbb or rgba(), which the chart parses. */
export function canvasColor(value: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  if (probe === undefined) probe = document.createElement("canvas").getContext("2d");
  if (!probe) return fallback;
  probe.fillStyle = fallback;
  probe.fillStyle = value;
  return String(probe.fillStyle);
}

/** `color` at opacity `a` (0–1), as rgba(). */
export function withAlpha(color: string, a: number): string {
  const c = canvasColor(color, color);
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (hex) return `rgba(${parseInt(hex[1]!, 16)}, ${parseInt(hex[2]!, 16)}, ${parseInt(hex[3]!, 16)}, ${a})`;
  const rgba = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(c);
  return rgba ? `rgba(${rgba[1]}, ${rgba[2]}, ${rgba[3]}, ${a})` : c;
}

export function readChartPalette(): ChartPalette {
  const t = (name: string, fallback: string) => canvasColor(cssToken(name, fallback), fallback);
  return {
    text: t("--chart-text", DARK_CHART.text),
    grid: t("--chart-grid", DARK_CHART.grid),
    axis: t("--chart-axis", DARK_CHART.axis),
    cross: t("--chart-cross", DARK_CHART.cross),
    label: t("--chart-label", DARK_CHART.label),
    up: t("--up", DARK_CHART.up),
    down: t("--down", DARK_CHART.down),
    liq: t("--danger", DARK_CHART.liq),
    stop: t("--watch", DARK_CHART.stop),
    accent: t("--accent-hi", DARK_CHART.accent),
    entry: withAlpha(t("--text", "#ffffff"), 0.7),
  };
}
