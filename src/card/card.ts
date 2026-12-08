/**
 * The year card page: story slides of one calendar year, and the same year drawn as a PNG to share.
 * It reads only the blocks the server wrote (or the chat sent), and makes no request.
 */
import type { YearCard } from "../year-card";
import { h } from "../page/dom";
import {
  addLanguages,
  CATALOGUES,
  formatter,
  LANGUAGE_NAMES,
  languageTexts,
  pickLang,
  translator,
  translatorOf,
} from "../page/i18n";
import type { Fmt, Key, Units } from "../page/i18n";
import { en } from "../page/i18n/en";
import { type CardKey, cardEn } from "./i18n/en";
import { colourToken, icon, iconPath } from "../page/icons";
import { downloadFile, inChat } from "../page/mcp-app";
import { readSettings, type Settings } from "../page/settings";
import { openingTheme, store, THEMES, themeKey, token } from "../page/theme";

/** How long a slide shows, in ms. */
export const SLIDE_MS = 5000;
const UNITS: readonly Units[] = ["metric", "statute_us", "statute_uk"];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The card of a data block, or null when the block is not a card this page can show. */
export function readCard(data: unknown): { card: YearCard; units: Units } | null {
  if (!isObject(data) || !isObject(data.card)) return null;
  const c = data.card;
  const lists = [c.sports, c.months, c.bests, c.weekdays];
  if (c.v !== 1 || typeof c.year !== "number" || !isObject(c.totals) || !isObject(c.streaks)) {
    return null;
  }
  if (!lists.every(Array.isArray)) return null;
  const units = UNITS.find((u) => u === data.units) ?? "metric";
  // the server writes this shape; a hand-edited file that keeps v 1 keeps its shape too
  return { card: c as unknown as YearCard, units };
}

/** A text of the card: its own (card.*), or one it shares with the dashboard page. */
type T = (key: Key | CardKey, params?: Record<string, string | number>) => string;

const isCardKey = (key: string): key is CardKey => Object.hasOwn(cardEn, key);

/** The card texts of each language of the languages block; English is in the script. */
const CARD_TEXTS: Record<string, Partial<Record<CardKey, string>>> = {};

/** The page and card translators of a language as one. */
function cardTranslator(lang: string): T {
  const page = translator(lang);
  const own = translatorOf(lang, CARD_TEXTS[lang] ?? cardEn, cardEn);
  return (key, params) => (isCardKey(key) ? own(key, params) : page(key, params));
}

/** A sport by its page name ("Run"), else by its Garmin key. */
function sportName(t: T, sport: string): string {
  const key = `type.${sport}`;
  return Object.hasOwn(en, key) ? t(key as Key) : sport;
}

interface View {
  card: YearCard;
  t: T;
  fmt: Fmt;
  lang: string;
}

const monthName = (lang: string, month: string, style: "long" | "short") =>
  new Intl.DateTimeFormat(lang, { month: style, timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
// 2024-01-01 is a Monday: the card's weekdays are Monday first
const dayName = (lang: string, i: number, style: "long" | "short") =>
  new Intl.DateTimeFormat(lang, { weekday: style, timeZone: "UTC" }).format(
    new Date(Date.UTC(2024, 0, 1 + i)),
  );

/** A number that counts up from 0 when its slide shows; `data-n` holds the end value. */
function counter(n: number | null, v: View, digits = 0): HTMLElement {
  return h(
    "span",
    { class: "count", "data-n": n ?? "", "data-d": digits },
    v.fmt.num(n ?? undefined, digits),
  );
}

const badge = (name: string) => h("span", { class: "badge" }, icon(name));
const head = (name: string, text: string) =>
  h("div", { class: "head" }, badge(name), h("h2", {}, text));
const sportStyle = (sport: string) => `--sc:var(--${colourToken(sport)})`;
const hoursOf = (v: View, hours: number | null | undefined) => v.fmt.num(hours ?? undefined, 0);

function coverage(v: View): HTMLElement | false {
  const c = v.card.covered;
  if (v.card.complete || !c) return false;
  return h(
    "span",
    { class: "cov" },
    v.t("card.partial", { from: v.fmt.day(c.from), to: v.fmt.day(c.to) }),
  );
}

interface Slide {
  id: string;
  /** A colour token. */
  colour: string;
  body: () => (Node | false)[];
}

const figure = (n: Node, label: string) =>
  h("div", {}, h("div", { class: "n" }, n), h("div", { class: "l" }, label));

/** A theme token's colour for the canvas, grey when the page has no such token. */
const col = (name: string) => token(name) || "#888";

/** A menu of the options, left out when there is only one. */
const select = (
  label: string,
  value: string,
  options: [string, string][],
  on: (v: string) => void,
) =>
  options.length > 1
    ? h(
        "select",
        {
          "aria-label": label,
          onChange: (e: Event) => on((e.target as HTMLSelectElement).value),
        },
        ...options.map(([id, name]) => h("option", { value: id, selected: id === value }, name)),
      )
    : false;

/** The slides that the card has data for, in order; a slide without data is left out. */
export function slidesOf(v: View): Slide[] {
  const { card, t, fmt, lang } = v;
  const tot = card.totals;
  if (!tot.sessions) {
    return [
      {
        id: "empty",
        colour: "accent",
        body: () => [
          h("div", { class: "year" }, String(card.year)),
          h("div", { class: "grow" }),
          h("p", { class: "sub" }, t("card.empty", { year: card.year })),
        ],
      },
    ];
  }
  const slides: Slide[] = [];
  const km = tot.km === null ? null : fmt.to.dist(tot.km);
  slides.push({
    id: "year",
    colour: "accent",
    body: () => [
      h("div", { class: "sub" }, t("card.yourYear")),
      h("div", { class: "year" }, String(card.year)),
      coverage(v),
      h("div", { class: "grow" }),
      h(
        "div",
        { class: "grid2" },
        figure(counter(tot.hours, v), t("card.hours")),
        figure(counter(tot.sessions, v), t("card.sessions")),
        figure(counter(tot.activeDays, v), t("card.activeDays")),
        figure(counter(km, v), fmt.unit.dist),
      ),
    ],
  });
  const sports = card.sports.filter((s) => (s.hours ?? 0) > 0).slice(0, 6);
  if (sports.length > 0) {
    const most = sports[0].hours ?? 1;
    slides.push({
      id: "sports",
      colour: colourToken(sports[0].sport),
      body: () => [
        head(sports[0].sport, t("card.sports")),
        h("div", { class: "grow" }),
        h(
          "div",
          { class: "split" },
          ...sports.map((s) =>
            h(
              "div",
              { style: sportStyle(s.sport) },
              icon(s.sport),
              h("span", {}, sportName(t, s.sport)),
              h("s", { style: `width:${Math.max(4, ((s.hours ?? 0) / most) * 100)}%` }),
              h("em", {}, `${hoursOf(v, s.hours)} h`),
            ),
          ),
        ),
        h("div", { class: "grow" }),
      ],
    });
  }
  const big = card.biggestMonth;
  if (big && card.months.length > 0) {
    const most = Math.max(...card.months.map((m) => m.hours ?? 0), 1);
    slides.push({
      id: "month",
      colour: "accent",
      body: () => [
        head("year", t("card.bigMonth")),
        h("div", { class: "big hl" }, monthName(lang, big.month, "long")),
        h("div", { class: "sub" }, `${hoursOf(v, big.hours)} ${t("card.hours")}`),
        h("div", { class: "grow" }),
        h(
          "div",
          { class: "cols months" },
          ...card.months.map((m) =>
            h(
              "span",
              {},
              m.covered === "none"
                ? h("s", { class: "none" })
                : h("s", {
                    class: m.month === big.month ? "top" : undefined,
                    style: `height:${((m.hours ?? 0) / most) * 100}%`,
                  }),
              monthName(lang, m.month, "short").slice(0, 1),
            ),
          ),
        ),
      ],
    });
  }
  const { weeks, days } = card.streaks;
  if (weeks || days) {
    const main = weeks ?? days!;
    const m = card.consistentMonth;
    slides.push({
      id: "streak",
      colour: "warn",
      body: () => [
        head("hiit", t(weeks ? "card.weeksRow" : "card.daysRow")),
        h("div", { class: "big hl" }, counter(main.length, v)),
        h(
          "div",
          { class: "sub" },
          t("card.range", { from: fmt.day(main.from), to: fmt.day(main.to) }),
        ),
        h("div", { class: "grow" }),
        weeks && days
          ? h("p", {}, t("card.longestDaily", { days: t("yr.days", { n: days.length }) }))
          : false,
        m
          ? h(
              "p",
              {},
              t("card.consistent", {
                month: monthName(lang, m.month, "long"),
                n: m.activeDays,
                days: m.days,
              }),
            )
          : false,
      ],
    });
  }
  const long = card.longest;
  if (long) {
    slides.push({
      id: "longest",
      colour: colourToken(long.sport),
      body: () => [
        head(long.sport, t("card.longest")),
        h("div", { class: "grow" }),
        h("div", { class: "big hl" }, fmt.hms(long.hours * 3600)),
        h(
          "div",
          { class: "sub" },
          [sportName(t, long.sport), long.km === null ? "" : fmt.dist(long.km)]
            .filter(Boolean)
            .join(" · "),
        ),
        h("div", { class: "foot" }, fmt.longDay(long.date)),
        h("div", { class: "grow" }),
      ],
    });
  }
  if (card.bests.length > 0) {
    slides.push({
      id: "bests",
      colour: "running",
      body: () => [
        head("running", t("card.bests")),
        h("div", { class: "grow" }),
        h(
          "div",
          { class: "pr" },
          ...card.bests.map((b) =>
            h(
              "div",
              {},
              h("span", {}, t(`d.${b.distance}` as Key)),
              h("b", {}, b.time),
              h("small", {}, b.beat ? t("card.beat", { time: b.beat }) : t("card.first")),
            ),
          ),
        ),
        h("div", { class: "grow" }),
      ],
    });
  }
  if (card.topWeekday !== null && card.weekdays.length === 7) {
    const most = Math.max(...card.weekdays, 1);
    const top = card.topWeekday;
    slides.push({
      id: "weekday",
      colour: "accent",
      body: () => [
        head("year", t("card.favDay")),
        h("div", { class: "big hl" }, dayName(lang, top, "long")),
        card.topTimeOfDay ? h("div", { class: "sub" }, t(`card.tod.${card.topTimeOfDay}`)) : false,
        h("div", { class: "grow" }),
        h(
          "div",
          { class: "cols days" },
          ...card.weekdays.map((n, i) =>
            h(
              "span",
              {},
              h("s", {
                class: i === top ? "top" : undefined,
                style: `height:${(n / most) * 100}%`,
              }),
              dayName(lang, i, "short"),
            ),
          ),
        ),
      ],
    });
  }
  slides.push({
    id: "summary",
    colour: "accent",
    body: () => [
      h("div", { class: "sub" }, t("card.summary", { year: card.year })),
      stripe(card),
      coverage(v),
      h("div", { class: "grow" }),
      h(
        "div",
        { class: "grid2" },
        figure(document.createTextNode(fmt.num(tot.hours ?? undefined)), t("card.hours")),
        figure(document.createTextNode(fmt.num(tot.sessions ?? undefined)), t("card.sessions")),
        figure(document.createTextNode(fmt.num(tot.activeDays ?? undefined)), t("card.activeDays")),
        figure(document.createTextNode(fmt.num(km ?? undefined)), fmt.unit.dist),
      ),
      h("div", { class: "grow" }),
      h("div", { class: "foot" }, t("card.made")),
    ],
  });
  return slides;
}

/** The sports as one bar, each by its share of the hours. */
function stripe(card: YearCard): HTMLElement {
  const total = card.sports.reduce((s, x) => s + (x.hours ?? 0), 0);
  return h(
    "div",
    { class: "stripe", "aria-hidden": "true" },
    ...card.sports
      .filter((s) => (s.hours ?? 0) > 0)
      .map((s) =>
        h("i", { style: `${sportStyle(s.sport)};width:${((s.hours ?? 0) / total) * 100}%` }),
      ),
  );
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Counts each `.count` of a slide up to its value, in about 0.8 s. */
function countUp(slide: Element, fmt: Fmt): void {
  if (reduced()) return;
  for (const el of slide.querySelectorAll<HTMLElement>(".count")) {
    const end = Number(el.dataset.n);
    if (el.dataset.n === "" || !Number.isFinite(end)) continue;
    const digits = Number(el.dataset.d);
    const start = performance.now();
    const step = (now: number) => {
      const f = Math.min(1, (now - start) / 800);
      el.textContent = fmt.num(end * (1 - (1 - f) ** 3), digits);
      if (f < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

/** The PNG of the card: 1080 × 1920 for a story, 1080 × 1080 for a square post. */
export function drawCard(v: View, square: boolean): HTMLCanvasElement {
  const { card, t, fmt } = v;
  const W = 1080;
  const H = square ? 1080 : 1920;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d");
  if (!g) return canvas;
  const font = getComputedStyle(document.body).fontFamily || "sans-serif";
  g.fillStyle = col("bg");
  g.fillRect(0, 0, W, H);
  // the sports as one stripe on top
  const sports = card.sports.filter((s) => (s.hours ?? 0) > 0);
  const total = sports.reduce((s, x) => s + (x.hours ?? 0), 0);
  let x = 0;
  for (const s of sports) {
    const w = ((s.hours ?? 0) / total) * W;
    g.fillStyle = col(colourToken(s.sport));
    g.fillRect(x, 0, w, 24);
    x += w;
  }
  const text = (s: string, px: number, weight: number, colour: string, tx: number, ty: number) => {
    g.font = `${weight} ${px}px ${font}`;
    g.fillStyle = col(colour);
    g.fillText(s, tx, ty, W - tx - 80);
  };
  const pad = 80;
  let y = square ? 150 : 220;
  text(t("card.yourYear"), 44, 500, "muted", pad, y);
  y += square ? 230 : 300;
  text(String(card.year), square ? 260 : 340, 300, "accent", pad - 12, y);
  if (!card.complete && card.covered) {
    y += 70;
    text(
      t("card.partial", { from: fmt.day(card.covered.from), to: fmt.day(card.covered.to) }),
      36,
      500,
      "warn",
      pad,
      y,
    );
  }
  const km = card.totals.km === null ? undefined : fmt.to.dist(card.totals.km);
  const figures: [string, string][] = [
    [fmt.num(card.totals.hours ?? undefined), t("card.hours")],
    [fmt.num(card.totals.sessions ?? undefined), t("card.sessions")],
    [fmt.num(card.totals.activeDays ?? undefined), t("card.activeDays")],
    [fmt.num(km), fmt.unit.dist],
  ];
  y += square ? 140 : 200;
  figures.forEach(([n, label], i) => {
    const fx = pad + (i % 2) * 470;
    const fy = y + Math.floor(i / 2) * (square ? 170 : 210);
    text(n, square ? 96 : 120, 800, "text", fx, fy);
    text(label, 38, 500, "muted", fx, fy + 56);
  });
  y += square ? 340 : 480;
  // the top sports with their icons, drawn from the same paths as the page's icons
  const rows = sports.slice(0, square ? 0 : 4);
  for (const s of rows) {
    const c = col(colourToken(s.sport));
    g.save();
    g.translate(pad, y - 48);
    g.scale(4, 4);
    g.strokeStyle = c;
    g.lineWidth = 1.4;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.stroke(new Path2D(iconPath(s.sport)));
    g.restore();
    text(sportName(t, s.sport), 48, 600, "text", pad + 96, y);
    g.font = `800 48px ${font}`;
    g.fillStyle = c;
    g.textAlign = "right";
    g.fillText(`${fmt.num(s.hours ?? undefined)} h`, W - pad, y);
    g.textAlign = "left";
    y += 100;
  }
  text(t("card.made"), 32, 500, "muted", pad, H - 70);
  return canvas;
}

/** Saves the PNG: through the host in the chat when it offers it, else as a link download; always shows it. */
async function save(v: View, square: boolean, dialog: HTMLDialogElement): Promise<void> {
  const url = drawCard(v, square).toDataURL("image/png");
  const name = `garmin-year-${v.card.year}-${square ? "square" : "story"}.png`;
  const img = dialog.querySelector("img")!;
  img.src = url;
  img.alt = v.t("card.summary", { year: v.card.year });
  dialog.showModal();
  // the chat blocks a link download: the host saves the file when it offers that; else a link, which a
  // frame that allows downloads (the website demo) or a browser tab takes
  const saved =
    inChat() && (await downloadFile(name, "image/png", url.slice(url.indexOf(",") + 1)));
  if (!saved) h("a", { href: url, download: name }).click();
}

interface Blocks {
  data?: unknown;
  languages?: unknown;
  settings?: unknown;
}

/** Shows the card page from its blocks. */
export function showCard(blocks: Blocks): void {
  const app = document.getElementById("app")!;
  const read = readCard(blocks.data);
  if (!read) {
    app.replaceChildren(h("main", {}, h("p", { class: "error" }, cardEn["card.failed"])));
    return;
  }
  const settings: Settings = readSettings(blocks.settings);
  addLanguages(blocks.languages);
  for (const [code, own] of languageTexts(blocks.languages, cardEn)) CARD_TEXTS[code] = own;
  if (settings.languages && !settings.languages.includes("en")) delete LANGUAGE_NAMES.en;
  const root = document.documentElement;
  root.dataset.theme = openingTheme(settings, store.get("garmin-theme"));
  let choice = store.get("garmin-lang") ?? settings.language ?? "auto";
  const state = { at: 0, paused: false };

  const render = () => {
    let lang = pickLang(choice, navigator.languages ?? [navigator.language]);
    if (!(lang in LANGUAGE_NAMES) || !(lang in CATALOGUES)) lang = Object.keys(LANGUAGE_NAMES)[0];
    root.lang = lang;
    const v: View = {
      card: read.card,
      t: cardTranslator(lang),
      fmt: formatter(lang, read.units),
      lang,
    };
    const { t } = v;
    document.title = t("card.title");
    const slides = slidesOf(v);
    state.at = Math.min(state.at, slides.length - 1);
    const bars = h(
      "div",
      { class: "bars", "aria-hidden": "true" },
      ...slides.map(() => h("i", {}, h("b"))),
    );
    const views = slides.map((s, i) =>
      h(
        "section",
        {
          class: `slide${i % 2 ? " alt" : ""}`,
          "data-slide": s.id,
          style: `--c:var(--${s.colour})`,
          role: "group",
          "aria-roledescription": "slide",
          "aria-label": t("card.slide", { n: i + 1, total: slides.length }),
        },
        ...s.body(),
      ),
    );
    const cardEl = h(
      "div",
      { class: "card", style: `--dur:${SLIDE_MS}ms` },
      bars,
      ...views,
      h(
        "div",
        { class: "tap" },
        h("button", {
          type: "button",
          class: "prev",
          "aria-label": t("card.prev"),
          onClick: () => go(state.at - 1),
        }),
        h("button", {
          type: "button",
          class: "next",
          "aria-label": t("card.next"),
          onClick: () => go(state.at + 1),
        }),
      ),
    );
    const pause = h("button", {
      type: "button",
      class: "pause",
      onClick: () => setPaused(!state.paused),
    });
    // a button, not a form: a sandbox without allow-forms (the website demo, the chat) drops a submit
    const close = h("button", { type: "button", class: "close" }, t("card.close"));
    const dialog = h(
      "dialog",
      {},
      h("img", { alt: "" }),
      h("p", {}, t("card.saveHint")),
      h("div", {}, close),
    );
    close.addEventListener("click", () => dialog.close());
    const themes = THEMES.filter(({ id }) => !settings.themes || settings.themes.includes(id));
    const controls = h(
      "div",
      { class: "ctl" },
      pause,
      h(
        "button",
        { type: "button", class: "main save-story", onClick: () => void save(v, false, dialog) },
        t("card.saveStory"),
      ),
      h(
        "button",
        { type: "button", class: "save-square", onClick: () => void save(v, true, dialog) },
        t("card.saveSquare"),
      ),
      select(
        t("menu.theme"),
        root.dataset.theme ?? "",
        themes.map(({ id }) => [id, t(themeKey(id))]),
        (id) => {
          root.dataset.theme = id;
          store.set("garmin-theme", id);
        },
      ),
      select(t("menu.language"), lang, Object.entries(LANGUAGE_NAMES), (code) => {
        choice = code;
        store.set("garmin-lang", code);
        render();
      }),
    );
    app.replaceChildren(h("main", {}, h("div", { class: "stage" }, cardEl), controls, dialog));

    function setPaused(p: boolean): void {
      state.paused = p;
      cardEl.classList.toggle("paused", p);
      pause.textContent = t(p ? "card.play" : "card.pause");
    }
    function go(i: number): void {
      if (i < 0 || i >= slides.length) return;
      state.at = i;
      views.forEach((s, n) => {
        s.classList.toggle("on", n === i);
        s.classList.remove("anim");
        s.setAttribute("aria-hidden", String(n !== i));
      });
      [...bars.children].forEach((b, n) => {
        b.className = n < i ? "done" : n === i ? "on" : "";
        // a new element restarts the fill animation
        b.replaceChildren(h("b"));
      });
      const now = views[i];
      void now.offsetWidth;
      now.classList.add("anim");
      countUp(now, v.fmt);
    }
    // the fill of the shown slide's bar ends: the next slide; the last one stays
    bars.addEventListener("animationend", () => go(state.at + 1));
    // a press longer than a tap pauses until it ends, and does not change the slide
    let pressed = 0;
    let held = false;
    // one timer per press: the timer of an earlier tap must not mark the next press held
    let timer = 0;
    cardEl.addEventListener("pointerdown", () => {
      pressed = performance.now();
      held = false;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!pressed) return;
        held = true;
        cardEl.classList.add("paused");
      }, 300);
    });
    const release = () => {
      pressed = 0;
      clearTimeout(timer);
      if (held) cardEl.classList.toggle("paused", state.paused);
    };
    cardEl.addEventListener("pointerup", release);
    cardEl.addEventListener("pointercancel", release);
    cardEl.addEventListener(
      "click",
      (e) => {
        if (!held) return;
        held = false;
        e.stopPropagation();
      },
      true,
    );
    keys.go = go;
    keys.at = () => state.at;
    keys.toggle = () => setPaused(!state.paused);
    setPaused(state.paused);
    go(state.at);
  };

  document.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]") || e.altKey || e.ctrlKey || e.metaKey) return;
    // the arrow keys of a menu change its choice, not the slide
    if (e.target instanceof HTMLSelectElement) return;
    if (e.key === "ArrowRight") keys.go(keys.at() + 1);
    else if (e.key === "ArrowLeft") keys.go(keys.at() - 1);
    else if (
      e.key === " " &&
      (e.target === document.body || e.target === document.documentElement)
    ) {
      e.preventDefault();
      keys.toggle();
    } else return;
  });
  render();
}

/** The keys act on the card that shows now; render sets these. */
const keys: { go: (i: number) => void; at: () => number; toggle: () => void } = {
  go: () => {},
  at: () => 0,
  toggle: () => {},
};
