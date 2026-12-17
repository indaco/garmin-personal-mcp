const pad = (n: number) => String(n).padStart(2, "0");
const offsetOf = (now: Date, timeZone?: string): string | undefined =>
  new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(now)
    .find((p) => p.type === "timeZoneName")?.value;

/** Whether the process runs in the zone `tz` names: Intl accepts more values than the system does. */
function works(tz: string, now: Date): boolean {
  if (tz === "UTC") return true;
  // shortcut: a name without "/" (JST, CET, UTC+2) is warned about, also when it works, because
  // the system and Intl often disagree on it; "europe/rome" is caught by the offset
  if (!tz.includes("/")) return false;
  try {
    return offsetOf(now, tz) === offsetOf(now);
  } catch {
    return false;
  }
}

/** The day that the server has, and a warning when `TZ` is not a zone name that the process uses. */
export function clock(tz: string | undefined, now = new Date()): string {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  let line = `the day is ${day} (${offsetOf(now)})`;
  if (tz && !works(tz, now)) {
    line += `. TZ=${JSON.stringify(tz)} is not a name such as Europe/Rome: the day can be wrong`;
  }
  return line;
}
