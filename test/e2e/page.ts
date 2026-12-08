import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContextOptions, chromium, type Page } from "playwright-core";
import { styled, withData, writeBlock } from "../../src/dashboard-page";
import type { Settings } from "../../src/page/settings";

/** The synthetic data of the page tests: generated, no real activity data. */
export const data = JSON.parse(readFileSync("test/fixtures/dashboard-data.json", "utf8"));

const dir = mkdtempSync(join(tmpdir(), "dashboard-e2e-"));
let n = 0;

/** A page file from the built template, filled like the server fills it. */
export function pageFile(
  blocks: {
    data?: unknown;
    layout?: unknown;
    widgets?: unknown;
    i18n?: unknown;
    settings?: Settings;
    refresh?: unknown;
  } = {},
): string {
  const s = blocks.settings ?? {};
  let page = styled(readFileSync("dist/dashboard.html", "utf8"), s);
  page = writeBlock(page, "layout", blocks.layout ?? null);
  page = writeBlock(page, "widgets", blocks.widgets ?? []);
  page = writeBlock(page, "i18n", blocks.i18n ?? {});
  page = writeBlock(page, "refresh", blocks.refresh ?? null);
  // a test that gives its own data block gets it as it is
  page =
    "data" in blocks
      ? writeBlock(withData(page, data, s, []), "data", blocks.data)
      : withData(page, data, s, ["Load <b>1.2"]);
  const file = join(dir, `page-${++n}.html`);
  writeFileSync(file, page);
  return file;
}

export interface Opened {
  page: Page;
  /** Page errors and console errors since the page opened. */
  errors: string[];
}

export async function open(
  browser: Browser,
  file: string,
  options: BrowserContextOptions & { hash?: string; init?: string } = {},
): Promise<Opened> {
  const { hash = "", init, ...contextOptions } = options;
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    ...contextOptions,
  });
  // a script that runs before the page script, e.g. to make localStorage throw
  if (init !== undefined) await context.addInitScript(init);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.goto(`file://${file}${hash}`);
  await page.waitForSelector("#app > *");
  return { page, errors };
}

export const launch = () => chromium.launch();

/** What is wrong with the rows of the bests slide of a year card, for `$eval`: a text wider than its
 * element (the old time ran out of its column), texts on each other, or a row out of the card. */
export function bestsProblems(slide: Element): string[] {
  const out: string[] = [];
  const range = document.createRange();
  // the bar at the foot of the slide (.slide::after) is 8 px high
  const floor = slide.getBoundingClientRect().bottom - 8;
  for (const row of slide.querySelectorAll(".pr > div")) {
    const what = row.textContent;
    const box = row.getBoundingClientRect();
    const els = [...row.children];
    const rects = els.map((e) => e.getBoundingClientRect());
    for (const [i, el] of els.entries()) {
      range.selectNodeContents(el);
      if (range.getBoundingClientRect().width > rects[i].width + 0.5)
        out.push(`${what}: ${el.tagName} too wide`);
      if (rects[i].left < box.left || rects[i].right > box.right)
        out.push(`${what}: ${el.tagName} out of row`);
      for (const [j, r] of rects.entries()) {
        const q = rects[i];
        const apart =
          q.right <= r.left || r.right <= q.left || q.bottom <= r.top || r.bottom <= q.top;
        if (j > i && !apart) out.push(`${what}: ${el.tagName} on ${els[j].tagName}`);
      }
    }
    if (box.bottom > floor) out.push(`${what}: below the card`);
  }
  return out;
}

/** Closes the pages of a test. Each test opens a new context, and open contexts stay in the browser
 * until it closes: the 300 tests of a file filled the 16 GB of the CI runner, which then stopped. */
export const closePages = (browser: Browser | undefined) =>
  Promise.all(browser?.contexts().map((c) => c.close()) ?? []);
