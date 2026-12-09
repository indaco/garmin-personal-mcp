// Writes dist/dashboard.html, the page template that writeDashboard fills, and dist/year-card.html, the
// page that showYearCard fills: each an HTML shell with its styles and script inline, so the page works
// offline from a single file.
import { withPageCodeId } from "./page-code-id.mjs";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const scriptOf = (dir) =>
  readFileSync(`${dir}/${readdirSync(dir).find((f) => f.endsWith(".js"))}`, "utf8");
// no comments, and no whitespace that the browser does not need
const minify = (css) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};,>])\s*/g, "$1")
    .trim();
const styles = readFileSync("src/page/styles.css", "utf8");
// the year card shares the theme tokens of the dashboard: the part from their comment to the page styles
const from = styles.indexOf("/* Theme tokens.");
const to = styles.indexOf("/* Page */");
if (from < 0 || to < from)
  throw new Error("styles.css: the theme tokens are not between their markers");
// the home-screen icon of a page saved on a phone: iOS takes only a PNG, Android the 192 px icon
const png = `data:image/png;base64,${readFileSync("assets/logo-192.png").toString("base64")}`;
const touchIcon = `<link rel="apple-touch-icon" href="${png}" />\n    <link rel="icon" sizes="192x192" href="${png}" />`;

function build(template, css, script, withId) {
  if (/<\/script/i.test(script) || /<\/style/i.test(css)) {
    throw new Error("a page script or style contains a closing tag: it cannot be inlined");
  }
  const page = readFileSync(template, "utf8")
    .replace("<!--touch-icon-->", () => touchIcon)
    .replace("<!--style-->", () => `<style>${css}</style>`)
    .replace("<!--script-->", () => `<script>\n${script}</script>`);
  // the id is the hash of the finished page, so any change to the script, styles or shell gives another id
  return withId ? withPageCodeId(page) : page;
}

// the style sheets of the year card, in the order of STYLES (src/card/styles.ts) without classic:
// test/year-card.test.ts keeps this list in step
const STYLE_IDS = ["poster", "track", "mono", "topo", "scoreboard", "bauhaus", "watch"];
const cardStyles = ["src/card/card.css", ...STYLE_IDS.map((id) => `src/card/styles/${id}.css`)]
  .map((f) => readFileSync(f, "utf8"))
  .join("");
const pages = [
  // the dashboard keeps its page code id and lists its modules (Chart.js) for the notices
  ["dist/dashboard.html", "src/page/template.html", minify(styles), "dist/page", true],
  [
    "dist/year-card.html",
    "src/card/template.html",
    minify(styles.slice(from, to) + cardStyles),
    "dist/card",
    false,
  ],
];
const modules = [];
for (const [out, template, css, dir, dashboard] of pages) {
  const page = build(template, css, scriptOf(dir), dashboard);
  writeFileSync(out, page);
  // the page script lives only inside the page; the module list is for the notices, which remove it
  modules.push(...JSON.parse(readFileSync(`${dir}/modules.json`, "utf8")));
  rmSync(dir, { recursive: true });
  console.log(`${out} written (${Math.round(page.length / 1024)} KB)`);
}
// both pages' modules, for the notices
writeFileSync("dist/page-modules.json", JSON.stringify(modules));
