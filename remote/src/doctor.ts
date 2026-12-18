import { accessSync, constants, lstatSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { publicOrigin } from "./app.ts";
import { clock } from "./clock.ts";
import { readSecrets } from "./state.ts";

export interface DoctorInput {
  /** The folder of the login and the access. */
  dir: string;
  dataDir: string;
  /** `GARMIN_REMOTE_URL` */
  url: string | undefined;
  /** Throws the reason, without the key. */
  testKey: () => Promise<void>;
  fetch: typeof fetch;
  tz: string | undefined;
}

interface Check {
  ok: boolean;
  name: string;
  text: string;
}

const HINT =
  "start the server and examine the tunnel; some networks cannot reach their own public address: open it in a browser too";

// Never print a key, a token, a password, a hash, a key of secrets.json or the body of an answer
// of the public address: each text below is fixed, or the error of `testKey` (it has no key).

function login(dir: string): Check {
  try {
    readSecrets(dir);
    return { ok: true, name: "login", text: "setup was run" };
  } catch (e) {
    // the texts of readSecrets are fixed: they name the file, and never quote it
    return { ok: false, name: "login", text: (e as Error).message };
  }
}

function address(url: string | undefined): Check & { origin?: string } {
  if (!url) {
    return { ok: false, name: "address", text: "GARMIN_REMOTE_URL is not set: use https://<host>" };
  }
  try {
    const origin = publicOrigin(url);
    return { ok: true, name: "address", text: origin, origin };
  } catch (e) {
    return { ok: false, name: "address", text: (e as Error).message };
  }
}

/** The answer of the server at its metadata path names its own address: `/health` answers before the check of the host. */
const META = "/.well-known/oauth-protected-resource/mcp";

/** The body, or no text when it is over 10,000 bytes: another server can send one with no end. */
async function shortText(r: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of r.body ?? []) {
    size += part.byteLength;
    if (size > 10_000) return ""; // this also ends the download
    parts.push(part);
  }
  return Buffer.concat(parts).toString();
}

async function answer(origin: string | undefined, get: typeof fetch): Promise<Check> {
  const name = "answer";
  if (!origin) return { ok: false, name, text: "not tested: there is no correct address" };
  const at = `${origin}${META}`;
  const fail = (text: string): Check => ({ ok: false, name, text: `${at} ${text}: ${HINT}` });
  const wrong = { ok: false, name, text: "GARMIN_REMOTE_URL of the server is not this address" };
  try {
    // a redirect is wrong: the call must reach this server
    const r = await get(at, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
    if (r.status !== 200) await r.body?.cancel(); // only the status counts
    if (r.status === 421) return wrong;
    if (r.status >= 300 && r.status < 400) {
      return fail(`sends the call somewhere else (HTTP ${r.status})`);
    }
    if (r.status !== 200) return fail(`is not this server (HTTP ${r.status})`);
    const body = await shortText(r);
    let resource: unknown;
    try {
      resource = (JSON.parse(body) as { resource?: unknown } | null)?.resource;
    } catch {
      resource = undefined;
    }
    if (typeof resource !== "string") return fail("does not answer as this server");
    // the value that came is not shown
    if (resource !== `${origin}/mcp`) return wrong;
    return { ok: true, name, text: `${at} names this address` };
  } catch (e) {
    return fail(
      (e as Error).name === "TimeoutError" ? "gave no answer in 10 seconds" : "cannot be reached",
    );
  }
}

async function key(testKey: () => Promise<void>): Promise<Check> {
  try {
    await testKey();
    return { ok: true, name: "garmin key", text: "Garmin accepts it" };
  } catch (e) {
    return {
      ok: false,
      name: "garmin key",
      text: e instanceof Error ? e.message : "Garmin refused it",
    };
  }
}

/** Whether the server can make and write this folder: it makes the part that is not there. Throws the reason. */
function canWrite(path: string): void {
  let at = path;
  for (;;) {
    try {
      lstatSync(at); // a link to nothing is there, and fails below
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      at = dirname(at);
    }
  }
  if (!statSync(at).isDirectory()) throw Object.assign(new Error(), { code: "ENOTDIR" });
  accessSync(at, constants.W_OK | constants.X_OK);
}

function folder(name: string, path: string, variable: string): Check {
  try {
    canWrite(path);
    return { ok: true, name, text: `${path} can be written` };
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    const text = `${path} cannot be made or written (${code}): make this folder and give it to this user, or correct ${variable}`;
    return { ok: false, name, text };
  }
}

/** Runs every check, also when one fails. It changes nothing and throws nothing. */
export async function doctor(input: DoctorInput): Promise<{ lines: string[]; code: number }> {
  const where = address(input.url);
  const checks: Check[] = [
    login(input.dir),
    where,
    await answer(where.origin, input.fetch),
    await key(input.testKey),
    folder("state folder", input.dir, "GARMIN_REMOTE_STATE_DIR"),
    folder("data folder", input.dataDir, "GARMIN_DATA_DIR"),
    { ok: true, name: "time zone", text: clock(input.tz) },
  ];
  const lines = checks.map((c) => `${c.ok ? "ok    " : "failed"}  ${c.name}: ${c.text}`);
  const failed = checks.filter((c) => !c.ok).length;
  lines.push(
    failed === 0 ? "All checks passed." : `${failed} check${failed === 1 ? "" : "s"} failed.`,
  );
  return { lines, code: failed === 0 ? 0 : 1 };
}
