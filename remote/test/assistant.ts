// A stand-in for claude.ai and ChatGPT, and for the owner's browser. The client documents are copies of
// the real ones (16 December 2026), with a key of our own for ChatGPT.
import { createHash, randomBytes } from "node:crypto";
import { type IncomingHttpHeaders, request } from "node:http";
import { exportJWK, generateKeyPair, importJWK, type JWK, SignJWT } from "jose";

export const ISSUER = "https://garmin.example";
export const RESOURCE = `${ISSUER}/mcp`;
export const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
export const CHATGPT = "https://chatgpt.com/oauth/client.json";
export const CALLBACK: Record<string, string> = {
  [CLAUDE]: "https://claude.ai/api/mcp/auth_callback",
  [CHATGPT]: "https://chatgpt.com/connector_platform_oauth_redirect",
};
// the e2e tests give their key to the server process, which loads this file too
const made = process.env.TEST_CLIENT_KEY
  ? (JSON.parse(process.env.TEST_CLIENT_KEY) as JWK)
  : await exportJWK((await generateKeyPair("RS256", { extractable: true })).privateKey);
export const CLIENT_KEY = JSON.stringify(made);
const privateKey = await importJWK(made, "RS256");
const publicKey = { kty: made.kty, n: made.n, e: made.e };
const jwtBearer = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const documents: Record<string, unknown> = {
  [CLAUDE]: {
    client_id: CLAUDE,
    client_name: "Claude",
    client_uri: "https://claude.ai",
    redirect_uris: [CALLBACK[CLAUDE]],
    grant_types: ["authorization_code", "refresh_token", jwtBearer],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  },
  [CHATGPT]: {
    client_id: CHATGPT,
    client_uri: "https://chatgpt.com/",
    redirect_uris: [CALLBACK[CHATGPT]],
    client_name: "ChatGPT",
    logo_uri: "https://persistent.oaistatic.com/sonic/misc/openai-logo.png",
    token_endpoint_auth_method: "private_key_jwt",
    token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
    grant_types: ["authorization_code", "refresh_token", jwtBearer],
    response_types: ["code"],
    token_endpoint_auth_signing_alg: "RS256",
    jwks_uri: "https://chatgpt.com/oauth/jwks.json",
  },
  "https://chatgpt.com/oauth/jwks.json": {
    keys: [{ ...publicKey, kid: "k", alg: "RS256", use: "sig" }],
  },
};
/** The answer of the web for a client document. */
export const documentAt = (url: string): Response =>
  documents[url] ? Response.json(documents[url]) : new Response(null, { status: 404 });

export interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}
export interface Tokens {
  status: number;
  access_token: string;
  refresh_token: string;
  expires_in: number;
  error: string;
}

/** Sends one request as the proxy does: to the local port, with the public host. A record is a form. */
export function send(
  port: number,
  method: string,
  path: string,
  body?: string | Record<string, string>,
  headers: Record<string, string> = {},
): Promise<Answer> {
  const form = typeof body === "object";
  const type = form ? { "content-type": "application/x-www-form-urlencoded" } : {};
  return new Promise((done, fail) => {
    const req = request(
      {
        port,
        host: "127.0.0.1",
        method,
        path,
        headers: { host: "garmin.example", ...type, ...headers },
      },
      (res) => {
        let text = "";
        res.on("error", fail); // the server ended before the end of its answer
        res.setEncoding("utf8").on("data", (d: string) => (text += d));
        res.on("end", () =>
          done({ status: res.statusCode ?? 0, headers: res.headers, body: text }),
        );
      },
    ).on("error", fail);
    req.end(form ? new URLSearchParams(body).toString() : body);
  });
}

/** The owner's browser: keeps the cookies, and follows redirects inside the server. */
export class Browser {
  readonly #jar = new Map<string, string>();
  readonly port: number;
  constructor(port: number) {
    this.port = port;
  }

  cookie = () => [...this.#jar].map(([k, v]) => `${k}=${v}`).join("; ");

  async go(method: string, path: string, body?: Record<string, string>, headers = {}) {
    const cookie = this.cookie();
    const r = await send(this.port, method, path, body, {
      ...(cookie ? { cookie } : {}),
      ...(method === "POST" ? { origin: ISSUER } : {}),
      ...headers,
    });
    for (const c of r.headers["set-cookie"] ?? []) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      if (pair.slice(i + 1)) this.#jar.set(pair.slice(0, i), pair.slice(i + 1));
      else this.#jar.delete(pair.slice(0, i));
    }
    return r;
  }
  async follow(first: Answer): Promise<{ at: string; answer: Answer }> {
    let at = "";
    let answer = first;
    while (answer.headers.location) {
      const to = new URL(answer.headers.location, ISSUER);
      at = to.href;
      if (to.origin !== ISSUER) break;
      answer = await this.go("GET", to.pathname + to.search);
    }
    return { at, answer };
  }
}

const verifier = randomBytes(32).toString("base64url");
export const authorizePath = (client = CLAUDE, extra: Record<string, string> = {}): string =>
  `/auth?${new URLSearchParams({
    response_type: "code",
    client_id: client,
    redirect_uri: CALLBACK[client] ?? "https://evil.example/cb",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    scope: "garmin:read offline_access",
    state: "st",
    resource: RESOURCE,
    ...extra,
  })}`;

/** The code in the command that a closed sign-in page shows. */
export const codeOn = (page: string): string => / allow ([0-9a-f]{8})</.exec(page)?.[1] ?? "";

/** One of the two apps, connecting to the server on `port`. */
export class Assistant {
  readonly port: number;
  readonly client: string;
  /** What the owner does with the code of a closed sign-in page. */
  readonly allow?: (code: string) => void;
  constructor(port: number, client = CLAUDE, allow?: (code: string) => void) {
    this.port = port;
    this.client = client;
    this.allow = allow;
  }

  /** Opens the sign-in page. `at` is "" when the server sends the browser nowhere. */
  async openPage(extra: Record<string, string> = {}) {
    const browser = new Browser(this.port);
    const first = await browser.go("GET", authorizePath(this.client, extra));
    const { at, answer } = await browser.follow(first);
    return { browser, at, answer, path: at && new URL(at).pathname };
  }
  /** Signs in with the password: the address that the app gets the code at. */
  async signIn(password: string): Promise<URL> {
    const { browser, path, answer } = await this.openPage();
    if (answer.status === 403) this.allow?.(codeOn(answer.body));
    const { at } = await browser.follow(await browser.go("POST", path, { password }));
    return new URL(at);
  }
  async code(password: string): Promise<string> {
    return (await this.signIn(password)).searchParams.get("code") ?? "";
  }
  async token(form: Record<string, string>): Promise<Tokens> {
    const auth: Record<string, string> = { client_id: this.client };
    if (this.client === CHATGPT) {
      auth.client_assertion_type = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
      auth.client_assertion = await new SignJWT({ jti: randomBytes(8).toString("hex") })
        .setProtectedHeader({ alg: "RS256", kid: "k" })
        .setIssuer(this.client)
        .setSubject(this.client)
        .setAudience(ISSUER)
        .setIssuedAt()
        .setExpirationTime("1m")
        .sign(privateKey);
    }
    const r = await send(this.port, "POST", "/token", { ...auth, ...form });
    return { ...(JSON.parse(r.body) as Tokens), status: r.status };
  }
  exchange(code: string, extra: Record<string, string> = {}): Promise<Tokens> {
    return this.token({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: CALLBACK[this.client],
      resource: RESOURCE,
      ...extra,
    });
  }
  async connect(password: string): Promise<Tokens> {
    return this.exchange(await this.code(password));
  }
  refresh(refresh_token: string): Promise<Tokens> {
    return this.token({ grant_type: "refresh_token", refresh_token });
  }
}
