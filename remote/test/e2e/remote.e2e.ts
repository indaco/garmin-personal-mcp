// Runs the commands as the owner does: setup, serve, allow, clients and revoke, with the real MCP server behind
// the login, a fake Garmin, a real MCP client, and the sign-in page in Chromium over HTTPS.
import { type ChildProcess, execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttp, request, type Server } from "node:http";
import { createServer as createHttps } from "node:https";
import { type AddressInfo, createServer as createTcp } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  Assistant,
  authorizePath,
  CALLBACK,
  CHATGPT,
  CLAUDE,
  CLIENT_KEY,
  codeOn,
  ISSUER,
  send,
} from "../assistant.ts";

const GARMIN_KEY = "s3cret-garmin-key";
const GARMIN_TOKEN = "garmin-t0ken";
const HEALTH = "47-beats";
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
  spawnSync(process.execPath, [...NODE, "dist/main.js", ...args], {
    env,
    encoding: "utf8",
    timeout: 20_000,
  });

/** `cli` for a command that calls the fake Garmin of this process: spawnSync would block it. */
const cliAsync = (...args: string[]) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((done) =>
    execFile(
      process.execPath,
      [...NODE, "dist/main.js", ...args],
      { env, encoding: "utf8", timeout: 20_000 },
      (error, stdout, stderr) =>
        done({ status: error ? ((error.code as number | undefined) ?? null) : 0, stdout, stderr }),
    ),
  );

/** An app whose owner runs `allow` with the code on the closed page. */
const app = (client = CLAUDE) => new Assistant(port, client, (code) => cli("allow", code));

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
    if (req.url?.startsWith("/never")) return;
    res.writeHead(req.headers.authorization === wanted ? 200 : 401, {
      "Content-Type": "application/json",
    });
    res.end(
      isToken
        ? JSON.stringify({ access_token: GARMIN_TOKEN, expires_in: 3600 })
        : req.url?.startsWith("/hello")
          ? `{"hello":"from the fake Garmin","restingHeartRate":"${HEALTH}"}`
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
  // the folder is in the text: without the setting, a command looks in a different one
  const none = `No login in ${state}: run "setup" first, or set GARMIN_REMOTE_STATE_DIR to the folder of your login.`;
  expect([before.status, before.stderr]).toEqual([1, `${none}\n`]);
  expect(cli("allow")).toMatchObject({ status: 1, stderr: `${none}\n` });
  // doctor works before setup, and says what to do
  const unready = await cliAsync("doctor");
  expect(unready.status).toBe(1);
  expect(unready.stdout).toContain(`failed  login: ${none}`);
  expect(unready.stdout).toContain("ok      garmin key: Garmin accepts it");
  const made = cli("setup");
  expect(made.stdout).toContain("in the next hour");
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

/** Nothing is wider than a small phone. */
async function noSideScroll(page: Page): Promise<void> {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(320);
  if (size) await page.setViewportSize(size);
}

/** Does what a closed sign-in page says: the command, then the link. */
async function runCommandOf(page: Page): Promise<void> {
  await expect.poll(() => page.locator("h1").textContent()).toBe("Allow this sign-in");
  expect(await page.getByLabel("Password").count()).toBe(0);
  await noSideScroll(page);
  // one click selects the whole command: the page has no script for a copy button
  await page.locator("code").last().click();
  const command = String(await page.evaluate("getSelection().toString()"));
  const [node, file, ...args] = command.split(" ");
  expect([node, file, args[0]]).toEqual(["node", "dist/main.js", "allow"]);
  // the server runs, and does not start again
  expect(cli(...args)).toMatchObject({
    status: 0,
    stdout: expect.stringContaining("10 minutes. Go back to its page"),
  });
  await page.getByRole("link", { name: "I ran the command" }).click();
  await expect.poll(() => page.getByLabel("Password").count()).toBe(1);
}

it("shows its pages in the dark theme, on a small phone, and with a very long name", async () => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, colorScheme: "dark" });
  const page = await context.newPage();
  const answer = await page.goto(`${ISSUER}/sign-in/none`);
  expect(answer?.status()).toBe(400);
  expect(await page.locator("h1").textContent()).toBe("This did not work");
  const background = () => page.evaluate("getComputedStyle(document.body).backgroundColor");
  expect(await background()).toBe("rgb(14, 18, 23)");
  await noSideScroll(page);
  await page.emulateMedia({ colorScheme: "light" });
  expect(await background()).toBe("rgb(255, 255, 255)");
  await page
    .locator("main")
    .evaluate((main) => (main.innerHTML = `<dl><dt>App</dt><dd>${"a".repeat(250)}</dd></dl>`));
  await noSideScroll(page);
  await page
    .locator("main")
    .evaluate(
      (main) => (main.innerHTML = `<p class="who"><strong>${"a".repeat(250)}</strong></p>`),
    );
  await noSideScroll(page);
  await context.close();
});

it.each([CLAUDE, CHATGPT])("signs in as %s in a browser, and uses the tools", async (client) => {
  const { page, problems, context } = await openSignIn(client);
  // setup let the first app in; the second one needs the command that its page shows
  if (client === CHATGPT) await runCommandOf(page);
  const host = new URL(client).host;
  await expect.poll(() => page.locator("dd").first().textContent()).toContain(host);
  // the style of the page must pass its own policy
  expect(await page.locator("button").evaluate((b) => getComputedStyle(b).minHeight)).toBe("56px");
  // also on a small phone, and with the long commands of a closed page
  await noSideScroll(page);
  // the browser also writes the 403 of a closed page to its console
  expect(problems.filter((p) => !p.includes("403"))).toEqual([]);
  await page.getByLabel("Password").fill("wrong");
  await page.getByRole("button", { name: "Give access" }).click();
  await expect.poll(() => page.getByRole("alert").textContent()).toContain("not correct");
  await noSideScroll(page);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Give access" }).click();
  await page.waitForURL(`${CALLBACK[client]}**`);
  expect(await page.textContent("body")).toBe("back in the app");
  const code = new URL(page.url()).searchParams.get("code") ?? "";
  await context.close();

  const tokens = await app(client).exchange(code);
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
  const { access_token } = await app().connect(password);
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
  const { access_token } = await app().connect(password);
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

it("puts an older dashboard back with a command, while the server runs", async () => {
  const data = join(state, "data");
  const page = () => readFileSync(join(data, "garmin-dashboard.html"), "utf8");
  const times = cli("restore").stdout.trim().split("\n");
  expect(times.length).toBeGreaterThan(0);
  expect(times).toEqual(times.toSorted().toReversed());
  const [newest] = times;
  const old = readFileSync(join(data, `garmin-dashboard.html.${newest}.bak`), "utf8");
  const current = page();
  expect(old).not.toBe(current);

  expect(cli("restore", "../x")).toMatchObject({
    status: 1,
    stderr: 'No copy has this time: run "restore" for the list.\n',
  });
  expect(page()).toBe(current);

  const done = cli("restore", newest);
  expect(done.status, done.stderr).toBe(0);
  expect(done.stdout).toContain(`The dashboard is the copy of ${newest}.`);
  expect(page()).toBe(old);
  // the page from before is a new copy, so that the command can be undone
  const kept = cli("restore").stdout.trim().split("\n")[0];
  expect(kept).not.toBe(newest);
  expect(readFileSync(join(data, `garmin-dashboard.html.${kept}.bak`), "utf8")).toBe(current);

  // the server reads the page again: an app sees the old layout
  const mcp = await connect((await app().connect(password)).access_token);
  const shown = await mcp.callTool({ name: "showDashboard", arguments: {} });
  expect(shown.isError, JSON.stringify(shown.content)).toBeFalsy();
  const { boards } = (shown.structuredContent as { layout: { boards: { all?: unknown[] } } })
    .layout;
  expect(boards.all ?? []).toEqual([]);
  await mcp.close();
  expect(cli("restore", kept).status).toBe(0);
  expect(page()).toBe(current);
});

it("tests the setup with doctor, while the server runs, and prints no secret", async () => {
  // a token from before: doctor must not end the access of the app
  const { access_token } = await app().connect(password);
  const r = await cliAsync("doctor");
  const lines = r.stdout.trim().split("\n");
  expect(lines.slice(0, 4)).toEqual([
    "ok      login: setup was run",
    `ok      address: ${ISSUER}`,
    // the test address is not reachable from the command: only the unit tests check this line
    expect.stringMatching(
      /^failed {2}answer: .*protected-resource\/mcp is not this server \(HTTP 404\)/,
    ),
    "ok      garmin key: Garmin accepts it",
  ]);
  expect(lines[4]).toBe(`ok      state folder: ${state} can be written`);
  expect(lines[5]).toBe(`ok      data folder: ${join(state, "data")} can be written`);
  expect(lines[6]).toMatch(/^ok {6}time zone: the day is /);
  expect(lines.at(-1)).toBe("1 check failed.");
  expect(r.status).toBe(1);
  for (const secret of [password, GARMIN_KEY, GARMIN_TOKEN, access_token]) {
    expect(r.stdout + r.stderr).not.toContain(secret);
  }
  // it changes nothing: the server still lets the app in, with the token from before
  const mcp = await connect(access_token);
  expect((await mcp.listTools()).tools.length).toBeGreaterThan(0);
  await mcp.close();
});

it("stops the commands, and serve, at a secrets file without its fields", () => {
  const broken = join(home, "broken");
  mkdirSync(broken);
  writeFileSync(join(broken, "secrets.json"), "{}", { mode: 0o600 });
  const other = { ...env, GARMIN_REMOTE_STATE_DIR: broken };
  const text = `${join(broken, "secrets.json")} is damaged: "setup --force" makes a new password and ends the access of all apps.\n`;
  for (const args of [["serve"], ["allow", "abcd1234"], ["clients"], ["revoke", "--all"]]) {
    const r = spawnSync(process.execPath, [...NODE, "dist/main.js", ...args], {
      env: other,
      encoding: "utf8",
      timeout: 20_000,
    });
    expect([args[0], r.status, r.stderr]).toEqual([args[0], 1, text]);
  }
});

it("reads no file outside the data folder", async () => {
  const { access_token } = await app().connect(password);
  const mcp = await connect(access_token);
  const r = await mcp.callTool({ name: "showDashboard", arguments: { path: "/etc/x.html" } });
  expect(r.isError).toBe(true);
  expect(JSON.stringify(r.content)).toContain("must be in the data folder");
  await mcp.close();
});

it("lists the access and ends it from another terminal, while the server runs", async () => {
  const chatgpt = app(CHATGPT);
  const { access_token, refresh_token } = await chatgpt.connect(password);
  const list = cli("clients").stdout;
  expect(list).toContain(CHATGPT);
  const own = /'([0-9a-f]{8})'/.exec(list.split("\n").find((l) => l.includes(CLAUDE)) ?? "")?.[1];
  expect(cli("revoke", String(own))).toMatchObject({
    status: 0,
    stdout: "Ended the access of 1 app(s).\n",
  });
  expect(cli("revoke", "nonsense")).toMatchObject({ status: 1 });
  expect(cli("revoke", "00000000")).toMatchObject({
    status: 1,
    stdout: "",
    stderr: 'No app has this id: run "clients" for the list.\n',
  });
  expect(cli("revoke", "--all").stdout).toMatch(/Ended the access of \d+ app/);
  expect(cli("clients").stdout).toBe("No app has access.\n");
  expect(cli("revoke", "--all")).toMatchObject({
    status: 0,
    stdout: "Ended the access of 0 app(s).\n",
  });
  const activity = cli("activity").stdout;
  expect(activity).toContain("access given");
  expect(activity).toContain("access ended by the owner");
  const headers = { authorization: `Bearer ${access_token}` };
  expect((await send(port, "POST", "/mcp", "{}", headers)).status).toBe(401);
  expect((await chatgpt.refresh(refresh_token)).error).toBe("invalid_grant");
});

it("keeps the access after a restart, and stops cleanly", async () => {
  const { access_token } = await app().connect(password);
  expect(await stop()).toBe(0);
  await serve();
  const mcp = await connect(access_token);
  expect((await mcp.listTools()).tools.length).toBeGreaterThan(0);
  await mcp.close();
});

it("stops within seconds also while Garmin does not answer", async () => {
  const { access_token } = await app().connect(password);
  const mcp = await connect(access_token);
  const call = mcp.callTool({ name: "garminGet", arguments: { path: "/never" } }).catch(() => {});
  await vi.waitFor(() => expect(garminCalls).toContain("GET /never"));
  const start = Date.now();
  expect(await stop()).toBe(0);
  expect(Date.now() - start).toBeLessThan(10_000);
  await call;
  await mcp.close();
  await serve();
}, 30_000);

it("says in one line that another program has the port", () => {
  const { status, stderr } = cli("serve");
  expect(status).toBe(1);
  expect(stderr.trim().split("\n")).toEqual([expect.stringContaining("EADDRINUSE")]);
});

it("shows the address in the log without a password that is in it", async () => {
  await stop();
  const before = env;
  const from = output.length;
  env = { ...before, GARMIN_REMOTE_URL: ISSUER.replace("https://", "https://me:url-s3cret@") };
  await serve();
  await stop();
  env = before;
  expect(output.slice(from)).toContain(`Add ${ISSUER}/mcp to your assistant`);
  expect(output.slice(from)).not.toContain("url-s3cret");
  await serve();
});

it.each(["99999", "abc"])("says what is wrong with the port %s", (bad) => {
  const before = env;
  env = { ...before, GARMIN_REMOTE_PORT: bad };
  const { status, stderr } = cli("serve");
  env = before;
  expect(status).toBe(1);
  expect(stderr).toMatch(/port.*>= 0 and < 65536/);
});

it("takes a data folder with ~, as the local server does", async () => {
  await stop();
  env.GARMIN_DATA_DIR = "~/my-data";
  await serve();
  const mcp = await connect((await app().connect(password)).access_token);
  await mcp.callTool({ name: "writeDashboard", arguments: { layout: "preset" } });
  await mcp.close();
  await stop();
  delete env.GARMIN_DATA_DIR;
  await serve();
  expect(readdirSync(join(home, "my-data"))).toContain("garmin-dashboard.html");
  expect(existsSync("~")).toBe(false);
}, 30_000);

it("shows the new password also when it cannot end the old access, and says so", async () => {
  const file = new DatabaseSync(join(state, "access.db"));
  file.exec("BEGIN EXCLUSIVE");
  const r = cli("setup", "--force");
  file.exec("ROLLBACK");
  file.close();
  expect([r.status, r.stderr]).toEqual([
    1,
    'The apps can still have access: run "revoke --all". The first app needs a command too. (database is locked)\n',
  ]);
  password = /^ {2}(\S{32})$/m.exec(r.stdout)?.[1] ?? "";
  expect(cli("revoke", "--all").status).toBe(0);
  expect((await app().openPage()).answer.status).toBe(403);
  expect((await app().connect(password)).status).toBe(200);
}, 30_000);

it("says how to go on with a damaged access.db, and a new password makes it work again", async () => {
  const { access_token } = await app().connect(password);
  writeFileSync(join(state, "access.db"), "text".repeat(5000));
  const damaged =
    `${join(state, "access.db")} is damaged: put a copy of the state folder back, or run "setup --force", ` +
    "which makes a new password and ends the access of all apps.\n";
  for (const args of [["clients"], ["activity"], ["revoke", "--all"], ["serve"]]) {
    expect(cli(...args)).toMatchObject({ status: 1, stdout: "", stderr: damaged });
  }
  const r = cli("setup", "--force");
  expect([r.status, r.stderr]).toEqual([0, ""]);
  password = /^ {2}(\S{32})$/m.exec(r.stdout)?.[1] ?? "";
  // the server that still runs must not give the old access
  const headers = { authorization: `Bearer ${access_token}` };
  expect((await send(port, "POST", "/mcp", "{}", headers)).status).not.toBe(200);
  await stop();
  await serve();
  expect((await send(port, "POST", "/mcp", "{}", headers)).status).toBe(401);
  expect((await app().connect(password)).status).toBe(200);
}, 30_000);

it("lets the first app in without a command after a new password", async () => {
  password = /^ {2}(\S{32})$/m.exec(cli("setup", "--force").stdout)?.[1] ?? "";
  expect((await app().openPage()).answer.status).toBe(200);
  expect((await app().connect(password)).status).toBe(200);
  expect((await app().openPage()).answer.status).toBe(403);
});

it("a new password ends every access, and replaces the old one without a restart", async () => {
  const old = password;
  const { access_token } = await app().connect(old);
  expect(cli("setup").status).toBe(1);
  password = /^ {2}(\S{32})$/m.exec(cli("setup", "--force").stdout)?.[1] ?? "";
  const headers = { authorization: `Bearer ${access_token}` };
  expect((await send(port, "POST", "/mcp", "{}", headers)).status).toBe(401);
  const { browser: b, path } = await app().openPage();
  expect((await b.go("POST", path, { password: old })).status).toBe(401);
  expect((await app().connect(password)).status).toBe(200);
});

it("a revoke also closes the sign-in that the owner allowed", async () => {
  const { path, browser: b, answer } = await app().openPage();
  expect(answer.status).toBe(403);
  cli("allow", codeOn(answer.body));
  // a wrong id changes nothing
  expect(cli("revoke", "nonsense").status).toBe(1);
  expect((await b.go("GET", path)).status).toBe(200);
  cli("revoke", "--all");
  expect((await b.go("POST", path, { password })).status).toBe(403);
});

it("needs the code of one sign-in", () => {
  for (const code of [[], ["first"], ["1234567"], ["../../xx"]]) {
    expect(cli("allow", ...code)).toMatchObject({
      status: 1,
      stderr: "Give the code that the sign-in page shows\n",
    });
  }
});

it("logs the day that it has, and warns about a TZ that is not a name", async () => {
  await stop();
  const logged = async (tz: string) => {
    env.TZ = tz;
    const from = output.length;
    await serve();
    const text = output.slice(from);
    await stop();
    return text;
  };
  const good = await logged("Pacific/Kiritimati");
  expect(good).toContain("GMT+14:00");
  expect(good).not.toContain("is not a name");
  // it starts and answers /health (in `serve`) with a value that Intl does not know
  expect(await logged("Europe/Rom")).toContain('TZ="Europe/Rom" is not a name such as Europe/Rome');
  delete env.TZ;
  await serve();
}, 30_000);

it("listens on this machine only", () => {
  expect(output).toContain(`listening on 127.0.0.1:${port}`);
});

// last: it looks at everything that the tests above left
it("logs the tool calls, with no argument and no Garmin data", () => {
  const lines = output.split("\n").filter((l) => l.includes(" called "));
  expect(lines.length).toBeGreaterThan(5);
  for (const line of lines) {
    expect(line).toMatch(
      /^\S+Z (claude\.ai|chatgpt\.com) called [a-zA-Z]+: (ok|failed), \d+\.\d s$/,
    );
  }
  expect(output).toMatch(/called garminGet: ok/);
  expect(output).toMatch(/called showDashboard: failed/);
  expect(output).not.toContain("/etc/x.html");
});

it("logs no tool call when the owner sets this off, but still the start and the access", async () => {
  const before = env;
  const from = output.length;
  for (const off of ["false", "OFF", "0", "no"]) {
    await stop();
    env = { ...before, GARMIN_REMOTE_LOG_CALLS: off };
    await serve();
    const mcp = await connect((await app().connect(password)).access_token);
    expect((await mcp.callTool({ name: "showDashboard", arguments: {} })).isError).toBeFalsy();
    await mcp.close();
  }
  expect(output.slice(from)).not.toContain(" called ");
  expect(output.slice(from).match(/listening on/g)).toHaveLength(4);
  expect(output.slice(from).match(/access given to/g)).toHaveLength(4);

  // an empty value is what a compose file gives when .env does not have the line
  await stop();
  env = { ...before, GARMIN_REMOTE_LOG_CALLS: "" };
  await serve();
  const mcp = await connect((await app().connect(password)).access_token);
  await mcp.callTool({ name: "showDashboard", arguments: {} });
  await mcp.close();
  expect(output.slice(from).match(/ called showDashboard: ok/g)).toHaveLength(1);
  env = before;
});

it("starts with a copy of .env.example that has only the address", async () => {
  await stop();
  const before = env;
  const file = join(home, "example.env");
  const text = readFileSync(".env.example", "utf8")
    .replace(/^GARMIN_REMOTE_URL=$/m, `GARMIN_REMOTE_URL=${ISSUER}`)
    .replace(/^GARMIN_REMOTE_PORT=.*$/m, `GARMIN_REMOTE_PORT=${port}`)
    .replace(/^GARMIN_REMOTE_STATE_DIR=$/m, `GARMIN_REMOTE_STATE_DIR=${state}`);
  writeFileSync(file, text, { mode: 0o600 });
  const { PATH, HOME, TEST_CLIENT_KEY, GARMIN_BASE_URL, GARMIN_PERSONAL_API_KEY } = before;
  env = { PATH, HOME, TEST_CLIENT_KEY, GARMIN_BASE_URL, GARMIN_PERSONAL_API_KEY };
  const from = output.length;
  NODE.push(`--env-file=${file}`);
  try {
    await serve();
    const mcp = await connect((await app().connect(password)).access_token);
    await mcp.callTool({ name: "showDashboard", arguments: {} });
    await mcp.close();
    expect(output.slice(from)).toContain(`listening on 127.0.0.1:${port}. Add ${ISSUER}/mcp`);
    expect(output.slice(from)).toContain(" called showDashboard: ok");
    await stop();
  } finally {
    NODE.pop();
    env = before;
  }
  await serve();
});

it("prints no text of an error from a library, or of one that stops the server", async () => {
  await stop();
  const from = output.length;
  const before = env;
  // after the start line: first a library that prints an error, then an error that nothing catches
  const script = `
    const write = process.stderr.write;
    process.stderr.write = function (text, ...rest) {
      if (String(text).includes("listening on")) {
        setTimeout(() => console.error(new Error("${HEALTH}")), 200);
        setTimeout(() => process.stderr.write("${HEALTH}"), 300);
        setTimeout(() => Promise.reject(new Error("${HEALTH}")), 1000);
      }
      return write.call(this, text, ...rest);
    };`;
  env = { ...before, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(script)}` };
  await serve();
  const code = await new Promise((done) => server.once("exit", done));
  env = before;
  expect(code).toBe(1);
  expect(output.slice(from)).toMatch(/^\S+Z a library reported: Error/m);
  expect(output.slice(from)).toMatch(/^\S+Z stopped: Error/m);
  expect(output.slice(from)).not.toContain(HEALTH);
  await serve();
});

it("has no Garmin data in the output of the server", async () => {
  const from = output.length;
  const mcp = await connect((await app().connect(password)).access_token);
  const answer = await mcp.callTool({ name: "garminGet", arguments: { path: "/hello" } });
  await mcp.close();
  expect(JSON.stringify(answer)).toContain(HEALTH); // the app gets it
  expect(output.slice(from)).toContain(" called garminGet: ok");
  expect(output).not.toContain(HEALTH);
  expect(output).not.toContain("/hello"); // and the argument
});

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

it("says that there is no activity, and needs a setup", () => {
  const empty = mkdtempSync(join(tmpdir(), "activity-"));
  const before = env;
  env = { ...env, GARMIN_REMOTE_STATE_DIR: empty };
  expect(cli("activity")).toMatchObject({ status: 1, stderr: expect.stringContaining("setup") });
  cli("setup");
  expect(cli("activity")).toMatchObject({ status: 0, stdout: "No activity yet.\n" });
  env = before;
});

it("shows the version of the main package, as a preview", () => {
  const { version } = JSON.parse(readFileSync("../package.json", "utf8")) as { version: string };
  for (const name of ["version", "-v", "--version"]) {
    expect(cli(name)).toMatchObject({ status: 0, stdout: `${version}-preview\n`, stderr: "" });
  }
});

it("explains itself", () => {
  expect(cli()).toMatchObject({ status: 0, stdout: expect.stringContaining("GARMIN_REMOTE_URL") });
  for (const help of ["help", "-h", "--help"]) {
    expect(cli(help)).toMatchObject({ status: 0, stdout: cli().stdout });
  }
  for (const wrong of ["nonsense", "-H", ""]) expect(cli(wrong).status).toBe(2);
  // help after a command must not run the command: "setup" makes a password
  const before = env;
  const empty = join(home, "help");
  env = { ...env, GARMIN_REMOTE_STATE_DIR: empty };
  for (const args of [
    ["setup", "--help"],
    ["setup", "--force", "-h"],
    ["serve", "-h"],
  ]) {
    expect(cli(...args)).toMatchObject({ status: 0, stdout: cli().stdout, stderr: "" });
  }
  expect(existsSync(empty)).toBe(false);
  env = before;
  env = { ...env, GARMIN_REMOTE_URL: "" };
  expect(cli("serve").stderr).toContain("Set GARMIN_REMOTE_URL");
});
