import { createHash, generateKeyPairSync, randomBytes, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { JWK } from "oidc-provider";

/** What `setup` makes once. The password itself is not in it. */
export interface Secrets {
  passwordHash: string;
  cookieKeys: string[];
  jwks: { keys: JWK[] };
}

export const stateDir = (env: NodeJS.ProcessEnv = process.env): string =>
  // an env file or a quoted value gives a "~" that no shell replaced
  env.GARMIN_REMOTE_STATE_DIR?.replace(/^~(?=$|[\\/])/, homedir()) ||
  join(homedir(), ".config", "garmin-mcp-remote");

const file = (dir: string) => join(dir, "secrets.json");
const windowFile = (dir: string) => join(dir, "sign-in-until");
const MINUTE = 60_000;
/** The window after `setup`: time to start the server and to connect the first app. */
const FIRST_WINDOW = 60;
/** The window after `allow`. The sign-in itself ends 10 minutes after its start, so this is the most. */
export const WINDOW = 10;
/** In place of a code after `setup`: the first sign-in that comes. */
const FIRST = "first";
const sha256 = (s: string) => createHash("sha256").update(s).digest();

/** Makes the secrets and returns the login password, which is shown this one time. */
export function setup(dir: string, force = false): string {
  if (existsSync(file(dir)) && !force) {
    throw new Error(`${file(dir)} exists. "setup --force" makes a new password.`);
  }
  // 192 random bits: nobody can guess it, so a fast hash is enough and a login costs no CPU
  const password = randomBytes(24).toString("base64url");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const secrets: Secrets = {
    passwordHash: sha256(password).toString("hex"),
    cookieKeys: [randomBytes(32).toString("base64url")],
    jwks: {
      keys: [{ ...(privateKey.export({ format: "jwk" }) as JWK), use: "sig", alg: "RS256" }],
    },
  };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // a permission of the old password ends first; the caller opens a new one when the old access is gone
  closeSignIn(dir);
  replaceFile(file(dir), JSON.stringify(secrets));
  return password;
}

/** Writes a private file in one step: the server never reads a half of it, and a full disk keeps the old one. */
export function replaceFile(path: string, text: string): void {
  // a name of its own: the server and a command can write at the same time
  const next = `${path}.${randomBytes(6).toString("hex")}`;
  try {
    writeFileSync(next, text, { mode: 0o600, flag: "wx" });
    // a rename also replaces a file of another user
    renameSync(next, path);
  } catch (e) {
    rmSync(next, { force: true });
    throw e;
  }
}

/** The code of one sign-in. The page shows it, and `allow` takes it. */
export const signInCode = (uid: string): string => sha256(uid).toString("hex").slice(0, 8);

/** Opens the window for the sign-in with this code only, or for the first one that comes. */
export function allowSignIn(dir: string, code: string, minutes = WINDOW): void {
  replaceFile(windowFile(dir), `${Date.now() + minutes * MINUTE} ${code}`);
}

/** Opens the window for the first app after `setup`. */
export const allowFirst = (dir: string): void => allowSignIn(dir, FIRST, FIRST_WINDOW);

/** Keeps the window for this sign-in only. It never opens one: a `revoke` at the same moment must win. */
export function closeOthers(dir: string, code: string): void {
  if (!existsSync(windowFile(dir))) return;
  // "r+" does not make the file again when it goes after the line above
  const fd = openSync(windowFile(dir), "r+");
  try {
    writeSync(fd, `${Date.now() + WINDOW * MINUTE} ${code}`, 0);
  } finally {
    closeSync(fd);
  }
}

export const closeSignIn = (dir: string): void => rmSync(windowFile(dir), { force: true });

/** Whether this sign-in can go on. A missing or damaged file, or a time too far ahead, means no. */
export function isSignInOpen(dir: string, code: string): boolean {
  if (!existsSync(windowFile(dir))) return false;
  const [until, allowed] = readFileSync(windowFile(dir), "utf8").split(" ");
  const left = Number(until) - Date.now();
  return left > 0 && left <= FIRST_WINDOW * MINUTE && (allowed === FIRST || allowed === code);
}

const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether `v` has the three fields that `setup` makes: a file without them gives the login library its development keys. */
function isSecrets(v: unknown): v is Secrets {
  if (!isObject(v) || !isText(v.passwordHash) || !/^[0-9a-f]{64}$/.test(v.passwordHash))
    return false;
  const { cookieKeys, jwks } = v;
  return (
    Array.isArray(cookieKeys) &&
    cookieKeys.length > 0 &&
    cookieKeys.every(isText) &&
    isObject(jwks) &&
    Array.isArray(jwks.keys) &&
    jwks.keys.length > 0
  );
}

export function readSecrets(dir: string): Secrets {
  let text = "";
  let code: string | undefined;
  try {
    text = readFileSync(file(dir), "utf8");
  } catch (e) {
    code = String((e as NodeJS.ErrnoException).code);
  }
  // "no file" and "no right" differ: "setup --force" must not replace a login that is only not readable
  if (code === "ENOENT") {
    throw new Error(
      `No login in ${dir}: run "setup" first, or set GARMIN_REMOTE_STATE_DIR to the folder of your login.`,
    );
  }
  if (code)
    throw new Error(`${file(dir)} cannot be read (${code}): run this as the user of the server`);
  let secrets: unknown;
  try {
    secrets = JSON.parse(text);
  } catch {
    secrets = undefined; // the parse error quotes the file: it is not shown
  }
  if (!isSecrets(secrets)) {
    throw new Error(
      `${file(dir)} is damaged: "setup --force" makes a new password and ends the access of all apps.`,
    );
  }
  return secrets;
}

export const isPassword = (given: string, secrets: Secrets): boolean =>
  timingSafeEqual(sha256(given), Buffer.from(secrets.passwordHash, "hex"));
