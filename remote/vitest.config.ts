import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/*.test.ts"],
    coverage: {
      provider: "v8",
      // paths from the root of the repository, as Codecov needs them
      reporter: ["text", ["lcov", { projectRoot: ".." }]],
      include: ["src/**/*.ts"],
      // the commands: the e2e tests run them as a user does
      exclude: ["src/main.ts"],
      thresholds: { statements: 100, functions: 100, lines: 100, branches: 98 },
    },
  },
});
