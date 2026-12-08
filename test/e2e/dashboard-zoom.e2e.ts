import type { Page } from "playwright-core";
import { describe, expect, it } from "vitest";
import { data, open, pageFile } from "./page";
import { DASHBOARD_VERSION } from "../../src/prompts";
import { browser, custom, frames, hash, MET, startEdit, withBrowser } from "./dashboard-shared";

withBrowser();

/** A window of the fixture that ends before its open week, so each week label has no "*". */
const CLOSED = "#all@2026-08-03_2026-10-19";

/** The zoom of each weekly chart: the min and max of its x axis. */
const zoomOf = (page: Page) =>
  page.evaluate(() =>
    Object.values(window.Chart!.instances)
      .filter((c) => c.canvas.closest(".chart.zooms"))
      .map((c) => {
        const x = c.options.scales!.x as { min?: number; max?: number };
        return {
          id: c.canvas.closest("[data-id]")!.getAttribute("data-id"),
          min: x.min ?? null,
          max: x.max ?? null,
        };
      }),
  );

/** The weeks of the zoom chip under the week window, or null while it is out of sight. */
const chip = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".window .zoom")!;
    return el.getBoundingClientRect().height > 1 ? el.querySelector("span")!.textContent : null;
  });

/** How the zoom line hides: its class, its Reset button and its text. */
const chipState = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".window .zoom")!;
    return {
      srOnly: el.classList.contains("sr-only"),
      resetHidden: el.querySelector("button")!.hidden,
      text: el.querySelector("span")!.textContent,
    };
  });

/** The page coordinates of x fractions of a chart's plot area, at its middle height. */
const plotPoints = (page: Page, id: string, from: number, to: number) =>
  page.evaluate(
    ({ id: tile, from: a, to: b }) => {
      const c = Object.values(window.Chart!.instances).find((x) =>
        x.canvas.closest(`[data-id="${tile}"]`),
      )!;
      c.canvas.scrollIntoView({ block: "center" });
      const r = c.canvas.getBoundingClientRect();
      const { left, right, top, bottom } = c.chartArea;
      const at = (f: number) => r.left + left + (right - left) * f;
      return { x0: at(a), x1: at(b), y: r.top + (top + bottom) / 2, legendY: r.top + top / 2 };
    },
    { id, from, to },
  );

/** Drags the mouse across a chart's plot area, from one x fraction to another. */
async function drag(page: Page, id: string, from: number, to: number): Promise<void> {
  const p = await plotPoints(page, id, from, to);
  await page.mouse.move(p.x0, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x1, p.y, { steps: 6 });
  await page.mouse.up();
}

/** The zoom of the weekly charts, which must all be the same: min and max, or null for no zoom. */
async function sharedZoom(page: Page): Promise<{ min: number; max: number } | null> {
  const all = await zoomOf(page);
  expect(all.length).toBeGreaterThan(1);
  const [first] = all;
  for (const z of all)
    expect({ min: z.min, max: z.max }, z.id!).toEqual({ min: first.min, max: first.max });
  // the chip shows while the charts are zoomed
  expect((await chip(page)) !== null).toBe(first.min !== null);
  return first.min === null ? null : { min: first.min, max: first.max! };
}

/** The clicks of the custom chart, after Chart.js has handled the events of the last frame. */
async function clicks(page: Page): Promise<number> {
  await frames(page);
  return page.evaluate(() => (window as unknown as { clicks: number }).clicks);
}

const zoomedPage = async (file = pageFile(), hashOf = CLOSED, extra = {}) => {
  const opened = await open(browser, file, { hash: hashOf, ...extra });
  await drag(opened.page, "weeklyVolume", 0.3, 0.7);
  const z = await sharedZoom(opened.page);
  expect(z).not.toBeNull();
  return { ...opened, zoom: z! };
};

/** A zoomed page with a drag open on weeklyVolume, then a render (a theme change) that keeps the zoom and destroys the chart. */
const dragThenRender = async () => {
  const opened = await zoomedPage();
  const { page } = opened;
  const p = await plotPoints(page, "weeklyVolume", 0.1, 0.9);
  await page.mouse.move(p.x0, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x1, p.y, { steps: 6 });
  await page.evaluate(() => {
    const old = Object.values(window.Chart!.instances).find((x) =>
      x.canvas.closest("[data-id=weeklyVolume]"),
    )!;
    (window as unknown as { old: unknown }).old = old;
    const theme = document.querySelector<HTMLSelectElement>("#theme")!;
    theme.value = "paper";
    theme.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { old: { canvas: unknown } }).old.canvas))
    .toBeNull();
  return { ...opened, p };
};

describe("chart zoom", () => {
  it("zooms every weekly chart of the board to the weeks a mouse drag selects", async () => {
    const { page, errors, zoom } = await zoomedPage();
    // 12 weeks, the drag from 30 % to 70 % of the plot: weeks 4 to 8, in offsets 3 to 8
    expect(zoom.min).toBeGreaterThanOrEqual(3);
    expect(zoom.max).toBeLessThanOrEqual(8);
    expect(zoom.max - zoom.min).toBeGreaterThanOrEqual(3);
    const out = await page.evaluate(() => {
      const c = Object.values(window.Chart!.instances).find((x) =>
        x.canvas.closest("[data-id=weeklyVolume]"),
      )!;
      return {
        labels: c.data.labels as string[],
        ticks: c.scales.x.ticks.map((t) => t.value),
        table: c.canvas.parentElement!.querySelectorAll(".sr-only tbody tr").length,
        others: Object.values(window.Chart!.instances)
          .filter((x) => !x.canvas.closest(".chart.zooms"))
          .map((x) => (x.options.scales?.x as { min?: number } | undefined)?.min ?? null),
      };
    });
    // the axis draws only the zoomed weeks
    expect(out.ticks).toEqual(
      Array.from({ length: zoom.max - zoom.min + 1 }, (_, i) => zoom.min + i),
    );
    const n = zoom.max - zoom.min + 1;
    expect(await chip(page)).toBe(`${out.labels[zoom.min]} – ${out.labels[zoom.max]} (${n} weeks)`);
    // the live region has the weeks, not the Reset button
    expect(await page.textContent(".window .zoom [role=status]")).toBe(await chip(page));
    expect(await page.locator(".window .zoom [role=status] button").count()).toBe(0);
    // the screen-reader table keeps all 12 weeks
    expect(out.table).toBe(12);
    // a chart that is not weekly (a doughnut, the days of a week) keeps its axis
    expect(out.others.length).toBeGreaterThan(0);
    expect(out.others.every((m) => m === null)).toBe(true);
    expect(errors).toEqual([]);
  });

  it("hides the hover box while a drag selects weeks, and draws the selection", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    const p = await plotPoints(page, "weeklyVolume", 0.3, 0.7);
    const state = () =>
      page.evaluate(() => {
        const c = Object.values(window.Chart!.instances).find((x) =>
          x.canvas.closest("[data-id=weeklyVolume]"),
        )!;
        return c.tooltip!.getActiveElements().length;
      });
    await page.mouse.move(p.x0, p.y);
    await page.waitForTimeout(50);
    expect(await state()).toBeGreaterThan(0);
    await page.mouse.down();
    await page.mouse.move(p.x1, p.y, { steps: 6 });
    expect(await state()).toBe(0);
    // the band: the accent colour, faint, between the start and the pointer
    const band = await page.evaluate(
      ({ x }) => {
        const canvas = document.querySelector<HTMLCanvasElement>("[data-id=weeklyVolume] canvas")!;
        const c = Object.values(window.Chart!.instances).find((i) => i.canvas === canvas)!;
        const r = canvas.getBoundingClientRect();
        const ratio = canvas.width / r.width;
        const px = (x - r.left) * ratio;
        const py = (c.chartArea.top + 2) * ratio;
        return [...canvas.getContext("2d")!.getImageData(px, py, 1, 1).data];
      },
      { x: (p.x0 + p.x1) / 2 },
    );
    expect(band[3]).toBeGreaterThan(0);
    await page.mouse.up();
    expect(errors).toEqual([]);
  });

  it("keeps the zoom on a theme change, a language change and a tab switch", async () => {
    const file = pageFile({ settings: { languages: ["en", "it"] } });
    const { page, errors, zoom } = await zoomedPage(file);
    await page.click(".account summary");
    await page.selectOption("#theme", "paper");
    await page.keyboard.press("Escape");
    expect(await sharedZoom(page)).toEqual(zoom);
    await page.click(".account summary");
    await page.selectOption("#lang", "it");
    await page.keyboard.press("Escape");
    expect(await sharedZoom(page)).toEqual(zoom);
    expect(await chip(page)).toMatch(new RegExp(`\\(${zoom.max - zoom.min + 1} settimane\\)$`));
    expect(await page.textContent(".window .zoom button")).toBe("Ripristina");
    await page.click("[role=tab][data-tab=running]");
    expect(await hash(page)).toMatch(/^#running@2026-08-03_2026-10-19/);
    expect(await sharedZoom(page)).toEqual(zoom);
    expect(errors).toEqual([]);
  });

  it("hides the zoom line on a board without a weekly chart, and shows it again on one with it", async () => {
    const { page, errors, zoom } = await zoomedPage();
    await page.click("[role=tab][data-tab=recovery]");
    // the 14-day charts zoom on their own days: the week zoom does not reach them
    const day = await zoomOf(page);
    expect(day.length).toBeGreaterThan(0);
    expect(day.every((z) => z.min === null && z.max === null)).toBe(true);
    expect(await chip(page)).toBeNull();
    expect(await chipState(page)).toEqual({ srOnly: true, resetHidden: true, text: "" });
    await page.click("[role=tab][data-tab=all]");
    expect(await sharedZoom(page)).toEqual(zoom);
    expect(await chip(page)).not.toBeNull();
    expect(await chipState(page)).toMatchObject({ srOnly: false, resetHidden: false });
    expect(errors).toEqual([]);
  });

  it("keeps a zoom it cannot show on Escape", async () => {
    const { page, errors, zoom } = await zoomedPage();
    await page.click("[role=tab][data-tab=recovery]");
    await page.keyboard.press("Escape");
    await page.click("[role=tab][data-tab=all]");
    expect(await sharedZoom(page)).toEqual(zoom);
    expect(errors).toEqual([]);
  });

  it("in edit mode on a board without a weekly chart, leaves edit mode on the first Escape", async () => {
    const { page, errors, zoom } = await zoomedPage();
    await page.click("[role=tab][data-tab=recovery]");
    await startEdit(page);
    expect(await page.$(".edit-bar")).not.toBeNull();
    await page.keyboard.press("Escape");
    expect(await page.$(".edit-bar")).toBeNull();
    await page.click("[role=tab][data-tab=all]");
    expect(await sharedZoom(page)).toEqual(zoom);
    expect(errors).toEqual([]);
  });

  it("shows all weeks again for a new week window, by the buttons or by the link", async () => {
    const { page, errors } = await zoomedPage();
    await page.click(".window-bar .chip >> nth=0");
    expect(await sharedZoom(page)).toBeNull();
    await page.evaluate((h) => (location.hash = h), CLOSED);
    await expect.poll(() => hash(page)).toBe(CLOSED);
    await drag(page, "weeklyVolume", 0.3, 0.7);
    expect(await sharedZoom(page)).not.toBeNull();
    await page.evaluate(() => (location.hash = "#all@2026-08-10_2026-10-19"));
    await expect.poll(async () => (await zoomOf(page))[0].min).toBeNull();
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it.each(["the Reset button", "a double-click", "Escape"])(
    "shows all weeks again on %s",
    async (how) => {
      const { page, errors } = await zoomedPage();
      if (how === "the Reset button") await page.click(".window .zoom button");
      else if (how === "a double-click") {
        const p = await plotPoints(page, "intensityMinutes", 0.5, 0.5);
        await page.mouse.dblclick(p.x0, p.y);
      } else await page.keyboard.press("Escape");
      expect(await sharedZoom(page)).toBeNull();
      expect(errors).toEqual([]);
    },
  );

  it("keeps the focus in the week window when Reset goes away", async () => {
    const { page, errors } = await zoomedPage();
    await page.focus(".window .zoom button");
    await page.keyboard.press("Enter");
    expect(await sharedZoom(page)).toBeNull();
    expect(await page.evaluate(() => document.activeElement?.closest(".window") !== null)).toBe(
      true,
    );
    expect(errors).toEqual([]);
  });

  it("keeps the live region of the zoom on the page before the first zoom, empty and out of sight", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    const region = () =>
      page.$eval(".window .zoom [role=status]", (el) => ({
        text: el.textContent,
        // in the accessibility tree: not hidden, not display: none
        rendered: el.checkVisibility() && !el.closest("[hidden]"),
        height: el.closest(".zoom")!.getBoundingClientRect().height,
        reset: (el.nextElementSibling as HTMLElement).hidden,
      }));
    const before = await region();
    expect(before).toMatchObject({ text: "", rendered: true, reset: true });
    expect(before.height).toBeLessThanOrEqual(1);
    await drag(page, "weeklyVolume", 0.3, 0.7);
    const zoomed = await region();
    expect(zoomed).toMatchObject({ rendered: true, reset: false });
    expect(zoomed.text).toMatch(/\(\d+ weeks\)$/);
    expect(zoomed.height).toBeGreaterThan(1);
    await page.click(".window .zoom button");
    expect(await region()).toMatchObject({ text: "", rendered: true, reset: true });
    expect(errors).toEqual([]);
  });

  it("closes a tip the mouse opened on another calendar cell on the first Escape, and shows all weeks on the next", async () => {
    const { page, errors } = await zoomedPage();
    const zoom = await sharedZoom(page);
    await page.mouse.move(0, 0);
    await page.focus("[data-id=calendar] .cal-cell[tabindex='0']");
    const other = await page.$eval(
      "[data-id=calendar] .cal-cell[tabindex='-1'][data-date]",
      (el) => {
        const r = el.getBoundingClientRect();
        return {
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
        };
      },
    );
    await page.mouse.move(other.x, other.y);
    expect(await page.isVisible("[data-id=calendar] .cal-tip")).toBe(true);
    // the focus stays on the first cell, the tip is the one of the cell under the mouse
    expect(await page.evaluate(() => document.activeElement?.getAttribute("tabindex"))).toBe("0");
    await page.keyboard.press("Escape");
    expect(await page.isVisible("[data-id=calendar] .cal-tip")).toBe(false);
    expect(await sharedZoom(page)).toEqual(zoom);
    await page.mouse.move(0, 0);
    await page.keyboard.press("Escape");
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("closes the tip of a calendar cell on Escape before it shows all weeks", async () => {
    const { page, errors } = await zoomedPage();
    const zoom = await sharedZoom(page);
    // to the top corner, so no calendar cell that the focus scrolls in comes under the mouse
    await page.mouse.move(0, 0);
    await page.focus("[data-id=calendar] .cal-cell[tabindex='0']");
    expect(await page.isVisible("[data-id=calendar] .cal-tip")).toBe(true);
    await page.keyboard.press("Escape");
    expect(await page.isVisible("[data-id=calendar] .cal-tip")).toBe(false);
    expect(await sharedZoom(page)).toEqual(zoom);
    await page.keyboard.press("Escape");
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("ends a drag without an error when the page renders again during it", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    for (const [a, b] of [
      [0.5, 0.505],
      [0.3, 0.7],
    ]) {
      const p = await plotPoints(page, "weeklyVolume", a, b);
      await page.mouse.move(p.x0, p.y);
      await page.mouse.down();
      // a change of the system colour scheme renders the page again
      const scheme = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
      await page.emulateMedia({ colorScheme: scheme ? "light" : "dark" });
      await page.mouse.move(p.x1, p.y, { steps: 6 });
      await page.mouse.up();
      await frames(page);
    }
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("closes the account menu on Escape before it shows all weeks", async () => {
    const { page, errors, zoom } = await zoomedPage();
    await page.click(".account summary");
    await page.keyboard.press("Escape");
    expect(await page.$(".account[open]")).toBeNull();
    expect(await sharedZoom(page)).toEqual(zoom);
    await page.keyboard.press("Escape");
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("in edit mode, shows all weeks on the first Escape and leaves edit mode on the next", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    await startEdit(page);
    expect(await page.$(".edit-bar")).not.toBeNull();
    await drag(page, "weeklyVolume", 0.3, 0.7);
    expect(await sharedZoom(page)).not.toBeNull();
    await page.keyboard.press("Escape");
    expect(await sharedZoom(page)).toBeNull();
    expect(await page.$(".edit-bar")).not.toBeNull();
    await page.keyboard.press("Escape");
    expect(await page.$(".edit-bar")).toBeNull();
    expect(errors).toEqual([]);
  });

  it.each([
    ["a click", 0.5, 0.5, {}],
    ["a drag under 8 px", 0.5, 0.505, {}],
    ["a drag inside one week", 0.52, 0.56, {}],
    ["a drag with the right button", 0.3, 0.7, { button: "right" as const }],
  ])("does not zoom on %s", async (_name, from, to, opts) => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    const p = await plotPoints(page, "weeklyVolume", from, to);
    await page.mouse.move(p.x0, p.y);
    await page.mouse.down(opts);
    await page.mouse.move(p.x1, p.y, { steps: 4 });
    await page.mouse.up(opts);
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("does not start a drag in the legend: a legend click still picks a series", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    const p = await plotPoints(page, "weeklyVolume", 0, 1);
    const legend = await page.evaluate(() => {
      const c = Object.values(window.Chart!.instances).find((x) =>
        x.canvas.closest("[data-id=weeklyVolume]"),
      )!;
      const r = c.canvas.getBoundingClientRect();
      const box = (c.legend as unknown as { legendHitBoxes: DOMRect[] }).legendHitBoxes[0];
      return { x: r.left + box.left + box.width / 2, y: r.top + box.top + box.height / 2 };
    });
    await page.mouse.move(legend.x, legend.y);
    await page.mouse.down();
    await page.mouse.move(p.x1, p.y, { steps: 6 });
    await page.mouse.up();
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("does not zoom when the system cancels the drag", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    const p = await plotPoints(page, "weeklyVolume", 0.3, 0.7);
    await page.mouse.move(p.x0, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x1, p.y, { steps: 6 });
    await page.evaluate(
      ({ x1, y }) =>
        dispatchEvent(
          new PointerEvent("pointercancel", { pointerType: "mouse", clientX: x1, clientY: y }),
        ),
      p,
    );
    await page.mouse.up();
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("cancels a drag whose mouse-up was lost: a move without the left button ends it", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    const p = await plotPoints(page, "weeklyVolume", 0.3, 0.7);
    await page.mouse.move(p.x0, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x1, p.y, { steps: 6 });
    await page.evaluate(
      ({ x0, y }) =>
        dispatchEvent(
          new PointerEvent("pointermove", {
            pointerType: "mouse",
            buttons: 0,
            clientX: x0 + 5,
            clientY: y,
          }),
        ),
      p,
    );
    expect(await sharedZoom(page)).toBeNull();
    // the hover box works again
    await page.mouse.move((p.x0 + p.x1) / 2, p.y, { steps: 3 });
    await page.waitForTimeout(50);
    const hover = await page.evaluate(() => {
      const c = Object.values(window.Chart!.instances).find((x) =>
        x.canvas.closest("[data-id=weeklyVolume]"),
      )!;
      return c.tooltip!.getActiveElements().length;
    });
    expect(hover).toBeGreaterThan(0);
    await page.mouse.up();
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("cancels a drag when the window loses focus", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    const p = await plotPoints(page, "weeklyVolume", 0.3, 0.7);
    await page.mouse.move(p.x0, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x1, p.y, { steps: 6 });
    await page.evaluate(() => dispatchEvent(new Event("blur")));
    await page.mouse.move(p.x1 + 20, p.y, { steps: 3 });
    await page.mouse.up();
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("cancels a drag on Escape and keeps the zoom it had", async () => {
    const { page, errors, zoom } = await zoomedPage();
    const p = await plotPoints(page, "weeklyVolume", 0.1, 0.9);
    await page.mouse.move(p.x0, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x1, p.y, { steps: 6 });
    // another key leaves the drag alone
    await page.keyboard.press("Shift");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await sharedZoom(page)).toEqual(zoom);
    expect(errors).toEqual([]);
  });

  it("cancels a drag on Escape after a render destroyed its chart, and keeps the zoom", async () => {
    const { page, errors, zoom } = await dragThenRender();
    await page.keyboard.press("Escape");
    await page.mouse.up();
    // the Escape cancelled the dead drag and did not reach the page handler
    expect(await sharedZoom(page)).toEqual(zoom);
    expect(errors).toEqual([]);
  });

  it("removes the listeners of a drag whose chart a render destroyed, on the next mouse move", async () => {
    const { page, errors, p } = await dragThenRender();
    // the left button is still down: the dead chart ends its drag
    await page.mouse.move(p.x1 - 10, p.y);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    // the Escape reached the page handler, which resets the zoom
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("in edit mode, Escape during a drag cancels the drag and stays in edit mode", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    await startEdit(page);
    const p = await plotPoints(page, "weeklyVolume", 0.1, 0.9);
    await page.mouse.move(p.x0, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x1, p.y, { steps: 6 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await sharedZoom(page)).toBeNull();
    expect(await page.$(".edit-bar")).not.toBeNull();
    expect(errors).toEqual([]);
  });

  it("does not zoom on a touch drag: touch scrolls the page", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    const p = await plotPoints(page, "weeklyVolume", 0.3, 0.7);
    await page.evaluate(({ x0, x1, y }) => {
      const canvas = document.querySelector("[data-id=weeklyVolume] canvas")!;
      const ev = (type: string, x: number) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerType: "touch",
            pointerId: 2,
            isPrimary: true,
            button: 0,
            clientX: x,
            clientY: y,
          }),
        );
      ev("pointerdown", x0);
      for (let i = 1; i <= 6; i++) ev("pointermove", x0 + ((x1 - x0) * i) / 6);
      ev("pointerup", x1);
    }, p);
    expect(await sharedZoom(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it.each([
    ["two weeks", "#all@2026-10-12_2026-10-19", false],
    ["three weeks", "#all@2026-10-05_2026-10-19", true],
  ])("zooms a window of %s: %s", async (_name, hashOf, zooms) => {
    const { page, errors } = await open(browser, pageFile(), { hash: hashOf });
    expect((await page.locator(".chart.zooms").count()) > 0).toBe(zooms);
    expect(await page.locator(".chart").count()).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  it("zooms on a drag that ends outside the chart, up to its last week", async () => {
    const { page, errors } = await open(browser, pageFile(), { hash: CLOSED });
    const p = await plotPoints(page, "weeklyVolume", 0.6, 1);
    await page.mouse.move(p.x0, p.y);
    await page.mouse.down();
    // past the right edge of the tile, and up over the header
    await page.mouse.move(p.x1 + 400, 5, { steps: 8 });
    await page.mouse.up();
    const z = await sharedZoom(page);
    expect(z?.max).toBe(11);
    expect(z!.min).toBeGreaterThanOrEqual(6);
    expect(errors).toEqual([]);
  });

  it("zooms a custom chart whose labels leave out the * of the week in progress", async () => {
    const code = `
      ctx.chart(el, {
        type: "line",
        data: {
          labels: ctx.weeks.map((w) => ctx.fmt.day(w)),
          datasets: [{ label: "x", data: ctx.weeks.map((_, i) => i + 1) }],
        },
      });`;
    const layout = {
      rev: "c",
      base: "preset",
      seen: MET,
      boards: {
        all: [
          { id: "weeklyVolume", widget: "weeklyVolume", span: 2 },
          { id: "mine", widget: "mine", span: 2 },
        ],
      },
    };
    const file = pageFile({ widgets: [custom("mine", code)], layout });
    const { page, errors } = await open(browser, file, { hash: "#all@2026-08-03_2026-10-26" });
    const labels = await page.evaluate(() =>
      Object.values(window.Chart!.instances).map((c) => c.data.labels!.at(-1)),
    );
    // the built-in chart marks the open week, the custom one does not
    expect(labels.some((l) => String(l).endsWith("*"))).toBe(true);
    expect(labels.some((l) => !String(l).endsWith("*"))).toBe(true);
    await drag(page, "mine", 0.3, 0.7);
    const z = await zoomOf(page);
    expect(z.map((x) => x.id)).toEqual(["weeklyVolume", "mine"]);
    expect(z[1]).toMatchObject({ min: z[0].min, max: z[0].max });
    expect(z[0].min).not.toBeNull();
    expect(errors).toEqual([]);
  });

  it("gives a chart with one label for each week, but other labels, no zoom", async () => {
    const code = `
      ctx.chart(el, {
        type: "bar",
        data: {
          labels: ctx.weeks.map((_, i) => "W" + (i + 1)),
          datasets: [{ label: "x", data: ctx.weeks.map((_, i) => i + 1) }],
        },
      });`;
    const layout = {
      rev: "c",
      base: "preset",
      seen: MET,
      boards: {
        all: [
          { id: "weeklyVolume", widget: "weeklyVolume", span: 2 },
          { id: "mine", widget: "mine", span: 2 },
        ],
      },
    };
    const file = pageFile({ widgets: [custom("mine", code)], layout });
    const { page, errors } = await open(browser, file, { hash: CLOSED });
    expect(await page.locator("[data-id=mine] .chart").count()).toBe(1);
    expect(await page.locator("[data-id=mine] .chart.zooms").count()).toBe(0);
    expect(await page.locator("[data-id=weeklyVolume] .chart.zooms").count()).toBe(1);
    expect(errors).toEqual([]);
  });

  it.each([
    ["pie", "{}"],
    ["doughnut", "{}"],
    ["scatter", "{}"],
    ["bar", '{ indexAxis: "y" }'],
  ])("gives a %s chart %s with the week labels no zoom and no crosshair", async (type, options) => {
    const code = `
      ctx.chart(el, {
        type: "${type}",
        data: {
          labels: ctx.weeks.map((w) => ctx.fmt.day(w)),
          datasets: [{ label: "x", data: ctx.weeks.map((_, i) => i + 1) }],
        },
        options: ${options},
      });`;
    const layout = {
      rev: "c",
      base: "preset",
      seen: MET,
      boards: {
        all: [
          { id: "weeklyVolume", widget: "weeklyVolume", span: 2 },
          { id: "mine", widget: "mine", span: 2 },
        ],
      },
    };
    const file = pageFile({ widgets: [custom("mine", code)], layout });
    const { page, errors } = await open(browser, file, { hash: CLOSED });
    const cursor = (id: string) =>
      page.$eval(`[data-id=${id}] canvas`, (c) => getComputedStyle(c).cursor);
    expect(await page.locator("[data-id=mine] .chart").count()).toBe(1);
    expect(await page.locator("[data-id=mine] .chart.zooms").count()).toBe(0);
    expect(await cursor("mine")).not.toBe("crosshair");
    expect(await cursor("weeklyVolume")).toBe("crosshair");
    await drag(page, "weeklyVolume", 0.3, 0.7);
    expect((await zoomOf(page)).map((x) => x.id)).toEqual(["weeklyVolume"]);
    expect((await zoomOf(page))[0].min).not.toBeNull();
    expect(errors).toEqual([]);
  });

  it("zooms a custom widget's weekly chart with the others, and its click after a drag is no click", async () => {
    const code = `
      window.clicks ??= 0;
      ctx.chart(el, {
        type: "bar",
        data: {
          labels: ctx.weeks.map((w) => ctx.fmt.day(w)),
          datasets: [{ label: "x", data: ctx.weeks.map((_, i) => i + 1) }],
        },
        options: { onClick: () => window.clicks++ },
      });`;
    const layout = {
      rev: "c",
      base: "preset",
      seen: MET,
      boards: {
        all: [
          { id: "weeklyVolume", widget: "weeklyVolume", span: 2 },
          { id: "mine", widget: "mine", span: 2 },
        ],
      },
    };
    const file = pageFile({ widgets: [custom("mine", code)], layout });
    const { page, errors } = await open(browser, file, { hash: CLOSED });
    const p = await plotPoints(page, "mine", 0.5, 0.5);
    await page.mouse.click(p.x0, p.y);
    expect(await clicks(page)).toBe(1);
    await drag(page, "mine", 0.3, 0.7);
    // the mouse up of a drag is no click on the chart
    expect(await clicks(page)).toBe(1);
    const z = await zoomOf(page);
    expect(z.map((x) => x.id)).toEqual(["weeklyVolume", "mine"]);
    expect(z[0].min).not.toBeNull();
    expect(z[1]).toMatchObject({ min: z[0].min, max: z[0].max });
    // a click after the zoom is a click again
    await page.mouse.click(p.x0, p.y);
    expect(await clicks(page)).toBe(2);
    expect(errors).toEqual([]);
  });
});

/** The day zoom line, the second one under the week window: its text, or null while out of sight. */
const dayChip = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelectorAll<HTMLElement>(".window .zoom")[1]!;
    return el.getBoundingClientRect().height > 1 ? el.querySelector("span")!.textContent : null;
  });

/** The zoom of each 14-day chart, by tile. */
const dayZoom = async (
  page: Page,
): Promise<Record<string, { min: number | null; max: number | null }>> =>
  Object.fromEntries((await zoomOf(page)).map((z) => [z.id, { min: z.min, max: z.max }]));

/** The x labels of a chart, by tile. */
const labelsOf = (page: Page, id: string) =>
  page.evaluate(
    (tile) =>
      Object.values(window.Chart!.instances)
        .find((x) => x.canvas.closest(`[data-id="${tile}"]`))!
        .data.labels!.map(String),
    id,
  );

const DAY_CHARTS = ["hrv", "restingHr", "sleep", "sleepNeed", "bedtime", "bodyBattery", "stress"];
const RECOVERY = "#recovery@2026-08-03_2026-10-19";

/** The Recovery board, zoomed by a drag across the HRV chart. */
const dayZoomedPage = async (file = pageFile()) => {
  const opened = await open(browser, file, { hash: RECOVERY });
  await drag(opened.page, "hrv", 0.3, 0.7);
  return opened;
};

type Row = { date: string };
const shift = (rows: Row[], days: number) =>
  rows.map((r) => ({
    ...r,
    date: new Date(Date.parse(r.date) + days * 86_400_000).toISOString().slice(0, 10),
  }));

/** A custom line chart with one point on each of these days (a JSON array), a 14-day chart or not. */
const chartOf = (dates: string, daily = true) => `
      const days = ${dates};
      ctx.chart(el, {
        type: "line",
        data: {
          labels: days.map((d) => ctx.fmt.day(d)),
          datasets: [{ label: "x", data: days.map((_, i) => i + 1) }],
        },
      }, undefined, ${daily ? '{ zoom: "day" }' : "{}"});`;

/** A custom weekly chart, which zooms on the week axis. */
const WEEKLY = `
      ctx.chart(el, {
        type: "line",
        data: {
          labels: ctx.weeks.map((w) => ctx.fmt.day(w)),
          datasets: [{ label: "x", data: ctx.weeks.map((_, i) => i + 1) }],
        },
      });`;

/** A Recovery board of these tiles, with custom widgets. */
const recoveryBoard = (ids: string[]) => ({
  rev: "c",
  base: "preset",
  seen: MET,
  boards: { recovery: ids.map((id) => ({ id, widget: id, span: 1 })) },
});

describe("day zoom of the 14-day charts", () => {
  it("zooms every 14-day chart to the days a drag on one of them selects", async () => {
    const { page, errors } = await dayZoomedPage();
    const z = await dayZoom(page);
    expect(Object.keys(z).toSorted()).toEqual(DAY_CHARTS.toSorted());
    const { min, max } = z.hrv!;
    // 14 days, the drag from 30 % to 70 % of the plot
    expect(min).toBeGreaterThanOrEqual(3);
    expect(max).toBeLessThanOrEqual(10);
    expect(max! - min!).toBeGreaterThanOrEqual(2);
    for (const id of DAY_CHARTS) expect(z[id], id).toEqual({ min, max });
    expect(await dayChip(page)).toMatch(new RegExp(`\\(${max! - min! + 1} days\\)$`));
    // the week zoom line stays out of sight
    expect(await chip(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("shows all days again on Reset, on a double-click and on Escape, and keeps the focus in the window bar", async () => {
    const { page, errors } = await dayZoomedPage();
    const reset = page.locator(".window .zoom >> nth=1").locator("button");
    await reset.focus();
    await reset.click();
    expect(Object.values(await dayZoom(page)).every((z) => z.min === null)).toBe(true);
    expect(await dayChip(page)).toBeNull();
    expect(await page.evaluate(() => !!document.activeElement?.closest(".window"))).toBe(true);
    await drag(page, "sleep", 0.3, 0.7);
    expect((await dayZoom(page)).hrv!.min).not.toBeNull();
    const p = await plotPoints(page, "sleep", 0.5, 0.5);
    await page.mouse.dblclick(p.x0, p.y);
    expect(Object.values(await dayZoom(page)).every((z) => z.min === null)).toBe(true);
    await drag(page, "bodyBattery", 0.3, 0.7);
    expect((await dayZoom(page)).hrv!.min).not.toBeNull();
    await page.keyboard.press("Escape");
    expect(Object.values(await dayZoom(page)).every((z) => z.min === null)).toBe(true);
    expect(errors).toEqual([]);
  });

  it("keeps the day zoom and the week zoom apart, and both on a tab switch", async () => {
    const { page, errors, zoom } = await zoomedPage();
    await page.click("[role=tab][data-tab=recovery]");
    await drag(page, "hrv", 0.3, 0.7);
    const days = await dayZoom(page);
    expect(days.hrv!.min).not.toBeNull();
    await page.click("[role=tab][data-tab=all]");
    expect(await sharedZoom(page)).toEqual(zoom);
    expect(await dayChip(page)).toBeNull();
    // Escape on the weekly board resets the weeks only
    await page.keyboard.press("Escape");
    expect(await sharedZoom(page)).toBeNull();
    await page.click("[role=tab][data-tab=recovery]");
    expect(await dayZoom(page)).toEqual(days);
    expect(errors).toEqual([]);
  });

  it("keeps the day zoom on a theme change and drops it when the data gets a new day", async () => {
    const { page, errors } = await dayZoomedPage();
    const before = await dayZoom(page);
    const theme = (name: string) =>
      page.evaluate((n) => {
        const el = document.querySelector<HTMLSelectElement>("#theme")!;
        el.value = n;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, name);
    await theme("paper");
    expect(await dayZoom(page)).toEqual(before);
    await page.evaluate(() => {
      const rows = window.GARMIN!.data!.recovery as { date: string }[];
      rows.push({ ...rows.at(-1)!, date: "2026-10-27" });
    });
    await theme("dark");
    expect(Object.values(await dayZoom(page)).every((z) => z.min === null)).toBe(true);
    expect(await dayChip(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("zooms an HRV chart with missing nights on its own points of the zoomed days", async () => {
    // two nights without HRV: the last 14 nights start two days before the other charts
    const hrv = data.hrv.filter((r: Row) => !["2026-10-20", "2026-10-21"].includes(r.date));
    const file = pageFile({ data: { ...data, v: DASHBOARD_VERSION, hrv } });
    const { page, errors } = await open(browser, file, { hash: RECOVERY });
    const hrvLabels = await labelsOf(page, "hrv");
    const rhrLabels = await labelsOf(page, "restingHr");
    expect(hrvLabels).toHaveLength(14);
    expect(hrvLabels[0]).not.toBe(rhrLabels[0]);
    await drag(page, "restingHr", 0, 1);
    const z = await dayZoom(page);
    // the whole resting-HR chart: on the HRV chart, the nights from its first day on
    expect(z.restingHr).toEqual({ min: 0, max: 13 });
    expect(z.hrv).toEqual({ min: hrvLabels.indexOf(rhrLabels[0]!), max: 13 });
    // the zoomed days are calendar days, from the first to the last
    expect(await dayChip(page)).toMatch(/\(14 days\)$/);
    expect(errors).toEqual([]);
  });

  it("shows all points of a 14-day chart without a point in the zoomed days", async () => {
    // all HRV nights before the other charts' days
    const hrv = shift(data.hrv.slice(-14), -14);
    const file = pageFile({ data: { ...data, v: DASHBOARD_VERSION, hrv } });
    const { page, errors } = await open(browser, file, { hash: RECOVERY });
    await drag(page, "restingHr", 0.3, 0.7);
    const z = await dayZoom(page);
    expect(z.restingHr!.min).not.toBeNull();
    expect(z.hrv).toEqual({ min: null, max: null });
    expect(await dayChip(page)).toMatch(/days\)$/);
    expect(errors).toEqual([]);
  });

  it("gives charts of fewer than 3 days no zoom", async () => {
    const recovery = data.recovery.slice(-2);
    const file = pageFile({
      data: { ...data, v: DASHBOARD_VERSION, recovery, hrv: data.hrv.slice(-2) },
    });
    const { page, errors } = await open(browser, file, { hash: RECOVERY });
    expect(await zoomOf(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("zooms a custom 14-day chart on some of the days in order, and not one out of order, with a day twice or not marked as one", async () => {
    const last = data.recovery.slice(-14).map((r: Row) => r.date);
    const even = JSON.stringify(last.filter((_: string, i: number) => i % 2 === 0));
    const file = pageFile({
      widgets: [
        custom("even", chartOf(even)),
        custom("back", chartOf(JSON.stringify(last.toReversed()))),
        custom("plain", chartOf(JSON.stringify(last), false)),
        // two points on the last day
        custom("twice", chartOf(JSON.stringify([...last.slice(-5), last.at(-1)]))),
      ],
      layout: recoveryBoard(["restingHr", "even", "back", "plain", "twice"]),
    });
    const { page, errors } = await open(browser, file, { hash: RECOVERY });
    const ids = (await zoomOf(page)).map((z) => z.id);
    expect(ids.filter((id) => ["even", "back", "plain", "twice"].includes(id!))).toEqual(["even"]);
    await drag(page, "restingHr", 0, 1);
    // every day: every second day of the custom chart
    expect(await dayZoom(page)).toMatchObject({
      restingHr: { min: 0, max: 13 },
      even: { min: 0, max: 6 },
    });
    await page.keyboard.press("Escape");
    // days 3 and 4 of a line chart of 14 points: day 4 is the third point of the custom chart
    await drag(page, "restingHr", 3 / 13, 4 / 13);
    expect(await dayZoom(page)).toMatchObject({
      restingHr: { min: 3, max: 4 },
      even: { min: 2, max: 2 },
    });
    expect(errors).toEqual([]);
  });

  it("keeps the day zoom on a language change", async () => {
    const { page, errors } = await dayZoomedPage(
      pageFile({ settings: { languages: ["en", "it"] } }),
    );
    const before = await dayZoom(page);
    await page.click(".account summary");
    await page.selectOption("#lang", "it");
    await page.keyboard.press("Escape");
    expect(await dayZoom(page)).toEqual(before);
    expect(await dayChip(page)).toMatch(
      new RegExp(`\\(${before.hrv!.max! - before.hrv!.min! + 1} giorni\\)$`),
    );
    expect(errors).toEqual([]);
  });

  it("puts a day of the year before with the same label at its own place", async () => {
    // the oldest of the last 14 HRV nights is a year before, on the day and month of a recent day
    const hrv = [{ ...data.hrv.at(-1), date: "2025-10-20" }, ...data.hrv.slice(-13)];
    const file = pageFile({ data: { ...data, v: DASHBOARD_VERSION, hrv } });
    const { page, errors } = await open(browser, file, { hash: RECOVERY });
    const labels = await labelsOf(page, "hrv");
    expect(labels.filter((l) => l === labels[0])).toHaveLength(2);
    await drag(page, "restingHr", 0, 1);
    const z = await dayZoom(page);
    expect(z.restingHr).toEqual({ min: 0, max: 13 });
    // the night of the year before is out of the zoomed days
    expect(z.hrv).toEqual({ min: 1, max: 13 });
    expect(await dayChip(page)).toMatch(/\(14 days\)$/);
    expect(errors).toEqual([]);
  });

  it("shows both zoom lines on a board with both axes, and one Escape shows all weeks and days", async () => {
    const file = pageFile({
      widgets: [custom("weekly", WEEKLY)],
      layout: recoveryBoard(["weekly", "restingHr", "sleep"]),
    });
    const { page, errors } = await open(browser, file, { hash: RECOVERY });
    await drag(page, "weekly", 0.3, 0.7);
    await drag(page, "restingHr", 0.3, 0.7);
    const z = await dayZoom(page);
    expect(z.weekly!.min).not.toBeNull();
    expect(z.restingHr!.min).not.toBeNull();
    expect(z.sleep).toEqual(z.restingHr);
    expect(await chip(page)).toMatch(/weeks\)$/);
    expect(await dayChip(page)).toMatch(/days\)$/);
    // the day Reset goes away: the focus stays in the window bar, the week zoom stays
    const reset = page.locator(".window .zoom >> nth=1").locator("button");
    await reset.focus();
    await reset.click();
    expect(await page.evaluate(() => !!document.activeElement?.closest(".window"))).toBe(true);
    expect((await dayZoom(page)).weekly).toEqual(z.weekly);
    await drag(page, "restingHr", 0.3, 0.7);
    await page.keyboard.press("Escape");
    expect(Object.values(await dayZoom(page)).every((x) => x.min === null)).toBe(true);
    expect(await chip(page)).toBeNull();
    expect(await dayChip(page)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("in edit mode, shows all days on the first Escape and leaves edit mode on the next", async () => {
    const { page, errors } = await dayZoomedPage();
    await startEdit(page);
    await drag(page, "hrv", 0.3, 0.7);
    expect((await dayZoom(page)).hrv!.min).not.toBeNull();
    await page.keyboard.press("Escape");
    expect((await dayZoom(page)).hrv!.min).toBeNull();
    expect(await page.$(".edit-bar")).not.toBeNull();
    await page.keyboard.press("Escape");
    expect(await page.$(".edit-bar")).toBeNull();
    expect(errors).toEqual([]);
  });

  it("leaves out a row without a date from the days of the 14-day charts", async () => {
    const recovery = [...data.recovery.slice(0, -1), { ...data.recovery.at(-1), date: undefined }];
    const file = pageFile({ data: { ...data, v: DASHBOARD_VERSION, recovery } });
    const { page, errors } = await open(browser, file, { hash: RECOVERY });
    await drag(page, "hrv", 0, 1);
    expect((await dayZoom(page)).hrv).toEqual({ min: 0, max: 13 });
    expect(errors).toEqual([]);
  });
});
