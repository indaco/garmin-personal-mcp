import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { log } from "../src/log";

// passes through, so one test can make the chmod of an old log fail
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, chmodSync: vi.fn(actual.chmodSync) };
});

let home: string;
const dir = () => join(home, ".cache/garmin-personal-mcp");
const mode = (p: string) => statSync(p).mode & 0o777;
const logFile = () => join(home, ".cache/garmin-personal-mcp/garmin-personal-mcp.log");

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "garmin-home-"));
  // homedir() reads HOME on macOS and Linux, USERPROFILE on Windows
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("log", () => {
  it("appends a timestamped line to the log file", () => {
    log("INFO", "first");
    log("WARN", "second");
    const lines = readFileSync(logFile(), "utf8").trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z INFO first$/);
    expect(lines[1]).toMatch(/ WARN second$/);
  });

  it("keeps a message with line breaks on one line: a caller must not write a false line", () => {
    log("INFO", "401 from /x\r\n2026-01-01T00:00:00.000Z INFO false\u001b[31m");
    const text = readFileSync(logFile(), "utf8");
    expect(text.trimEnd()).not.toMatch(/\p{Cc}/u);
  });

  it("moves a log over 1 MB to .1 and starts a new one", () => {
    log("INFO", "start");
    writeFileSync(logFile(), "x".repeat(1_000_001));
    writeFileSync(`${logFile()}.1`, "older");
    log("INFO", "after");
    expect(readFileSync(logFile(), "utf8")).toMatch(/ INFO after\n$/);
    expect(statSync(`${logFile()}.1`).size).toBe(1_000_001);
  });

  it("keeps a log of 1 MB or less", () => {
    log("INFO", "start");
    writeFileSync(logFile(), "x".repeat(1_000_000));
    log("INFO", "after");
    expect(existsSync(`${logFile()}.1`)).toBe(false);
    expect(statSync(logFile()).size).toBeGreaterThan(1_000_000);
  });

  it("never throws when the log cannot be written", () => {
    mkdirSync(join(home, ".cache"));
    chmodSync(join(home, ".cache"), 0o500);
    expect(() => log("WARN", "lost")).not.toThrow();
    chmodSync(join(home, ".cache"), 0o700);
  });

  // health data in logs must not be readable by other local users
  describe.skipIf(process.platform === "win32")("privacy", () => {
    it("creates a fresh log folder with mode 700 and the log with mode 600", () => {
      log("INFO", "first");
      expect(mode(dir())).toBe(0o700);
      expect(mode(logFile())).toBe(0o600);
    });

    it("makes a log of mode 644 from an older version mode 600", () => {
      mkdirSync(dir(), { recursive: true });
      writeFileSync(logFile(), "old\n");
      chmodSync(logFile(), 0o644);
      log("INFO", "after");
      expect(mode(logFile())).toBe(0o600);
      expect(readFileSync(logFile(), "utf8")).toMatch(/^old\n.* INFO after\n$/);
    });

    it("makes an existing folder of mode 755 mode 700, and so refresh.log and the .1 file unreadable by others", () => {
      mkdirSync(dir(), { recursive: true });
      for (const f of ["refresh.log", "garmin-personal-mcp.log.1"]) {
        writeFileSync(join(dir(), f), "old\n");
        chmodSync(join(dir(), f), 0o644);
      }
      chmodSync(dir(), 0o755);
      log("INFO", "x");
      expect(mode(dir())).toBe(0o700);
      expect(mode(logFile())).toBe(0o600);
      // without the folder's x bit for others, the mode of the files inside does not matter
      expect(mode(dir()) & 0o077).toBe(0);
    });

    it("keeps a log of mode 600 as it is", () => {
      log("INFO", "a");
      log("INFO", "b");
      expect(mode(logFile())).toBe(0o600);
    });

    it("makes a rotated .1 file and the new log mode 600, also from a 644 log", () => {
      log("INFO", "start");
      writeFileSync(logFile(), "x".repeat(1_000_001));
      chmodSync(logFile(), 0o644);
      log("INFO", "after");
      expect(mode(`${logFile()}.1`)).toBe(0o600);
      expect(mode(logFile())).toBe(0o600);
    });

    it("still logs the line when the chmod of an old log fails", () => {
      mkdirSync(dir(), { recursive: true });
      writeFileSync(logFile(), "old\n");
      chmodSync(logFile(), 0o644);
      vi.mocked(chmodSync).mockImplementationOnce(() => {
        throw new Error("EPERM");
      });
      expect(() => log("WARN", "kept")).not.toThrow();
      expect(readFileSync(logFile(), "utf8")).toMatch(/^old\n.* WARN kept\n$/);
    });

    it("still logs the line when the chmod of an old folder fails", () => {
      mkdirSync(dir(), { recursive: true });
      chmodSync(dir(), 0o755);
      vi.mocked(chmodSync).mockImplementationOnce(() => {
        throw new Error("EPERM");
      });
      expect(() => log("WARN", "kept")).not.toThrow();
      expect(readFileSync(logFile(), "utf8")).toMatch(/ WARN kept\n$/);
    });
  });
});
