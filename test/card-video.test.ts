import { describe, expect, it } from "vitest";
import {
  barFill,
  bezier,
  countAt,
  FPS,
  frameAt,
  LAYOUT_W,
  rise,
  SLIDE_S,
  VIDEO_H,
  VIDEO_W,
} from "../src/card/motion";
import { postLinks, videoName } from "../src/card/share";
import { BRANDS, UI_ICONS } from "../src/card/ui-icons";
import { wrap } from "../src/card/draw";

/** One coordinate of a cubic Bézier from (0, 0) to (1, 1) at t. */
const of = (t: number, p1: number, p2: number) =>
  3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3;

/** The y of a cubic Bézier at time x, found by bisection on t. */
function bisect(x1: number, y1: number, x2: number, y2: number, x: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (of(mid, x1, x2) < x) lo = mid;
    else hi = mid;
  }
  return of(lo, y1, y2);
}

describe("the video timing", () => {
  it("is a 9:16 story at 30 fps, 3 s per slide, laid out at the card's widest", () => {
    expect([VIDEO_W, VIDEO_H, FPS, SLIDE_S, LAYOUT_W]).toEqual([1080, 1920, 30, 3, 420]);
    expect(VIDEO_H / VIDEO_W).toBe(16 / 9);
  });

  it("follows a CSS cubic-bezier: the ends, a known point and a curve that only grows", () => {
    const linear = bezier(0, 0, 1, 1);
    expect(linear(0.3)).toBeCloseTo(0.3, 6);
    // against a bisection of the curve, at several times
    const card = bezier(0.2, 0.8, 0.2, 1);
    for (const x of [0.05, 0.2, 0.5, 0.9])
      expect(card(x)).toBeCloseTo(bisect(0.2, 0.8, 0.2, 1, x), 6);
    expect([card(-1), card(0), card(1), card(2)]).toEqual([0, 0, 1, 1]);
    const steps = Array.from({ length: 101 }, (_, i) => card(i / 100));
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThanOrEqual(steps[i - 1]);
    // a fast start: most of the way in the first third
    expect(card(1 / 3)).toBeGreaterThan(0.8);
  });

  it("rises in 0.7 s after its delay, and stays up", () => {
    expect(rise(0)).toBe(0);
    expect(rise(0.7)).toBe(1);
    expect(rise(2.9)).toBe(1);
    expect(rise(0.35)).toBeGreaterThan(0.5);
    expect(rise(0.35)).toBeLessThan(1);
    // the second figure of a grid starts 0.1 s later
    expect(rise(0.1, 0.1)).toBe(0);
    expect(rise(0.8, 0.1)).toBe(1);
    expect(rise(0.45, 0.1)).toBe(rise(0.35));
  });

  it("counts a number up in 0.8 s with an ease-out cubic", () => {
    expect(countAt(463, 0)).toBe(0);
    expect(countAt(463, -1)).toBe(0);
    expect(countAt(463, 0.4)).toBeCloseTo(463 * 0.875, 6);
    expect(countAt(463, 0.8)).toBe(463);
    expect(countAt(463, 2)).toBe(463);
    expect(countAt(0, 0.4)).toBe(0);
  });

  it("fills the bars before the shown slide, the shown one over its 3 s, none after it", () => {
    expect(barFill(0, 2, 0)).toBe(1);
    expect(barFill(3, 2, 2.9)).toBe(0);
    expect(barFill(2, 2, 0)).toBe(0);
    expect(barFill(2, 2, 1.5)).toBe(0.5);
    expect(barFill(2, 2, 3)).toBe(1);
    expect(barFill(2, 2, 9)).toBe(1);
  });

  it("gives each frame its slide and its time in the slide", () => {
    expect(frameAt(0)).toEqual({ slide: 0, k: 0 });
    expect(frameAt(89)).toEqual({ slide: 0, k: 89 / 30 });
    expect(frameAt(90)).toEqual({ slide: 1, k: 0 });
    expect(frameAt(8 * 90 - 1)).toEqual({ slide: 7, k: 89 / 30 });
  });
});

describe("the share links", () => {
  it("open the post page of each site with the text, encoded", () => {
    expect(postLinks("My 2025 training year")).toEqual([
      {
        brand: "whatsapp",
        name: "WhatsApp",
        colour: "#25D366",
        url: "https://wa.me/?text=My%202025%20training%20year",
      },
      {
        brand: "x",
        name: "X",
        colour: null,
        url: "https://x.com/intent/post?text=My%202025%20training%20year",
      },
      {
        brand: "threads",
        name: "Threads",
        colour: null,
        url: "https://www.threads.com/intent/post?text=My%202025%20training%20year",
      },
      {
        brand: "bluesky",
        name: "Bluesky",
        colour: "#1185FE",
        url: "https://bsky.app/intent/compose?text=My%202025%20training%20year",
      },
    ]);
  });

  it("cannot add a parameter or leave the site through the text", () => {
    const text = "a&url=https://evil.example/#x?y=1 ' \" < l'année";
    for (const { url } of postLinks(text)) {
      const u = new URL(url);
      expect(u.searchParams.get("text")).toBe(text);
      expect([...u.searchParams.keys()]).toEqual(["text"]);
      expect(u.hash).toBe("");
      expect(u.protocol).toBe("https:");
    }
  });

  it("name the video after its year and its type", () => {
    expect(videoName(2025, "video/mp4")).toBe("garmin-year-2025.mp4");
    expect(videoName(2025, "video/webm")).toBe("garmin-year-2025.webm");
  });

  it("have a brand mark for each site", () => {
    for (const { brand } of postLinks(""))
      expect(BRANDS[brand]).toMatch(/^M[\d\s.,MmLlHhVvCcSsQqTtAaZz-]+$/);
  });
});

describe("the control icons", () => {
  it("are path data only", () => {
    for (const d of Object.values(UI_ICONS)) expect(d).toMatch(/^M[\d\s.,MmLlHhVvCcSsQqTtAaZz-]+$/);
    expect(Object.keys(UI_ICONS).toSorted()).toEqual([
      "globe",
      "image",
      "layout",
      "palette",
      "pause",
      "play",
      "share",
      "square",
      "story",
      "video",
    ]);
  });
});

describe("the wrap of a text in the video", () => {
  // each character 10 wide, a space included
  const g = { measureText: (t: string) => ({ width: t.length * 10 }) as TextMetrics };

  it("breaks between words, as the page did, into the lines the page had", () => {
    expect(wrap(g, "one two three four", 75, 2)).toEqual(["one two", "three four"]);
    expect(wrap(g, "one two three four", 75, 3)).toEqual(["one two", "three", "four"]);
    // the line fits up to half a pixel over, as a rounded page width
    expect(wrap(g, "one two", 70.5, 2)).toEqual(["one two"]);
    expect(wrap(g, "one two", 69.4, 2)).toEqual(["one", "two"]);
  });

  it("keeps the rest on the last line, and a long word whole", () => {
    expect(wrap(g, "a b c d e", 15, 2)).toEqual(["a", "b c d e"]);
    expect(wrap(g, "extraordinary word", 30, 2)).toEqual(["extraordinary", "word"]);
    expect(wrap(g, "one", 5, 1)).toEqual(["one"]);
    expect(wrap(g, "one  two", 100, 2)).toEqual(["one two"]);
  });
});
