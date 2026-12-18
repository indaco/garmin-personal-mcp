import { defineConfig } from "tsdown";

/** Writes modules.json: the files in the page bundle. The minified bundle has no paths for the notices. */
const moduleList = {
  name: "module-list",
  generateBundle(_: unknown, bundle: Record<string, { type: string; moduleIds?: string[] }>) {
    const ids = Object.values(bundle).flatMap((c) =>
      c.type === "chunk" ? (c.moduleIds ?? []) : [],
    );
    (this as unknown as { emitFile(f: object): void }).emitFile({
      type: "asset",
      fileName: "modules.json",
      source: JSON.stringify(ids),
    });
  },
};

export default defineConfig([
  // One self-contained file: npx installs nothing but this package.
  {
    entry: ["src/index.ts"],
    format: ["esm"],
    platform: "node",
    dts: false,
    fixedExtension: false,
    // everything is bundled on purpose: no hint about bundled dependencies
    deps: { alwaysBundle: [/.*/], onlyBundle: false },
  },
  // The remote handler, for remote/, which serves it over HTTP with a login. The npm package leaves it out.
  {
    entry: ["src/remote.ts"],
    format: ["esm"],
    platform: "node",
    dts: false,
    clean: false,
    fixedExtension: false,
    deps: { alwaysBundle: [/.*/], onlyBundle: false },
  },
  // The dashboard page script, with Chart.js inside: scripts/build-template.mjs puts it into dist/dashboard.html.
  {
    entry: { page: "src/page/main.ts" },
    format: ["iife"],
    platform: "browser",
    outDir: "dist/page",
    dts: false,
    minify: true,
    // the license banners of the bundled libraries stay in the minified page
    outputOptions: { comments: { legal: true } },
    deps: { alwaysBundle: [/.*/], onlyBundle: false },
    plugins: [moduleList],
  },
  // The year card page script: scripts/build-template.mjs puts it into dist/year-card.html.
  {
    entry: { card: "src/card/main.ts" },
    format: ["iife"],
    platform: "browser",
    outDir: "dist/card",
    dts: false,
    minify: true,
    // Mediabunny inside: its module list goes to the notices, as the dashboard's
    deps: { alwaysBundle: [/.*/], onlyBundle: false },
    plugins: [moduleList],
  },
]);
