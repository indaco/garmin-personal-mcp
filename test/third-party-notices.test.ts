import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";

// A bump of a bundled package must not fail CI: the notices name no versions, so the file changes
// only when a package, a license text or a copyright line (for example a new year) changes.
const notices = readFileSync(new URL("../THIRD-PARTY-NOTICES.md", import.meta.url), "utf8");
const headings = notices.split(/\r?\n/).filter((l) => l.startsWith("## "));
const sections = notices.split(/^## /m).slice(1);

describe("THIRD-PARTY-NOTICES.md", () => {
  it("has no version in a heading, so a version bump does not change the file", () => {
    expect(headings.length).toBeGreaterThan(0);
    for (const h of headings) expect(h).not.toMatch(/\sv?\d+\.\d+\.\d+\S*$/);
  });

  it("has no version in the first line of an inlined notice", () => {
    expect(notices).not.toMatch(/^[^\n]+ v\d+\.\d+\.\d+$/m);
  });

  it("lists a package that two versions bring only one time", () => {
    expect(new Set(sections).size).toBe(sections.length);
  });

  it("has a section for the packages that the bundle needs", () => {
    expect(headings).toContain("## zod");
    expect(headings).toContain("## chart.js");
  });
});

describe("the script that writes the notices", () => {
  const script = fileURLToPath(new URL("../scripts/third-party-notices.mjs", import.meta.url));

  /** Runs the script on a bundle of these versions of one package, and gives the file it writes. */
  function write(licenses: Record<string, string>): string {
    const cwd = mkdtempSync(join(tmpdir(), "notices-"));
    onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
    const dirs = Object.entries(licenses).map(([version, license]) => {
      const dir = `node_modules/.pnpm/demo@${version}/node_modules/demo`;
      mkdirSync(join(cwd, dir), { recursive: true });
      writeFileSync(join(cwd, dir, "package.json"), '{"name":"demo","license":"MIT"}');
      writeFileSync(join(cwd, dir, "LICENSE"), license);
      return dir;
    });
    mkdirSync(join(cwd, "remote/dist"), { recursive: true });
    writeFileSync(
      join(cwd, "remote/dist/main.js"),
      dirs.map((d) => `//#region ${d}/index.js\n`).join(""),
    );
    execFileSync(process.execPath, [script, "remote"], { cwd });
    return readFileSync(join(cwd, "remote/THIRD-PARTY-NOTICES.md"), "utf8");
  }

  it.each([
    ["CRLF", "MIT\r\n\r\nCopyright A\r\n"],
    ["LF", "MIT\n\nCopyright A\n"],
    ["mixed", "MIT\r\n\nCopyright A"],
  ])("writes a license with %s line endings with LF", (_, license) => {
    const written = write({ "1.0.0": license });
    expect(written).toContain("```text\nMIT\n\nCopyright A\n```\n");
    expect(written).not.toContain("\r");
  });

  it("lists two versions one time when only the line endings of the license differ", () => {
    const written = write({ "1.0.0": "MIT\nCopyright A\n", "2.0.0": "MIT\r\nCopyright A\r\n" });
    expect(written.match(/^## demo$/gm)).toHaveLength(1);
  });
});
