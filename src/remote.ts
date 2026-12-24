import { AsyncLocalStorage } from "node:async_hooks";
import { homedir } from "node:os";
import { resolve, sep } from "node:path";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { version } from "../package.json";
import { type Config, loadConfig } from "./config";
import { log } from "./log";
import type { DashboardWriter } from "./dashboard-page";
import { createParts, registerAll } from "./server";
import { coachingSkills } from "./skills";
import { MODEL_ONLY } from "./tools";

/** The tools that a remote client gets. A tool that is in neither list fails a test: decide for each new tool. */
export const REMOTE_TOOLS: ReadonlySet<string> = new Set([
  "listActivities",
  "getActivity",
  "getActivityWorkouts",
  "getActivityLaps",
  "getActivitySets",
  "getHrvRange",
  "getDailyHeartRate",
  "getSleep",
  "getWeight",
  "getBodyBattery",
  "getHeartRateZones",
  "getFitnessAge",
  "getDailySummary",
  "garminGet",
  "getDashboardData",
  "getYearReview",
  "showDashboard",
  "showYearCard",
  "writeDashboard",
  "editDashboard",
]);

/** The tools that stay on the user's computer: they add a job or return a path. */
export const LOCAL_TOOLS: ReadonlySet<string> = new Set([
  "scheduleDashboardRefresh",
  "downloadActivityFit",
]);

/**
 * The tools that write the dashboard page, with fewer arguments. Over HTTP, an older client loses its
 * capabilities between requests, so confirm() cannot ask: what needs a yes is not here. That is code
 * (`page`, `widgets`), a delete with no backup, and the place of the file: there is one page.
 */
const WRITE_TOOLS: Record<string, { without: string[]; description: string }> = {
  writeDashboard: {
    without: ["page", "path", "preview"],
    description: [
      "Creates or updates the saved training dashboard, with the data of the last `weeks` weeks (or from",
      "the week of `settings.since`), and returns a digest of the data. showDashboard shows it in the chat.",
      "An existing dashboard keeps its layout, languages and settings. `layout` starts the boards again:",
      "`preset` (the default widgets) or `blank`. `settings` replace all the settings: to change one, give",
      "the `settings` of the last result or of previewDashboard with that change. `pageLanguages` in the result",
      "lists its languages. `offers` lists settings with no answer yet: ask the user one time, and save",
      "true or false with `answers`, without `settings`. `missingProfileLanguage` is the language of the",
      "Garmin profile when the dashboard has no texts in it; editDashboard `languages` adds it.",
      "The assistant cannot give its own page code here: that is only in the local server.",
    ].join("\n"),
  },
  editDashboard: {
    // widgetTexts changes the widget library, which has no copy
    without: [
      "widgets",
      "widgetTexts",
      "removeWidgets",
      "forgetWidgets",
      "removeLanguages",
      "path",
    ],
    description: [
      "Changes the layout or the languages of the saved dashboard (call writeDashboard first). Without",
      "arguments it only reads: the reply has the layout, the missing texts of each language and the",
      "catalogue of widgets. `layout` replaces the whole layout: use it to move, resize or remove widgets.",
      "`place` adds widgets at the end of a board. `languages` adds page texts by key, e.g.",
      '{"de": {"title": "Training + Erholung"}}: keys and {placeholders} as in `englishTexts: true`; a',
      'text with "|" has a singular and a plural form. Missing texts show in English.',
      "Custom widgets are code: only the local server can make them or change their texts.",
    ].join("\n"),
  },
};

/** The prompts that work here: `remotePrompt` changes their text. The others need a file or custom code. */
export const REMOTE_PROMPTS: ReadonlySet<string> = new Set([
  "run-review",
  "ride-review",
  "swim-review",
  "strength-review",
  "year-review",
  "train-today",
  "week-review",
  "block-review",
  "race-readiness",
  "swim-readiness",
  "training-dashboard",
  "training-dashboard-update",
  "dashboard-language",
]);

/** Garmin allows about 100 calls in a short time. */
const CALLS_PER_MINUTE = 100;

type Clean = (text: string) => string;

/** What differs when the key is on a server: there is no client configuration, and Docker does not see a replaced key file. */
const KEY_TEXTS: [string, string][] = [
  ["the MCP client configuration", "the environment of the server"],
  ["restart the client", "restart the server"],
  [": the next call uses it, no restart is necessary", ", then restart the server"],
];
const keyText: Clean = (text) => KEY_TEXTS.reduce((t, [from, to]) => t.replaceAll(from, to), text);

/** Takes the folders of the server out of a text. A page in the data folder keeps its relative path, which the tools accept. */
function withoutFolders(config: Config): Clean {
  const data = resolve(config.dataDir);
  const names: [string, string][] = [
    [config.apiKeyFile, "the key file"],
    [data + sep, ""],
    [data, "the data folder"],
    // in a container the home folder can be "/"
    ...(homedir().length > 1 ? [[homedir(), "~"] as [string, string]] : []),
  ];
  // an answer is JSON in a text: there, each backslash of a Windows folder is double
  const inJson = names.map(([from, to]) => [JSON.stringify(from).slice(1, -1), to] as const);
  return (text) =>
    [...inJson, ...names].reduce((t, [from, to]) => t.replaceAll(from, to), keyText(text));
}

/** `run`, but its answer and its error do not show the folders of the server. */
const cleaned =
  (run: Run, clean: Clean) =>
  async (...args: unknown[]): Promise<unknown> => {
    try {
      return JSON.parse(JSON.stringify(await run(...args)), (_, v: unknown) =>
        typeof v === "string" ? clean(v) : v,
      );
    } catch (e) {
      throw new Error(clean(e instanceof Error ? e.message : String(e)), { cause: e });
    }
  };

/** A tool call, for the log of the program. Keep out the arguments, the answer and the error: they have health data. */
export interface ToolCall {
  tool: string;
  ok: boolean;
  ms: number;
}
type OnCall = (call: ToolCall) => void;
/** The `onCall` of the request that runs: the tools are the same for all requests. */
const reporter = new AsyncLocalStorage<OnCall | undefined>();

/** `run`, but it reports each call. `tool` is the name in our list, never a text of the assistant. */
const reported =
  (tool: string, run: Run): Run =>
  async (...args) => {
    const start = performance.now();
    let ok = false;
    try {
      const result = await run(...args);
      ok = true;
      return result;
    } finally {
      reporter.getStore()?.({ tool, ok, ms: performance.now() - start });
    }
  };

/** The preview of `writeDashboard`, as a tool that cannot write a page. */
function registerPreview(server: McpServer, writer: DashboardWriter, clean: Clean): void {
  server.registerTool(
    "previewDashboard",
    {
      _meta: MODEL_ONLY,
      description: [
        "A short digest of the training data, for a review or a check: totals, weekly sums, load, best",
        "efforts, races, long runs, race predictions, strength top sets, readiness, fitness and form, HRV,",
        "recovery, fitness age and sync. Also the activities of each board and the `settings` of the",
        "dashboard page. Writes no page file; it updates the data cache, as getDashboardData does.",
        "Without HRV and sleep data the digest has no readiness: give the verdict as n/a.",
      ].join("\n"),
      inputSchema: z.object({
        weeks: z
          .number()
          .int()
          .describe("Weeks to cover, max 52; the weeks of the page when not set, or 12")
          .optional(),
      }),
    },
    async ({ weeks }) => {
      const run = cleaned(() => writer.preview({ weeks }), clean);
      const preview = await reported("previewDashboard", run)();
      return { content: [{ type: "text" as const, text: JSON.stringify(preview) }] };
    },
  );
}

const IN_CHAT = `The dashboard is on a remote server: I cannot open its file, so do not give me a path. At the end, call
\`showDashboard\`, which shows it in the chat with new data each time. It does not show the coach notes:
write them in your reply. A layout that I change in the chat is not saved: tell me to ask you for it.`;

/** The text of a prompt for this server: the preview has its own tool, and there is no file and no schedule. */
const remotePrompt: Clean = (text) => {
  const parts = text
    .replaceAll("`writeDashboard` with `preview` = true and ", "`previewDashboard` with ")
    .replaceAll("`writeDashboard` with `preview` = true", "`previewDashboard`")
    .replaceAll("`writeDashboard` with `preview: true`", "`previewDashboard`")
    .replace(" To remove one, use `editDashboard` with `forgetWidgets`.", "")
    // the last step of dashboard-language
    .replace(/\n\d\. If `customWidgets`[^]*?(?=\n\n)/, "")
    .split("\n\n");
  // only the prompts that write the page speak of the schedule and of missing widget texts
  const kept = parts.filter((p) => !/scheduleDashboardRefresh|xdg-open|missingWidgetTexts/.test(p));
  return kept.length === parts.length ? parts.join("\n\n") : [...kept, IN_CHAT].join("\n\n");
};

type Run = (...args: unknown[]) => unknown;
type ToolAbout = { description: string; inputSchema: z.ZodObject };
type PromptAbout = { argsSchema: z.ZodObject };

const withoutPath = (args: z.ZodObject) => args.omit({ path: true });
/** The arguments of the prompts that differ here: one page, and no page that the assistant designs. */
const PROMPT_ARGS: Record<string, (args: z.ZodObject) => z.ZodObject> = {
  "training-dashboard": (args) =>
    args.extend({
      layout: z
        .string()
        .describe("preset (default): the built-in widgets; blank: an empty grid")
        .optional(),
    }),
  "training-dashboard-update": withoutPath,
  "dashboard-language": withoutPath,
};

/** `run`, but it refuses a page that the assistant designs: the page is code. */
const noFreeform =
  (run: Run): Run =>
  (...args) => {
    if (/"\s*freeform\s*"/i.test(JSON.stringify(args[0]))) {
      throw new Error("A freeform dashboard is only in the local server: use preset or blank");
    }
    return run(...args);
  };

/** `run`, but it refuses the name of a page: a client that gives arguments by position can send one. */
const noPage =
  (run: Run): Run =>
  (...args) => {
    if (/\.html\s*"/i.test(JSON.stringify(args[0]))) {
      throw new Error("The remote server has one dashboard: do not give a file");
    }
    return run(...args);
  };

/** `server`, but a registration of a tool or prompt that is not in the remote lists does nothing. */
function remoteOnly(server: McpServer, clean: Clean): McpServer {
  return new Proxy(server, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      const allowed =
        key === "registerTool" ? REMOTE_TOOLS : key === "registerPrompt" ? REMOTE_PROMPTS : null;
      if (!allowed || typeof value !== "function") return value;
      return (name: string, about: ToolAbout & PromptAbout, run: Run) => {
        if (!allowed.has(name)) return undefined;
        if (key === "registerPrompt") {
          const change = PROMPT_ARGS[name];
          const here = change ? { ...about, argsSchema: change(about.argsSchema) } : about;
          const safe = change === withoutPath ? noPage(run) : noFreeform(run);
          return value.call(target, name, here, cleaned(safe, remotePrompt));
        }
        const write = WRITE_TOOLS[name];
        // strict: an argument that is not here gives an error, and is not silently left out
        const less = write && {
          ...about,
          description: write.description,
          inputSchema: about.inputSchema
            .omit(Object.fromEntries(write.without.map((k) => [k, true])) as Record<never, never>)
            .strict(),
        };
        const here = less ?? { ...about, description: remotePrompt(about.description) };
        return value.call(target, name, here, reported(name, cleaned(run, clean)));
      };
    },
  });
}

export interface RemoteHandler {
  /** Answers one MCP request over streamable HTTP. `onCall` gets each tool call that ran, without health data. */
  fetch(request: Request, onCall?: OnCall): Promise<Response>;
  close(): Promise<void>;
  /** Asks Garmin for a token with the key. It throws the reason, without the key, on a failure. */
  testKey(): Promise<void>;
}

/**
 * The MCP server for a program that serves it over HTTP.
 *
 * IT CHECKS NO LOGIN: whoever reaches `fetch` reads the Garmin data. The caller must check the access
 * token, the Host and the Origin of each request first.
 */
export function createRemoteHandler(options: Partial<Config> = {}): RemoteHandler {
  // one set for all requests: the API client keeps the Garmin token, and downloads are shared
  const config = { ...loadConfig(), ...options };
  const parts = createParts(config, true, CALLS_PER_MINUTE);
  const clean = withoutFolders(config);
  // one for all requests, loaded at the first one: a failure then answers a request, and does not
  // stop the program
  let skills: ReturnType<typeof coachingSkills> | undefined;
  const handler = createMcpHandler(
    async () => {
      const server = new McpServer({ name: "garmin-personal", version });
      registerAll(remoteOnly(server, clean), parts);
      registerPreview(server, parts.writer, clean);
      skills ??= coachingSkills(remotePrompt).catch((e: unknown) => {
        skills = undefined; // the next request tries again
        throw e;
      });
      (await skills).attach(server);
      return server;
    },
    // no list of this server changes, and a stream that is open would outlive a revoke
    { maxSubscriptions: 0, onerror: (e) => log("WARN", `remote: ${e.message}`) },
  );
  return {
    fetch: async (request, onCall) => {
      // a list of calls in one request would pass a limit on requests; the current MCP has no lists
      if (/^\s*\[/.test(await request.clone().text())) {
        const error = { code: -32600, message: "Send one message in each request" };
        return Response.json({ jsonrpc: "2.0", id: null, error }, { status: 400 });
      }
      return reporter.run(onCall, () => handler.fetch(request));
    },
    close: () => handler.close(),
    testKey: async () => {
      try {
        await parts.api.testKey();
      } catch (e) {
        throw new Error(keyText((e as Error).message), { cause: e });
      }
    },
  };
}
