import { createHash, generateKeyPairSync, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  env.GARMIN_REMOTE_STATE_DIR || join(homedir(), ".config", "garmin-mcp-remote");

const file = (dir: string) => join(dir, "secrets.json");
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
  writeFileSync(file(dir), JSON.stringify(secrets), { mode: 0o600 });
  chmodSync(file(dir), 0o600);
  return password;
}

export function readSecrets(dir: string): Secrets {
  if (!existsSync(file(dir))) throw new Error('No login yet: run "setup" first.');
  return JSON.parse(readFileSync(file(dir), "utf8")) as Secrets;
}

export const isPassword = (given: string, secrets: Secrets): boolean =>
  timingSafeEqual(sha256(given), Buffer.from(secrets.passwordHash, "hex"));
