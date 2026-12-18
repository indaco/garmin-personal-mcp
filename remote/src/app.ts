import type { EventEmitter } from "node:events";
import type { Server, ServerResponse } from "node:http";
import type { ToolCall } from "@indaco/garmin-personal-mcp/remote";
import { createAdaptorServer, type HttpBindings } from "@hono/node-server";
import { RESPONSE_ALREADY_SENT } from "@hono/node-server/utils/response";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { html } from "hono/html";
import { NONCE, secureHeaders } from "hono/secure-headers";
import { errors, Provider } from "oidc-provider";
import { readAtMost } from "./body.ts";
import { limiter, reason } from "./log.ts";
import { signInPage, warning } from "./page.ts";
import { isPassword, type Secrets, signInCode } from "./state.ts";
import type { Store } from "./store.ts";

/** The client documents of claude.ai and ChatGPT: the only apps that can ask for access. */
export const KNOWN_CLIENTS = [
  "https://claude.ai/oauth/mcp-oauth-client-metadata",
  "https://chatgpt.com/oauth/client.json",
];
const SCOPE = "garmin:read";
const HOUR = 3600;
const DAY = 24 * HOUR;

export interface Options {
  /** The public address, https, without a path. */
  publicUrl: string;
  /** Read again at each sign-in: a new password replaces the old one at once. */
  secrets: () => Secrets;
  /** Read again at each step of a sign-in: whether the owner lets the one with this code in. */
  signInOpen: (code: string) => boolean;
  /** Lets no other sign-in in than the one with this code. */
  closeOthers: (code: string) => void;
  store: Store;
  /** The MCP server. It gets only requests with a valid access token. */
  mcp: (request: Request, onCall: (call: ToolCall) => void) => Promise<Response>;
  /** More client documents to accept. */
  clients?: string[];
  log?: (line: string) => void;
  /** Reads the client documents; the tests replace it. */
  fetch?: typeof fetch;
}

type Env = { Bindings: HttpBindings; Variables: { secureHeadersNonce?: string } };

/**
 * `get`, but it asks for the same address one time in 30 seconds, also after a failure: a stranger must
 * not make this server send many requests to the site of an app. An answer has at most 5 KB, the limit of
 * the login library: that limit comes too late here, because this function reads the answer first.
 */
function sparing(get: typeof fetch): typeof fetch {
  // a function and not a Response: to cancel a clone waits for the other clones too
  const answers = new Map<string, { at: number; answer: Promise<() => Response> }>();
  return async (url, init) => {
    const key = String(url);
    let last = answers.get(key);
    if (!last || Date.now() - last.at > 30_000) {
      const answer = get(url, init).then(async (r) => {
        const body = await readAtMost(r, 5 * 1024);
        if (!body) throw new Error("the client document is too large");
        const { status, headers } = r;
        return () => new Response(body, { status, headers });
      });
      last = { at: Date.now(), answer };
      answers.set(key, last);
    }
    return (await last.answer)();
  };
}

/** A page of the sign-in, with the nonce that its style needs. */
const page = (c: Context<Env>, status: 200 | 400 | 401 | 403 | 429, body: unknown) =>
  c.html(signInPage(body, c.get("secureHeadersNonce")), status);

/**
 * Places for `running` calls at a time: each call can hold many MB until the app has its answer. `waiting`
 * more calls wait for a place. The next one gets false.
 */
function places(running: number, waiting: number) {
  let open = 0;
  const queue: (() => void)[] = [];
  return async (answer: ServerResponse): Promise<boolean> => {
    if (open >= running + waiting) return false;
    // a call that broke off before this line has no "close" any more
    if (answer.destroyed) return false;
    open++;
    const { promise, resolve } = Promise.withResolvers<void>();
    answer.once("close", () => {
      open--;
      const at = queue.indexOf(resolve);
      // one that breaks off while it waits never starts
      if (at >= 0) queue.splice(at, 1);
      else queue.shift()?.();
    });
    if (open > running) {
      queue.push(resolve);
      await promise;
    }
    return true;
  };
}

/** The origin of the public address, or an error that says what is wrong with it. */
export function publicOrigin(publicUrl: string): string {
  const base = URL.parse(publicUrl); // null when it is not a URL
  if (base?.protocol !== "https:" || base.pathname !== "/" || base.search || base.hash) {
    throw new Error("GARMIN_REMOTE_URL must be https://<host>, without a path");
  }
  return base.origin;
}

/** The login server and the gate in front of the MCP server. */
export function createApp(options: Options): Server {
  const { store, mcp } = options;
  const secrets = options.secrets();
  // a line can have text from a stranger: keep it short, and without codes for the terminal
  const log = (line: string) => options.log?.(line.replace(/[^\x20-\x7e]/g, "?").slice(0, 300));
  const noiseAllowed = limiter(60);
  /** For the lines that a stranger can cause: they must not fill the disk. */
  const logNoise = (line: string) => void noiseAllowed().then((ok) => ok && log(line));
  const issuer = publicOrigin(options.publicUrl);
  const host = new URL(issuer).host;
  const resource = `${issuer}/mcp`;
  const metadataPath = "/.well-known/oauth-protected-resource/mcp";
  const clients = new Set([...KNOWN_CLIENTS, ...(options.clients ?? [])]);
  const isKnown = async (_: unknown, client: string | { clientId: string }) => {
    const id = typeof client === "string" ? client : client.clientId;
    if (!clients.has(id)) logNoise(`refused an unknown client: ${id.slice(0, 200)}`);
    return clients.has(id);
  };

  const provider = new Provider(issuer, {
    adapter: store.adapter,
    fetch: sparing(options.fetch ?? fetch),
    jwks: secrets.jwks,
    cookies: {
      keys: secrets.cookieKeys,
      short: { httpOnly: true, sameSite: "lax", secure: true },
      long: { httpOnly: true, sameSite: "lax", secure: true },
    },
    clientAuthMethods: ["none", "private_key_jwt"],
    responseTypes: ["code"],
    scopes: ["openid", "offline_access"],
    pkce: { required: () => true },
    features: {
      devInteractions: { enabled: false },
      // on by default: it lets a stranger store large requests
      pushedAuthorizationRequests: { enabled: false },
      // on by default, but the gate does not check the binding
      dPoP: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      revocation: { enabled: true },
      clientIdMetadataDocument: {
        enabled: true,
        ack: "draft-03",
        allowFetch: isKnown,
        allowClient: isKnown,
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: async () => resource,
        useGrantedResource: async () => true,
        getResourceServerInfo: async (_, asked) => {
          if (asked !== resource) {
            logNoise(`refused a token for another server: ${asked.slice(0, 200)}`);
            throw new errors.InvalidTarget();
          }
          return { scope: SCOPE, audience: resource, accessTokenTTL: HOUR };
        },
      },
    },
    findAccount: async (_, id) => ({ accountId: id, claims: async () => ({ sub: id }) }),
    issueRefreshToken: async (_, client) => client.grantTypeAllowed("refresh_token"),
    rotateRefreshToken: true,
    // the default keeps the grant when an app gives back its access token, but without any token
    revokeGrantPolicy: () => true,
    expiresWithSession: async () => false,
    // no silent yes: each sign-in shows the page and asks for the password
    loadExistingGrant: async (ctx) => {
      const id = ctx.oidc.result?.consent?.grantId;
      return id ? ctx.oidc.provider.Grant.find(id) : undefined;
    },
    ttl: {
      AccessToken: HOUR,
      AuthorizationCode: 60,
      Interaction: 600,
      Session: 600,
      IdToken: HOUR,
      // longer than any refresh chain in daily use; after it, sign in again
      Grant: 180 * DAY,
      RefreshToken: 30 * DAY,
    },
    interactions: { url: (_, interaction) => `/sign-in/${interaction.uid}` },
    renderError: async (ctx, out) => {
      ctx.type = "text/plain";
      ctx.body = `Sign-in failed: ${out.error}. Start again from your assistant.`;
    },
  });
  provider.proxy = true;
  provider.on("server_error", (_, e) => logNoise(`login error: ${reason(e)}`));
  // without a listener, Koa prints the stack of each request that a stranger breaks off
  const koa: EventEmitter = provider; // the types of the provider leave this event out
  koa.on("error", (e: Error) => logNoise(`login request failed: ${reason(e)}`));
  const failed = (what: string) => (_: unknown, e: Error & { error_description?: string }) =>
    logNoise(`${what}: ${e.message} ${e.error_description ?? ""}`);
  provider.on("authorization.error", failed("sign-in refused"));
  provider.on("grant.error", failed("token refused"));
  provider.on("grant.revoked", (ctx) => {
    const { client, route } = ctx.oidc;
    const what =
      route === "revocation"
        ? "access ended by the app"
        : "access ended: a code or token came twice";
    log(`${what}: ${client?.clientId}`);
    store.record(what, client?.clientId);
  });
  const oauth = provider.callback();
  const guessAllowed = limiter(10);
  const refusalAllowed = limiter(60);
  const publicAllowed = limiter(300);
  const callAllowed = limiter(240);
  const place = places(8, 24);

  const app = new Hono<Env>();
  app.onError((e, c) => {
    if ("getResponse" in e) return e.getResponse();
    logNoise(`request failed: ${reason(e)}`);
    return page(
      c,
      400,
      html`<h1>This did not work</h1>
        <p class="field slate">Start again from your assistant.</p>`,
    );
  });
  app.get("/health", (c) => c.text("ok"));
  app.use(async (c, next) => {
    if (c.req.header("host")?.toLowerCase() !== host) return c.body(null, 421);
    // a request line can name another host, and the login library takes its own address from there
    if (!String(c.env.incoming.url).startsWith("/")) return c.body(null, 421);
    return next();
  });

  // --- the gate in front of the MCP server; only calls with a valid token count for its limit
  /** The app that the token is for, or undefined when it gives no access now. */
  const appOf = async (value: string): Promise<string | undefined> => {
    const token = await provider.AccessToken.find(value);
    const clientId = token?.clientId ?? "";
    const ok =
      token?.isValid &&
      token.aud === resource &&
      token.scopes.has(SCOPE) &&
      clients.has(clientId) &&
      // a revoke in another process can end the grant while the login makes this token
      (await provider.Grant.find(token.grantId ?? "")) !== undefined;
    return ok ? clientId : undefined;
  };
  app.all("/mcp", bodyLimit({ maxSize: 100_000 }), async (c) => {
    // the assistants call from their servers, without an Origin; a web page must not
    const origin = c.req.header("origin");
    if (origin !== undefined && origin !== issuer) return c.body(null, 403);
    const value = /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const refuse = () =>
      c.body(null, 401, {
        "WWW-Authenticate": `Bearer ${value ? 'error="invalid_token", ' : ""}resource_metadata="${issuer}${metadataPath}", scope="${SCOPE}"`,
      });
    const clientId = value && (await appOf(value));
    if (!clientId) return refuse();
    if (!(await callAllowed())) return c.body(null, 429, { "Retry-After": "60" });
    if (!(await place(c.env.outgoing))) return c.body(null, 429, { "Retry-After": "5" });
    // a revoke can end the access while the call waits for its place
    if (!(await appOf(value))) return refuse();
    // the token is for this gate: the MCP server has no use for it
    const headers = new Headers(c.req.raw.headers);
    headers.delete("authorization");
    const { method, body, signal } = c.req.raw;
    return mcp(
      new Request(resource, { method, headers, body, signal, duplex: "half" } as RequestInit),
      ({ tool, ok: done, ms }) => {
        const caller = new URL(clientId).host;
        log(`${caller} called ${tool}: ${done ? "ok" : "failed"}, ${(ms / 1000).toFixed(1)} s`);
      },
    );
  });

  // --- everything below is public: the login
  app.use(async (c, next) => {
    // no limit for the renewal of access: a flood of the other pages must not stop an app
    if (c.req.path !== "/token" && !(await publicAllowed())) {
      return c.body(null, 429, { "Retry-After": "60" });
    }
    // the login keeps each request for 10 minutes
    if (c.req.url.length > 4096) return c.body(null, 414);
    // the address is fixed by the owner: never take it from what a client or a proxy sends
    const { headers } = c.env.incoming;
    for (const name of Object.keys(headers)) {
      if (name === "forwarded" || name.startsWith("x-forwarded-")) delete headers[name];
    }
    headers["x-forwarded-proto"] = "https";
    return next();
  });
  app.on("GET", [metadataPath, "/.well-known/oauth-protected-resource"], (c) =>
    c.json({
      resource,
      authorization_servers: [issuer],
      scopes_supported: [SCOPE, "offline_access"],
      bearer_methods_supported: ["header"],
      resource_name: "Garmin Personal (remote)",
    }),
  );
  app.use(
    "/sign-in/*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'none'"],
        styleSrc: [NONCE],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
      xFrameOptions: "DENY",
      referrerPolicy: "same-origin",
    }),
    csrf({ origin: issuer }),
    bodyLimit({ maxSize: 10_000 }),
  );
  app.on(["GET", "POST"], "/sign-in/:uid", async (c) => {
    const { incoming, outgoing } = c.env;
    // first the body: a form that comes two times must see the access that the first one gave
    const sentForm = c.req.method === "POST" ? await c.req.parseBody() : undefined;
    // finds the sign-in by its cookie, so the link alone does nothing in another browser
    const { params, uid, result: sent } = await provider.interactionDetails(incoming, outgoing);
    if (c.req.param("uid") !== uid) throw new Error("the sign-in and the cookie differ");
    const clientId = String(params.client_id);
    const show = (status: 200 | 401 | 429, error?: string) => {
      c.header("Cache-Control", "no-store");
      return page(
        c,
        status,
        html`<div class="lead">
            <h1>Give access to your Garmin data?</h1>
            <dl>
              <dt>App</dt>
              <dd>${new URL(clientId).host}</dd>
              <dt>You go back to</dt>
              <dd>${new URL(String(params.redirect_uri)).host}</dd>
              <dt>It can</dt>
              <dd>
                read your activities, sleep, heart rate and other health data, and change the
                dashboard that this server keeps. It cannot change anything in Garmin.
              </dd>
            </dl>
          </div>
          <div class="side">
            <p class="field amber">
              <strong>Continue only if you pressed Connect in your assistant a moment ago.</strong>
              A link from another person can give that person your data.
            </p>
            <form class="field sky" method="post">
              ${error ? html`<p id="error" role="alert">${warning}${error}</p>` : ""}
              <label for="password">Password from <code>setup</code></label>
              <input
                id="password"
                name="password"
                type="password"
                autocomplete="current-password"
                ${error ? html`aria-describedby="error"` : ""}
                ${status === 401 ? html`aria-invalid="true"` : ""}
                required
                autofocus
              />
              <button>Give access</button>
            </form>
          </div>`,
      );
    };
    const code = signInCode(uid);
    const closed = () => {
      logNoise("sign-in refused: new sign-ins are closed");
      // each one writes to the disk, and a stranger can cause it
      void refusalAllowed().then((ok) => ok && store.record("sign-in not allowed yet", clientId));
      c.header("Cache-Control", "no-store");
      return page(
        c,
        403,
        html`<div class="lead">
            <h1>Allow this sign-in</h1>
            <p class="who">
              <strong>${new URL(clientId).host}</strong> asks for access to your Garmin data.
            </p>
            <p class="field amber">
              <strong>Did you start this connection yourself, a moment ago?</strong> If not, close
              this page. A link from another person can give that person your data.
            </p>
          </div>
          <div class="field slate">
            <h2>1. Run this command on the machine of your server</h2>
            <p>
              Only the first app, in the hour after <code>setup</code>, connects without this step.
            </p>
            <p>With Docker, in the folder of <code>compose.yaml</code>:</p>
            <code class="command">docker compose exec garmin remote allow ${code}</code>
            <p>Without Docker, in the <code>remote</code> folder:</p>
            <code class="command">node dist/main.js allow ${code}</code>
            <h2>2. Continue within 10 minutes</h2>
            <a class="next" href="${c.req.path}">I ran the command</a>
            <p>The next page asks for your password.</p>
          </div>`,
      );
    };
    if (!sentForm) return options.signInOpen(code) ? show(200) : closed();
    const { password } = sentForm;
    // before the password: a closed page must not tell if it is correct
    if (!options.signInOpen(code)) return closed();
    // only a wrong password counts: a stranger who guesses cannot keep the owner out
    if (typeof password !== "string" || !isPassword(password, options.secrets())) {
      if (!(await guessAllowed())) return show(429, "Too many attempts. Wait a minute.");
      log("wrong password");
      store.record("wrong password", clientId);
      return show(401, "The password is not correct.");
    }
    // before the first await: of two sign-ins at the same time, only one passes
    options.closeOthers(code);
    const grant = new provider.Grant({ accountId: "owner", clientId });
    grant.addOIDCScope("openid offline_access");
    grant.addResourceScope(resource, SCOPE);
    const grantId = sent?.consent?.grantId ?? (await grant.save());
    // a "revoke" or a new password in the meantime did not see this access
    if (!options.signInOpen(code) || !isPassword(password, options.secrets())) {
      await store.adapter("Grant").destroy(grantId);
      return closed();
    }
    const result = { login: { accountId: "owner", remember: false }, consent: { grantId } };
    log(`access given to ${clientId}`);
    store.record("access given", clientId);
    await provider.interactionFinished(incoming, outgoing, result, {
      mergeWithLastSubmission: false,
    });
    return RESPONSE_ALREADY_SENT;
  });
  app.all("*", async (c) => {
    await oauth(c.env.incoming, c.env.outgoing);
    return RESPONSE_ALREADY_SENT;
  });

  const server = createAdaptorServer({ fetch: app.fetch }) as Server;
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.maxConnections = 1000;
  return server;
}
