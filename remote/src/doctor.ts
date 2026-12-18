import { accessSync, constants, lstatSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { styleText } from "node:util";
import { publicOrigin } from "./app.ts";
import { readAtMost } from "./body.ts";
import { clock } from "./clock.ts";
import { readSecrets } from "./state.ts";
import { isDamaged, readAccess } from "./store.ts";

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
  /** The output is a terminal that shows colors. */
  colors?: boolean;
}

interface Check {
  ok: boolean;
  name: string;
  text: string;
  /** What the owner must do soon: it follows the text. */
  notice?: string;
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
    const body = await readAtMost(r, 10_000); // another server can send one with no end
    let resource: unknown;
    try {
      resource = (JSON.parse(String(body)) as { resource?: unknown } | null)?.resource;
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

const NOTICE = 14 * 24 * 60 * 60 * 1000;

/** How many apps have access, and which ones must soon connect again. */
function access(dir: string): Check {
  const name = "access";
  try {
    // an app that was connected again has two sign-ins: the last one counts
    const apps = new Map<string, number>();
    for (const { client, ends } of readAccess(dir)) {
      const end = Date.parse(ends);
      if (end > Math.max(Date.now(), apps.get(client) ?? 0)) apps.set(client, end);
    }
    const count = apps.size === 1 ? "1 app has" : `${apps.size || "no"} apps have`;
    const soon = [...apps]
      .filter(([, end]) => end - Date.now() <= NOTICE)
      .toSorted(([, a], [, b]) => a - b)
      .map(([client, end]) => {
        const date = new Date(end).toISOString().slice(0, 10);
        return `${client} ends on ${date}: after that, connect it again`;
      });
    return { ok: true, name, text: `${count} access`, notice: soon.map((s) => `; ${s}`).join("") };
  } catch (e) {
    const text = isDamaged(e)
      ? 'access.db is damaged: put a copy of the state folder back, or run "setup --force"'
      : "access.db cannot be read: correct its rights, or put a copy of the state folder back";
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
    access(input.dir),
  ];
  // dim text for what is right, so that a problem or a notice is easy to see; the caller examined the terminal
  const style = (as: Parameters<typeof styleText>[0], text: string) =>
    input.colors ? styleText(as, text, { validateStream: false }) : text;
  const lines = checks.map(({ ok, name, text, notice = "" }) => {
    const result = ok ? style("green", "ok    ") : style("red", "failed");
    return `${result}  ${style("bold", `${name}:`)} ${ok ? style("dim", text) : text}${notice}`;
  });
  const failed = checks.filter((c) => !c.ok).length;
  lines.push(
    failed === 0
      ? style("green", "All checks passed.")
      : style("red", `${failed} check${failed === 1 ? "" : "s"} failed.`),
  );
  return { lines, code: failed === 0 ? 0 : 1 };
}
