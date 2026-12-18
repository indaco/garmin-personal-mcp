import { defineConfig } from "vitest/config";

// The real commands, a real MCP client and the sign-in page in headless Chromium. Needs `pnpm build` in
// the folder above and here, openssl, and the browser: `npx playwright-core install --only-shell chromium`.
export default defineConfig({
  test: { include: ["test/e2e/*.e2e.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
});
