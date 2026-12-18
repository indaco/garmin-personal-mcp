import { defineConfig } from "tsdown";

// One file, as the main package. That package stays outside: it finds its prompts and pages by its own path.
export default defineConfig({
  entry: ["src/main.ts"],
  format: ["esm"],
  platform: "node",
  dts: false,
  fixedExtension: false,
  deps: { alwaysBundle: [/^(?!@indaco\/)/], neverBundle: [/^@indaco\//], onlyBundle: false },
});
