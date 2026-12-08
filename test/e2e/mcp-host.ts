// A minimal MCP Apps host on the reference AppBridge. It shows a page in a sandboxed frame, as hosts
// do, and sends one tool result. The MCP App e2e test bundles it for the browser.
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

interface HostLog {
  sizes: number[];
  links: string[];
  modes: string[];
  /** The files that the page asked the host to save. */
  downloads: { uri: string; mimeType: string; bytes: number }[];
}

declare global {
  interface Window {
    showApp(
      html: string,
      structuredContent: Record<string, unknown> | null,
      modes?: ("inline" | "fullscreen")[],
      failure?: string,
      download?: "saves" | "refuses",
    ): Promise<HostLog>;
    hostLog: HostLog;
  }
}

window.showApp = async (html, structuredContent, modes, failure, download) => {
  const log: HostLog = { sizes: [], links: [], modes: [], downloads: [] };
  window.hostLog = log;
  const frame = document.createElement("iframe");
  // no allow-same-origin: the page gets an opaque origin, without storage
  frame.sandbox.add("allow-scripts");
  frame.style.width = "1200px";
  document.body.append(frame);
  const bridge = new AppBridge(
    null,
    { name: "test-host", version: "1" },
    // a host offers downloadFile only when asked: the default host has no such capability
    { openLinks: {}, ...(download ? { downloadFile: {} } : {}) },
    { hostContext: modes ? { displayMode: "inline", availableDisplayModes: modes } : {} },
  );
  bridge.onsizechange = ({ height }) => {
    if (height !== undefined) log.sizes.push(height);
    frame.style.height = `${height}px`;
  };
  bridge.onopenlink = async ({ url }) => {
    log.links.push(url);
    return {};
  };
  bridge.ondownloadfile = async ({ contents }) => {
    for (const item of contents) {
      if (item.type !== "resource" || !("blob" in item.resource)) continue;
      const { uri, mimeType = "", blob } = item.resource;
      log.downloads.push({ uri, mimeType, bytes: atob(blob).length });
    }
    return download === "refuses" ? { isError: true } : {};
  };
  bridge.onrequestdisplaymode = async ({ mode }) => {
    log.modes.push(mode);
    return { mode: mode !== "pip" && modes?.includes(mode) ? mode : "inline" };
  };
  bridge.oninitialized = () => {
    // a failed result first, when asked; then the data, unless the call only fails
    if (failure !== undefined) {
      void bridge.sendToolResult({ isError: true, content: [{ type: "text", text: failure }] });
    }
    if (structuredContent) {
      void bridge.sendToolResult({ content: [{ type: "text", text: "{}" }], structuredContent });
    }
  };
  frame.srcdoc = html;
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
  return log;
};
