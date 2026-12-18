import { appendFileSync, chmodSync, mkdirSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Past this size the log moves to `<file>.1`, replacing the one before, and a new log starts. */
const MAX_BYTES = 1_000_000;

/** The folder of the server log and the refresh log, relative to the home folder. */
export const LOG_DIR = ".cache/garmin-personal-mcp";

/** Make an existing path private; a failure must not stop the line from being written. */
function tighten(path: string, mode: number): void {
  try {
    const st = statSync(path, { throwIfNoEntry: false });
    if (st && (st.mode & 0o077) !== 0) chmodSync(path, mode);
  } catch {
    // keep going: the line is more important than the mode
  }
}

// stdio transport: stdout carries MCP messages only, so the log goes to a file.
export function log(level: "INFO" | "WARN", message: string): void {
  const file = join(homedir(), LOG_DIR, "garmin-personal-mcp.log");
  try {
    // the log can hold health data: only the user may read it
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      // an older version made the folder and the log readable by others; the folder also covers refresh.log and the .1 file
      tighten(dirname(file), 0o700);
      tighten(file, 0o600);
    }
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) {
      renameSync(file, `${file}.1`);
    }
    // a path from a caller can have line breaks: they must not make a line that looks real
    const line = message.replace(/\p{Cc}+/gu, " ");
    appendFileSync(file, `${new Date().toISOString()} ${level} ${line}\n`, { mode: 0o600 });
  } catch {
    // a log that cannot be written must never break the server
  }
}
