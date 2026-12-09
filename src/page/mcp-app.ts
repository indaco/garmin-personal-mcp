/**
 * The dashboard in the chat (an MCP App). The host loads the page without data. It sends the blocks
 * with the showDashboard result, over postMessage (JSON-RPC 2.0). This file does not use the ext-apps
 * App client: that client adds 239 KB to every page, also to the page file.
 */
import type { ViewBlocks } from "../dashboard-page";

const PROTOCOL = "2026-01-26";
const send = (message: object) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");

let id = 0;
const replies = new Map<number, (result: Record<string, unknown> | undefined) => void>();
const request = (method: string, params: object) =>
  new Promise<Record<string, unknown> | undefined>((resolve) => {
    replies.set(++id, resolve);
    send({ id, method, params });
  });

interface HostContext {
  displayMode?: string;
  availableDisplayModes?: string[];
}

/** The display of the frame: `offered` when the host can show the page full screen. */
export const screen = { offered: false, full: false, redraw: () => {} };

/** What the host offers, from its `ui/initialize` reply: `download` when it saves files for the page. */
export const host = { download: false };

/** A host may ask the user first; past this, the page saves the file itself. */
const DOWNLOAD_WAIT_MS = 60_000;

/**
 * Asks the host to save a file for the page (`ui/download-file`); true when the host says it did.
 * The host may ask the user first, so a false is also a "no" of the user. A host that does not
 * answer within DOWNLOAD_WAIT_MS counts as "no". A late reply then settles a promise that nobody awaits.
 */
export async function downloadFile(
  name: string,
  mimeType: string,
  base64: string,
): Promise<boolean> {
  if (!host.download) return false;
  let timer: number | undefined;
  const r = await Promise.race([
    request("ui/download-file", {
      contents: [
        {
          type: "resource",
          resource: { uri: `file:///${encodeURIComponent(name)}`, mimeType, blob: base64 },
        },
      ],
    }),
    new Promise<undefined>((done) => {
      timer = setTimeout(done, DOWNLOAD_WAIT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  return r !== undefined && r.isError !== true;
}

function follow(context: HostContext | undefined): void {
  if (context?.availableDisplayModes) {
    screen.offered = context.availableDisplayModes.includes("fullscreen");
  }
  if (context?.displayMode) screen.full = context.displayMode === "fullscreen";
}

/** Asks the host for full screen, or back to the chat; the host answers with the mode it chose. */
export async function toggleFullscreen(): Promise<void> {
  const r = await request("ui/request-display-mode", {
    mode: screen.full ? "inline" : "fullscreen",
  });
  follow({ displayMode: r?.mode as string | undefined });
  screen.redraw();
}

/** In a frame and without data: the page waits for the host. */
export const inChat = () => window.parent !== window && !window.GARMIN?.data;

/** The text of a failed result, short enough for a frame; the server's errors hold no key or token. */
function errorText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const texts = content.flatMap((c: { text?: unknown } | null) =>
    typeof c?.text === "string" ? [c.text] : [],
  );
  return texts.join(" ").slice(0, 300);
}

/**
 * Sends `ui/initialize`, then calls `show` with the blocks of the first tool result, or `fail` with
 * the reason when the call failed or was cancelled before that.
 */
export function connect<B extends { data: unknown } = ViewBlocks>(
  show: (blocks: B) => void,
  fail: (reason: string) => void = () => {},
): void {
  let shown = false;

  window.addEventListener("message", (e) => {
    // only the host talks to the page
    if (e.source !== window.parent || e.data?.jsonrpc !== "2.0") return;
    const m = e.data as {
      id?: number;
      method?: string;
      params?: {
        structuredContent?: unknown;
        isError?: boolean;
        content?: unknown;
        reason?: unknown;
      } & HostContext;
      result?: Record<string, unknown>;
    };
    if (m.method === undefined) {
      replies.get(m.id!)?.(m.result);
      replies.delete(m.id!);
    } else if (m.method === "ui/notifications/tool-result") {
      const blocks = m.params?.structuredContent as B | undefined;
      if (!shown && blocks?.data) {
        shown = true;
        show(blocks);
      } else if (!shown && m.params?.isError) {
        fail(errorText(m.params.content));
      }
    } else if (m.method === "ui/notifications/tool-cancelled") {
      const reason = m.params?.reason;
      if (!shown) fail(typeof reason === "string" ? reason.slice(0, 300) : "");
    } else if (m.method === "ui/notifications/host-context-changed") {
      follow(m.params);
      screen.redraw();
    } else if (m.id !== undefined) {
      // ping, teardown: nothing to do, but a request needs a reply
      send({ id: m.id, result: {} });
    }
  });

  // the sandbox blocks navigation: the host opens the links that leave the page
  document.addEventListener("click", (e) => {
    const a = (e.target as Element).closest?.("a[href]");
    const href = a?.getAttribute("href") ?? "";
    if (!/^https?:\/\//.test(href)) return;
    e.preventDefault();
    void request("ui/open-link", { url: href });
  });

  void request("ui/initialize", {
    protocolVersion: PROTOCOL,
    appInfo: { name: "garmin-personal-dashboard", version: "1" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  }).then((r) => {
    follow(r?.hostContext as HostContext | undefined);
    const caps = r?.hostCapabilities as { downloadFile?: unknown } | undefined;
    host.download = caps?.downloadFile !== undefined && caps.downloadFile !== null;
    send({ method: "ui/notifications/initialized", params: {} });
    // the host sizes the frame to the page, measured as the ext-apps client does
    let last = 0;
    const resize = () => {
      const root = document.documentElement;
      const before = root.style.height;
      root.style.height = "max-content";
      const height = Math.ceil(root.getBoundingClientRect().height);
      root.style.height = before;
      if (height === last) return;
      last = height;
      send({ method: "ui/notifications/size-changed", params: { height } });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(document.documentElement);
    observer.observe(document.body);
  });
}
