/** The timing of the card video: the slides' CSS animations as numbers, for each frame. */

/** Seconds per slide in the video. */
export const SLIDE_S = 3;
export const FPS = 30;
/** The video size: a 9:16 story, as the slides. */
export const VIDEO_W = 1080;
export const VIDEO_H = 1920;
/** The slide width the video lays out at, in CSS pixels: the card's widest. */
export const LAYOUT_W = 420;

// the terms of a cubic Bézier coordinate with end points 0 and 1
const a = (p1: number, p2: number) => 1 - 3 * p2 + 3 * p1;
const b = (p1: number, p2: number) => 3 * p2 - 6 * p1;
const c = (p1: number) => 3 * p1;
const at = (t: number, p1: number, p2: number) => ((a(p1, p2) * t + b(p1, p2)) * t + c(p1)) * t;
const slope = (t: number, p1: number, p2: number) =>
  3 * a(p1, p2) * t * t + 2 * b(p1, p2) * t + c(p1);

/**
 * A CSS `cubic-bezier` timing function: progress for a time fraction, both 0 to 1. The x of the curve
 * must grow all the way (the card's curve does): Newton's method divides by its slope.
 */
export function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    // Newton's method for the curve's t at time x
    let t = x;
    for (let i = 0; i < 8; i++) t -= (at(t, x1, x2) - x) / slope(t, x1, x2);
    return at(t, y1, y2);
  };
}

/** The card's `rise`, `bar`, `col` and `pop` easing (card.css). */
const ease = bezier(0.2, 0.8, 0.2, 1);

/** The progress of an animation of 0.7 s that starts `delay` s after the slide shows, at `k` s. */
export const rise = (k: number, delay = 0) => ease(Math.min(1, Math.max(0, (k - delay) / 0.7)));

/** A count-up number at `k` s: 0.8 s with an ease-out cubic, as `countUp` on the page. */
export function countAt(end: number, k: number): number {
  const f = Math.min(1, Math.max(0, k / 0.8));
  return end * (1 - (1 - f) ** 3);
}

/** The fill of progress bar `bar` while slide `shown` is `k` s in: full before it, empty after. */
export function barFill(bar: number, shown: number, k: number): number {
  if (bar < shown) return 1;
  if (bar > shown) return 0;
  return Math.min(1, Math.max(0, k / SLIDE_S));
}

/** The slide and its time (s) of video frame `f`. */
export function frameAt(f: number): { slide: number; k: number } {
  const per = SLIDE_S * FPS;
  return { slide: Math.floor(f / per), k: (f % per) / FPS };
}
