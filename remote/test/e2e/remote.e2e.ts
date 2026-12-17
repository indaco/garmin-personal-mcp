// Runs the commands as the owner does: setup, serve, clients and revoke, with the real MCP server behind
// the login, a fake Garmin, a real MCP client, and the sign-in page in Chromium over HTTPS.
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer as createHttp, request, type Server } from "node:http";
import { createServer as createHttps } from "node:https";
import { type AddressInfo, createServer as createTcp } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Browser, chromium } from "playwright-core";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  Assistant,
  authorizePath,
  CALLBACK,
  CHATGPT,
  CLAUDE,
  CLIENT_KEY,
  ISSUER,
  send,
} from "../assistant.ts";

const GARMIN_KEY = "s3cret-garmin-key";
const GARMIN_TOKEN = "garmin-t0ken";
const home = mkdtempSync(join(tmpdir(), "remote-e2e-"));
const state = join(home, "state");
const NODE = ["--disable-warning=ExperimentalWarning", "--import", resolve("test/e2e/offline.ts")];
let env: NodeJS.ProcessEnv = {};
let garmin: Server;
let garminCalls: string[] = [];
let proxy: Server;
let browser: Browser;
let server: ChildProcess;
let output = "";
let port = 0;
let password = "";

const listen = async (s: Server | ReturnType<typeof createTcp>): Promise<number> => {
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  return (s.address() as AddressInfo).port;
};
const cli = (...args: string[]) =>
  spawnSync(process.execPath, [...NODE, "dist/main.js", ...args], { env, encoding: "utf8" });

async function serve(): Promise<void> {
  server = spawn(process.execPath, [...NODE, "dist/main.js", "serve"], { env });
  server.stdout?.on("data", (d) => (output += d));
  server.stderr?.on("data", (d) => (output += d));
  await vi.waitFor(async () => expect((await send(port, "GET", "/health")).body).toBe("ok"), {
    timeout: 10_000,
  });
}
async function stop(): Promise<number | null> {
  const ended = new Promise<number | null>((done) => server.once("exit", done));
  server.kill("SIGTERM");
  return ended;
}

/** An MCP client that sends its requests as the proxy would, with the token. */
async function connect(token: string): Promise<Client> {
  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ISSUER}/mcp`), {
      fetch: async (_, init) => {
        const headers = Object.fromEntries(new Headers(init?.headers));
        headers.authorization = `Bearer ${token}`;
        const r = await send(port, init?.method ?? "GET", "/mcp", init?.body as string, headers);
        const type = { "content-type": String(r.headers["content-type"] ?? "text/plain") };
        const empty = [202, 204].includes(r.status);
        return new Response(empty ? null : r.body, { status: r.status, headers: type });
      },
    }),
  );
  return client;
}

beforeAll(async () => {
  garmin = createHttp((req, res) => {
    const isToken = req.url?.endsWith("/token");
    const wanted = isToken ? `ApiKey ${GARMIN_KEY}` : `Bearer ${GARMIN_TOKEN}`;
    garminCalls.push(`${req.method} ${req.url}`);
    res.writeHead(req.headers.authorization === wanted ? 200 : 401, {
      "Content-Type": "application/json",
    });
    res.end(
      isToken
        ? JSON.stringify({ access_token: GARMIN_TOKEN, expires_in: 3600 })
        : req.url?.startsWith("/hello")
          ? '{"hello":"from the fake Garmin"}'
          : "[]",
    );
  });
  const free = createTcp();
  port = await listen(free);
  await new Promise((done) => free.close(done));
  env = {
    PATH: process.env.PATH,
    HOME: home,
    TEST_CLIENT_KEY: CLIENT_KEY,
    GARMIN_REMOTE_STATE_DIR: state,
    GARMIN_REMOTE_URL: ISSUER,
    GARMIN_REMOTE_PORT: String(port),
    GARMIN_BASE_URL: `http://127.0.0.1:${await listen(garmin)}`,
    GARMIN_PERSONAL_API_KEY: GARMIN_KEY,
  };
  const before = cli("serve");
  expect([before.status, before.stderr]).toEqual([1, 'No login yet: run "setup" first.\n']);
  const made = cli("setup");
  password = /^ {2}(\S{32})$/m.exec(made.stdout)?.[1] ?? "";
  expect(password).not.toBe("");
  await serve();

  // the owner's proxy: HTTPS in front of the local port
  const tls = join(home, "tls");
  mkdirSync(tls);
  const [key, cert] = [join(tls, "key.pem"), join(tls, "cert.pem")];
  execFileSync(
    "openssl",
    // prettier-ignore
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=garmin.example",
      "-keyout", key, "-out", cert],
    { stdio: "ignore" },
  );
  proxy = createHttps({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const { method, url: path, headers } = req;
    // every other host is the app's own page
    if (headers.host !== "garmin.example") return res.end("back in the app");
    req.pipe(
      request({ host: "127.0.0.1", port, method, path, headers }, (r) => {
        res.writeHead(r.statusCode ?? 500, r.headers);
        r.pipe(res);
      }),
    );
  });
  browser = await chromium.launch({
    // every address leads to the proxy: the browser must not reach the real claude.ai or chatgpt.com
    args: [`--host-resolver-rules=MAP * 127.0.0.1:${await listen(proxy)}`],
  });
});
afterAll(async () => {
  await browser?.close();
  proxy?.close();
  if (server?.exitCode === null) await stop();
  garmin?.close();
});

async function openSignIn(client: string) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await page.goto(ISSUER + authorizePath(client));
  return { page, problems, context };
}

it.each([CLAUDE, CHATGPT])("signs in as %s in a browser, and uses the tools", async (client) => {
  const { page, problems, context } = await openSignIn(client);
  const host = new URL(client).host;
  await expect.poll(() => page.locator("dd").first().textContent()).toContain(host);
  // the style of the page must pass its own policy
  expect(await page.locator("button").evaluate((b) => getComputedStyle(b).minHeight)).toBe("44px");
  expect(problems).toEqual([]);
  await page.getByLabel("Password").fill("wrong");
  await page.getByRole("button", { name: "Give access" }).click();
  await expect.poll(() => page.getByRole("alert").textContent()).toContain("not correct");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Give access" }).click();
  await page.waitForURL(`${CALLBACK[client]}**`);
  expect(await page.textContent("body")).toBe("back in the app");
  const code = new URL(page.url()).searchParams.get("code") ?? "";
  await context.close();

  const tokens = await new Assistant(port, client).exchange(code);
  expect(tokens, output).toMatchObject({ status: 200 });
  const { access_token } = tokens;
  const mcp = await connect(access_token);
  const names = (await mcp.listTools()).tools.map((t) => t.name);
  expect(names).toContain("showDashboard");
  expect(names).toContain("writeDashboard");
  expect(names).not.toContain("scheduleDashboardRefresh");
  const r = await mcp.callTool({ name: "garminGet", arguments: { path: "/hello" } });
  expect(JSON.stringify(r.content)).toContain("from the fake Garmin");
  await mcp.close();
});

it("gives the dashboard and the year card for the chat", async () => {
  const { access_token } = await new Assistant(port).connect(password);
  const mcp = await connect(access_token);
  for (const [name, uri] of [
    ["showDashboard", "ui://garmin-personal/dashboard.html"],
    ["showYearCard", "ui://garmin-personal/year-card.html"],
  ]) {
    const tool = (await mcp.listTools()).tools.find((t) => t.name === name);
    expect(tool).toMatchObject({ _meta: { ui: { resourceUri: uri } } });
    const { contents } = await mcp.readResource({ uri });
    expect(contents[0].mimeType).toBe("text/html;profile=mcp-app");
    const r = await mcp.callTool({ name, arguments: {} });
    expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
    expect(r.structuredContent).toHaveProperty("data");
  }
  await mcp.close();
});

it("makes a dashboard, changes it, and shows it in the chat after a restart", async () => {
  const { access_token } = await new Assistant(port).connect(password);
  let mcp = await connect(access_token);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await mcp.callTool({ name, arguments: args });
    expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
    return r;
  };
  // a text that the assistant read somewhere can have code in it
  const title = "</script><script>alert(1)</script>";
  await call("writeDashboard", { weeks: 4, layout: "blank", settings: { title, theme: "paper" } });
  const catalogue = JSON.parse(
    ((await call("editDashboard", {})).content as { text: string }[])[0].text,
  ).catalogue as { id: string }[];
  const widget = catalogue[0].id;
  await call("editDashboard", {
    place: [{ board: "all", widget }],
    languages: { de: { headline: "Mein Training" } },
  });
  await mcp.close();

  expect(await stop()).toBe(0);
  await serve();
  mcp = await connect(access_token);
  const shown = (await call("showDashboard", {})).structuredContent as {
    settings: object;
    layout: { base: string; boards: { all: { widget: string }[] } };
    i18n: object;
  };
  expect(shown.settings).toMatchObject({ title, theme: "paper" });
  expect(shown.layout.base).toBe("blank");
  expect(shown.layout.boards.all.map((w) => w.widget)).toEqual([widget]);
  expect(shown.i18n).toMatchObject({ de: { headline: "Mein Training" } });

  // code and a second file are refused, also by the real server
  const before = readdirSync(join(state, "data")).toSorted();
  for (const [name, args] of [
    ["writeDashboard", { path: "second.html" }],
    ["writeDashboard", { page: "/* garmin-data:start */null/* garmin-data:end */" }],
    ["editDashboard", { widgets: [{ id: "x", title: "x", code: "1" }] }],
  ] as const) {
    expect((await mcp.callTool({ name, arguments: args })).isError, name).toBe(true);
  }
  expect(readdirSync(join(state, "data")).toSorted()).toEqual(before);
  // garmin-year-<year>.html is the year card of the test above
  const pages = before.filter((f) => f.endsWith(".html") && !f.startsWith("garmin-year-"));
  expect(pages).toEqual(["garmin-dashboard.html"]);
  const page = readFileSync(join(state, "data", "garmin-dashboard.html"), "utf8");
  expect(page).not.toContain("<script>alert(1)");
  await mcp.close();
});

it("reads no file outside the data folder", async () => {
  const { access_token } = await new Assistant(port).connect(password);
  const mcp = await connect(access_token);
  const r = await mcp.callTool({ name: "showDashboard", arguments: { path: "/etc/x.html" } });
  expect(r.isError).toBe(true);
  expect(JSON.stringify(r.content)).toContain("must be in the data folder");
  await mcp.close();
});

it("lists the access and ends it from another terminal, while the server runs", async () => {
  const app = new Assistant(port, CHATGPT);
  const { access_token, refresh_token } = await app.connect(password);
  const list = cli("clients").stdout;
  expect(list).toContain(CHATGPT);
  expect(cli("revoke", "nonsense")).toMatchObject({ status: 1 });
  expect(cli("revoke", "--all").stdout).toMatch(/Ended the access of \d+ app/);
  expect(cli("clients").stdout).toBe("No app has access.\n");
  const headers = { authorization: `Bearer ${access_token}` };
  expect((await send(port, "POST", "/mcp", "{}", headers)).status).toBe(401);
  expect((await app.refresh(refresh_token)).error).toBe("invalid_grant");
});

it("keeps the access after a restart, and stops cleanly", async () => {
  const { access_token } = await new Assistant(port).connect(password);
  expect(await stop()).toBe(0);
  await serve();
  const mcp = await connect(access_token);
  expect((await mcp.listTools()).tools.length).toBeGreaterThan(0);
  await mcp.close();
});

it("a new password ends every access, and replaces the old one without a restart", async () => {
  const old = password;
  const { access_token } = await new Assistant(port).connect(old);
  expect(cli("setup").status).toBe(1);
  password = /^ {2}(\S{32})$/m.exec(cli("setup", "--force").stdout)?.[1] ?? "";
  const headers = { authorization: `Bearer ${access_token}` };
  expect((await send(port, "POST", "/mcp", "{}", headers)).status).toBe(401);
  const { browser: b, path } = await new Assistant(port).openPage();
  expect((await b.go("POST", path, { password: old })).status).toBe(401);
  expect((await new Assistant(port).connect(password)).status).toBe(200);
});

it("listens on this machine only", () => {
  expect(output).toContain(`listening on 127.0.0.1:${port}`);
});

// last: it looks at everything that the tests above left
it("leaves no secret in the output or in a file, and changes nothing in Garmin", () => {
  const files = readdirSync(home, { recursive: true, encoding: "utf8" })
    .map((f) => join(home, f))
    .filter((f) => statSync(f).isFile() && !f.includes("/tls/"));
  expect(files.some((f) => f.endsWith("access.db"))).toBe(true);
  for (const text of [output, ...files.map((f) => readFileSync(f, "latin1"))]) {
    for (const secret of [password, GARMIN_KEY, GARMIN_TOKEN]) expect(text).not.toContain(secret);
  }
  for (const f of files) expect(statSync(f).mode & 0o077, f).toBe(0);
  const writes = garminCalls.filter((c) => !c.startsWith("GET ") && !c.endsWith("/token"));
  expect(garminCalls.length).toBeGreaterThan(0);
  expect(writes).toEqual([]);
});

it("explains itself", () => {
  expect(cli()).toMatchObject({ status: 0, stdout: expect.stringContaining("GARMIN_REMOTE_URL") });
  expect(cli("nonsense").status).toBe(2);
  env = { ...env, GARMIN_REMOTE_URL: "" };
  expect(cli("serve").stderr).toContain("Set GARMIN_REMOTE_URL");
});
