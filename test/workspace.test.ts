import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A `minimumReleaseAgeExclude` entry lifts pnpm's release-age cooldown for one version. An entry for
 * a version that the lockfile no longer resolves does nothing, and it would lift the cooldown again
 * if that version came back. So every entry must name a version that the lockfile resolves.
 */

const file = (name: string) => new URL(`../${name}`, import.meta.url);

/** Every `name@version` token of the file, wherever it stands: a name without a version has none. */
function exclusions(): string[] {
  if (!existsSync(file("pnpm-workspace.yaml"))) return [];
  const text = readFileSync(file("pnpm-workspace.yaml"), "utf8");
  return [...text.matchAll(/@?[a-z0-9][\w.-]*(?:\/[\w.-]+)?@\d[\w.+-]*/gi)].map((m) => m[0]);
}

describe("pnpm-workspace.yaml", () => {
  it("keeps no release-age exclusion for a version that the lockfile does not resolve", () => {
    const lock = readFileSync(file("pnpm-lock.yaml"), "utf8");
    const stale = exclusions().filter(
      (entry) =>
        !new RegExp(`^ {2}'?${entry.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}'?:`, "m").test(lock),
    );
    expect(stale).toEqual([]);
  });
});
