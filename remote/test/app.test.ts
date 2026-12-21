// The login and the gate on a local port, with the real login library. Nothing leaves the machine.
import { mkdtempSync, statSync } from "node:fs";
import { type IncomingMessage, request, type Server } from "node:http";
import { type AddressInfo, connect as connectTcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp, KNOWN_CLIENTS, type Options } from "../src/app.ts";
import {
  allowFirst,
  allowSignIn,
  closeOthers,
  closeSignIn,
  isSignInOpen,
  readSecrets,
  setup,
} from "../src/state.ts";
import { Store } from "../src/store.ts";
import {
  Assistant,
  authorizePath,
  Browser,
  CALLBACK,
  CHATGPT,
  CLAUDE,
  codeOn,
  documentAt,
  ISSUER,
  RESOURCE,
  send,
} from "./assistant.ts";

let dir = "";
let password = "";
let port = 0;
let store: Store;
let server: Server;
let claude: Assistant;
let chatgpt: Assistant;
const log = vi.fn();
const mcp = vi.fn(async (r: Request) => Response.json({ url: r.url, got: await r.text() }));
const web = vi.fn(async (url: string | URL | Request) => documentAt(String(url)));

async function start(extra: Partial<Options> = {}): Promise<void> {
  store = new Store(dir);
  const secrets = () => readSecrets(dir);
  // open for each sign-in: the tests of the window use the real functions
  const always = { signInOpen: () => true, closeOthers: () => {} };
  const options = { publicUrl: ISSUER, secrets, ...always, store, log, mcp, fetch: web };
  server = createApp({ ...options, ...extra });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
  claude = new Assistant(port, CLAUDE);
  chatgpt = new Assistant(port, CHATGPT);
}
async function stop(): Promise<void> {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  store.close();
}
beforeEach(async () => {
  vi.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), "app-"));
  password = setup(dir);
  await start();
});
afterEach(async () => {
  vi.useRealTimers();
  await stop();
});

/** The apps of the saved sign-ins, also of one without a token yet: `access` does not list that one. */
function grants(): unknown[] {
  const file = new DatabaseSync(join(dir, "access.db"), { readOnly: true });
  const rows = file
    .prepare("SELECT json_extract(payload, '$.clientId') AS app FROM item WHERE model = 'Grant'")
    .all();
  file.close();
  return rows.map((r) => r.app);
}

const call = (token?: string, headers: Record<string, string> = {}) =>
  send(port, "POST", "/mcp", "{}", {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...headers,
  });

it.each([CLAUDE, CHATGPT])("signs in, calls and renews as %s", async (id) => {
  const app = new Assistant(port, id);
  const back = await app.signIn(password);
  expect(back.origin + back.pathname).toBe(CALLBACK[id]);
  expect(back.searchParams.get("state")).toBe("st");
  expect(back.searchParams.get("iss")).toBe(ISSUER);
  const first = await app.exchange(back.searchParams.get("code") ?? "");
  expect(first).toMatchObject({ status: 200, expires_in: 3600 });
  expect(await call(first.access_token)).toMatchObject({
    status: 200,
    body: JSON.stringify({ url: RESOURCE, got: "{}" }),
  });
  // the MCP server must not see the token
  expect(mcp.mock.calls[0][0].headers.get("authorization")).toBeNull();
  const second = await app.refresh(first.refresh_token);
  expect(second.status).toBe(200);
  expect(second.refresh_token).not.toBe(first.refresh_token);
  expect((await call(second.access_token)).status).toBe(200);
});

it("keeps an app that is used each month signed in for 180 days, and no longer", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  let { refresh_token } = await claude.connect(password);
  for (let day = 29; day < 180; day += 29) {
    vi.advanceTimersByTime(29 * 24 * 3600_000);
    const next = await claude.refresh(refresh_token);
    expect(next.status, `day ${day}`).toBe(200);
    refresh_token = next.refresh_token;
  }
  vi.advanceTimersByTime(7 * 24 * 3600_000);
  expect((await claude.refresh(refresh_token)).error).toBe("invalid_grant");
});

it("ends the access of an app that nobody used for 30 days", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { refresh_token } = await claude.connect(password);
  vi.advanceTimersByTime(30 * 24 * 3600_000 + 1000);
  expect((await claude.refresh(refresh_token)).error).toBe("invalid_grant");
});

it("writes at most 60 lines a minute about strangers, so that they cannot fill the disk", async () => {
  for (let i = 0; i < 80; i++) await send(port, "GET", "/auth?client_id=x");
  expect(log.mock.calls.length).toBe(60);
});

/** Sends the start of a token request, then ends the connection before the body is complete. */
const breakOff = () =>
  new Promise<void>((done) => {
    const socket = connectTcp(port, "127.0.0.1", () => {
      const head = [
        "POST /token HTTP/1.1",
        `Host: ${new URL(ISSUER).host}`,
        "Content-Type: application/x-www-form-urlencoded",
        "Content-Length: 100",
      ];
      socket.end(`${head.join("\r\n")}\r\n\r\na=`);
    });
    socket.resume().on("close", () => done());
  });

it.each([
  ["one request", 1, 2],
  ["many requests", 80, 60],
])("keeps the limit of the log for %s that a stranger breaks off", async (_, count, lines) => {
  // the login library prints an error itself when nothing listens for it
  const printed = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (let i = 0; i < count; i++) await breakOff();
    await vi.waitFor(() => expect(log.mock.calls.length).toBeGreaterThanOrEqual(lines));
    await send(port, "GET", "/health");
    expect(printed).not.toHaveBeenCalled();
    expect(log.mock.calls.length).toBe(lines);
    expect(log.mock.calls.flat()).toContainEqual(
      expect.stringMatching(/^login request failed: \w*Error\b/),
    );
    expect(log.mock.calls.flat().join("")).not.toContain("    at ");
  } finally {
    printed.mockRestore();
  }
});

it("does not wait long for a slow stranger", () => {
  expect([server.headersTimeout, server.requestTimeout]).toEqual([10_000, 30_000]);
});

it("gets the client documents with the fetch of Node.js when no other is given", async () => {
  await stop();
  vi.stubGlobal("fetch", web);
  try {
    await start({ fetch: undefined });
  } finally {
    vi.unstubAllGlobals();
  }
  expect((await claude.signIn(password)).searchParams.get("code")).toBeTruthy();
  expect(web).toHaveBeenCalled();
});

it("knows the apps that the test client acts as", () => {
  expect(KNOWN_CLIENTS).toEqual([CLAUDE, CHATGPT]);
});

it("leads an app from the first 401 to the login, at the address of the owner only", async () => {
  const r = await call();
  expect(r.status).toBe(401);
  const at = /resource_metadata="([^"]+)"/.exec(String(r.headers["www-authenticate"]))?.[1];
  const resource = JSON.parse((await send(port, "GET", new URL(at ?? "").pathname)).body);
  expect(resource).toMatchObject({ resource: RESOURCE, authorization_servers: [ISSUER] });
  expect(resource).toMatchObject({ resource_name: "Garmin Personal (remote)" });
  // a forged forwarded host must not get into the addresses
  const meta = await send(port, "GET", "/.well-known/oauth-authorization-server", undefined, {
    "x-forwarded-host": "evil.example",
    forwarded: "host=evil.example",
  });
  expect(meta.body).not.toContain("evil.example");
  const login = JSON.parse(meta.body);
  expect(login).toMatchObject({
    issuer: ISSUER,
    token_endpoint: `${ISSUER}/token`,
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
  // nobody can register an app
  expect(login).not.toHaveProperty("registration_endpoint");
});

it("takes a code one time; its second use ends the access that it gave", async () => {
  const code = await claude.code(password);
  const good = await claude.exchange(code);
  expect((await claude.exchange(code)).error).toBe("invalid_grant");
  expect((await call(good.access_token)).status).toBe(401);
  expect((await claude.refresh(good.refresh_token)).error).toBe("invalid_grant");
});

it("ends the access when a refresh token comes twice: one of its two holders is a thief", async () => {
  const first = await claude.connect(password);
  const second = await claude.refresh(first.refresh_token);
  expect((await claude.refresh(first.refresh_token)).error).toBe("invalid_grant");
  expect((await claude.refresh(second.refresh_token)).error).toBe("invalid_grant");
  expect((await call(second.access_token)).status).toBe(401);
});

it("gives nothing for a stolen code, without the verifier or from another app", async () => {
  const wrong = { code_verifier: "x".repeat(43) };
  const code = await claude.code(password);
  expect((await claude.exchange(code, wrong)).error).toBe("invalid_grant");
  const other = await claude.code(password);
  const asChatgpt = await chatgpt.exchange(other, { redirect_uri: CALLBACK[CLAUDE] });
  expect(asChatgpt.error).toBe("invalid_grant");
});

it("asks ChatGPT for its signature: its id alone gets nothing", async () => {
  const code = await chatgpt.code(password);
  const r = await send(port, "POST", "/token", {
    grant_type: "authorization_code",
    client_id: CHATGPT,
    code,
    redirect_uri: CALLBACK[CHATGPT],
  });
  expect(JSON.parse(r.body).error).toBe("invalid_client");
});

it("refuses an unknown app without a look at its document, unless the owner adds it", async () => {
  const id = "https://evil.example/client.json";
  const refused = await new Assistant(port, id).openPage();
  expect(refused).toMatchObject({ at: "", answer: { status: 400 } });
  expect(web).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith(expect.stringContaining(id));
  await stop();
  await start({ clients: [id] });
  await new Assistant(port, id).openPage();
  expect(web).toHaveBeenCalledWith(id, expect.anything());
});

it.each(["https://evil.example/cb", `${CALLBACK[CLAUDE]}/x`])(
  "sends the browser nowhere for the return address %s",
  async (redirect_uri) => {
    const { at, answer } = await claude.openPage({ redirect_uri });
    expect(at).toBe("");
    expect(answer.status).toBe(400);
  },
);

it.each([
  ["no PKCE", { code_challenge: "", code_challenge_method: "" }, "invalid_request"],
  ["plain PKCE", { code_challenge_method: "plain" }, "invalid_request"],
  ["a token for another server", { resource: "https://other.example/mcp" }, "invalid_target"],
])("refuses %s", async (_, extra, error) => {
  const { at } = await claude.openPage(extra as Record<string, string>);
  expect(new URL(at).searchParams.get("error")).toBe(error);
});

it("gives a token for this server when the app names none", async () => {
  const { browser, path } = await claude.openPage({ resource: "" });
  const { at } = await browser.follow(await browser.go("POST", path, { password }));
  const code = new URL(at).searchParams.get("code") ?? "";
  const { access_token } = await claude.exchange(code);
  expect((await call(access_token)).status).toBe(200);
});

it("gives nothing for a wrong password; the right one then works", async () => {
  const { browser, path } = await claude.openPage();
  for (const form of [{ password: "guess" }, {}] as Record<string, string>[]) {
    const r = await browser.go("POST", path, form);
    expect(r.status).toBe(401);
    expect(r.body).toContain("not correct");
    // a screen reader says the reason at the field
    expect(r.body).toContain('id="error" role="alert"');
    expect(r.body).toContain('aria-describedby="error"');
    expect(r.body).toContain('aria-invalid="true"');
    expect(r.headers.location).toBeUndefined();
  }
  expect(grants()).toEqual([]);
  const { at } = await browser.follow(await browser.go("POST", path, { password }));
  expect(new URL(at).searchParams.get("code")).toBeTruthy();
});

const realWindow = {
  signInOpen: (code: string) => isSignInOpen(dir, code),
  closeOthers: (code: string) => closeOthers(dir, code),
};
async function startWithWindow(): Promise<void> {
  await stop();
  await start(realWindow);
  allowFirst(dir);
}

it("gives nothing while new sign-ins are closed, also for the right password", async () => {
  await startWithWindow();
  closeSignIn(dir);
  const { browser, path, answer } = await claude.openPage();
  expect(answer.status).toBe(403);
  expect(answer.headers["cache-control"]).toBe("no-store");
  const text = answer.body.replace(/\s+/g, " ");
  // the app, then the warning, then the steps: a link from a stranger must not lead to the command
  const parts = [
    "<h1>Allow this sign-in</h1>",
    "<strong>claude.ai</strong> asks for access to your Garmin data.",
    "Did you start this connection yourself, a moment ago?",
    "1. Run this command on the machine of your server",
    " allow ",
    "2. Continue within 10 minutes",
    "I ran the command</a>",
    "The next page asks for your password.",
  ].map((part) => text.indexOf(part));
  expect(parts).not.toContain(-1);
  expect(parts).toEqual(parts.toSorted((a, b) => a - b));
  expect(answer.body).not.toContain("<form");
  const id = codeOn(answer.body);
  const commands = [...answer.body.matchAll(/<code class="command">(.*?)<\/code>/g)];
  expect(commands.map(([, command]) => command)).toEqual([
    `docker compose exec garmin remote allow ${id}`,
    `node dist/main.js allow ${id}`,
  ]);
  // the owner of a second app must not think that something is broken
  expect(text).toContain(
    "Only the first app, in the hour after <code>setup</code>, connects without this step.",
  );
  const right = await browser.go("POST", path, { password });
  const wrong = await browser.go("POST", path, { password: "wrong" });
  expect([right.status, right.headers.location]).toEqual([403, undefined]);
  // the answer must not tell that a stolen password is correct
  expect([wrong.status, wrong.body.length]).toEqual([403, right.body.length]);
  expect(grants()).toEqual([]);
  expect(log).toHaveBeenCalledWith("sign-in refused: new sign-ins are closed");
  // the owner runs the command: the same page then works
  allowSignIn(dir, codeOn(answer.body));
  expect((await browser.go("GET", path)).body).toContain("<form");
  const { at } = await browser.follow(await browser.go("POST", path, { password }));
  expect(new URL(at).searchParams.get("code")).toBeTruthy();
});

it("lets in only the sign-in that the owner allowed, not a thief who waits with the password", async () => {
  await startWithWindow();
  closeSignIn(dir);
  const thief = await chatgpt.openPage();
  const owner = await claude.openPage();
  expect(codeOn(thief.answer.body)).not.toBe(codeOn(owner.answer.body));
  // each page names its own app
  expect(thief.answer.body).toContain("<strong>chatgpt.com</strong>");
  expect(thief.answer.body).not.toContain("claude.ai");
  allowSignIn(dir, codeOn(owner.answer.body));
  expect((await thief.browser.go("GET", thief.path)).status).toBe(403);
  expect((await thief.browser.go("POST", thief.path, { password })).status).toBe(403);
  const r = await owner.browser.go("POST", owner.path, { password });
  expect(r.status).toBe(303);
  expect((await thief.browser.go("POST", thief.path, { password })).status).toBe(403);
  expect(grants()).toEqual([CLAUDE]);
});

it("lets only one app in after setup, also when two send the password at the same time", async () => {
  await startWithWindow();
  const pages = [await claude.openPage(), await chatgpt.openPage()];
  expect(pages.map((p) => p.answer.status)).toEqual([200, 200]);
  const sent = pages.map((p) => p.browser.go("POST", p.path, { password }));
  const statuses = (await Promise.all(sent)).map((r) => r.status);
  expect(statuses.toSorted()).toEqual([303, 403]);
  expect(grants()).toHaveLength(1);
});

it.each([
  ["a revoke", () => closeSignIn(dir)],
  ["a new password", () => void setup(dir, true)],
])("keeps no access that %s in another terminal did not see", async (_, meanwhile) => {
  await stop();
  // it comes after the password check, before the server saves the access
  await start({ ...realWindow, closeOthers: meanwhile });
  allowFirst(dir);
  const { browser, path } = await claude.openPage();
  expect((await browser.go("POST", path, { password })).status).toBe(403);
  expect(grants()).toEqual([]);
});

it("gives one access for a form that comes two times", async () => {
  await startWithWindow();
  const { browser, path } = await claude.openPage();
  await browser.go("POST", path, { password });
  const { at } = await browser.follow(await browser.go("POST", path, { password }));
  const code = new URL(at).searchParams.get("code") ?? "";
  expect((await claude.exchange(code)).status).toBe(200);
  expect(grants()).toHaveLength(1);
});

it("gives one access when the second form starts before the first one ends", async () => {
  await startWithWindow();
  const { browser, path } = await claude.openPage();
  const body = `password=${password}`;
  const requests: IncomingMessage[] = [];
  server.on("request", (req) => requests.push(req));
  const cookie = browser.cookie();
  const head = `POST ${path} HTTP/1.1\r\nHost: garmin.example\r\nOrigin: ${ISSUER}\r\nCookie: ${cookie}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`;
  const slow = connectTcp(port, "127.0.0.1");
  let got = "";
  slow.on("data", (d) => (got += d));
  slow.write(head);
  const other = connectTcp(port, "127.0.0.1");
  other.write(head);
  other.resume();
  // both requests are in the handler, which waits for the body: @hono/node-server reads it with a
  // "data" listener, and nothing listens before that
  await vi.waitFor(() =>
    expect(requests.map((r) => r.listenerCount("data") > 0)).toEqual([true, true]),
  );
  other.write(body);
  await new Promise((done) => other.once("close", done));
  slow.write(body);
  await new Promise((done) => slow.once("close", done));
  expect(got).toMatch(/^HTTP\/1\.1 303/);
  expect(grants()).toHaveLength(1);
});

it("takes a HEAD for a look at the page, not for a wrong password", async () => {
  const { browser, path } = await claude.openPage();
  expect((await browser.go("HEAD", path)).status).toBe(200);
  expect(log).not.toHaveBeenCalledWith("wrong password");
});

it("a wrong password does not use up the first sign-in", async () => {
  await startWithWindow();
  const { browser, path } = await claude.openPage();
  expect((await browser.go("POST", path, { password: "wrong" })).status).toBe(401);
  expect((await claude.connect(password)).status).toBe(200);
});

it("refuses the password when the sign-in closed after the page opened", async () => {
  await startWithWindow();
  const { browser, path, answer } = await claude.openPage();
  expect(answer.status).toBe(200);
  closeSignIn(dir);
  expect((await browser.go("POST", path, { password })).status).toBe(403);
  expect(grants()).toEqual([]);
});

it("lets an app that has access continue while new sign-ins are closed", async () => {
  await startWithWindow();
  const first = await claude.connect(password);
  closeSignIn(dir);
  expect((await call(first.access_token)).status).toBe(200);
  const second = await claude.refresh(first.refresh_token);
  expect((await call(second.access_token)).status).toBe(200);
  // also after a restart
  await stop();
  await start(realWindow);
  expect((await call(second.access_token)).status).toBe(200);
  expect((await claude.openPage()).answer.status).toBe(403);
});

it("lets the owner in while a stranger tries passwords", async () => {
  const stranger = await claude.openPage();
  const seen: number[] = [];
  for (let i = 0; i < 20; i++) {
    const r = await stranger.browser.go("POST", stranger.path, { password: "guess" });
    seen.push(r.status);
    // the password can be correct: the page did not look at it
    if (r.status === 429) expect(r.body).not.toContain('aria-invalid="true"');
  }
  expect(seen).toEqual([...Array(10).fill(401), ...Array(10).fill(429)]);
  expect((await claude.connect(password)).status).toBe(200);
});

it("uses a new password at once, and the old one gives nothing", async () => {
  const old = password;
  password = setup(dir, true);
  const { browser, path } = await claude.openPage();
  expect((await browser.go("POST", path, { password: old })).status).toBe(401);
  expect((await claude.connect(password)).status).toBe(200);
});

it("shows the page only to the browser that started the sign-in", async () => {
  const one = await claude.openPage();
  const stranger = new Browser(port);
  expect((await stranger.go("GET", one.path)).status).toBe(400);
  expect((await stranger.go("POST", one.path, { password })).status).toBe(400);
  expect((await one.browser.go("GET", "/sign-in/another")).status).toBe(400);
  expect(grants()).toEqual([]);
});

it("refuses the form from another site, also with the cookies and the password", async () => {
  const { browser, path } = await claude.openPage();
  for (const origin of ["https://evil.example", "null"]) {
    expect((await browser.go("POST", path, { password }, { origin })).status).toBe(403);
  }
  expect(grants()).toEqual([]);
});

it("asks for the password again in a browser that signed in before", async () => {
  const { browser, path } = await claude.openPage();
  await browser.follow(await browser.go("POST", path, { password }));
  const { at, answer } = await browser.follow(await browser.go("GET", authorizePath()));
  expect(new URL(at).pathname).toMatch(/^\/sign-in\//);
  expect(answer.body).toContain('type="password"');
});

it("shows each page of the sign-in with a style that its policy lets in", async () => {
  await startWithWindow();
  const { browser, path, answer: form } = await claude.openPage();
  const wrong = await browser.go("POST", path, { password: "guess" });
  const failed = await browser.go("GET", "/sign-in/another");
  closeSignIn(dir);
  const { answer: closed } = await chatgpt.openPage();
  const pages = [form, wrong, failed, closed];
  expect(pages.map((p) => p.status)).toEqual([200, 401, 400, 403]);
  const nonces = pages.map((p) => {
    const nonce = /<style nonce="([^"]+)">/.exec(p.body)?.[1];
    expect(p.headers["content-security-policy"]).toContain(`style-src 'nonce-${nonce}'`);
    return nonce;
  });
  // a nonce that comes again protects nothing
  expect(new Set(nonces).size).toBe(4);
  for (const { body } of pages) {
    expect(body.match(/<h1>/g)).toHaveLength(1);
    expect(body).not.toMatch(/\sstyle=|undefined|\[object/);
    const classes = [...body.matchAll(/ class="([^"]+)"/g)].flatMap((m) => m[1].split(" "));
    for (const name of new Set(classes))
      expect(body, name).toMatch(new RegExp(`\\.${name}\\b.*[{,]`));
  }
});

it("never shows what a person typed, nor what a link says", async () => {
  const { browser, path } = await claude.openPage();
  const typed = "my-secret<script>x</script>";
  const wrong = await browser.go("POST", path, { password: typed });
  const link = await browser.go("GET", `${path}?error=%3Cscript%3Ex%3C/script%3E-from-a-link`);
  const other = await browser.go("GET", "/sign-in/%3Cscript%3Ex%3C%2Fscript%3E");
  expect([wrong.status, link.status, other.status]).toEqual([401, 200, 400]);
  for (const { body } of [wrong, link, other]) {
    expect(body).not.toMatch(/<script|my-secret|from-a-link/);
    expect(body).not.toContain(password);
  }
  expect(JSON.stringify(log.mock.calls)).not.toContain("my-secret");
});

it("shows the warning about a link from another person before the password", async () => {
  const { answer } = await claude.openPage();
  const warning = answer.body.indexOf("Continue only if you pressed Connect");
  expect(warning).toBeGreaterThan(-1);
  expect(warning).toBeLessThan(answer.body.indexOf("<form"));
  // no error before the first try
  expect(answer.body).not.toMatch(/role="alert">|aria-describedby/);
});

it("names the app and the return address on a page that no site can frame or cache", async () => {
  const { answer } = await chatgpt.openPage();
  expect(answer.body.match(/<dd>\s*chatgpt\.com\s*<\/dd>/g)).toHaveLength(2);
  const policy = answer.headers["content-security-policy"];
  expect(String(policy).split(/; ?/).filter(Boolean)).toEqual([
    "default-src 'none'",
    expect.stringMatching(/^style-src 'nonce-[\w+/=-]{16,}'$/),
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ]);
  expect(answer.headers["referrer-policy"]).toBe("same-origin");
  // the form goes to the address of this page, and to no other
  expect(answer.body.match(/<form[^>]*>/g)).toEqual(['<form class="field sky" method="post">']);
  expect(answer.headers["x-frame-options"]).toBe("DENY");
  expect(answer.headers["cache-control"]).toBe("no-store");
});

it("gives the MCP server no request without a valid token", async () => {
  const { access_token, refresh_token } = await claude.connect(password);
  for (const bad of [undefined, "guess", refresh_token, password]) {
    expect((await call(bad)).status).toBe(401);
  }
  // a token in an address ends up in logs
  const inUrl = await send(port, "POST", `/mcp?access_token=${access_token}`, "{}");
  expect(inUrl.status).toBe(401);
  expect((await call(access_token, { origin: "https://evil.example" })).status).toBe(403);
  expect((await call(access_token, { host: "evil.example" })).status).toBe(421);
  expect(mcp).not.toHaveBeenCalled();
});

it("ends an access token after an hour", async () => {
  const { access_token } = await claude.connect(password);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 3601_000 });
  expect((await call(access_token)).status).toBe(401);
});

it("ends one app at once with a revoke, and leaves the other", async () => {
  const one = await claude.connect(password);
  const two = await chatgpt.connect(password);
  store.revoke(store.access().find((a) => a.client === CLAUDE)?.id ?? "");
  expect((await call(one.access_token)).status).toBe(401);
  expect((await claude.refresh(one.refresh_token)).error).toBe("invalid_grant");
  expect((await call(two.access_token)).status).toBe(200);
});

it("keeps the access after a restart", async () => {
  const { access_token, refresh_token } = await claude.connect(password);
  await stop();
  await start();
  expect((await call(access_token)).status).toBe(200);
  expect((await claude.refresh(refresh_token)).status).toBe(200);
});

it("never logs a password or a token", async () => {
  const { browser, path } = await claude.openPage();
  await browser.go("POST", path, { password: "my other password" });
  const t = await claude.connect(password);
  await claude.refresh(t.refresh_token);
  await claude.refresh(t.refresh_token);
  const text = JSON.stringify(log.mock.calls);
  expect(text).toContain("wrong password");
  expect(text).toContain("token refused");
  for (const secret of [password, "my other password", t.access_token, t.refresh_token]) {
    expect(text).not.toContain(secret);
  }
});

it("limits the public pages, but not an app that has access", async () => {
  const { access_token, refresh_token } = await claude.connect(password);
  let last = 0;
  for (let i = 0; i < 301; i++) last = (await send(port, "GET", "/jwks")).status;
  expect(last).toBe(429);
  expect((await call(access_token)).status).toBe(200);
  // an access token lasts an hour: without the refresh, the flood would stop the app then
  expect((await claude.refresh(refresh_token)).status).toBe(200);
  expect((await send(port, "GET", "/health")).body).toBe("ok");
});

// behind a proxy a limit is for everyone together: one for refused calls would let a stranger stop the apps
it.each([
  ["calls without a token", () => call(), 401],
  ["calls with a bad token", () => call("guess"), 401],
  ["renewals with a bad token", () => claude.refresh("guess"), 400],
])("does not stop an app that has access during a flood of %s", async (_, bad, status) => {
  const { access_token, refresh_token } = await claude.connect(password);
  const seen = new Set<number>();
  for (let i = 0; i < 301; i++) seen.add((await bad()).status);
  // never 429: an app with an old token needs the 401 to know that it must renew
  expect([...seen]).toEqual([status]);
  expect((await call(access_token)).status).toBe(200);
  const next = await claude.refresh(refresh_token);
  expect(next.status).toBe(200);
  expect((await call(next.access_token)).status).toBe(200);
});

it("refuses a large form", async () => {
  const { browser, path } = await claude.openPage();
  const r = await browser.go("POST", path, { password: "x".repeat(20_000) });
  expect(r.status).toBe(413);
});

it("shows no detail of an inner error, and logs only its type and place", async () => {
  const { access_token } = await claude.connect(password);
  mcp.mockRejectedValueOnce(new Error("inner detail"));
  const r = await call(access_token);
  expect(r.status).toBe(400);
  expect(r.body).not.toContain("inner detail");
  const lines = log.mock.calls.flat().join("\n");
  expect(lines).toMatch(/^request failed: Error app\.test\.ts:\d+:\d+/m);
  expect(lines).not.toContain("inner detail");
});

it.each([
  "",
  "garmin.example",
  "garmin.example:8788",
  "https://",
  "http://garmin.example",
  "https://garmin.example/x",
  "https://garmin.example/?a=1",
  "https://garmin.example/#a",
])("does not start with the address '%s'", (publicUrl) => {
  const secrets = readSecrets(dir);
  const options = { secrets: () => secrets, ...realWindow, store, mcp };
  expect(() => createApp({ publicUrl, ...options })).toThrow(/must be https/);
});

it("starts with an address that ends in a slash", async () => {
  await stop();
  await start({ publicUrl: `${ISSUER}/` });
  const { body } = await send(port, "GET", "/.well-known/oauth-protected-resource");
  expect(JSON.parse(body)).toMatchObject({ resource: RESOURCE, authorization_servers: [ISSUER] });
});

it("names only one owner to an app that asks who signed in", async () => {
  const { browser, path } = await claude.openPage({ scope: "openid garmin:read offline_access" });
  const { at } = await browser.follow(await browser.go("POST", path, { password }));
  const tokens = await claude.exchange(new URL(at).searchParams.get("code") ?? "");
  const { id_token } = tokens as unknown as { id_token: string };
  const claims = JSON.parse(Buffer.from(id_token.split(".")[1], "base64url").toString());
  expect(claims.sub).toBe("owner");
  expect((await call(tokens.access_token)).status).toBe(200);
});

it("shows no detail when the storage of the login fails, and logs only the type and place", async () => {
  const { browser, path } = await claude.openPage();
  const { at } = await browser.follow(await browser.go("POST", path, { password }));
  const code = new URL(at).searchParams.get("code") ?? "";
  vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(() => {
    throw new Error("disk detail");
  });
  const r = await claude.exchange(code);
  vi.restoreAllMocks();
  expect(r).toMatchObject({ status: 500, error: "server_error" });
  expect(JSON.stringify(r)).not.toContain("disk detail");
  const lines = log.mock.calls.flat().join("\n");
  expect(lines).toMatch(/^login error: Error app\.test\.ts:\d+:\d+/m);
  expect(lines).not.toContain("disk detail");
});

it("works without a log", async () => {
  await stop();
  await start({ log: undefined });
  const { browser, path } = await claude.openPage();
  expect((await browser.go("POST", path, { password: "guess" })).status).toBe(401);
});

it("keeps no large request of a stranger in the memory", async () => {
  const form = { client_id: CLAUDE, state: "x".repeat(50_000) };
  expect((await send(port, "POST", "/request", form)).status).toBe(404);
  const r = await send(port, "GET", authorizePath(CLAUDE, { state: "x".repeat(5000) }));
  expect(r.status).toBe(414);
});

it("offers no token binding that the gate does not check", async () => {
  const meta = await send(port, "GET", "/.well-known/oauth-authorization-server");
  expect(meta.body).not.toMatch(/dpop|pushed_authorization/);
});

it("refuses a token whose access was revoked while it was made", async () => {
  const { access_token } = await claude.connect(password);
  const tokens = store.adapter("AccessToken");
  const saved = await tokens.find(access_token);
  store.revoke("--all");
  await tokens.upsert(access_token, saved ?? {}, 3600);
  expect((await call(access_token)).status).toBe(401);
});

it.each([
  ["fails", () => Promise.reject(new Error("down"))],
  ["has an error", async () => new Response("x", { status: 500 })],
])("asks for a client document one time when the other site %s", async (_, answer) => {
  web.mockImplementation(answer);
  for (let i = 0; i < 10; i++) await send(port, "GET", authorizePath());
  expect(web).toHaveBeenCalledTimes(1);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31_000 });
  web.mockImplementation(async (url) => documentAt(String(url)));
  expect((await send(port, "GET", authorizePath())).status).toBe(303);
});

it.each([
  [5120, 303],
  [5121, 400],
])("reads a client document of at most 5 KB: %i bytes", async (size, status) => {
  web.mockImplementationOnce(async (url) => {
    const text = await documentAt(String(url)).text();
    const headers = { "content-type": "application/json" };
    return new Response(text.padEnd(size), { headers });
  });
  // the second one gets the answer that the server kept
  for (let i = 0; i < 2; i++) {
    expect((await send(port, "GET", authorizePath())).status).toBe(status);
  }
  expect(web).toHaveBeenCalledTimes(1);
});

it("refuses a good client document that comes with an error status", async () => {
  web.mockImplementationOnce(
    async (url) => new Response(documentAt(String(url)).body, { status: 500 }),
  );
  expect((await send(port, "GET", authorizePath())).status).toBe(400);
});

it("keeps a client document for the time that its site gives", async () => {
  web.mockImplementationOnce(async (url) => {
    const headers = { "cache-control": "max-age=7200" };
    return new Response(documentAt(String(url)).body, { headers });
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  const ask = async (seconds: number) => {
    vi.setSystemTime(Date.now() + seconds * 1000);
    expect((await send(port, "GET", authorizePath())).status).toBe(303);
    return web.mock.calls.length;
  };
  expect([await ask(0), await ask(7190), await ask(20)]).toEqual([1, 1, 2]);
});

it("stops a client document with no end", async () => {
  let sent = 0;
  const cancel = vi.fn();
  web.mockImplementationOnce(async () => {
    const body = new ReadableStream({
      pull(c) {
        sent++;
        // the end is only for a server that reads on: the test fails then, and does not hang
        if (sent > 100) c.close();
        else c.enqueue(Buffer.alloc(1000, 97));
      },
      cancel,
    });
    return new Response(body);
  });
  expect((await send(port, "GET", authorizePath())).status).toBe(400);
  expect(sent).toBeLessThanOrEqual(7); // a stream reads one part ahead
  expect(cancel).toHaveBeenCalledOnce();
});

it("logs the text of a stranger short, and without control characters", async () => {
  const id = `https://evil.example/\u009b31m\u202e${"a".repeat(900)}`;
  await send(port, "GET", `/auth?${new URLSearchParams({ client_id: id, response_type: "code" })}`);
  expect(log).toHaveBeenCalledWith(expect.stringContaining("evil.example"));
  for (const [line] of log.mock.calls) {
    expect(line).toMatch(/^[\x20-\x7e]{1,300}$/);
  }
});

it("warns before the password field about a link from somebody else", async () => {
  const { answer } = await claude.openPage();
  const warning = answer.body.indexOf("pressed Connect");
  expect(warning).toBeGreaterThan(0);
  expect(warning).toBeLessThan(answer.body.indexOf('type="password"'));
});

const connections = () => new Promise((done) => server.getConnections((_, n) => done(n)));

it("runs 8 calls at a time, lets 24 wait, and refuses more", async () => {
  const answers = new Map<string, (r: Response) => void>();
  let hold = true;
  await stop();
  await start({
    mcp: async (r) =>
      hold
        ? new Promise((done) => answers.set(String(r.headers.get("x-n")), done))
        : new Response("ok"),
  });
  const { access_token } = await claude.connect(password);
  // the connection of the sign-in is still open, and the test counts connections
  await vi.waitFor(async () => {
    server.closeIdleConnections();
    expect(await connections()).toBe(0);
  });
  const seen: unknown[] = [];
  const open = (n: number) => {
    const headers = {
      authorization: `Bearer ${access_token}`,
      host: new URL(ISSUER).host,
      "x-n": n,
    };
    const req = request({ port, method: "POST", path: "/mcp", headers, agent: false }, (res) => {
      seen.push([res.statusCode, res.headers["retry-after"]]);
      res.resume();
    });
    req.on("error", () => {}).end("{}");
    return req;
  };
  const calls = Array.from({ length: 33 }, (_, n) => open(n));
  await vi.waitFor(() => expect(seen).toEqual([[429, "5"]]));
  expect(answers.size).toBe(8);

  // an answer that the app still reads keeps its place
  let body!: ReadableStreamDefaultController;
  const slow = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode("{"));
      body = c;
    },
  });
  const [[first, answer]] = answers;
  answer(new Response(slow));
  await vi.waitFor(() => expect(seen).toHaveLength(2));
  expect(answers.size).toBe(8);
  body.close();
  await vi.waitFor(() => expect(answers.size).toBe(9));

  calls[Number(first)].destroy(); // it has its answer, but its connection is still open
  // a call that breaks off while it waits does not start later
  for (const [n, c] of calls.entries()) if (!answers.has(String(n))) c.destroy();
  await vi.waitFor(async () => expect(await connections()).toBe(8));
  // one that breaks off while it runs gives its place to the next
  const last = open(99);
  for (const c of calls) c.destroy();
  await vi.waitFor(() => expect(answers.has("99")).toBe(true));
  expect(answers.size).toBe(10);
  last.destroy();
  await vi.waitFor(async () => expect(await connections()).toBe(0));

  // all the places are free again
  hold = false;
  const after = await Promise.all(Array.from({ length: 32 }, () => call(access_token)));
  expect(new Set(after.map((r) => r.status))).toEqual(new Set([200]));
});

it("refuses the calls that waited while their access was revoked", async () => {
  const running: ((r: Response) => void)[] = [];
  await stop();
  await start({ mcp: () => new Promise((done) => running.push(done)) });
  const { access_token } = await claude.connect(password);
  const calls = Array.from({ length: 33 }, () => call(access_token));
  // the one without a place answers first: now 8 run and 24 wait
  expect((await Promise.race(calls)).status).toBe(429);
  store.revoke("--all");
  for (const done of running) done(new Response("ok"));
  const statuses = (await Promise.all(calls)).map((r) => r.status);
  expect(statuses.filter((s) => s === 200)).toHaveLength(8);
  expect(statuses.filter((s) => s === 401)).toHaveLength(24);
  expect(running).toHaveLength(8);
});

it("gives no place to a call that broke off before its check ended", async () => {
  const { access_token } = await claude.connect(password);
  await stop();
  const slow = new Store(dir);
  const { adapter } = slow;
  let checked: (() => void) | undefined;
  slow.adapter = (model) => {
    const real = adapter(model);
    if (model !== "AccessToken") return real;
    const find = async (id: string) => {
      if (!checked) await new Promise<void>((done) => (checked = done));
      return real.find(id);
    };
    return { ...real, find };
  };
  await start({ store: slow });
  const headers = { authorization: `Bearer ${access_token}`, host: new URL(ISSUER).host };
  const req = request({ port, method: "POST", path: "/mcp", headers, agent: false });
  req.on("error", () => {}).end("{}");
  await vi.waitFor(() => expect(checked).toBeDefined());
  req.destroy();
  await vi.waitFor(async () => expect(await connections()).toBe(0));
  checked?.();
  expect((await call(access_token)).status).toBe(200);
  expect(mcp).toHaveBeenCalledTimes(1);
  slow.close();
});

it("has a limit on the open connections", () => {
  expect(server.maxConnections).toBe(1000);
});

it("limits the calls of an app, and the size of one", async () => {
  const { access_token } = await claude.connect(password);
  const headers = { authorization: `Bearer ${access_token}` };
  expect((await send(port, "POST", "/mcp", "x".repeat(100_000), headers)).status).toBe(200);
  // only the head: the server answers before the body, and a body on its way can reset the connection
  const status = await new Promise<number | undefined>((done, fail) => {
    const head = { ...headers, host: new URL(ISSUER).host, "content-length": 100_001 };
    const req = request({ port, method: "POST", path: "/mcp", headers: head }, (res) => {
      done(res.statusCode);
      req.destroy();
    }).on("error", fail);
    req.flushHeaders();
  });
  expect(status).toBe(413);
  let last = 0;
  for (let i = 0; i < 240; i++) last = (await call(access_token)).status;
  expect(last).toBe(429);
});

it.each([
  ["another server", { aud: "https://other.example/mcp" }],
  ["no server", { aud: undefined }],
  ["another scope", { scope: "openid" }],
  ["no scope", { scope: undefined }],
  ["an app that is not on the list", { clientId: "https://evil.example/client.json" }],
  ["no app", { clientId: undefined }],
  ["a grant that does not exist", { grantId: "x" }],
  ["no grant", { grantId: undefined }],
])("the gate refuses a saved token for %s", async (_, change) => {
  const { access_token } = await claude.connect(password);
  const tokens = store.adapter("AccessToken");
  const saved = await tokens.find(access_token);
  // the same token, saved again without a change, operates: so the change is what the gate refuses
  await tokens.upsert(access_token, { ...saved }, 3600);
  expect((await call(access_token)).status).toBe(200);
  await tokens.upsert(access_token, { ...saved, ...change }, 3600);
  expect((await call(access_token)).status).toBe(401);
  expect(mcp).toHaveBeenCalledTimes(1);
});

it("operates without a log", async () => {
  await stop();
  await start({ log: undefined });
  expect((await claude.connect(password)).status).toBe(200);
  const { browser, path } = await claude.openPage();
  expect((await browser.go("POST", path, { password: "guess" })).status).toBe(401);
});

it("tells what the app can change before the password", async () => {
  const text = (await claude.openPage()).answer.body.replace(/\s+/g, " ");
  expect(text).toContain("change the dashboard that this server keeps");
  expect(text).toContain("It cannot change anything in Garmin.");
});

it.each(["request", "request_uri"])("refuses a sign-in with `%s`, and logs why", async (name) => {
  const r = await send(port, "GET", authorizePath(CLAUDE, { [name]: "urn:x" }));
  expect(String(r.headers.location)).toContain(`error=${name}_not_supported`);
  // this error of the login library has no description
  expect(log).toHaveBeenCalledWith(
    expect.stringMatching(`^sign-in refused: ${name}_not_supported *$`),
  );
});

/** The raw answer to a GET with `path` in the request line as it is: an HTTP client would correct it. */
const line = (path: string) =>
  new Promise<string>((done, fail) => {
    let text = "";
    const socket = connectTcp(port, "127.0.0.1", () =>
      socket.write(`GET ${path} HTTP/1.1\r\nHost: garmin.example\r\nConnection: close\r\n\r\n`),
    );
    socket
      .on("data", (d) => (text += d))
      .on("end", () => done(text))
      .on("error", fail);
  });

it.each(["http", "https"])(
  "refuses an address with %s and another host in the request line",
  async (scheme) => {
    // the login library takes its own address from that line: it would accept the signature that ChatGPT
    // made for the server of an attacker
    const metadata = "/.well-known/openid-configuration";
    const refused = await line(`${scheme}://evil.example${metadata}`);
    expect(refused).toMatch(/^HTTP\/1\.1 421 /);
    expect(refused).not.toContain("evil.example");
    expect(await line(metadata)).toContain(`"token_endpoint":"${ISSUER}/token"`);
  },
);

const activity = () => store.activity().map((e) => [e.what, e.app]);

it("keeps the steps of a sign-in for the owner, without a secret", async () => {
  await startWithWindow();
  closeSignIn(dir);
  const { browser, path, answer } = await chatgpt.openPage();
  allowSignIn(dir, codeOn(answer.body));
  await browser.go("POST", path, { password: "my other password" });
  await browser.follow(await browser.go("POST", path, { password }));
  expect(activity()).toEqual([
    ["sign-in not allowed yet", CHATGPT],
    ["wrong password", CHATGPT],
    ["access given", CHATGPT],
  ]);
  const text = JSON.stringify(store.activity());
  expect(text).not.toContain(password);
  expect(text).not.toContain("my other password");
});

it("keeps that a token came twice", async () => {
  const { refresh_token } = await claude.connect(password);
  await claude.refresh(refresh_token);
  await claude.refresh(refresh_token);
  const what = "access ended: a code or token came twice";
  expect(activity()).toEqual([
    ["access given", CLAUDE],
    [what, CLAUDE],
  ]);
  expect(log).toHaveBeenCalledWith(`${what}: ${CLAUDE}`);
});

it.each(["refresh_token", "access_token"] as const)(
  "keeps that the app ended its access with its %s, and lists the app no longer",
  async (kind) => {
    const tokens = await claude.connect(password);
    const form = { token: tokens[kind], client_id: CLAUDE };
    const r = await send(port, "POST", "/token/revocation", new URLSearchParams(form).toString(), {
      "content-type": "application/x-www-form-urlencoded",
    });
    expect(r.status).toBe(200);
    expect(activity().at(-1)).toEqual(["access ended by the app", CLAUDE]);
    expect(store.access()).toEqual([]);
    expect(grants()).toEqual([]);
    expect((await call(tokens.access_token)).status).toBe(401);
    expect((await claude.refresh(tokens.refresh_token)).error).toBe("invalid_grant");
  },
);

it("keeps nothing about an unknown app: a stranger writes that text", async () => {
  await send(port, "GET", "/auth?client_id=https://evil.example/app");
  expect(store.activity()).toEqual([]);
});

it("keeps the sign-ins through a flood of refused ones, in a small file", async () => {
  await claude.connect(password);
  await stop();
  await start(realWindow);
  const { browser, path } = await chatgpt.openPage();
  const record = vi.spyOn(store, "record");
  for (let i = 0; i < 120; i++) await browser.go("GET", path);
  expect(record).toHaveBeenCalledTimes(59); // at most 60 writes a minute, with the one of openPage
  expect(activity()[0]).toEqual(["access given", CLAUDE]);
  expect(activity()).toHaveLength(51);
  expect(statSync(join(dir, "access.db")).size).toBeLessThan(100_000);
});

it("signs in, and refuses a wrong password, when the activity cannot be written", async () => {
  const file = new DatabaseSync(join(dir, "access.db"));
  file.exec("DROP TABLE event");
  file.close();
  const { browser, path } = await claude.openPage();
  expect((await browser.go("POST", path, { password: "wrong" })).status).toBe(401);
  expect((await claude.connect(password)).status).toBe(200);
});

it.each([
  [CLAUDE, true, 1249, "claude.ai called getSleep: ok, 1.2 s"],
  [CHATGPT, false, 40, "chatgpt.com called getSleep: failed, 0.0 s"],
])(
  "logs a tool call of %s in one line, without the question or the data",
  async (id, ok, ms, text) => {
    await stop();
    await start({
      mcp: async (_, onCall) => {
        onCall({ tool: "getSleep", ok, ms });
        return Response.json({ weight: 71.5 });
      },
    });
    const { access_token } = await new Assistant(port, id).connect(password);
    log.mockClear();
    expect((await call(access_token)).body).toContain("71.5");
    expect(log.mock.calls).toEqual([[text]]);
  },
);
