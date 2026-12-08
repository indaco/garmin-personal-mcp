/**
 * The frames of the card video. Each slide is measured once from the page's own slide (a snapshot),
 * then each frame replays the slide's CSS animations on a canvas: the video cannot drift from the
 * slides, and it needs no second layout.
 */
import { token } from "../page/theme";
import { barFill, countAt, LAYOUT_W, rise, SLIDE_S, VIDEO_H, VIDEO_W } from "./motion";

/** The elements that rise in (card.css `.anim`); a badge pops in. */
const RISE = ".big, .grid2 > div, .year, .badge, .sub";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Group {
  pop: boolean;
  delay: number;
  box: Box;
}

type Item = Box & { group: Group | null } & (
    | { kind: "rect"; radii: number[]; fill: string; grow: "x" | "y" | null }
    | { kind: "hatch"; colour: string }
    | { kind: "path"; d: string; stroke: string; width: number }
    | {
        kind: "text";
        text: string;
        rects: Box[];
        font: string;
        fill: string;
        spacing: string;
        count: { end: number; digits: number } | null;
        ellipsis: boolean;
      }
  );

export interface Shot {
  bg: string;
  foot: string;
  footH: number;
  items: Item[];
}

/** A colour that paints nothing. */
const clear = (c: string) => !c || c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);

/**
 * Measures one slide of the page: a copy laid out at the video's width, shown and still, off screen.
 * Its colours come from the slide on the page, because the copy is outside the page's card rules.
 * A `square` copy is as high as it is wide, for the square image (`.card.square` in the styles).
 */
export function snapshot(
  section: HTMLElement,
  num: (n: number, digits: number) => string,
  square = false,
): Shot {
  const stage = document.createElement("div");
  stage.className = square ? "card square" : "card";
  stage.style.cssText = `position:fixed;left:-20000px;top:0;width:${LAYOUT_W}px;box-shadow:none`;
  if (square) stage.style.height = `${LAYOUT_W}px`;
  const s = section.cloneNode(true) as HTMLElement;
  s.classList.add("on");
  s.classList.remove("anim");
  // a count-up caught midway: lay out its end value
  for (const el of s.querySelectorAll<HTMLElement>(".count")) {
    if (el.dataset.n) el.textContent = num(Number(el.dataset.n), Number(el.dataset.d));
  }
  stage.append(s);
  document.body.append(stage);
  const items: Item[] = [];
  try {
    const base = s.getBoundingClientRect();
    const rel = (r: DOMRect): Box => ({
      x: r.left - base.left,
      y: r.top - base.top,
      w: r.width,
      h: r.height,
    });
    const groups = new Map<Element, Group>();
    const groupOf = (el: Element): Group | null => {
      const g = el.closest(RISE);
      if (!g || !s.contains(g)) return null;
      let group = groups.get(g);
      if (!group) {
        const parent = g.parentElement!;
        const grid = parent.classList.contains("grid2");
        group = {
          pop: g.classList.contains("badge"),
          delay: grid ? [...parent.children].indexOf(g) * 0.1 : 0,
          box: rel(g.getBoundingClientRect()),
        };
        groups.set(g, group);
      }
      return group;
    };
    for (const el of s.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = rel(el.getBoundingClientRect());
      const group = groupOf(el);
      if (el.matches(".cols s.none")) {
        items.push({ kind: "hatch", ...r, group, colour: token("line") });
      } else if (!clear(cs.backgroundColor) && el.tagName !== "svg") {
        const radii = [
          cs.borderTopLeftRadius,
          cs.borderTopRightRadius,
          cs.borderBottomRightRadius,
          cs.borderBottomLeftRadius,
        ].map((p) => Math.min(parseFloat(p) || 0, r.h / 2, r.w / 2));
        const grow = el.matches(".split s") ? "x" : el.matches(".cols s") ? "y" : null;
        items.push({ kind: "rect", ...r, group, radii, fill: cs.backgroundColor, grow });
      }
      const bw = parseFloat(cs.borderBottomWidth);
      if (bw > 0 && !clear(cs.borderBottomColor)) {
        items.push({
          kind: "rect",
          ...r,
          y: r.y + r.h - bw,
          h: bw,
          group,
          radii: [0, 0, 0, 0],
          fill: cs.borderBottomColor,
          grow: null,
        });
      }
      const svg = el.closest("svg");
      if (el.tagName === "path" && svg) {
        items.push({
          kind: "path",
          ...rel(svg.getBoundingClientRect()),
          group,
          d: el.getAttribute("d") ?? "",
          stroke: cs.stroke === "none" ? cs.color : cs.stroke,
          width: parseFloat(cs.strokeWidth) || 1.4,
        });
      }
      for (const node of el.childNodes) {
        const text = node.nodeType === Node.TEXT_NODE ? node.textContent!.trim() : "";
        if (!text) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const e = el as HTMLElement;
        items.push({
          kind: "text",
          ...r,
          group,
          text,
          rects: [...range.getClientRects()].map(rel),
          font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
          fill: cs.color,
          spacing: cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing,
          count:
            e.classList.contains("count") && e.dataset.n
              ? { end: Number(e.dataset.n), digits: Number(e.dataset.d) }
              : null,
          ellipsis: cs.textOverflow === "ellipsis",
        });
      }
    }
  } finally {
    stage.remove();
  }
  // every slide has its own opaque background (card.css)
  const after = getComputedStyle(section, "::after");
  return {
    bg: getComputedStyle(section).backgroundColor,
    foot: after.backgroundColor,
    footH: parseFloat(after.height) || 8,
    items,
  };
}

/** The colours of the progress bars on top of the video. */
export interface Bars {
  track: string;
  fill: string;
}

/** Draws frame `k` s into slide `shown` of the video, `height` px high: the slide's animations, its foot and the bars. */
export function drawFrame(
  g: CanvasRenderingContext2D,
  shots: Shot[],
  shown: number,
  k: number,
  bars: Bars,
  num: (n: number, digits: number) => string,
  height = VIDEO_H,
): void {
  const shot = shots[shown];
  const scale = VIDEO_W / LAYOUT_W;
  const h = height / scale;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.globalAlpha = 1;
  g.fillStyle = shot.bg;
  g.fillRect(0, 0, LAYOUT_W, h);
  for (const it of shot.items) {
    g.save();
    if (it.group) {
      const p = rise(k, it.group.delay);
      g.globalAlpha = p;
      if (it.group.pop) {
        // card.css `pop`: from 0.6 and -12° to full size, round the badge's centre
        const { x, y, w, h: bh } = it.group.box;
        g.translate(x + w / 2, y + bh / 2);
        g.rotate((-12 * (1 - p) * Math.PI) / 180);
        g.scale(0.6 + 0.4 * p, 0.6 + 0.4 * p);
        g.translate(-(x + w / 2), -(y + bh / 2));
      } else g.translate(0, 18 * (1 - p));
    }
    paint(g, it, k, num);
    g.restore();
  }
  g.globalAlpha = 1;
  g.fillStyle = shot.foot;
  g.fillRect(0, h - shot.footH, LAYOUT_W, shot.footH);
  // the progress bars, as on the page: 12 px in, 4 px apart, 3 px high
  const n = shots.length;
  const bw = (LAYOUT_W - 24 - 4 * (n - 1)) / n;
  for (let b = 0; b < n; b++) {
    const x = 12 + b * (bw + 4);
    g.globalAlpha = 0.22;
    g.fillStyle = bars.track;
    g.beginPath();
    g.roundRect(x, 12, bw, 3, 2);
    g.fill();
    g.globalAlpha = 1;
    const f = barFill(b, shown, k);
    if (f > 0) {
      g.fillStyle = bars.fill;
      g.beginPath();
      g.roundRect(x, 12, bw * f, 3, 2);
      g.fill();
    }
  }
}

/**
 * A slide as a still image of 1080 × 1920, or 1080 × 1080 when `square`: the frame of the video where
 * every rise and count is done.
 */
export function drawStill(
  section: HTMLElement,
  num: (n: number, digits: number) => string,
  square = false,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = VIDEO_W;
  canvas.height = square ? VIDEO_W : VIDEO_H;
  const bars = { track: "transparent", fill: "transparent" };
  const shot = snapshot(section, num, square);
  drawFrame(canvas.getContext("2d")!, [shot], 0, SLIDE_S, bars, num, canvas.height);
  return canvas;
}

function paint(
  g: CanvasRenderingContext2D,
  it: Item,
  k: number,
  num: (n: number, digits: number) => string,
): void {
  if (it.kind === "rect") {
    let { x, y, w, h } = it;
    // card.css `bar` grows a split bar from the left, `col` a column from the bottom
    if (it.grow === "x") w *= rise(k);
    if (it.grow === "y") {
      const grown = h * rise(k);
      y += h - grown;
      h = grown;
    }
    g.fillStyle = it.fill;
    g.beginPath();
    g.roundRect(x, y, w, h, it.radii);
    g.fill();
  } else if (it.kind === "hatch") {
    // a month without data: the 45° hatch of card.css, 3 px lines 7 px apart
    g.beginPath();
    g.roundRect(it.x, it.y, it.w, it.h, [4, 4, 0, 0]);
    g.clip();
    g.strokeStyle = it.colour;
    g.lineWidth = 3;
    for (let d = -it.h; d < it.w + it.h; d += 7 * Math.SQRT2) {
      g.beginPath();
      g.moveTo(it.x + d, it.y + it.h);
      g.lineTo(it.x + d + it.h, it.y);
      g.stroke();
    }
  } else if (it.kind === "path") {
    g.translate(it.x, it.y);
    g.scale(it.w / 16, it.h / 16);
    g.strokeStyle = it.stroke;
    g.lineWidth = it.width;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.stroke(new Path2D(it.d));
  } else {
    g.font = it.font;
    g.fillStyle = it.fill;
    g.letterSpacing = it.spacing;
    g.textBaseline = "middle";
    const text = it.count ? num(countAt(it.count.end, k), it.count.digits) : it.text;
    const lines = it.rects.length > 1 ? wrap(g, text, it.w, it.rects.length) : [text];
    lines.forEach((line, i) => {
      const r = it.rects[i];
      g.fillText(line, r.x, r.y + r.h / 2, it.ellipsis ? it.w : undefined);
    });
  }
}

/** A text wrapped into at most `max` lines of `width`, as the page wrapped it; the last line keeps the rest. */
export function wrap(
  g: Pick<CanvasRenderingContext2D, "measureText">,
  text: string,
  width: number,
  max: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && lines.length < max - 1 && g.measureText(next).width > width + 0.5) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  lines.push(line);
  return lines;
}
