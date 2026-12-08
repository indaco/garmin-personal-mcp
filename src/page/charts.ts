import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  type ChartConfiguration,
  type ChartType,
  type DefaultDataPoint,
  DoughnutController,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PieController,
  PointElement,
  ScatterController,
  type ChartEvent,
  Tooltip,
  type TooltipItem,
  type LegendElement,
  type LegendItem,
  type Plugin,
} from "chart.js";
import { h } from "./dom";
import { token } from "./theme";

// only the parts the page uses: chart.js/auto would bring every chart type, scale and plugin
Chart.register(
  BarController,
  LineController,
  ScatterController,
  DoughnutController,
  PieController,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler,
);

// pie and doughnut legend items are data points (index); the others are datasets (datasetIndex)
const key = (i: LegendItem) => i.datasetIndex ?? i.index ?? -1;

/**
 * A legend click shows only that series; a click on the one series left shows them all again.
 * Shift, Cmd or Ctrl hides or shows just that series. Only the series in the legend change, so a
 * series a widget keeps out of its legend (the low edge of a band) stays.
 */
function legendClick(e: ChartEvent, item: LegendItem, legend: LegendElement<never>): void {
  const c = legend.chart;
  const shown = (i: LegendItem) =>
    i.datasetIndex === undefined
      ? c.getDataVisibility(i.index ?? -1)
      : c.isDatasetVisible(i.datasetIndex);
  const show = (i: LegendItem, on: boolean) => {
    if (i.datasetIndex !== undefined) c.setDatasetVisibility(i.datasetIndex, on);
    else if (shown(i) !== on) c.toggleDataVisibility(i.index ?? -1);
  };
  const native = e.native as MouseEvent | null;
  const items = legend.legendItems ?? [];
  if (native?.shiftKey || native?.metaKey || native?.ctrlKey) {
    show(item, !shown(item));
  } else {
    const alone = items.every((i) => shown(i) === (key(i) === key(item)));
    for (const i of items) show(i, alone || key(i) === key(item));
  }
  c.update();
}

Chart.defaults.plugins.legend.onClick = legendClick;
// pie and doughnut set their own handler, which wins over the default
Chart.overrides.doughnut.plugins.legend.onClick = legendClick;
Chart.overrides.pie.plugins.legend.onClick = legendClick;

const live: PageChart[] = [];

/** Chart.js defaults from the theme tokens and the language; called before each render, so a theme change draws again. */
export function themeCharts(language: string): void {
  Chart.defaults.locale = language;
  Chart.defaults.color = token("muted");
  Chart.defaults.borderColor = token("line");
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.maintainAspectRatio = false;
  // the page draws itself again on each click: an animation would replay every time
  Chart.defaults.animation = false;
  Chart.defaults.interaction.mode = "index";
  Chart.defaults.interaction.intersect = false;
  const tip = Chart.defaults.plugins.tooltip;
  tip.backgroundColor = token("panel2");
  tip.titleColor = token("text");
  tip.bodyColor = token("text");
  tip.borderColor = token("line");
  tip.borderWidth = 1;
  tip.filter = noZeroBars;
  // flat tick labels: a long window skips some instead of turning them all, which takes a quarter of the height
  Chart.defaults.scales.category.ticks.maxRotation = 0;
}

/** A bar of 0, which draws nothing. */
const zeroBar = (i: TooltipItem<ChartType>) => i.element instanceof BarElement && i.raw === 0;

/** The hover box leaves out the bars of 0 (a stacked week lists only its types), unless all are 0. */
function noZeroBars(
  item: TooltipItem<ChartType>,
  _i: number,
  items: TooltipItem<ChartType>[],
): boolean {
  return !zeroBar(item) || items.every(zeroBar);
}

/** A point on a category axis: Chart.js places it by its label, but types its x as a number only. */
export type LabelPoint = { x: string; y: number };
type Points = DefaultDataPoint<ChartType> | LabelPoint[];
/** A chart's configuration: Chart.js data points, or label points. */
export type ChartConfig = ChartConfiguration<ChartType, Points>;
/** A chart drawn from a {@link ChartConfig}. */
export type PageChart = Chart<ChartType, Points>;

const CHART_TYPES = ["bar", "line", "scatter", "doughnut", "pie"];

type Tick = (value: number) => unknown;

/** The tick text of an axis of a dataset: the table reads as the chart does. */
function axisText(
  config: ChartConfig,
  set: ChartConfig["data"]["datasets"][number],
  dir: "x" | "y",
): Tick | undefined {
  const ids = set as { xAxisID?: string; yAxisID?: string };
  const axis = (dir === "x" ? ids.xAxisID : ids.yAxisID) ?? dir;
  const scales = config.options?.scales as
    | Record<string, { ticks?: { callback?: unknown } }>
    | undefined;
  return scales?.[axis]?.ticks?.callback as Tick | undefined;
}

/** A value as text, by the axis when it can: a custom widget's callback may need what only a live chart has. */
function valueText(v: number, tick: Tick | undefined): string {
  try {
    const shown = tick?.(v);
    if (typeof shown === "string" || typeof shown === "number") return String(shown);
  } catch {
    // the plain number below
  }
  return new Intl.NumberFormat(Chart.defaults.locale, { maximumFractionDigits: 2 }).format(v);
}

/** A value of a dataset as text: a number, an {x, y} point, or nothing. */
function text(v: unknown, tick?: Tick, xTick?: Tick): string {
  if (typeof v === "number") return valueText(v, tick);
  if (isPoint(v)) return `${text(v.x, xTick)}: ${text(v.y, tick)}`;
  // an object that is not a point has no text; an array is a floating bar
  const empty = v === null || v === undefined || (typeof v === "object" && !Array.isArray(v));
  return empty ? "" : String(v);
}

function isPoint(v: unknown): v is { x: unknown; y: unknown } {
  return typeof v === "object" && v !== null && "x" in v && "y" in v;
}

/** The category axis places a point by its label, not by its position. */
function cell(
  data: unknown[],
  label: unknown,
  i: number,
  labelled: boolean,
  tick: Tick | undefined,
  xTick: Tick | undefined,
): string {
  if (labelled && data.some(isPoint)) {
    return data
      .filter(isPoint)
      .filter((p) => p.x === label)
      .map((p) => text(p.y, tick))
      .join(", ");
  }
  return text(data[i], tick, xTick);
}

/** The data of a chart as a table that only screen readers get: one row per label, one column per series. */
function dataTable(config: ChartConfig, title: string): HTMLElement {
  const sets = config.data.datasets;
  const labels = config.data.labels ?? (sets[0]?.data ?? []).map((_, i) => i + 1);
  // the wrapper hides it: a table grows to its content whatever its width
  return h(
    "div",
    { class: "sr-only" },
    h(
      "table",
      {},
      h("caption", {}, title),
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("td", {}),
          ...sets.map((d) => h("th", { scope: "col" }, String(d.label ?? ""))),
        ),
      ),
      h(
        "tbody",
        {},
        ...labels.map((label, i) =>
          h(
            "tr",
            {},
            h("th", { scope: "row" }, String(label ?? "")),
            ...sets.map((d) =>
              h(
                "td",
                {},
                cell(
                  d.data,
                  label,
                  i,
                  config.data.labels !== undefined,
                  axisText(config, d, config.options?.indexAxis === "y" ? "x" : "y"),
                  axisText(config, d, "x"),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

// ------------------------------------------------------------------ drag to zoom

/**
 * The x axes that zoom: the weeks of the window, or the days of the 14-day Recovery charts. The charts
 * of one axis zoom together; the two axes zoom apart.
 */
export type ZoomAxis = "week" | "day";
/** The points the charts of an axis show, as offsets into the labels of the axis; null shows all of them. */
export type Zoom = { lo: number; hi: number } | null;
/** The axis of a zooming chart, and the offset into the labels of the axis of each of its labels. */
type Zoomer = { axis: ZoomAxis; at: readonly number[] };
const zoom: Record<ZoomAxis, Zoom> = { week: null, day: null };
const zoomKey: Record<ZoomAxis, string> = { week: "", day: "" };
/** The day labels of the 14-day charts: a chart can leave out a day (an HRV night without data). */
let dayLabels: readonly string[] = [];
/** Called after each zoom change, e.g. to show the zoomed weeks. */
let zoomChanged: (axis: ZoomAxis, z: Zoom) => void = () => {};
/** The charts on the page that zoom, by axis. */
const zooming: Record<ZoomAxis, { chart: PageChart; at: readonly number[] }[]> = {
  week: [],
  day: [],
};
/** A drag on a chart: where it started and where the pointer is, in canvas px. */
const drags = new WeakMap<PageChart, { x0: number; x1: number }>();
/** Charts whose next click ends a drag: it is not a click on the chart. */
const dragged = new WeakSet<PageChart>();
/** A drag shorter than this, in px, is a click. */
const MIN_DRAG = 8;

/**
 * The week window, and the days of the 14-day charts with their labels, before each render. A zoom
 * stays for the same window or days (a theme, a language, a tab) and goes for new ones.
 */
export function zoomWindow(
  windowKey: string,
  days: readonly string[] = [],
  labels: readonly string[] = [],
): void {
  dayLabels = labels;
  for (const [axis, next] of [
    ["week", windowKey],
    ["day", days.join(",")],
  ] as const) {
    if (next !== zoomKey[axis]) zoom[axis] = null;
    zoomKey[axis] = next;
  }
}

/** Calls fn after each zoom change. */
export function onZoom(fn: (axis: ZoomAxis, z: Zoom) => void): void {
  zoomChanged = fn;
}

/** The zoomed points of an axis, as offsets into its labels; null when all show. */
export const zoomed = (axis: ZoomAxis): Zoom => zoom[axis];

/** The page drew a chart on this axis: its zoom applies to it. */
export const hasZoom = (axis: ZoomAxis): boolean => zooming[axis].length > 0;

/**
 * The axis a chart zooms with: one bar or point per week of the window, or, for a 14-day chart, a bar
 * or point on some of the days of the 14-day charts, in their order.
 */
function zoomerOf(config: ChartConfig, weeks: readonly string[], days: boolean): Zoomer | null {
  const labels = config.data.labels;
  const x = (config.options?.scales as Record<string, { type?: string }> | undefined)?.x;
  // a pie, doughnut or radar chart has no x axis to zoom, even with the week labels
  if (
    !["bar", "line"].includes(config.type) ||
    config.options?.indexAxis === "y" ||
    (x?.type ?? "category") !== "category"
  )
    return null;
  if (!labels || labels.length < 3) return null;
  if (
    labels.length === weeks.length &&
    // a custom widget may leave out the * of the week in progress
    labels.every((l, i) => l === weeks[i] || `${String(l)}*` === weeks[i])
  )
    return { axis: "week", at: labels.map((_, i) => i) };
  if (!days) return null;
  // from the newest day back: a label without the year can also be a day of a year before
  const at: number[] = [];
  let next = dayLabels.length;
  for (const l of labels.toReversed()) {
    next = next > 0 ? dayLabels.lastIndexOf(String(l), next - 1) : -1;
    if (next < 0) return null;
    at.unshift(next);
  }
  return { axis: "day", at };
}

/**
 * The x axis of a chart, with the zoomed points of its axis or all of them. A chart without a point
 * in the zoomed days shows all of its points.
 */
function zoomAxis(scales: Record<string, { min?: unknown; max?: unknown }>, z: Zoomer): void {
  scales.x ??= {};
  const range = zoom[z.axis];
  const min = range ? z.at.findIndex((p) => p >= range.lo) : -1;
  const max = range ? z.at.findLastIndex((p) => p <= range.hi) : -1;
  if (min >= 0 && max >= min) Object.assign(scales.x, { min, max });
  else {
    delete scales.x.min;
    delete scales.x.max;
  }
}

/** Shows these points, as offsets into the labels, on every chart of the axis; null shows all. */
export function setZoom(axis: ZoomAxis, next: Zoom): void {
  zoom[axis] = next;
  for (const { chart: c, at } of zooming[axis]) {
    zoomAxis(c.options.scales as Record<string, { min?: unknown; max?: unknown }>, { axis, at });
    c.update("none");
  }
  zoomChanged(axis, next);
}

/** Drag across a zooming chart with the mouse to show only those points. Touch keeps the page scroll. */
const dragZoom = ({ axis, at }: Zoomer): Plugin<ChartType> => ({
  id: "dragZoom",
  afterInit(ch) {
    const c = ch as PageChart;
    const canvas = c.canvas;
    const xOf = (e: PointerEvent) => e.clientX - canvas.getBoundingClientRect().left;
    const move = (e: PointerEvent) => {
      const d = drags.get(c);
      if (!d) return;
      // a render during the drag destroys the chart; or the mouse-up went elsewhere: a context
      // menu, another window
      if (!c.canvas || (e.buttons & 1) === 0) return cancel();
      d.x1 = Math.min(c.chartArea.right, Math.max(c.chartArea.left, xOf(e)));
      c.tooltip?.setActiveElements([], { x: 0, y: 0 });
      c.draw();
    };
    const stop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      removeEventListener("blur", cancel);
      removeEventListener("keydown", esc, true);
    };
    const cancel = () => {
      stop();
      drags.delete(c);
      if (c.canvas) c.draw();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation(); // Escape here cancels the drag, not the zoom or edit mode
      cancel();
    };
    const end = (e: PointerEvent) => {
      stop();
      const d = drags.get(c);
      drags.delete(c);
      if (!c.canvas) return;
      if (!d || e.type === "pointercancel") return void c.draw();
      const [a, b] = [d.x0, d.x1].toSorted((p, q) => p - q);
      if (b - a >= MIN_DRAG) {
        // the click that follows the mouse up, if it lands on the canvas
        dragged.add(c);
        setTimeout(() => dragged.delete(c));
      }
      const x = c.scales.x;
      const last = (c.data.labels?.length ?? 0) - 1;
      const lo = Math.max(0, Math.round(x.getValueForPixel(a) ?? 0));
      const hi = Math.min(last, Math.round(x.getValueForPixel(b) ?? last));
      // a short drag is a click; a zoom shows two weeks at least
      if (b - a < MIN_DRAG || hi <= lo) c.draw();
      else setZoom(axis, { lo: at[lo]!, hi: at[hi]! });
    };
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      const { left, right, top, bottom } = c.chartArea;
      const x = xOf(e);
      const y = e.clientY - canvas.getBoundingClientRect().top;
      // the legend and the axes keep their clicks
      if (x < left || x > right || y < top || y > bottom) return;
      drags.set(c, { x0: x, x1: x });
      // on the window, so a drag that leaves the chart still ends
      addEventListener("pointermove", move);
      addEventListener("pointerup", end);
      addEventListener("pointercancel", end);
      addEventListener("blur", cancel);
      addEventListener("keydown", esc, true);
    });
    canvas.addEventListener("dblclick", () => {
      if (zoom[axis]) setZoom(axis, null);
    });
  },
  beforeEvent(ch, args) {
    const c = ch as PageChart;
    if (args.event.type === "click" && dragged.delete(c)) return false;
    // no hover box while a drag selects weeks
    return drags.has(c) ? false : undefined;
  },
  afterDraw(ch) {
    const d = drags.get(ch as PageChart);
    if (!d) return;
    const { top, bottom } = ch.chartArea;
    const [a, b] = [d.x0, d.x1].toSorted((p, q) => p - q);
    const g = ch.ctx;
    g.save();
    g.fillStyle = token("accent");
    g.globalAlpha = 0.18;
    g.fillRect(a, top, b - a, bottom - top);
    g.globalAlpha = 1;
    g.strokeStyle = token("accent");
    g.strokeRect(a + 0.5, top + 0.5, Math.max(0, b - a - 1), bottom - top - 1);
    g.restore();
  },
});

/**
 * A chart in el. With the week labels of the window, a chart that has one bar or point per week
 * zooms with the others when the mouse drags across it; a 14-day chart (days) on some of the days of
 * the 14-day charts zooms with them.
 */
export function chart(
  el: HTMLElement,
  config: ChartConfig,
  height = 220,
  weeks: readonly string[] = [],
  days = false,
): PageChart {
  // Chart.js builds the chart only when the canvas is in the page, after the widget's try/catch:
  // check the types now, so a wrong type shows in the widget's tile
  const types = [config.type, ...config.data.datasets.map((d) => d.type)].filter(Boolean);
  const unknown = types.find((t) => !CHART_TYPES.includes(String(t)));
  if (unknown) {
    throw new Error(`Chart type ${unknown} is not available: use ${CHART_TYPES.join(", ")}`);
  }
  // the title of the small chart, else of the tile; screen readers read the table instead of the picture
  const title =
    (el.closest(".multiple")?.querySelector("h3") ?? el.closest(".tile")?.querySelector("h2"))
      ?.textContent ?? "";
  const canvas = h("canvas", { "aria-hidden": "true" });
  const zoomer = zoomerOf(config, weeks, days);
  el.append(
    h(
      "div",
      { class: zoomer ? "chart zooms" : "chart", style: `height:${height}px` },
      canvas,
      dataTable(config, title),
    ),
  );
  if (zoomer) {
    config.options ??= {};
    zoomAxis(
      (config.options.scales ??= {}) as Record<string, { min?: unknown; max?: unknown }>,
      zoomer,
    );
    config.plugins = [...(config.plugins ?? []), dragZoom(zoomer)];
  }
  const c = new Chart(canvas, config);
  live.push(c);
  if (zoomer) zooming[zoomer.axis].push({ chart: c, at: zoomer.at });
  return c;
}

export function destroyCharts(): void {
  for (const c of live.splice(0)) c.destroy();
  zooming.week.length = 0;
  zooming.day.length = 0;
}

export { Chart };
