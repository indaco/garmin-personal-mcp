import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "./state.ts";

const PAGE = "garmin-dashboard.html";
// the pattern of #backup in src/dashboard-page.ts (the master): <page>.<ISO time with "-" for ":">.bak
const COPY = /^garmin-dashboard\.html\.(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z)\.bak$/;
const copyFile = (data: string, time: string) => join(data, `${PAGE}.${time}.bak`);

/** The time of each copy of the dashboard, the newest first. A missing folder has none. */
export function copies(data: string): string[] {
  if (!existsSync(data)) return [];
  return readdirSync(data)
    .flatMap((f) => COPY.exec(f)?.[1] ?? [])
    .toSorted()
    .toReversed();
}

/**
 * Puts the copy of `time` back as the dashboard. The page from before stays as a new copy, so this can be
 * undone; its time is returned, or undefined when there was no page.
 */
export function restore(data: string, time: string): string | undefined {
  // only a time that a file has: no path can come in
  if (!copies(data).includes(time)) throw new Error(`No copy has the time "${time}"`);
  const page = join(data, PAGE);
  const chosen = readFileSync(copyFile(data, time), "utf8"); // before a new copy can take its name
  // an empty copy (a full disk) would blank the dashboard: refuse it before anything changes
  if (chosen === "") throw new Error(`The copy of ${time} is empty`);
  let kept: string | undefined;
  if (existsSync(page)) {
    kept = new Date().toISOString().replaceAll(":", "-");
    replaceFile(copyFile(data, kept), readFileSync(page, "utf8"));
  }
  replaceFile(page, chosen);
  return kept;
}
