import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { clock } from "../src/clock.ts";

const src = new URL("../src/clock.ts", import.meta.url).href;

/** `clock` in a process with a fixed `TZ`: the zone of a process is fixed at its start. */
const run = (tz: string, time: string): string =>
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { clock } from ${JSON.stringify(src)};
       console.log(clock(process.env.TZ, new Date(${JSON.stringify(time)})));`,
    ],
    { env: { ...process.env, TZ: tz }, encoding: "utf8" },
  ).trim();

const WARN = "is not a name such as Europe/Rome: the day can be wrong";

describe("clock in a process with a fixed TZ", () => {
  it.each<[string, string, string]>([
    // the day of the zone, not the UTC day
    ["Pacific/Kiritimati", "2026-07-01T12:00:00Z", "the day is 2026-07-02 (GMT+14:00)"],
    ["America/Los_Angeles", "2026-07-01T03:00:00Z", "the day is 2026-06-30 (GMT-07:00)"],
    ["Europe/Rome", "2026-07-01T12:00:00Z", "the day is 2026-07-01 (GMT+02:00)"],
    ["Etc/GMT-2", "2026-07-01T12:00:00Z", "the day is 2026-07-01 (GMT+02:00)"],
  ])("%s at %s: no warning", (tz, time, line) => {
    expect(run(tz, time)).toBe(line);
  });

  it("UTC: the offset is GMT or GMT+00:00, by the version of Node, and there is no warning", () => {
    expect(run("UTC", "2026-07-01T12:00:00Z")).toMatch(/^the day is 2026-07-01 \(GMT(\+00:00)?\)$/);
  });

  it.each(["JST", "+09:00", "UTC+2", "Europe/Rom", '"Europe/Rome"'])(
    "warns for %j, with the value as text",
    (tz) => {
      const line = run(tz, "2026-07-01T12:00:00Z");
      expect(line).toContain(`TZ=${JSON.stringify(tz)} ${WARN}`);
    },
  );
});

describe("clock in this process", () => {
  // the zone of the machine is not known: only what does not depend on it
  const now = new Date(2026, 11, 5, 12);

  it("pads the month and the day", () => {
    expect(clock(undefined, now)).toMatch(/^the day is 2026-12-05 \(GMT/);
    expect(clock(undefined, new Date(2026, 0, 5, 12))).toContain("2026-01-05");
  });

  it.each([undefined, "", "UTC"])("does not warn for %j", (tz) => {
    expect(clock(tz, now)).not.toContain("TZ=");
  });

  it.each(["Europe/Rom", '"Europe/Rome"', "JST", "+09:00"])("warns for %j", (tz) => {
    expect(clock(tz, now)).toContain(WARN);
  });

  it("uses the current time without a second argument", () => {
    expect(clock(undefined)).toMatch(/^the day is \d{4}-\d\d-\d\d /);
  });

  it("warns for a name that Intl knows but with another case or offset than the process", () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // Pacific/Kiritimati and Pacific/Pago_Pago are 25 hours apart: one of them is not the process zone
    const other = zone === "Pacific/Kiritimati" ? "Pacific/Pago_Pago" : "Pacific/Kiritimati";
    expect(clock(other, now)).toContain(WARN);
  });
});
