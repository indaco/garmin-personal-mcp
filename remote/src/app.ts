import type { Server } from "node:http";
import { createAdaptorServer, type HttpBindings } from "@hono/node-server";
import { RESPONSE_ALREADY_SENT } from "@hono/node-server/utils/response";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { html } from "hono/html";
import { NONCE, secureHeaders } from "hono/secure-headers";
import { errors, Provider } from "oidc-provider";
import { RateLimiterMemory } from "rate-limiter-flexible";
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
  mcp: (request: Request) => Promise<Response>;
  /** More client documents to accept. */
  clients?: string[];
  log?: (line: string) => void;
  /** Reads the client documents; the tests replace it. */
  fetch?: typeof fetch;
}

type Env = { Bindings: HttpBindings; Variables: { secureHeadersNonce?: string } };

/** At most `points` calls in a minute, for everyone together: behind a proxy there is no address to trust. */
function limiter(points: number): () => Promise<boolean> {
  const limit = new RateLimiterMemory({ points, duration: 60 });
  return () =>
    limit.consume("all").then(
      () => true,
      () => false,
    );
}

/**
 * `get`, but it asks for the same address one time in 30 seconds, also after a failure: a stranger must
 * not make this server send many requests to the site of an app.
 */
function sparing(get: typeof fetch): typeof fetch {
  const answers = new Map<string, { at: number; answer: Promise<Response> }>();
  return async (url, init) => {
    const key = String(url);
    let last = answers.get(key);
    if (!last || Date.now() - last.at > 30_000) {
      const answer = get(url, init).then(async (r) => {
        const body = await r.arrayBuffer();
        return new Response(body.byteLength ? body : null, {
          status: r.status,
          headers: r.headers,
        });
      });
      last = { at: Date.now(), answer };
      answers.set(key, last);
    }
    return (await last.answer).clone();
  };
}

/** A page of the sign-in; `html` escapes each value. */
const page = (c: Context<Env>, status: 200 | 400 | 401 | 403 | 429, body: unknown) =>
  c.html(
    html`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>Garmin sign-in</title>
          <style nonce="${c.get("secureHeadersNonce")}">
            :root {
              color-scheme: light dark;
            }
            body {
              font:
                17px/1.5 system-ui,
                sans-serif;
              max-width: 27rem;
              margin: 8vh auto;
              padding: 0 1rem;
            }
            input,
            button {
              display: block;
              box-sizing: border-box;
              width: 100%;
              min-height: 44px;
              padding: 0.6rem;
              margin: 0.4rem 0 1rem;
              font: inherit;
            }
            button,
            dt,
            [role="alert"] {
              font-weight: 600;
            }
            dd {
              margin: 0 0 0.8rem;
              overflow-wrap: anywhere;
            }
          </style>
        </head>
        <body>
          <main>${body}</main>
        </body>
      </html>`,
    status,
  );

/** The login server and the gate in front of the MCP server. */
export function createApp(options: Options): Server {
  const { store, mcp } = options;
  const secrets = options.secrets();
  // a line can have text from a stranger: keep it short, and without codes for the terminal
  const log = (line: string) => options.log?.(line.replace(/[^\x20-\x7e]/g, "?").slice(0, 300));
  const noiseAllowed = limiter(60);
  /** For the lines that a stranger can cause: they must not fill the disk. */
  const logNoise = (line: string) => void noiseAllowed().then((ok) => ok && log(line));
  const base = new URL(options.publicUrl);
  if (base.protocol !== "https:" || base.pathname !== "/" || base.search || base.hash) {
    throw new Error("GARMIN_REMOTE_URL must be https://<host>, without a path");
  }
  const issuer = base.origin;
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
  provider.on("server_error", (_, e) => logNoise(`login error: ${e.message}`));
  const failed = (what: string) => (_: unknown, e: Error & { error_description?: string }) =>
    logNoise(`${what}: ${e.message} ${e.error_description ?? ""}`);
  provider.on("authorization.error", failed("sign-in refused"));
  provider.on("grant.error", failed("token refused"));
  const oauth = provider.callback();
  const guessAllowed = limiter(10);
  const publicAllowed = limiter(300);
  const callAllowed = limiter(240);

  const app = new Hono<Env>();
  app.onError((e, c) => {
    if ("getResponse" in e) return e.getResponse();
    logNoise(`request failed: ${e.message}`);
    return page(
      c,
      400,
      html`<h1>This did not work</h1>
        <p>Start again from your assistant.</p>`,
    );
  });
  app.get("/health", (c) => c.text("ok"));
  app.use(async (c, next) => {
    if (c.req.header("host")?.toLowerCase() !== base.host) return c.body(null, 421);
    // a request line can name another host, and the login library takes its own address from there
    if (!String(c.env.incoming.url).startsWith("/")) return c.body(null, 421);
    return next();
  });

  // --- the gate in front of the MCP server; only calls with a valid token count for its limit
  app.all("/mcp", bodyLimit({ maxSize: 100_000 }), async (c) => {
    // the assistants call from their servers, without an Origin; a web page must not
    const origin = c.req.header("origin");
    if (origin !== undefined && origin !== issuer) return c.body(null, 403);
    const value = /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const token = value ? await provider.AccessToken.find(value) : undefined;
    const ok =
      token?.isValid &&
      token.aud === resource &&
      token.scopes.has(SCOPE) &&
      clients.has(token.clientId ?? "") &&
      // a revoke in another process can end the grant while the login makes this token
      (await provider.Grant.find(token.grantId ?? "")) !== undefined;
    if (!ok) {
      return c.body(null, 401, {
        "WWW-Authenticate": `Bearer ${value ? 'error="invalid_token", ' : ""}resource_metadata="${issuer}${metadataPath}", scope="${SCOPE}"`,
      });
    }
    if (!(await callAllowed())) return c.body(null, 429, { "Retry-After": "60" });
    // the token is for this gate: the MCP server has no use for it
    const headers = new Headers(c.req.raw.headers);
    headers.delete("authorization");
    const { method, body, signal } = c.req.raw;
    return mcp(
      new Request(resource, { method, headers, body, signal, duplex: "half" } as RequestInit),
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
      resource_name: "Garmin (self-hosted)",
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
        html`<h1>Give access to your Garmin data?</h1>
          ${error ? html`<p role="alert">${error}</p>` : ""}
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
          <p>
            <strong>Continue only if you pressed Connect in your assistant a moment ago.</strong>
            A link from another person can give that person your data.
          </p>
          <form method="post">
            <label for="password">Password from <code>setup</code></label>
            <input
              id="password"
              name="password"
              type="password"
              autocomplete="current-password"
              required
              autofocus
            />
            <button>Give access</button>
          </form>`,
      );
    };
    const code = signInCode(uid);
    const closed = () => {
      logNoise("sign-in refused: new sign-ins are closed");
      c.header("Cache-Control", "no-store");
      return page(
        c,
        403,
        html`<h1>New sign-ins are closed</h1>
          <p>
            <strong>Did you press Connect in your assistant a moment ago?</strong> If not, close
            this page. A link from another person can give that person your data.
          </p>
          <p>If you did, run this command on your server:</p>
          <dl>
            <dt>With Docker</dt>
            <dd><code>docker compose exec garmin node dist/main.js allow ${code}</code></dd>
            <dt>Without Docker</dt>
            <dd><code>node dist/main.js allow ${code}</code></dd>
          </dl>
          <p>Then <a href="${c.req.path}">load this page again</a>.</p>`,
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
  return server;
}
