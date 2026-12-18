import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardOutput, reason } from "../src/log.ts";

// what a parser quotes when an answer of Garmin is not complete
const health = '"restingHeartRate": 47';
const parseError = () => {
  try {
    return JSON.parse(`{${health}`) as Error;
  } catch (e) {
    return e as Error;
  }
};
const withStack = (stack: string | undefined) => Object.assign(new Error(health), { stack });

it("tells the type and the place of an error, without its text", () => {
  const e = parseError();
  expect(e.message).toContain("JSON");
  expect(reason(e)).toMatch(/^SyntaxError( [\w.-]+:\d+:\d+){1,3}$/);
});

it("tells the code of a system error", () => {
  const e = Object.assign(withStack(undefined), { code: "ECONNRESET" });
  expect(reason(e)).toBe("Error ECONNRESET");
});

it.each([
  [
    "a folder with the name of the user",
    "Error: x\n    at run (/Users/mario/app/main.js:4:15)",
    " main.js:4:15",
  ],
  ["a place without a function", "Error: x\n    at file:///srv/main.js:4:15", " main.js:4:15"],
  ["a folder of Windows", "Error: x\n    at run (C:\\Users\\mario\\main.js:4:15)", " main.js:4:15"],
  ["a place without a line number", "Error: x\n    at JSON.parse (<anonymous>)", ""],
  [
    "more than three places",
    `Error: x${[1, 2, 3, 4].map((n) => `\n    at f (a.js:${n}:9)`).join("")}`,
    " a.js:1:9 a.js:2:9 a.js:3:9",
  ],
  ["a text that looks like a place", "Error: slept until 2026:07:12\nweight.kg:71:3", ""],
  ["an empty stack", "", ""],
])("keeps only the file and the line: %s", (_, stack, places) => {
  expect(reason(withStack(stack))).toBe(`Error${places}`);
});

it.each([[health], [undefined], [null], [{ message: health }], [47]])(
  "shows nothing of a value that is not an error: %j",
  (value) => {
    expect(reason(value)).toBe("not an error object");
  },
);

describe("the output of the libraries", () => {
  const log = vi.fn<(line: string) => void>();
  const printed = vi.fn();
  const levels = ["debug", "info", "log", "warn", "error"] as const;
  const before = levels.map((level) => console[level]);
  const streams = [process.stdout, process.stderr];
  const writes = streams.map((s) => s.write);
  const exit = vi.spyOn(process, "exit");
  let listeners: NodeJS.UncaughtExceptionListener[];
  beforeEach(() => {
    vi.useFakeTimers();
    log.mockClear();
    printed.mockClear();
    for (const level of levels) console[level] = printed;
    for (const s of streams) s.write = printed;
    exit.mockReset().mockImplementation(() => undefined as never);
    listeners = process.listeners("uncaughtException");
    guardOutput(log);
  });
  afterEach(() => {
    levels.forEach((level, i) => (console[level] = before[i]!));
    streams.forEach((s, i) => (s.write = writes[i]!));
    process.stderr.removeAllListeners("error");
    for (const l of process.listeners("uncaughtException")) {
      if (!listeners.includes(l)) process.off("uncaughtException", l);
    }
    vi.useRealTimers();
  });

  it.each(["warn", "error"] as const)(
    "has a line without the text for console.%s",
    async (level) => {
      console[level](withStack(undefined));
      console[level](health);
      await vi.waitFor(() => expect(log).toHaveBeenCalledTimes(2));
      expect(log.mock.calls.flat()).toEqual([
        "a library reported: Error",
        "a library reported: not an error object",
      ]);
      expect(printed).not.toHaveBeenCalled();
    },
  );

  it.each(["debug", "info", "log"] as const)("has no line for console.%s", async (level) => {
    console[level](health);
    await vi.advanceTimersByTimeAsync(10);
    expect(log).not.toHaveBeenCalled();
    expect(printed).not.toHaveBeenCalled();
  });

  it.each([
    ["stdout", process.stdout],
    ["stderr", process.stderr],
  ])("has nothing that a library writes to %s without the console", (_, stream) => {
    expect(stream.write(health)).toBe(true);
    expect(printed).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("goes on when nobody reads the log any more", () => {
    expect(() => process.stderr.emit("error", new Error("EPIPE"))).not.toThrow();
  });

  it("has at most 60 such lines in a minute", async () => {
    for (let i = 0; i < 80; i++) console.error(withStack(undefined));
    await vi.advanceTimersByTimeAsync(10);
    expect(log).toHaveBeenCalledTimes(60);
  });

  it("stops the server after an error that nothing caught, without its text", () => {
    const added = process.listeners("uncaughtException").find((l) => !listeners.includes(l));
    added?.(withStack(undefined), "uncaughtException");
    expect(log.mock.calls).toEqual([["stopped: Error"]]);
    expect(exit).toHaveBeenCalledWith(1);
  });
});
