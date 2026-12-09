import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeAtomically } from "../src/tools";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

const realRename = (await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises"))
  .rename;
const platform = Object.getOwnPropertyDescriptor(process, "platform");

function onPlatform(p: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { value: p, configurable: true });
}

function fsError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

/** Lets the real file calls run until the first rename, or until the write ends without one. */
async function firstRename(write: Promise<void>): Promise<void> {
  const state = { settled: false };
  const mark = (): void => {
    state.settled = true;
  };
  write.then(mark, mark);
  while (vi.mocked(rename).mock.calls.length === 0 && !state.settled) {
    await new Promise((done) => setImmediate(done));
  }
}

const dirs: string[] = [];

function setup(): { dir: string; target: string } {
  const dir = mkdtempSync(join(tmpdir(), "garmin-write-"));
  dirs.push(dir);
  const target = join(dir, "page.html");
  writeFileSync(target, "old");
  return { dir, target };
}

beforeEach(() => {
  // only the wait is faked: the real file calls before the first rename still need real time
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
  vi.mocked(rename).mockReset();
  vi.mocked(rename).mockImplementation(realRename);
  if (platform) Object.defineProperty(process, "platform", platform);
});

describe("writeAtomically rename retry", () => {
  it("retries a held file on Windows and writes it", async () => {
    onPlatform("win32");
    const { dir, target } = setup();
    vi.mocked(rename)
      .mockRejectedValueOnce(fsError("EPERM"))
      .mockRejectedValueOnce(fsError("EPERM"));
    const p = writeAtomically(target, "new");
    await firstRename(p);
    await vi.runAllTimersAsync();
    await p;
    expect(rename).toHaveBeenCalledTimes(3);
    expect(readFileSync(target, "utf8")).toBe("new");
    expect(readdirSync(dir)).toEqual(["page.html"]);
  });

  it("gives up after 5 tries on Windows, throws the last error and removes the temp file", async () => {
    onPlatform("win32");
    const { dir, target } = setup();
    const last = Object.assign(new Error("try 5"), { code: "EBUSY" });
    vi.mocked(rename)
      .mockRejectedValueOnce(Object.assign(new Error("try 1"), { code: "EBUSY" }))
      .mockRejectedValueOnce(Object.assign(new Error("try 2"), { code: "EBUSY" }))
      .mockRejectedValueOnce(Object.assign(new Error("try 3"), { code: "EBUSY" }))
      .mockRejectedValueOnce(Object.assign(new Error("try 4"), { code: "EBUSY" }))
      .mockRejectedValueOnce(last);
    const p = writeAtomically(target, "new");
    const done = expect(p).rejects.toBe(last);
    await firstRename(p);
    await vi.runAllTimersAsync();
    await done;
    expect(rename).toHaveBeenCalledTimes(5);
    expect(readFileSync(target, "utf8")).toBe("old");
    expect(readdirSync(dir)).toEqual(["page.html"]);
  });

  it("waits 50, 100, 150 and 200 ms between tries", async () => {
    onPlatform("win32");
    const { target } = setup();
    vi.mocked(rename).mockRejectedValue(fsError("EACCES"));
    const p = writeAtomically(target, "new");
    const done = expect(p).rejects.toThrow("EACCES");
    await firstRename(p);
    const steps: [number, number][] = [
      [0, 1],
      [49, 1],
      [1, 2],
      [99, 2],
      [1, 3],
      [149, 3],
      [1, 4],
      [199, 4],
      [1, 5],
    ];
    for (const [ms, calls] of steps) {
      await vi.advanceTimersByTimeAsync(ms);
      expect(rename).toHaveBeenCalledTimes(calls);
    }
    await done;
  });

  it.each(["EPERM", "EBUSY", "EACCES"])("retries %s on Windows", async (code) => {
    onPlatform("win32");
    const { target } = setup();
    vi.mocked(rename).mockRejectedValueOnce(fsError(code));
    const p = writeAtomically(target, "new");
    await firstRename(p);
    await vi.runAllTimersAsync();
    await p;
    expect(rename).toHaveBeenCalledTimes(2);
    expect(readFileSync(target, "utf8")).toBe("new");
  });

  it("does not retry another error on Windows", async () => {
    onPlatform("win32");
    const { dir, target } = setup();
    const err = fsError("ENOENT");
    vi.mocked(rename).mockRejectedValueOnce(err);
    await expect(writeAtomically(target, "new")).rejects.toBe(err);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(readdirSync(dir)).toEqual(["page.html"]);
  });

  it.each(["darwin", "linux"] as const)("does not retry on %s", async (p) => {
    onPlatform(p);
    const { dir, target } = setup();
    const err = fsError("EPERM");
    vi.mocked(rename).mockRejectedValueOnce(err);
    await expect(writeAtomically(target, "new")).rejects.toBe(err);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(readdirSync(dir)).toEqual(["page.html"]);
  });

  it("does not retry an error without a code", async () => {
    onPlatform("win32");
    const { target } = setup();
    const err = new Error("x");
    vi.mocked(rename).mockRejectedValueOnce(err);
    await expect(writeAtomically(target, "new")).rejects.toBe(err);
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it("does not retry a thrown non-error", async () => {
    onPlatform("win32");
    const { target } = setup();
    vi.mocked(rename).mockRejectedValueOnce("EPERM");
    await expect(writeAtomically(target, "new")).rejects.toBe("EPERM");
    expect(rename).toHaveBeenCalledTimes(1);
  });
});

const modeOf = (f: string) => statSync(f).mode & 0o777;

// a page's readers change with its `shared` setting: only `force` may change the mode of an existing file
describe.skipIf(process.platform === "win32")("writeAtomically mode", () => {
  it("keeps the mode of an existing file, and force gives it the new mode", async () => {
    const { target } = setup();
    chmodSync(target, 0o644);
    await writeAtomically(target, "kept", 0o600);
    expect(modeOf(target)).toBe(0o644);
    await writeAtomically(target, "forced", 0o600, true);
    expect(modeOf(target)).toBe(0o600);
    expect(readFileSync(target, "utf8")).toBe("forced");
  });

  it("forces a file readable by others, as a page that starts being shared", async () => {
    const { target } = setup();
    chmodSync(target, 0o600);
    await writeAtomically(target, "x", 0o644, true);
    expect(modeOf(target)).toBe(0o644);
  });

  it("gives a file that does not exist yet the new mode, with or without force", async () => {
    const { dir } = setup();
    await writeAtomically(join(dir, "a.html"), "x", 0o644, true);
    await writeAtomically(join(dir, "b.html"), "x", 0o644);
    expect(modeOf(join(dir, "a.html"))).toBe(0o644);
    expect(modeOf(join(dir, "b.html"))).toBe(0o644);
  });

  it("forces the mode of the file behind a link and keeps the link", async () => {
    const { dir, target } = setup();
    const real = join(dir, "real.html");
    writeFileSync(real, "old");
    chmodSync(real, 0o644);
    rmSync(target);
    symlinkSync(real, target);
    await writeAtomically(target, "new", 0o600, true);
    expect(lstatSync(target).isSymbolicLink()).toBe(true);
    expect(modeOf(real)).toBe(0o600);
    expect(readFileSync(real, "utf8")).toBe("new");
    expect(readdirSync(dir).toSorted()).toEqual(["page.html", "real.html"]);
  });
});
