import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Frame, Page } from "playwright-core";
import { build } from "tsdown";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CARD_BUILT_IN } from "../../src/card/i18n/built-in";
import { cardEn } from "../../src/card/i18n/en";
import { BUILT_IN } from "../../src/page/i18n/built-in";
import type { Settings } from "../../src/page/settings";
import { cardPage, type YearCard } from "../../src/year-card";
import { closePages, launch, open } from "./page";

let browser: Browser;
let host: string;
beforeAll(async () => {
  const outDir = mkdtempSync(join(tmpdir(), "card-host-"));
  await build({
    config: false,
    entry: { host: "test/e2e/mcp-host.ts" },
    format: ["iife"],
    platform: "browser",
    outDir,
    dts: false,
    logLevel: "silent",
    deps: { alwaysBundle: [/.*/], onlyBundle: false },
  });
  host = readFileSync(join(outDir, "host.iife.js"), "utf8");
  browser = await launch();
});
afterEach(() => closePages(browser));
afterAll(async () => {
  await browser?.close();
});

const template = () => readFileSync("dist/year-card.html", "utf8");
const dir = mkdtempSync(join(tmpdir(), "card-e2e-"));
let n = 0;

const MONTHS = Array.from({ length: 12 }, (_, i) => ({
  month: `2025-${String(i + 1).padStart(2, "0")}`,
  covered: "all" as const,
  hours: 10 + i,
}));

/** A synthetic card with data for every slide. */
const full: YearCard = {
  v: 1,
  year: 2025,
  covered: { from: "2025-01-01", to: "2025-12-31" },
  complete: true,
  totals: { sessions: 180, activeDays: 150, km: 1500, hours: 200, ascentM: 12_000 },
  sports: [
    { sport: "running", sessions: 100, km: 1000, hours: 100 },
    { sport: "cycling", sessions: 50, km: 500, hours: 80 },
    { sport: "strengthTraining", sessions: 30, km: null, hours: 20 },
  ],
  months: MONTHS,
  biggestMonth: { month: "2025-12", hours: 21 },
  consistentMonth: { month: "2025-05", activeDays: 20, days: 31 },
  streaks: {
    days: { from: "2025-05-01", to: "2025-05-09", length: 9 },
    weeks: { from: "2025-01-06", to: "2025-06-29", length: 25 },
  },
  longest: { date: "2025-09-14", sport: "cycling", hours: 4.5, km: 120 },
  bests: [
    { distance: "5k", date: "2025-04-01", time: "22:10", beat: "23:05" },
    { distance: "10k", date: "2025-06-01", time: "47:00", beat: null },
  ],
  weekdays: [20, 25, 20, 30, 10, 40, 35],
  topWeekday: 5,
  topTimeOfDay: "morning",
};
const ALL_SLIDES = ["year", "sports", "month", "streak", "longest", "bests", "weekday", "summary"];

/** A card file, filled as the server fills it. */
function cardFile(card: YearCard = full, settings: Settings = {}, profile: unknown = {}): string {
  const file = join(dir, `card-${++n}.html`);
  writeFileSync(file, cardPage(template(), card, settings, profile).page);
  return file;
}

/** Opens a card file; reduced motion by default, so the slides do not move on their own. */
const openCard = (
  file: string,
  options: Parameters<typeof open>[2] = { reducedMotion: "reduce" },
) => open(browser, file, options);

const slides = (page: Page | Frame) =>
  page.$$eval("[data-slide]", (els) => els.map((e) => (e as HTMLElement).dataset.slide));
const shown = (page: Page | Frame) =>
  page.$eval("[data-slide].on", (e) => (e as HTMLElement).dataset.slide);

describe("the card page", () => {
  it("shows every slide that has data, in order, with the first one shown", async () => {
    const { page, errors } = await openCard(cardFile());
    expect(await slides(page)).toEqual(ALL_SLIDES);
    expect(await shown(page)).toBe("year");
    expect(await page.title()).toBe("My training year");
    expect(await page.innerText("[data-slide=year]")).toContain("2025");
    expect(await page.getAttribute("[data-slide=year]", "aria-label")).toBe("Slide 1 of 8");
    expect(await page.$$eval(".bars i", (els) => els.length)).toBe(8);
    // the hidden slides are hidden from a screen reader too
    expect(await page.getAttribute("[data-slide=sports]", "aria-hidden")).toBe("true");
    expect(errors).toEqual([]);
  });

  it("leaves out the slides without data", async () => {
    const card: YearCard = {
      ...full,
      sports: [{ sport: "walking", sessions: 3, km: 5, hours: 0 }],
      biggestMonth: null,
      longest: null,
      bests: [],
      topWeekday: null,
      streaks: { days: null, weeks: null },
    };
    const { page, errors } = await openCard(cardFile(card));
    expect(await slides(page)).toEqual(["year", "summary"]);
    expect(await page.getAttribute("[data-slide=summary]", "aria-label")).toBe("Slide 2 of 2");
    expect(errors).toEqual([]);
  });

  it("leaves out the weekday slide when the weekdays are not 7", async () => {
    const { page } = await openCard(cardFile({ ...full, weekdays: [1, 2, 3] }));
    expect(await slides(page)).not.toContain("weekday");
  });

  it("shows the day streak when the year has no week streak, without the daily line", async () => {
    const card = { ...full, streaks: { days: full.streaks.days, weeks: null } };
    const { page } = await openCard(cardFile(card));
    const text = await page.$eval("[data-slide=streak]", (e) => e.textContent);
    expect(text).toContain("Days in a row with training");
    expect(text).not.toContain("Longest daily streak");
    expect(text).toContain("Most consistent");
  });

  it("shows the week streak and the longest daily streak when the year has both", async () => {
    const { page } = await openCard(cardFile({ ...full, consistentMonth: null }));
    const text = await page.$eval("[data-slide=streak]", (e) => e.textContent);
    expect(text).toContain("Weeks in a row with training");
    expect(text).toContain("Longest daily streak: 9 days");
    expect(text).not.toContain("Most consistent");
  });

  it("names a best's earlier time, or says it is the first of the year", async () => {
    const { page } = await openCard(cardFile());
    const rows = await page.$$eval("[data-slide=bests] .pr > div", (els) =>
      els.map((e) => e.textContent),
    );
    expect(rows).toEqual(["5 km22:10was 23:05", "10 km47:00first of the year"]);
  });

  it("shows a session without distance with its sport only", async () => {
    const card = { ...full, longest: { ...full.longest!, sport: "strengthTraining", km: null } };
    const { page } = await openCard(cardFile(card));
    expect(await page.$eval("[data-slide=longest] .sub", (e) => e.textContent)).toBe("Strength");
  });

  it("shows one slide that says so for a year without sessions", async () => {
    const card: YearCard = {
      ...full,
      totals: { sessions: null, activeDays: null, km: null, hours: null, ascentM: null },
    };
    const { page, errors } = await openCard(cardFile(card));
    expect(await slides(page)).toEqual(["empty"]);
    expect(await page.innerText("[data-slide=empty]")).toContain(
      "No sessions in the days of 2025 that this computer has.",
    );
    expect(errors).toEqual([]);
  });

  it("says which days the card covers, and hatches the months without data", async () => {
    const card: YearCard = {
      ...full,
      complete: false,
      covered: { from: "2025-03-01", to: "2025-11-30" },
      months: MONTHS.map((m, i) =>
        i < 2 || i === 11 ? { ...m, covered: "none", hours: null } : m,
      ),
      biggestMonth: { month: "2025-11", hours: 20 },
    };
    const { page } = await openCard(cardFile(card));
    expect(await page.$$eval(".cov", (els) => els.map((e) => e.textContent))).toEqual([
      "Mar 1 to Nov 30 only",
      "Mar 1 to Nov 30 only",
    ]);
    expect(await page.$$eval("[data-slide=month] s.none", (els) => els.length)).toBe(3);
    expect(await page.$$eval("[data-slide=month] s.top", (els) => els.length)).toBe(1);
  });

  it("shows no coverage badge on a complete year", async () => {
    const { page } = await openCard(cardFile());
    expect(await page.$(".cov")).toBeNull();
  });

  it("shows the distance in the units of the profile", async () => {
    const { page } = await openCard(cardFile(full, {}, { units: "statute_us" }));
    expect(await page.innerText("[data-slide=year] .grid2")).toContain("mi");
    const metric = await openCard(cardFile(full, {}, { units: "made up" }));
    expect(await metric.page.innerText("[data-slide=year] .grid2")).toContain("km");
  });

  it.each([
    ["no data block", null],
    ["a card of another version", { card: { ...full, v: 2 } }],
    ["a card without its lists", { card: { ...full, bests: undefined } }],
    ["a card without totals", { card: { ...full, totals: null } }],
  ])("shows an error for %s", async (_, data) => {
    let page = cardPage(template(), full, {}, {}).page;
    page = page.replace(/\/\* garmin-data:start \*\/[\s\S]*?\/\* garmin-data:end \*\//, () =>
      ["/* garmin-data:start */", JSON.stringify(data), "/* garmin-data:end */"].join(" "),
    );
    const file = join(dir, `card-${++n}.html`);
    writeFileSync(file, page);
    const opened = await openCard(file);
    expect(await opened.page.innerText(".error")).toBe("The year card could not open.");
    expect(await opened.page.$(".card")).toBeNull();
  });
});

describe("moving between the slides", () => {
  it("moves with the arrow keys and stops at both ends", async () => {
    const { page } = await openCard(cardFile());
    await page.keyboard.press("ArrowLeft");
    expect(await shown(page)).toBe("year");
    await page.keyboard.press("ArrowRight");
    expect(await shown(page)).toBe("sports");
    expect(await page.getAttribute("[data-slide=sports]", "aria-hidden")).toBe("false");
    expect(await page.$$eval(".bars i", (els) => els.map((e) => e.className))).toEqual([
      "done",
      "on",
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
    await page.keyboard.press("ArrowLeft");
    expect(await shown(page)).toBe("year");
    for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
    expect(await shown(page)).toBe("summary");
  });

  it("does not move with a modifier key or while the image window is open", async () => {
    const { page } = await openCard(cardFile());
    await page.keyboard.press("Alt+ArrowRight");
    await page.keyboard.press("Control+ArrowRight");
    await page.keyboard.press("Meta+ArrowRight");
    expect(await shown(page)).toBe("year");
    await page.click(".save-square");
    await page.waitForSelector("dialog[open]");
    await page.keyboard.press("ArrowRight");
    expect(await shown(page)).toBe("year");
  });

  it("does not move while a menu has the focus", async () => {
    const { page } = await openCard(cardFile(full, { languages: ["en", "it"] }));
    await page.focus("select[aria-label=Theme]");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowRight");
    expect(await shown(page)).toBe("year");
  });

  it("moves with a tap on the right or the left part of the card", async () => {
    const { page } = await openCard(cardFile());
    await page.click(".tap .next");
    await page.click(".tap .next");
    expect(await shown(page)).toBe("month");
    await page.click(".tap .prev");
    expect(await shown(page)).toBe("sports");
    expect(await page.getAttribute(".tap .next", "aria-label")).toBe("Next slide");
  });

  it("plays the slides on their own and stops on the last one", async () => {
    const { page } = await openCard(cardFile(), {});
    // a short slide time, read by the next slide's bar: the page's own is 5 s
    await page.$eval(".card", (e) => e.setAttribute("style", "--dur:60ms"));
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => shown(page), { timeout: 5000 }).toBe("summary");
    expect(await page.$$eval(".bars i", (els) => els.at(-1)?.className)).toBe("on");
  });

  it("pauses with the button and with the space bar", async () => {
    const { page } = await openCard(cardFile());
    expect(await page.innerText(".pause")).toBe("Pause");
    await page.click(".pause");
    expect(await page.$eval(".card", (e) => e.classList.contains("paused"))).toBe(true);
    expect(await page.innerText(".pause")).toBe("Play");
    // the space bar on the page toggles; on the focused button it presses the button only once
    await page.$eval(".pause", (e) => (e as HTMLElement).blur());
    await page.keyboard.press(" ");
    expect(await page.$eval(".card", (e) => e.classList.contains("paused"))).toBe(false);
    expect(await page.innerText(".pause")).toBe("Pause");
    await page.focus(".pause");
    await page.keyboard.press(" ");
    expect(await page.innerText(".pause")).toBe("Play");
  });

  it("pauses while the card is held, without moving to the next slide", async () => {
    const { page } = await openCard(cardFile());
    const box = (await page.$(".card"))!;
    const b = (await box.boundingBox())!;
    await page.mouse.move(b.x + b.width * 0.8, b.y + b.height / 2);
    await page.mouse.down();
    await expect.poll(() => page.$eval(".card", (e) => e.classList.contains("paused"))).toBe(true);
    await page.mouse.up();
    expect(await page.$eval(".card", (e) => e.classList.contains("paused"))).toBe(false);
    expect(await shown(page)).toBe("year");
    // a hold while paused leaves it paused
    await page.click(".pause");
    await page.mouse.move(b.x + b.width * 0.8, b.y + b.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(400);
    await page.mouse.up();
    expect(await page.$eval(".card", (e) => e.classList.contains("paused"))).toBe(true);
    expect(await shown(page)).toBe("year");
  });

  it("takes two quick taps as two taps, not as a hold", async () => {
    const { page } = await openCard(cardFile());
    const b = (await (await page.$(".card"))!.boundingBox())!;
    await page.mouse.move(b.x + b.width * 0.8, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(150);
    // the second press is short, but lasts past 300 ms from the first one
    await page.mouse.down();
    await page.waitForTimeout(200);
    await page.mouse.up();
    expect(await shown(page)).toBe("month");
    expect(await page.$eval(".card", (e) => e.classList.contains("paused"))).toBe(false);
  });
});

describe("saving the image", () => {
  it.each([
    [".save-story", "story", 1920],
    [".save-square", "square", 1080],
  ])("saves %s as a PNG of 1080 wide, and shows it", async (button, kind, height) => {
    const { page, errors } = await openCard(cardFile());
    const [download] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
    expect(download.suggestedFilename()).toBe(`garmin-year-2025-${kind}.png`);
    await page.waitForSelector("dialog[open]");
    await page.waitForFunction(
      () => document.querySelector<HTMLImageElement>("dialog img")?.complete,
    );
    const size = await page.$eval("dialog img", (e) => {
      const img = e as HTMLImageElement;
      return [img.naturalWidth, img.naturalHeight, img.alt];
    });
    expect(size).toEqual([1080, height, "2025 in one card"]);
    expect(await page.innerText("dialog p")).toContain("right-click or long-press");
    await page.click("dialog button");
    expect(await page.$("dialog[open]")).toBeNull();
    expect(errors).toEqual([]);
  });

  it.each([
    [false, ["Mar 1 to Nov 30 only"]],
    [true, []],
  ])(
    "draws the covered days on the image of a partial year only (complete %s)",
    async (complete, want) => {
      const card: YearCard = {
        ...full,
        complete,
        covered: { from: "2025-03-01", to: "2025-11-30" },
      };
      const { page } = await openCard(cardFile(card));
      // the texts drawn on the canvas
      await page.evaluate(() => {
        const w = window as unknown as { drawn: string[] };
        w.drawn = [];
        const fill = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
          w.drawn.push(text);
          return fill.call(this, text, ...rest);
        };
      });
      await Promise.all([page.waitForEvent("download"), page.click(".save-story")]);
      const drawn = await page.evaluate(() => (window as unknown as { drawn: string[] }).drawn);
      expect(drawn).toContain("2025");
      expect(drawn.filter((t) => t.endsWith(" only"))).toEqual(want);
    },
  );

  it("draws the image of a year without sessions", async () => {
    const card: YearCard = {
      ...full,
      sports: [],
      totals: { sessions: null, activeDays: null, km: null, hours: null, ascentM: null },
    };
    const { page, errors } = await openCard(cardFile(card));
    await Promise.all([page.waitForEvent("download"), page.click(".save-story")]);
    await page.waitForFunction(
      () => document.querySelector<HTMLImageElement>("dialog img")?.complete,
    );
    expect(await page.$eval("dialog img", (e) => (e as HTMLImageElement).naturalHeight)).toBe(1920);
    expect(errors).toEqual([]);
  });
});

describe("the menus", () => {
  it("shows the theme and language menus when the page has more than one of each", async () => {
    const { page } = await openCard(cardFile(full, { languages: ["en", "it"] }));
    expect(await page.$$eval(".ctl select", (els) => els.map((e) => e.ariaLabel))).toEqual([
      "Theme",
      "Language",
    ]);
    await page.selectOption("select[aria-label=Theme]", "paper");
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("paper");
    expect(await page.evaluate(() => localStorage.getItem("garmin-theme"))).toBe("paper");
  });

  it("keeps the shown slide when the language changes", async () => {
    const { page } = await openCard(cardFile(full, { languages: ["en", "it"] }));
    await page.keyboard.press("ArrowRight");
    await page.selectOption("select[aria-label=Language]", "it");
    expect(await page.evaluate(() => document.documentElement.lang)).toBe("it");
    expect(await shown(page)).toBe("sports");
    // a card text and a page text, both from the languages block
    expect(await page.innerText(".save-story")).toBe(CARD_BUILT_IN.it["card.saveStory"]);
    expect(await page.innerText(".slide.on")).toContain(BUILT_IN.it["type.running"]);
    expect(await page.evaluate(() => localStorage.getItem("garmin-lang"))).toBe("it");
  });

  it("shows no menu with one theme and one language, and drops English when not listed", async () => {
    const { page } = await openCard(cardFile(full, { themes: ["paper"], languages: ["it"] }));
    expect(await page.$$(".ctl select")).toHaveLength(0);
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("paper");
    expect(await page.evaluate(() => document.documentElement.lang)).toBe("it");
  });
});

describe("the built pages", () => {
  it("hold the card texts in the card page only, and only in English", () => {
    const card = template();
    const dashboard = readFileSync("dist/dashboard.html", "utf8");
    for (const key of ["card.yourYear", "card.saveHint", "card.made"] as const) {
      expect(card).toContain(cardEn[key]);
      expect(dashboard).not.toContain(cardEn[key]);
      for (const own of Object.values(CARD_BUILT_IN)) expect(card).not.toContain(own[key]);
    }
  });
});

describe("the size of the card", () => {
  it("fits the card and its controls in a phone screen", async () => {
    const { page } = await openCard(cardFile(), {
      reducedMotion: "reduce",
      viewport: { width: 390, height: 700 },
    });
    const fit = await page.evaluate(() => ({
      card: document.querySelector(".card")!.getBoundingClientRect(),
      ctl: document.querySelector(".ctl")!.getBoundingClientRect(),
      scroll: document.documentElement.scrollWidth,
    }));
    expect(fit.ctl.bottom).toBeLessThanOrEqual(700);
    expect(fit.card.right).toBeLessThanOrEqual(390);
    expect(fit.scroll).toBeLessThanOrEqual(390);
    expect(fit.card.height / fit.card.width).toBeCloseTo(16 / 9, 1);
  });

  it("shows the card at 420 wide on a large screen", async () => {
    const { page } = await openCard(cardFile(), {
      reducedMotion: "reduce",
      viewport: { width: 1280, height: 1100 },
    });
    expect(await page.$eval(".card", (e) => e.getBoundingClientRect().width)).toBe(420);
  });
});

/** The card page shown by the test host, as a host shows the showYearCard resource. */
async function inHost(
  blocks: unknown,
  download?: "saves" | "refuses",
  failure?: string,
): Promise<{ page: Page; frame: Frame; errors: string[] }> {
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" })
  ).newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.setContent("<!doctype html><body></body>");
  await page.addScriptTag({ content: host });
  await page.evaluate(
    ([html, b, f, d]) => window.showApp(html, b as Record<string, unknown> | null, undefined, f, d),
    [template(), blocks, failure, download] as const,
  );
  const frame = page.frames()[1];
  await frame.waitForSelector("main");
  // the link fallback, logged: a sandboxed frame takes no download
  await frame.evaluate(() => {
    const w = window as unknown as { links: string[] };
    w.links = [];
    HTMLAnchorElement.prototype.click = function () {
      w.links.push(this.download);
    };
  });
  return { page, frame, errors };
}

const blocks = () => cardPage(template(), full, {}, { units: "metric" }).blocks;
const links = (frame: Frame) =>
  frame.evaluate(() => (window as unknown as { links: string[] }).links);

describe("the card in the chat", () => {
  it("shows the card at its fixed width, and asks the host to save the image", async () => {
    const { page, frame, errors } = await inHost(blocks(), "saves");
    await frame.waitForSelector(".card");
    expect(await frame.evaluate(() => document.documentElement.classList.contains("chat"))).toBe(
      true,
    );
    expect(await frame.$eval(".card", (e) => e.getBoundingClientRect().width)).toBe(420);
    await frame.click(".save-story");
    await expect.poll(() => page.evaluate(() => window.hostLog.downloads.length)).toBe(1);
    const [file] = await page.evaluate(() => window.hostLog.downloads);
    expect(file.uri).toBe("file:///garmin-year-2025-story.png");
    expect(file.mimeType).toBe("image/png");
    expect(file.bytes).toBeGreaterThan(10_000);
    await frame.waitForSelector("dialog[open]");
    expect(await links(frame)).toEqual([]);
    // the host's sandbox has no allow-forms: the window still closes
    await frame.click("dialog[open] .close");
    await expect.poll(() => frame.$("dialog[open]")).toBeNull();
    // the host sizes the frame to the page
    await expect
      .poll(() => page.evaluate(() => window.hostLog.sizes.at(-1) ?? 0))
      .toBeGreaterThan(746);
    expect(errors).toEqual([]);
  });

  it("falls back to a link when the host does not offer to save a file", async () => {
    const { page, frame } = await inHost(blocks());
    await frame.waitForSelector(".card");
    await frame.click(".save-square");
    await expect.poll(() => links(frame)).toEqual(["garmin-year-2025-square.png"]);
    expect(await page.evaluate(() => window.hostLog.downloads)).toEqual([]);
  });

  it("falls back to a link when the host does not save the file", async () => {
    const { page, frame } = await inHost(blocks(), "refuses");
    await frame.waitForSelector(".card");
    await frame.click(".save-story");
    await expect.poll(() => links(frame)).toEqual(["garmin-year-2025-story.png"]);
    expect(await page.evaluate(() => window.hostLog.downloads)).toHaveLength(1);
  });

  it("shows the error of a failed call", async () => {
    const { frame } = await inHost(null, undefined, "Give a whole year from 2000 to 2026");
    await frame.waitForSelector(".error");
    expect(await frame.innerText(".error")).toBe(
      "The year card could not open. Give a whole year from 2000 to 2026",
    );
  });
});
