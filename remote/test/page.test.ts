import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { signInPage } from "../src/page.ts";

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const text = String(await signInPage("<b>& body", "abc"));
const site = read("site/styles/base.css");

/** The colours of a style, from its start or from the block for the dark theme. */
function colours(css: string, from: string): Record<string, string> {
  const start = css.indexOf(from);
  expect(start, from).toBeGreaterThan(-1);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]),
  );
}

/** The shapes of a drawing, without the differences of their layout. */
const shapes = (svg: string) =>
  [...svg.matchAll(/<(?:rect|circle|path)[^>]*>/g)].map((m) =>
    m[0].replace(/\s*\/?>/, "").replace(/\s+/g, " "),
  );

it.each([
  ["light", ":root {", ":root {"],
  ["dark", "(prefers-color-scheme: dark)", ':root[data-theme="dark"] {'],
])("has the colours of the website in the %s theme", (_, here, there) => {
  const own = colours(text, here);
  expect(Object.keys(own).length).toBeGreaterThan(5);
  expect(colours(site, there)).toMatchObject(own);
});

it("shows the logo of the project, in the header and the footer", () => {
  const logo = shapes(read("assets/logo.svg"));
  expect(logo).toHaveLength(4);
  expect(shapes(text)).toEqual([...logo, ...logo]);
});

it("loads nothing and runs nothing: a password is typed on this page", () => {
  expect(text).not.toMatch(/<(script|link|img|iframe|base)\b|@import|url\(|\son\w+=/i);
  // the policy of the page lets in only the style with the nonce
  expect(text.match(/<style[^>]*>/g)).toEqual(['<style nonce="abc">']);
  expect(text).not.toMatch(/\sstyle=/);
});

it("escapes a body that is text", () => {
  expect(text).toContain("&lt;b&gt;&amp; body");
});

it("opens the links of the footer beside the sign-in, and does not tell them where it is", () => {
  const links = text.match(/<a\b[^>]*>/g) ?? [];
  expect(links).toHaveLength(3);
  for (const link of links) {
    expect(link).toContain('href="https://github.com/indaco/garmin-personal-mcp');
    expect(link).toContain('target="_blank" rel="noreferrer"');
  }
  expect(text).toContain("no affiliation with Garmin");
});

/** How light a colour is, from 0 to 1. */
function lightness(colour: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const part = Number.parseInt(colour.slice(i, i + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast of two colours, as WCAG 2 counts it. */
function contrast(a: string, b: string): number {
  const [low, high] = [lightness(a), lightness(b)].toSorted((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

it("has text that is easy to read in both themes", () => {
  const light = colours(text, ":root {");
  const dark = { ...light, ...colours(text, "(prefers-color-scheme: dark)") };
  for (const c of [light, dark]) {
    for (const name of ["--ink", "--text", "--muted", "--link"]) {
      expect(contrast(c[name], c["--bg"]), name).toBeGreaterThan(4.5);
    }
    for (const field of ["--sky", "--amber", "--slate"]) {
      expect(contrast(c["--field-ink"], c[field]), field).toBeGreaterThan(4.5);
    }
    expect(contrast(c["--code-fg"], c["--field-ink"])).toBeGreaterThan(4.5);
  }
});

it("is a correct page without a nonce: an error outside the sign-in has no policy", async () => {
  const page = String(await signInPage("x", undefined));
  expect(page).toContain('<style nonce="">');
  expect(page).not.toContain("undefined");
});

it("tells a stranger no version", () => {
  expect(text).not.toMatch(/\bv?\d+\.\d+\.\d+\b/);
});
