import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copies, restore } from "../src/copies.ts";

const A = "2026-12-01T10-00-00.000Z";
const B = "2026-12-03T10-00-00.000Z";
const NOW = "2026-12-17T08-30-00.000Z";
let data = "";
const put = (name: string, text: string) => writeFileSync(join(data, name), text);
const read = (name: string) => readFileSync(join(data, name), "utf8");

beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), "copies-"));
  vi.useFakeTimers({ now: new Date("2026-12-17T08:30:00.000Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

it("lists the times of the copies, the newest first, and nothing else", () => {
  put(`garmin-dashboard.html.${A}.bak`, "a");
  put(`garmin-dashboard.html.${B}.bak`, "b");
  put("garmin-dashboard.html", "now");
  put("garmin-dashboard.html.bak", "local server");
  put(`garmin-year-2026.html.${A}.bak`, "other page");
  put(`garmin-dashboard.html.${A}.bak.tmp`, "x");
  put("garmin-dashboard.html.not-a-time.bak", "x");
  expect(copies(data)).toEqual([B, A]);
});

it("has no copy in an empty or a missing folder", () => {
  expect(copies(data)).toEqual([]);
  expect(copies(join(data, "missing"))).toEqual([]);
});

it("puts a copy back, keeps the page from before as a new copy, and keeps the chosen copy", () => {
  put("garmin-dashboard.html", "current");
  put(`garmin-dashboard.html.${A}.bak`, "old");
  expect(restore(data, A)).toBe(NOW);
  expect(read("garmin-dashboard.html")).toBe("old");
  expect(read(`garmin-dashboard.html.${NOW}.bak`)).toBe("current");
  expect(read(`garmin-dashboard.html.${A}.bak`)).toBe("old");
  // it can be undone
  expect(restore(data, NOW)).toBeDefined();
  expect(read("garmin-dashboard.html")).toBe("current");
});

it("restores when there is no current page, and keeps no copy of it", () => {
  put(`garmin-dashboard.html.${A}.bak`, "old");
  expect(restore(data, A)).toBeUndefined();
  expect(read("garmin-dashboard.html")).toBe("old");
  expect(readdirSync(data).toSorted()).toEqual([
    "garmin-dashboard.html",
    `garmin-dashboard.html.${A}.bak`,
  ]);
});

it.skipIf(process.platform === "win32")("writes private files", () => {
  put("garmin-dashboard.html", "current");
  put(`garmin-dashboard.html.${A}.bak`, "old");
  restore(data, A);
  for (const f of ["garmin-dashboard.html", `garmin-dashboard.html.${NOW}.bak`]) {
    expect(statSync(join(data, f)).mode & 0o777, f).toBe(0o600);
  }
});

it.each([B, "../x", "", "garmin-dashboard.html", `../${A}`])(
  "refuses the time %j and changes nothing",
  (time) => {
    put("garmin-dashboard.html", "current");
    put(`garmin-dashboard.html.${A}.bak`, "old");
    mkdirSync(join(data, "x"));
    const before = readdirSync(data).toSorted();
    expect(() => restore(data, time)).toThrow(`No copy has the time "${time}"`);
    expect(readdirSync(data).toSorted()).toEqual(before);
    expect(read("garmin-dashboard.html")).toBe("current");
  },
);

it("refuses an empty copy, and changes nothing", () => {
  put("garmin-dashboard.html", "current");
  put(`garmin-dashboard.html.${A}.bak`, "");
  const before = readdirSync(data).toSorted();
  expect(() => restore(data, A)).toThrow(`The copy of ${A} is empty`);
  expect(readdirSync(data).toSorted()).toEqual(before);
  expect(read("garmin-dashboard.html")).toBe("current");
});
