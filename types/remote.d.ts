/** The MCP server for a program that serves it over HTTP. test/remote.test.ts keeps this file in step with src/remote.ts. */
export interface RemoteHandler {
  /** `onCall` gets each tool call that ran, without health data. */
  fetch(request: Request, onCall?: (call: ToolCall) => void): Promise<Response>;
  close(): Promise<void>;
  /** Asks Garmin for a token with the key. It throws the reason, without the key, on a failure. */
  testKey(): Promise<void>;
}

export interface ToolCall {
  tool: string;
  ok: boolean;
  ms: number;
}

export interface RemoteOptions {
  /** Personal API host */
  baseUrl?: string;
  /** File with the personal API key, used when env GARMIN_PERSONAL_API_KEY is not set */
  apiKeyFile?: string;
  /** Folder for .FIT files, the dashboard cache and the exercise catalogue */
  dataDir?: string;
}

/**
 * IT CHECKS NO LOGIN: whoever reaches `fetch` reads the Garmin data. Check the access token, the Host
 * and the Origin of each request first.
 */
export function createRemoteHandler(options?: RemoteOptions): RemoteHandler;
