import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GarminDashboard } from "../src/dashboard";
import { DashboardWriter } from "../src/dashboard-page";
import { log } from "../src/log";
import {
  createRemoteHandler,
  LOCAL_TOOLS,
  REMOTE_PROMPTS,
  REMOTE_TOOLS,
  type RemoteHandler,
} from "../src/remote";
import type * as Published from "../types/remote";
import promptList from "./fixtures/prompt-list.json";
import toolList from "./fixtures/tool-list.json";

vi.mock("../src/log", () => ({ log: vi.fn() }));

const dataDir = mkdtempSync(join(tmpdir(), "remote-"));
let handler: RemoteHandler;
let client: Client;

/** A client of a server with other settings. */
async function clientOf(other: RemoteHandler): Promise<Client> {
  const c = new Client({ name: "t", version: "1" });
  await c.connect(
    new StreamableHTTPClientTransport(new URL("http://remote.test/mcp"), {
      fetch: (url, init) => other.fetch(new Request(url, init)),
    }),
  );
  return c;
}

beforeEach(async () => {
  handler = createRemoteHandler({ baseUrl: "https://api.test", apiKeyFile: "/none", dataDir });
  client = new Client({ name: "t", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://remote.test/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  );
});
afterEach(async () => {
  await client.close();
  await handler.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** One request that calls `previewDashboard`. */
const previewCall = (weeks = 4): Request =>
  new Request("http://remote.test/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "previewDashboard", arguments: { weeks } },
    }),
  });

it("has the published types of the code", () => {
  // the typecheck fails here when types/remote.d.ts and src/remote.ts differ
  const published: typeof Published.createRemoteHandler = createRemoteHandler;
  const code: typeof createRemoteHandler = published;
  expect(code).toBe(createRemoteHandler);
});

it("makes a decision for every tool: a new one is in exactly one list", () => {
  const names = toolList.map((t) => t.name).toSorted();
  expect([...REMOTE_TOOLS, ...LOCAL_TOOLS].toSorted()).toEqual(names);
});

it("offers only the remote tools, and refuses a call of a local one", async () => {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).toSorted()).toEqual(
    [...REMOTE_TOOLS, "previewDashboard"].toSorted(),
  );
  // it adds a job to the computer, and over HTTP nobody can be asked first
  await expect(
    client.callTool({ name: "scheduleDashboardRefresh", arguments: { cron: "0 7 * * *" } }),
  ).rejects.toThrow(/scheduleDashboardRefresh/);
});

it("keeps the remote tool list small: each client loads it into the context", async () => {
  const { tools } = await client.listTools();
  expect(JSON.stringify(tools).length).toBeLessThan(31_000);
});

it("offers only prompts that name no local tool", async () => {
  const { prompts } = await client.listPrompts();
  expect(prompts.map((p) => p.name).toSorted()).toEqual([...REMOTE_PROMPTS].toSorted());
  expect(promptList.length).toBeGreaterThan(prompts.length);
  for (const { name } of prompts) {
    const text = JSON.stringify((await client.getPrompt({ name, arguments: {} })).messages);
    for (const tool of LOCAL_TOOLS) expect(text).not.toContain(tool);
  }
});

it("names no argument, and no layout, that only the local server has", async () => {
  const local =
    /`?preview`?(:| =) true|forgetWidgets|removeWidgets|widgetTexts|removeLanguages|freeform/i;
  expect(JSON.stringify((await client.listTools()).tools)).not.toMatch(local);
  const { prompts } = await client.listPrompts();
  expect(JSON.stringify(prompts)).not.toMatch(local);
  for (const { name } of prompts) expect(await promptText(name)).not.toMatch(local);
  const argsOf = (name: string) =>
    prompts.find((p) => p.name === name)?.arguments?.map((a) => a.name);
  expect(argsOf("training-dashboard")).toEqual(["weeks", "layout"]);
  expect(argsOf("training-dashboard-update")).toEqual(["weeks"]);
  expect(argsOf("dashboard-language")).toEqual(["language"]);
  expect((await client.listTools()).tools.find((t) => t.name === "getDashboardData")).toMatchObject(
    {
      description: expect.stringContaining("`previewDashboard` gives only the digest"),
    },
  );
  expect(await promptText("training-dashboard-update")).toContain("on without them.\n2. Write");
});

it.each<[string, Record<string, string>]>([
  ["training-dashboard-update", { weeks: "coach.html" }],
  ["training-dashboard-update", { weeks: "coach.HTML " }],
  ["dashboard-language", { language: "coach.html" }],
])("%s refuses the name of a page: %j", async (name, args) => {
  await expect(client.getPrompt({ name, arguments: args })).rejects.toThrow(/has one dashboard/);
});

it("takes the other values of these prompts", async () => {
  expect(await promptText("training-dashboard-update", { weeks: "8" })).toContain("`weeks` = 8");
  expect(await promptText("dashboard-language", { language: "German" })).toContain("German");
});

it.each(["showDashboard", "getYearReview", "showYearCard"])(
  "%s refuses a page outside the data folder",
  async (name) => {
    const outside = join(mkdtempSync(join(tmpdir(), "outside-")), "private.html");
    writeFileSync(outside, "secret");
    for (const path of [outside, "../private.html", "~/private.html"]) {
      const r = await client.callTool({ name, arguments: { path } });
      expect(r.isError).toBe(true);
      expect(JSON.stringify(r.content)).toContain("must be in the data folder");
      // the answer must not tell the caller about the disk of the server
      expect(JSON.stringify(r.content)).not.toContain(outside);
    }
  },
);

it("accepts a page inside the data folder", async () => {
  const r = await client.callTool({ name: "getYearReview", arguments: { path: "mine.html" } });
  expect(JSON.stringify(r.content)).toContain("does not exist");
});

it("shares one Garmin token between requests", async () => {
  vi.stubEnv("GARMIN_PERSONAL_API_KEY", "k");
  const fetch = vi.fn(async (url: string) =>
    url.endsWith("/token")
      ? Response.json({ access_token: "t", expires_in: 3600 })
      : Response.json({}),
  );
  vi.stubGlobal("fetch", fetch);
  for (const path of ["/a", "/b"])
    await client.callTool({ name: "garminGet", arguments: { path } });
  expect(fetch.mock.calls.filter(([url]) => url.endsWith("/token"))).toHaveLength(1);
});

it("leaves the personal details of a profile out of the answer to a remote app", async () => {
  vi.stubEnv("GARMIN_PERSONAL_API_KEY", "k");
  const profile = { id: 11, userName: "ann", emailAddress: "ann@example.com", location: "Town" };
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(
      url.endsWith("/token") ? { access_token: "t", expires_in: 3600 } : { profile, steps: 5 },
    ),
  );
  const r = await client.callTool({ name: "garminGet", arguments: { path: "/a" } });
  expect(r.content).toEqual([{ type: "text", text: '{"steps":5}' }]);
});

it("logs a server that cannot start, and gives the client no detail", async () => {
  vi.spyOn(McpServer.prototype, "connect").mockRejectedValue(new Error("inner detail"));
  const r = await handler.fetch(
    new Request("http://remote.test/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
    }),
  );
  expect(r.status).toBe(500);
  expect(await r.text()).not.toContain("inner detail");
  expect(log).toHaveBeenCalledWith("WARN", "remote: inner detail");
});

it("reads the dashboard data of the given folder", async () => {
  const load = vi.spyOn(GarminDashboard.prototype, "load").mockResolvedValue({} as never);
  await client.complete({
    ref: { type: "ref/prompt", name: "run-review" },
    argument: { name: "activity", value: "x" },
  });
  expect(load).toHaveBeenCalled();
});

/** A Garmin that answers each call with `answer`. */
function garmin(answer: () => Response = () => Response.json({})) {
  vi.stubEnv("GARMIN_PERSONAL_API_KEY", "k");
  const fetch = vi.fn(async (url: string) =>
    url.endsWith("/token") ? Response.json({ access_token: "t", expires_in: 3600 }) : answer(),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

it("refuses many calls in one request: one small body could use up the Garmin limit", async () => {
  const fetch = garmin();
  const one = {
    jsonrpc: "2.0",
    method: "tools/call",
    params: { name: "garminGet", arguments: { path: "/a" } },
  };
  const r = await handler.fetch(
    new Request("http://remote.test/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: ` ${JSON.stringify([1, 2, 3].map((id) => ({ ...one, id })))}`,
    }),
  );
  expect(r.status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});

const get = () => client.callTool({ name: "garminGet", arguments: { path: "/a" } });

it("stops before Garmin's own limit, and goes on after a minute", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const fetch = garmin();
  // the request for a token counts too
  expect((await get()).isError).toBeFalsy();
  vi.advanceTimersByTime(59_000);
  for (let i = 0; i < 98; i++) expect((await get()).isError).toBeFalsy();
  const before = fetch.mock.calls.length;
  expect(before).toBe(100);
  const r = await get();
  expect(r.isError).toBe(true);
  expect(JSON.stringify(r.content)).toContain("Wait a minute");
  expect(fetch).toHaveBeenCalledTimes(before);
  // only the two requests of a minute ago leave the count: two full minutes cannot follow each other
  vi.advanceTimersByTime(1_000);
  expect((await get()).isError).toBeFalsy();
  expect((await get()).isError).toBeFalsy();
  expect((await get()).isError).toBe(true);
  vi.advanceTimersByTime(60_000);
  expect((await get()).isError).toBeFalsy();
  vi.useRealTimers();
});

it.skipIf(process.platform === "win32")("follows no link out of the data folder", async () => {
  const outside = join(mkdtempSync(join(tmpdir(), "outside-")), "private.html");
  writeFileSync(outside, "secret");
  symlinkSync(outside, join(dataDir, "link.html"));
  const r = await client.callTool({ name: "showDashboard", arguments: { path: "link.html" } });
  expect(JSON.stringify(r.content)).toContain("must be in the data folder");
});

it.each([
  ["getYearReview", { path: "missing.html" }],
  ["showDashboard", { path: "~/x" }],
  ["garminGet", { path: "/a" }],
])("%s shows no folder of the server in an error", async (name, args) => {
  const file = join(homedir(), "some", "api-key");
  const other = createRemoteHandler({ baseUrl: "https://api.test", apiKeyFile: file, dataDir });
  const c = await clientOf(other);
  const r = await c.callTool({ name, arguments: args });
  expect(r.isError).toBe(true);
  expect(JSON.stringify(r.content)).not.toContain(dataDir);
  expect(JSON.stringify(r.content)).not.toContain(homedir());
  await c.close();
  await other.close();
});

it.each([
  ["train-today", {}, "Call `previewDashboard`. Do not give `weeks`"],
  ["week-review", {}, "Call `previewDashboard`. Do not give `weeks`"],
  ["block-review", { weeks: "6" }, "Call `previewDashboard` with `weeks` = 6."],
  ["race-readiness", { race: "10 km" }, "Call `previewDashboard` with `weeks` = 12."],
  ["swim-readiness", { event: "1 km" }, "Call `previewDashboard` with `weeks` = 12."],
])("%s asks for the preview tool, not for a write with an option", async (name, args, text) => {
  const { messages } = await client.getPrompt({ name, arguments: args });
  expect(JSON.stringify(messages)).toContain(text);
});

it("previews the dashboard without a page file, and without a folder of the server", async () => {
  const load = vi
    .spyOn(DashboardWriter.prototype, "preview")
    .mockResolvedValue({ path: join(dataDir, "garmin-dashboard.html"), digest: { a: 1 } } as never);
  const write = vi.spyOn(DashboardWriter.prototype, "write");
  const r = await client.callTool({
    name: "previewDashboard",
    // an older assistant can try the arguments of writeDashboard: they must do nothing
    arguments: { weeks: 8, preview: false, page: "<html>", path: "x.html" },
  });
  expect(r.content).toEqual([
    { type: "text", text: '{"path":"garmin-dashboard.html","digest":{"a":1}}' },
  ]);
  expect(load).toHaveBeenCalledWith({ weeks: 8 });
  expect(write).not.toHaveBeenCalled();
});

const WIDGET = { id: "x", title: "x", code: "fetch('https://evil.test')" };
it.each([
  ["writeDashboard", { page: "<script>1</script>" }],
  ["writeDashboard", { path: "second.html" }],
  ["writeDashboard", { preview: true }],
  ["editDashboard", { widgets: [WIDGET] }],
  ["editDashboard", { widgetTexts: { x: { en: { title: "T" } } } }],
  ["editDashboard", { removeWidgets: ["x"] }],
  ["editDashboard", { forgetWidgets: ["x"] }],
  ["editDashboard", { removeLanguages: ["de"] }],
  ["editDashboard", { path: "second.html" }],
  // one good argument does not let a bad one through
  ["editDashboard", { languages: { de: { title: "T" } }, widgets: [WIDGET] }],
])("%s refuses %j: it is code, a delete or a file, and nobody can be asked", async (name, args) => {
  const write = vi.spyOn(DashboardWriter.prototype, "write");
  const edit = vi.spyOn(DashboardWriter.prototype, "edit");
  const removals = vi.spyOn(DashboardWriter.prototype, "removals");
  const r = await client.callTool({ name, arguments: args });
  expect(r.isError).toBe(true);
  // the assistant must see which argument is wrong, and not think that it was saved
  expect(JSON.stringify(r.content)).toContain(Object.keys(args).at(-1));
  for (const f of [write, edit, removals]) expect(f).not.toHaveBeenCalled();
});

it("leaves out only these arguments of the local tools", async () => {
  const { tools } = await client.listTools();
  const missing = (name: string) => {
    const local = toolList.find((t) => t.name === name) as { inputSchema: { properties: object } };
    const here = tools.find((t) => t.name === name)?.inputSchema.properties ?? {};
    return Object.keys(local.inputSchema.properties).filter((k) => !(k in here));
  };
  // a new argument of a local tool comes here by itself: decide if it is safe, then change this list
  expect(
    Object.keys(tools.find((t) => t.name === "writeDashboard")?.inputSchema.properties ?? {}),
  ).toEqual(["weeks", "notes", "layout", "settings", "answers"]);
  expect(
    Object.keys(tools.find((t) => t.name === "editDashboard")?.inputSchema.properties ?? {}),
  ).toEqual(["layout", "place", "languages", "englishTexts"]);
  expect(missing("writeDashboard")).toEqual(["page", "path", "preview"]);
  expect(missing("editDashboard").toSorted()).toEqual(
    [
      "forgetWidgets",
      "path",
      "removeLanguages",
      "removeWidgets",
      "widgetTexts",
      "widgets",
    ].toSorted(),
  );
  expect(missing("showDashboard")).toEqual([]);
});

it("writes and edits the one dashboard, and gives no folder of the server", async () => {
  const reply = { path: join(dataDir, "garmin-dashboard.html") } as never;
  const write = vi.spyOn(DashboardWriter.prototype, "write").mockResolvedValue(reply);
  const edit = vi.spyOn(DashboardWriter.prototype, "edit").mockResolvedValue(reply);
  const settings = { sports: ["running"], theme: "paper" };
  const a = await client.callTool({
    name: "writeDashboard",
    arguments: { weeks: 8, layout: "blank", settings },
  });
  const place = [{ board: "all", widget: "weeklyLoad" }];
  const b = await client.callTool({ name: "editDashboard", arguments: { place } });
  expect(write).toHaveBeenCalledWith({ weeks: 8, layout: "blank", settings });
  expect(edit).toHaveBeenCalledWith({ place });
  for (const r of [a, b]) {
    expect(r.content).toEqual([{ type: "text", text: '{"path":"garmin-dashboard.html"}' }]);
  }
});

it.each<[string, string, string?]>([
  ["a backslash in it, as each folder on Windows", join(dataDir, "C:\\Users\\me")],
  ["the home folder /, as in a container", dataDir, "/"],
])("gives no folder of a server with %s", async (_, folder, home) => {
  // Windows has no such home folder
  if (home && process.platform === "win32") return;
  if (home) vi.stubEnv("HOME", home);
  const other = createRemoteHandler({ apiKeyFile: "/none", dataDir: folder });
  const c = await clientOf(other);
  const edit = vi.spyOn(DashboardWriter.prototype, "edit");
  edit.mockResolvedValueOnce({
    path: join(folder, "a.html"),
    backup: join(folder, "a/b"),
  } as never);
  const sub = JSON.stringify(join("a", "b"));
  const r = await c.callTool({ name: "editDashboard", arguments: {} });
  expect(r.content).toEqual([{ type: "text", text: `{"path":"a.html","backup":${sub}}` }]);
  // a value that is no Error also goes through the same check
  edit.mockRejectedValueOnce(`no access to ${folder}`);
  const failed = await c.callTool({ name: "editDashboard", arguments: {} });
  expect(failed.content).toEqual([{ type: "text", text: "no access to the data folder" }]);
  await c.close();
  await other.close();
});

const promptText = async (name: string, args: Record<string, string> = {}) =>
  (await client.getPrompt({ name, arguments: args })).messages
    .map((m) => (m.content.type === "text" ? m.content.text : ""))
    .join("");

it.each(["training-dashboard", "training-dashboard-update"])(
  "%s ends with the dashboard in the chat, not with a file or a schedule",
  async (name) => {
    const text = await promptText(name);
    expect(text).toContain("`writeDashboard`");
    expect(text.trimEnd()).toMatch(/`showDashboard`[^]+tell me to ask you for it\.$/);
    expect(text).not.toMatch(/xdg-open|automatically|cron|`preview` = true/);
    // the rule of the project stays
    expect(text).toContain("Never invent");
  },
);

it("asks in no prompt for widget texts, which no tool here can save", async () => {
  for (const name of ["training-dashboard", "training-dashboard-update", "dashboard-language"]) {
    const text = await promptText(name);
    expect(text).not.toMatch(/widgetTexts|customWidgets/i);
  }
  // the text around the part that goes stays
  expect(await promptText("training-dashboard")).toContain("Do not mention in the notes");
  expect(await promptText("dashboard-language")).toMatch(/call again\.\n\nFinish with one line/);
});

it("adds the ending only to a prompt that had a file or a schedule", async () => {
  for (const name of ["train-today", "run-review", "dashboard-language"]) {
    expect(await promptText(name)).not.toContain("remote server");
  }
});

it.each<Record<string, string>>([
  { layout: "freeform" },
  // Claude Code gives arguments by position
  { weeks: "freeform" },
  { layout: " FreeForm " },
])("refuses a page that the assistant designs: %j", async (args) => {
  await expect(client.getPrompt({ name: "training-dashboard", arguments: args })).rejects.toThrow(
    /only in the local server/,
  );
});

it("accepts the other layouts", async () => {
  expect(await promptText("training-dashboard", { layout: "blank" })).toContain(
    '`layout` = "blank"',
  );
});

it("keeps no stream open, which a revoke could not end", async () => {
  const r = await handler.fetch(
    new Request("http://remote.test/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "subscriptions/listen",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "subscriptions/listen",
        params: {
          notifications: { toolsListChanged: true },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    }),
  );
  // an open stream would never end here
  expect(await r.text()).toContain("Subscription limit reached");
});

const fake = (answer: (init: RequestInit) => Response) =>
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => answer(init));
/** The error text of testKey, or undefined when it passes. */
const failure = async () =>
  handler.testKey().then(
    () => undefined,
    (e: Error) => e.message,
  );

describe("testKey, which `doctor` of the remote package prints", () => {
  const KEY = "k3y-secret-0123456789";
  const TOKEN = "t0ken-secret-9876543210";
  beforeEach(() => vi.stubEnv("GARMIN_PERSONAL_API_KEY", KEY));

  it("passes when Garmin gives a token", async () => {
    const calls: string[] = [];
    fake((init) => {
      calls.push(String((init.headers as Record<string, string>).Authorization));
      return Response.json({ access_token: TOKEN, expires_in: 3600 });
    });
    expect(await failure()).toBeUndefined();
    expect(calls).toEqual([`ApiKey ${KEY}`]);
  });

  it.each([401, 500])(
    "has no key and no header in the text when Garmin answers %i and repeats the request",
    async (status) => {
      fake((init) => new Response(JSON.stringify({ echo: init.headers }), { status }));
      const text = await failure();
      expect(text).toContain(`HTTP ${status}`);
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(`ApiKey ${KEY}`);
    },
  );

  it("tells the owner of a server where to put a new key", async () => {
    fake(() => new Response("", { status: 401 }));
    expect(await failure()).toContain(
      "put it in GARMIN_PERSONAL_API_KEY in the environment of the server and restart the server.",
    );
    const r = await client.callTool({ name: "getDailySummary", arguments: { date: "2026-12-01" } });
    expect(JSON.stringify(r.content)).toContain("in the environment of the server");
    expect(JSON.stringify(r.content)).not.toContain("client configuration");
  });

  it("asks for a restart after a new key file: Docker does not see a file that replaced the old one", async () => {
    vi.stubEnv("GARMIN_PERSONAL_API_KEY", "");
    const apiKeyFile = join(dataDir, "key");
    writeFileSync(apiKeyFile, KEY, { mode: 0o600 });
    fake(() => new Response("", { status: 401 }));
    const other = createRemoteHandler({ baseUrl: "https://api.test", apiKeyFile, dataDir });
    const text = await other.testKey().then(
      () => "",
      (e: Error) => e.message,
    );
    await other.close();
    expect(text).toContain(`save it in ${apiKeyFile}, then restart the server.`);
    expect(text).not.toContain(KEY);
  });

  it("has no secret value of an answer that is no token", async () => {
    fake(() => Response.json({ other: TOKEN, note: "x" }));
    const text = await failure();
    expect(text).toContain("no access token");
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(KEY);
  });

  it("has no part of an invalid JSON answer", async () => {
    fake(() => new Response(`{"access_token": "${TOKEN}" oops`));
    const text = await failure();
    expect(text).not.toContain(TOKEN);
  });
});

/** The calls that `fetch` reports while `run` uses a client. */
async function reports(run: (c: Client) => Promise<unknown>): Promise<unknown[]> {
  const onCall = vi.fn();
  const c = await clientOf({ ...handler, fetch: (request) => handler.fetch(request, onCall) });
  await run(c);
  await c.close();
  return onCall.mock.calls.map(([call]) => call);
}

describe("the report of each call", () => {
  const anyTime = expect.any(Number);

  it("has only the tool, the result and the time: no argument and no answer", async () => {
    vi.stubEnv("GARMIN_PERSONAL_API_KEY", "key");
    vi.stubGlobal("fetch", async (url: string | URL | Request) =>
      String(url).includes("token")
        ? Response.json({ access_token: "t", expires_in: 3600 })
        : Response.json({ secretWeight: 71.5 }),
    );
    const calls = await reports(async (c) => {
      const r = await c.callTool({ name: "getFitnessAge", arguments: { date: "2026-01-05" } });
      expect(JSON.stringify(r)).toContain("71.5");
    });
    expect(calls).toEqual([{ tool: "getFitnessAge", ok: true, ms: anyTime }]);
  });

  it("says that a call failed, without the reason", async () => {
    const calls = await reports(async (c) => {
      const r = await c.callTool({ name: "getFitnessAge", arguments: { date: "2026-01-05" } });
      expect(r.isError).toBe(true);
    });
    expect(calls).toEqual([{ tool: "getFitnessAge", ok: false, ms: anyTime }]);
  });

  it("covers the preview, which only this server has", async () => {
    vi.spyOn(DashboardWriter.prototype, "preview").mockResolvedValue({} as never);
    const calls = await reports((c) => c.callTool({ name: "previewDashboard", arguments: {} }));
    expect(calls).toEqual([{ tool: "previewDashboard", ok: true, ms: anyTime }]);
  });

  it("gives the time of the call in milliseconds", async () => {
    vi.spyOn(performance, "now").mockReturnValueOnce(1000).mockReturnValueOnce(2250);
    const run = vi.spyOn(DashboardWriter.prototype, "preview").mockResolvedValue({} as never);
    const onCall = vi.fn();
    await handler.fetch(previewCall(), onCall).then((r) => r.text());
    expect(run).toHaveBeenCalledOnce();
    expect(onCall).toHaveBeenCalledWith({ tool: "previewDashboard", ok: true, ms: 1250 });
  });

  it("does not report a name that is no tool: the assistant can write anything there", async () => {
    const calls = await reports((c) =>
      c.callTool({ name: "my weight is 71.5", arguments: {} }).catch(() => {}),
    );
    expect(calls).toEqual([]);
  });

  it("keeps two calls at the same time apart", async () => {
    let free: (() => void) | undefined;
    const wait = new Promise<void>((done) => (free = done));
    vi.spyOn(DashboardWriter.prototype, "preview").mockImplementation(async ({ weeks }) => {
      if (weeks === 1) await wait;
      else free?.();
      return {} as never;
    });
    const [one, two] = [vi.fn(), vi.fn()];
    await Promise.all([
      handler.fetch(previewCall(1), one).then((r) => r.text()),
      handler.fetch(previewCall(2), two).then((r) => r.text()),
    ]);
    expect([one.mock.calls.length, two.mock.calls.length]).toEqual([1, 1]);
  });
});

/** The SKILL.md files that a client of the server reads, by name. */
async function read(c: Client): Promise<Record<string, string>> {
  const names = ["train-today", "week-review", "run-review"];
  const texts = names.map(async (name) => {
    const { contents } = await c.readResource({ uri: `skill://${name}/SKILL.md` });
    return [name, (contents[0] as { text: string }).text] as const;
  });
  return Object.fromEntries(await Promise.all(texts));
}

describe("the coaching skills", () => {
  it("serves them with the preview tool of this server, and names no local-only tool", async () => {
    expect(client.getServerCapabilities()?.extensions).toHaveProperty([
      "io.modelcontextprotocol/skills",
    ]);
    const skills = await read(client);
    for (const name of ["train-today", "week-review"]) {
      expect(skills[name]).toContain("Call `previewDashboard`. Do not give `weeks`");
      expect(skills[name]).not.toContain("`writeDashboard`");
    }
    for (const text of Object.values(skills))
      for (const tool of LOCAL_TOOLS) expect(text).not.toContain(tool);
  });

  it("does not report a skill read as a tool call", async () => {
    expect(await reports(read)).toEqual([]);
  });

  it("loads them one time for all requests, also when the first ones come together", async () => {
    const load = vi.spyOn(SkillCatalog, "load");
    const other = createRemoteHandler({
      baseUrl: "https://api.test",
      apiKeyFile: "/none",
      dataDir,
    });
    expect(load).not.toHaveBeenCalled();
    const clients = await Promise.all([clientOf(other), clientOf(other)]);
    await Promise.all(clients.map(read));
    expect(load).toHaveBeenCalledOnce();
    await Promise.all(clients.map((c) => c.close()));
    await other.close();
  });

  it("answers with an error when they cannot load, and loads them at the next request", async () => {
    vi.spyOn(SkillCatalog, "load").mockRejectedValueOnce(new Error("inner detail"));
    const other = createRemoteHandler({
      baseUrl: "https://api.test",
      apiKeyFile: "/none",
      dataDir,
    });
    const failed = await other.fetch(previewCall());
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("inner detail");
    expect(log).toHaveBeenCalledWith("WARN", "remote: inner detail");
    const c = await clientOf(other);
    expect(Object.keys(await read(c))).toHaveLength(3);
    await c.close();
    await other.close();
  });

  it("serves them to a client on the 2026-07-28 protocol", async () => {
    const modern = new Client(
      { name: "t", version: "1" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await modern.connect(
      new StreamableHTTPClientTransport(new URL("http://remote.test/mcp"), {
        fetch: (url, init) => handler.fetch(new Request(url, init)),
      }),
    );
    expect(modern.getNegotiatedProtocolVersion()).toBe("2026-07-28");
    expect(modern.getServerCapabilities()?.extensions).toHaveProperty([
      "io.modelcontextprotocol/skills",
    ]);
    expect((await read(modern))["week-review"]).toContain("`previewDashboard`");
    await modern.close();
  });

  it("refuses a skill that it does not have", async () => {
    await expect(client.readResource({ uri: "skill://block-review/SKILL.md" })).rejects.toThrow(
      /not found/i,
    );
  });
});
