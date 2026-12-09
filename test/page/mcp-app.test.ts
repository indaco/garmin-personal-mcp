import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The host side of the frame: what the page posts to it, and how the host answers. */
interface Frame {
  parent: { postMessage: ReturnType<typeof vi.fn> };
  onMessage?: (e: { source: unknown; data: unknown }) => void;
  onClick?: (e: { target: unknown; preventDefault: () => void }) => void;
  resize?: () => void;
  height: number;
  root: { style: { height: string } };
}

let frame: Frame;

/** A fresh copy of the module: its request ids, replies and screen state start over. */
async function load() {
  vi.resetModules();
  return import("../../src/page/mcp-app");
}

/** The messages that the page posted to the host, without the jsonrpc field. */
const sent = () =>
  frame.parent.postMessage.mock.calls.map(([m]) => {
    const { jsonrpc: _, ...rest } = m as Record<string, unknown>;
    return rest;
  });

/** A message from the host, as postMessage delivers it. */
const fromHost = (m: object) =>
  frame.onMessage!({ source: frame.parent, data: { jsonrpc: "2.0", ...m } });

/** Lets the promise callbacks of the module run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

const blocks = { data: { weeks: 4 }, layout: null, widgets: [], languages: {}, i18n: {} };

/** connect, then the host answers ui/initialize with this context. */
async function connected(hostContext: object = {}) {
  const m = await load();
  const show = vi.fn();
  const fail = vi.fn();
  m.connect(show, fail);
  fromHost({ id: 1, result: { protocolVersion: "2026-01-26", hostContext } });
  await settle();
  frame.parent.postMessage.mockClear();
  return { ...m, show, fail };
}

beforeEach(() => {
  frame = {
    parent: { postMessage: vi.fn() },
    height: 900.2,
    root: { style: { height: "" } },
  };
  const win = {
    parent: frame.parent,
    addEventListener: (_: string, fn: Frame["onMessage"]) => {
      frame.onMessage = fn;
    },
  };
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", {
    addEventListener: (_: string, fn: Frame["onClick"]) => {
      frame.onClick = fn;
    },
    documentElement: {
      style: frame.root.style,
      getBoundingClientRect: () => ({ height: frame.height }),
    },
    body: {},
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(fn: () => void) {
        frame.resize = fn;
      }
      observe() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("inChat", () => {
  it("waits for the host only in a frame without data", async () => {
    const { inChat } = await load();
    expect(inChat()).toBe(true);
    (window as { GARMIN?: unknown }).GARMIN = { data: { weeks: 4 } };
    expect(inChat()).toBe(false);
    // the page file opened on its own: no frame
    vi.stubGlobal("window", { parent: undefined });
    (window as { parent: unknown }).parent = window;
    expect(inChat()).toBe(false);
  });
});

describe("connect", () => {
  it("initializes, then shows the blocks of the first tool result only", async () => {
    const m = await load();
    const show = vi.fn();
    m.connect(show);
    expect(sent()).toEqual([
      {
        id: 1,
        method: "ui/initialize",
        params: {
          protocolVersion: "2026-01-26",
          appInfo: { name: "garmin-personal-dashboard", version: "1" },
          appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
        },
      },
    ]);
    fromHost({ id: 1, result: { hostContext: {} } });
    await settle();
    expect(sent().at(-1)).toEqual({ method: "ui/notifications/initialized", params: {} });

    // a result without data shows nothing; the first one with data shows; a second one is ignored
    fromHost({ method: "ui/notifications/tool-result", params: { structuredContent: {} } });
    fromHost({ method: "ui/notifications/tool-result", params: {} });
    expect(show).not.toHaveBeenCalled();
    fromHost({ method: "ui/notifications/tool-result", params: { structuredContent: blocks } });
    fromHost({
      method: "ui/notifications/tool-result",
      params: { structuredContent: { ...blocks, data: { weeks: 8 } } },
    });
    expect(show.mock.calls).toEqual([[blocks]]);
  });

  it("ignores messages that do not come from the host, or are not JSON-RPC", async () => {
    const { show } = await connected();
    const result = {
      method: "ui/notifications/tool-result",
      params: { structuredContent: blocks },
    };
    frame.onMessage!({ source: {}, data: { jsonrpc: "2.0", ...result } });
    frame.onMessage!({ source: frame.parent, data: { ...result } });
    frame.onMessage!({ source: frame.parent, data: null });
    expect(show).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it("answers a request of the host with an empty result, and a notification with nothing", async () => {
    await connected();
    fromHost({ id: 7, method: "ping" });
    fromHost({ id: 8, method: "ui/resource-teardown", params: {} });
    fromHost({ method: "ui/notifications/tool-input", params: { arguments: {} } });
    expect(sent()).toEqual([
      { id: 7, result: {} },
      { id: 8, result: {} },
    ]);
  });

  it("drops a reply to a request that it never sent", async () => {
    await connected();
    expect(() => fromHost({ id: 99, result: {} })).not.toThrow();
    expect(sent()).toEqual([]);
  });

  it("gives the host only the links that leave the page", async () => {
    await connected();
    const click = (href: string | null) => {
      const e = {
        target: { closest: () => (href === null ? null : { getAttribute: () => href }) },
        preventDefault: vi.fn(),
      };
      frame.onClick!(e);
      return e.preventDefault;
    };
    expect(click("https://github.com/indaco/garmin-personal-mcp")).toHaveBeenCalled();
    expect(click("http://example.com/")).toHaveBeenCalled();
    // a tab or an anchor stays in the page; a click outside a link and on a text node do nothing
    expect(click("#board")).not.toHaveBeenCalled();
    expect(click("demo/index.html")).not.toHaveBeenCalled();
    expect(click(null)).not.toHaveBeenCalled();
    frame.onClick!({ target: {}, preventDefault: vi.fn() });
    expect(sent()).toEqual([
      {
        id: 2,
        method: "ui/open-link",
        params: { url: "https://github.com/indaco/garmin-personal-mcp" },
      },
      { id: 3, method: "ui/open-link", params: { url: "http://example.com/" } },
    ]);
  });

  it("sends the height of the page when it changes, and leaves the style as it was", async () => {
    await connected();
    frame.root.style.height = "100%";
    frame.resize!();
    frame.resize!();
    frame.height = 1200;
    frame.resize!();
    expect(sent()).toEqual([
      { method: "ui/notifications/size-changed", params: { height: 901 } },
      { method: "ui/notifications/size-changed", params: { height: 1200 } },
    ]);
    expect(frame.root.style.height).toBe("100%");
  });
});

const RESULT = "ui/notifications/tool-result";
const failed = (content: unknown) => ({ method: RESULT, params: { isError: true, content } });

describe("a failed tool result", () => {
  it("gives the text of the error to fail, and does not show", async () => {
    const { show, fail } = await connected();
    fromHost(failed([{ type: "text", text: "the reason" }]));
    expect(fail.mock.calls).toEqual([["the reason"]]);
    expect(show).not.toHaveBeenCalled();
  });

  it("joins the texts with a space, cuts a long one at 300 characters, and allows none", async () => {
    const { fail } = await connected();
    fromHost(
      failed([
        { type: "text", text: "a" },
        { type: "text", text: "b" },
      ]),
    );
    fromHost(failed([{ type: "text", text: "x".repeat(400) }]));
    fromHost(failed([]));
    expect(fail.mock.calls).toEqual([["a b"], ["x".repeat(300)], [""]]);
  });

  it("copes with content that is not a list of texts", async () => {
    const { fail } = await connected();
    fromHost(failed("oops"));
    fromHost(failed(undefined));
    fromHost(failed([null, { type: "image" }, { text: 5 }, { type: "text", text: "ok" }]));
    expect(fail.mock.calls).toEqual([[""], [""], ["ok"]]);
  });

  it("lets a later result with data show", async () => {
    const { show, fail } = await connected();
    fromHost(failed([{ type: "text", text: "no" }]));
    fromHost({ method: RESULT, params: { structuredContent: blocks } });
    expect(fail).toHaveBeenCalledTimes(1);
    expect(show.mock.calls).toEqual([[blocks]]);
  });

  it("does not fail after the dashboard was shown", async () => {
    const { fail } = await connected();
    fromHost({ method: RESULT, params: { structuredContent: blocks } });
    fromHost(failed([{ type: "text", text: "late" }]));
    expect(fail).not.toHaveBeenCalled();
  });

  it("shows the data when a result has both data and isError", async () => {
    const { show, fail } = await connected();
    fromHost({ method: RESULT, params: { isError: true, structuredContent: blocks } });
    expect(show.mock.calls).toEqual([[blocks]]);
    expect(fail).not.toHaveBeenCalled();
  });

  it("calls neither for a result without data and without isError", async () => {
    const { show, fail } = await connected();
    fromHost({ method: RESULT, params: { content: [{ type: "text", text: "{}" }] } });
    expect(show).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });

  it("works without a fail function", async () => {
    const m = await load();
    m.connect(vi.fn());
    expect(() => fromHost(failed([]))).not.toThrow();
  });
});

const cancelled = (params?: unknown) => ({ method: "ui/notifications/tool-cancelled", params });

describe("a cancelled tool call", () => {
  it("gives its reason to fail, or an empty text", async () => {
    const { fail } = await connected();
    fromHost(cancelled({ reason: "stopped" }));
    fromHost(cancelled({}));
    fromHost(cancelled());
    fromHost(cancelled({ reason: 5 }));
    fromHost(cancelled({ reason: "r".repeat(400) }));
    expect(fail.mock.calls).toEqual([["stopped"], [""], [""], [""], ["r".repeat(300)]]);
  });

  it("does not fail after the dashboard was shown", async () => {
    const { fail } = await connected();
    fromHost({ method: RESULT, params: { structuredContent: blocks } });
    fromHost(cancelled({ reason: "late" }));
    expect(fail).not.toHaveBeenCalled();
  });
});

describe("full screen", () => {
  it("is offered only when the host lists it, and follows the mode of the host", async () => {
    let m = await connected({ availableDisplayModes: ["inline"], displayMode: "inline" });
    expect(m.screen).toMatchObject({ offered: false, full: false });
    // before the page sets its redraw, a change of the host only updates the state
    fromHost({
      method: "ui/notifications/host-context-changed",
      params: { displayMode: "inline" },
    });
    expect(m.screen).toMatchObject({ offered: false, full: false });

    m = await connected({ availableDisplayModes: ["inline", "fullscreen"], displayMode: "inline" });
    expect(m.screen).toMatchObject({ offered: true, full: false });
    m.screen.redraw = vi.fn();
    fromHost({
      method: "ui/notifications/host-context-changed",
      params: { displayMode: "fullscreen" },
    });
    expect(m.screen).toMatchObject({ offered: true, full: true });
    expect(m.screen.redraw).toHaveBeenCalledTimes(1);
    // a change that names neither the modes nor the mode keeps both
    fromHost({ method: "ui/notifications/host-context-changed", params: { theme: "dark" } });
    expect(m.screen).toMatchObject({ offered: true, full: true });
  });

  it("asks for full screen and back, and keeps the mode that the host chose", async () => {
    const m = await connected({ availableDisplayModes: ["inline", "fullscreen"] });
    m.screen.redraw = vi.fn();

    let done = m.toggleFullscreen();
    expect(sent().at(-1)).toEqual({
      id: 2,
      method: "ui/request-display-mode",
      params: { mode: "fullscreen" },
    });
    fromHost({ id: 2, result: { mode: "fullscreen" } });
    await done;
    expect(m.screen.full).toBe(true);

    done = m.toggleFullscreen();
    expect(sent().at(-1)).toEqual({
      id: 3,
      method: "ui/request-display-mode",
      params: { mode: "inline" },
    });
    fromHost({ id: 3, result: { mode: "inline" } });
    await done;
    expect(m.screen.full).toBe(false);

    // the host refuses: it answers with the mode it keeps
    done = m.toggleFullscreen();
    fromHost({ id: 4, result: { mode: "inline" } });
    await done;
    expect(m.screen.full).toBe(false);

    // an error answer has no result: the mode stays
    done = m.toggleFullscreen();
    fromHost({ id: 5, error: { code: -32601, message: "no" } });
    await done;
    expect(m.screen.full).toBe(false);
    expect(m.screen.redraw).toHaveBeenCalledTimes(4);
  });
});

/** connect, and the host answers ui/initialize with these capabilities. */
async function withCaps(hostCapabilities?: object) {
  const m = await load();
  m.connect(vi.fn(), vi.fn());
  fromHost({
    id: 1,
    result: { protocolVersion: "2026-01-26", hostContext: {}, hostCapabilities },
  });
  await settle();
  frame.parent.postMessage.mockClear();
  return m;
}

/** A download of a small PNG. */
const save = (m: { downloadFile: (a: string, b: string, c: string) => Promise<boolean> }) =>
  m.downloadFile("a.png", "image/png", "QUJD");

describe("download a file", () => {
  it.each([
    [undefined, false],
    [{}, false],
    [{ downloadFile: null }, false],
    [{ openLinks: {} }, false],
    [{ downloadFile: {} }, true],
  ])("is offered by the host capabilities %j: %s", async (caps, offered) => {
    expect((await withCaps(caps)).host.download).toBe(offered);
  });

  it("asks nothing of a host that does not offer it", async () => {
    const m = await withCaps({});
    expect(await m.downloadFile("a.png", "image/png", "QUJD")).toBe(false);
    expect(sent()).toEqual([]);
  });

  it("sends the file as an embedded resource, its name in the URI encoded", async () => {
    const m = await withCaps({ downloadFile: {} });
    const done = m.downloadFile("my year/2026?.png", "image/png", "QUJD");
    expect(sent()).toEqual([
      {
        id: 2,
        method: "ui/download-file",
        params: {
          contents: [
            {
              type: "resource",
              resource: {
                uri: "file:///my%20year%2F2026%3F.png",
                mimeType: "image/png",
                blob: "QUJD",
              },
            },
          ],
        },
      },
    ]);
    fromHost({ id: 2, result: {} });
    expect(await done).toBe(true);
  });

  it.each([
    ["an error result", { result: { isError: true } }],
    ["an error answer", { error: { code: -32601, message: "no" } }],
  ])("tells the page that nothing was saved after %s", async (_, answer) => {
    const m = await withCaps({ downloadFile: {} });
    const done = m.downloadFile("a.png", "image/png", "QUJD");
    fromHost({ id: 2, ...answer });
    expect(await done).toBe(false);
  });
  // Save must never hang silently: past the wait, the page falls back to its own download.
  describe("when the host is slow", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("gives up after exactly 60 s without an answer", async () => {
      const m = await withCaps({ downloadFile: {} });
      vi.useFakeTimers();
      const done = save(m);
      const result = vi.fn();
      void done.then(result);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(result).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(result).toHaveBeenCalledWith(false);
    });

    // a slow human dialog that ends in time must count, or a second download would follow
    it("takes an answer before the timeout and clears the timer", async () => {
      const m = await withCaps({ downloadFile: {} });
      vi.useFakeTimers();
      const done = save(m);
      await vi.advanceTimersByTimeAsync(59_000);
      fromHost({ id: 2, result: {} });
      expect(await done).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("ignores an answer that comes after the timeout", async () => {
      const m = await withCaps({ downloadFile: {} });
      vi.useFakeTimers();
      const done = save(m);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await done).toBe(false);
      expect(() => fromHost({ id: 2, result: {} })).not.toThrow();
      expect(await done).toBe(false);
    });

    it("counts an error result without a payload as not saved, and clears the timer", async () => {
      const m = await withCaps({ downloadFile: {} });
      vi.useFakeTimers();
      const done = save(m);
      fromHost({ id: 2, result: { isError: true } });
      expect(await done).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("counts an answer without a result as not saved, and clears the timer", async () => {
      const m = await withCaps({ downloadFile: {} });
      vi.useFakeTimers();
      const done = save(m);
      fromHost({ id: 2 });
      expect(await done).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("times out or resolves each download on its own id", async () => {
      const m = await withCaps({ downloadFile: {} });
      vi.useFakeTimers();
      const first = save(m);
      await vi.advanceTimersByTimeAsync(30_000);
      const second = save(m);
      fromHost({ id: 3, result: {} });
      expect(await second).toBe(true);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await first).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("starts no timer for a host without download support", async () => {
      const m = await withCaps({});
      vi.useFakeTimers();
      expect(await save(m)).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    // only downloads give up: a layout request has no timer and stays pending
    it("does not time out other requests", async () => {
      const m = await withCaps({ downloadFile: {} });
      vi.useFakeTimers();
      const result = vi.fn();
      void m.toggleFullscreen().then(result);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(result).not.toHaveBeenCalled();
    });
  });
});
