import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "vitest";
import { isPassword, readSecrets, setup, stateDir } from "../src/state.ts";

let dir = "";
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "state-")), "new");
});

it("keeps the state in the home folder, or where the owner says", () => {
  expect(stateDir({})).toBe(join(homedir(), ".config", "garmin-mcp-remote"));
  expect(stateDir({ GARMIN_REMOTE_STATE_DIR: "/state" })).toBe("/state");
});

it("makes a password that nobody can guess, and saves only its hash", () => {
  const password = setup(dir);
  // 24 random bytes: the fast hash and the simple limit of attempts depend on this length
  expect(Buffer.from(password, "base64url")).toHaveLength(24);
  expect(readFileSync(join(dir, "secrets.json"), "utf8")).not.toContain(password);
  const secrets = readSecrets(dir);
  expect(isPassword(password, secrets)).toBe(true);
  for (const wrong of ["", password.slice(1), `${password} `, secrets.passwordHash]) {
    expect(isPassword(wrong, secrets)).toBe(false);
  }
});

it.skipIf(process.platform === "win32")("lets only the owner read the files", () => {
  setup(dir);
  expect(statSync(dir).mode & 0o777).toBe(0o700);
  expect(statSync(join(dir, "secrets.json")).mode & 0o777).toBe(0o600);
});

it("does not replace a login by accident; --force replaces the password and the keys", () => {
  const old = setup(dir);
  const before = readSecrets(dir);
  expect(() => setup(dir)).toThrow(/exists/);
  expect(isPassword(old, readSecrets(dir))).toBe(true);
  setup(dir, true);
  const after = readSecrets(dir);
  expect(isPassword(old, after)).toBe(false);
  expect(after.cookieKeys).not.toEqual(before.cookieKeys);
  expect(after.jwks).not.toEqual(before.jwks);
});

it("says what to do before the first setup", () => {
  expect(() => readSecrets(dir)).toThrow('run "setup" first');
});
