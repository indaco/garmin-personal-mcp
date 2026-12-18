import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  allowFirst,
  allowSignIn,
  closeOthers,
  closeSignIn,
  isPassword,
  isSignInOpen,
  readSecrets,
  setup,
  stateDir,
} from "../src/state.ts";

vi.mock("node:fs", { spy: true });

let dir = "";
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "state-")), "new");
});
afterEach(() => {
  vi.useRealTimers();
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
  allowFirst(dir);
  expect(statSync(dir).mode & 0o777).toBe(0o700);
  expect(statSync(join(dir, "secrets.json")).mode & 0o777).toBe(0o600);
  expect(statSync(join(dir, "sign-in-until")).mode & 0o777).toBe(0o600);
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

it("tells a file that is not there from one that this user cannot read", () => {
  setup(dir);
  for (const code of ["EACCES", "EPERM"]) {
    vi.mocked(readFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error("denied"), { code });
    });
    // setup --force would replace a good login and end every access: it is not advised
    expect(() => readSecrets(dir)).toThrow(
      `${join(dir, "secrets.json")} cannot be read (${code}): run this as the user of the server`,
    );
  }
  expect(() => readSecrets(dir)).not.toThrow();
});

const FINE = () => JSON.parse(readFileSync(join(dir, "secrets.json"), "utf8"));
it.each([
  ["not JSON", () => '{"passwordHash": "QUOTED-PART" oops'],
  ["null", () => "null"],
  ["an empty object", () => "{}"],
  ["a list", () => "[]"],
  ["no passwordHash", () => ({ ...FINE(), passwordHash: undefined })],
  ["a passwordHash that is not a text", () => ({ ...FINE(), passwordHash: 5 })],
  ["an empty passwordHash", () => ({ ...FINE(), passwordHash: "" })],
  ["a passwordHash that is not hex", () => ({ ...FINE(), passwordHash: "g".repeat(64) })],
  ["a passwordHash that is cut", () => ({ ...FINE(), passwordHash: "a".repeat(63) })],
  ["a passwordHash that is too long", () => ({ ...FINE(), passwordHash: "a".repeat(65) })],
  ["no cookieKeys", () => ({ ...FINE(), cookieKeys: undefined })],
  ["cookieKeys that are not a list", () => ({ ...FINE(), cookieKeys: "QUOTED-PART" })],
  ["an empty list of cookieKeys", () => ({ ...FINE(), cookieKeys: [] })],
  ["a cookie key that is not a text", () => ({ ...FINE(), cookieKeys: [5] })],
  ["no jwks", () => ({ ...FINE(), jwks: undefined })],
  ["a jwks that is not an object", () => ({ ...FINE(), jwks: "QUOTED-PART" })],
  ["a jwks that is null", () => ({ ...FINE(), jwks: null })],
  ["a jwks with no keys", () => ({ ...FINE(), jwks: {} })],
  ["a jwks with an empty list of keys", () => ({ ...FINE(), jwks: { keys: [] } })],
  ["a jwks with keys that are not a list", () => ({ ...FINE(), jwks: { keys: {} } })],
])("refuses a file with %s, and does not quote it", (_, make) => {
  setup(dir);
  const made = make();
  writeFileSync(join(dir, "secrets.json"), typeof made === "string" ? made : JSON.stringify(made));
  expect(() => readSecrets(dir)).toThrow(
    `${join(dir, "secrets.json")} is damaged: "setup --force" makes a new password and ends the access of all apps.`,
  );
  try {
    readSecrets(dir);
  } catch (e) {
    expect(String((e as Error).message) + String((e as Error).cause ?? "")).not.toContain(
      "QUOTED-PART",
    );
  }
});

it("lets the first sign-in in for an hour after setup, and one sign-in for 10 minutes after allow", () => {
  vi.useFakeTimers();
  setup(dir);
  allowFirst(dir);
  vi.advanceTimersByTime(60 * 60_000 - 1);
  expect(isSignInOpen(dir, "11111111")).toBe(true);
  vi.advanceTimersByTime(1);
  expect(isSignInOpen(dir, "11111111")).toBe(false);
  allowSignIn(dir, "11111111");
  vi.advanceTimersByTime(10 * 60_000 - 1);
  expect(isSignInOpen(dir, "11111111")).toBe(true);
  expect(isSignInOpen(dir, "22222222")).toBe(false);
  vi.advanceTimersByTime(1);
  expect(isSignInOpen(dir, "11111111")).toBe(false);
  setup(dir, true);
  allowFirst(dir);
  expect(isSignInOpen(dir, "22222222")).toBe(true);
  closeSignIn(dir);
  expect(isSignInOpen(dir, "22222222")).toBe(false);
});

it("keeps the sign-in closed when the file does not say a near time and a sign-in", () => {
  setup(dir);
  const file = join(dir, "sign-in-until");
  const soon = Date.now() + 60_000;
  // the time far ahead: the clock went back, or somebody wrote it
  const far = `${Date.now() + 2 * 3600_000} first`;
  for (const text of ["", "0 first", "soon first", "Infinity first", far, `${soon}`, `${soon} `]) {
    writeFileSync(file, text);
    expect(isSignInOpen(dir, "11111111"), text).toBe(false);
  }
  // a server from before this function has no file
  rmSync(file);
  expect(isSignInOpen(dir, "11111111")).toBe(false);
});

it.skipIf(process.platform === "win32")("replaces a file that it cannot write", () => {
  // `sudo ... allow` makes such a file: then "setup --force" must not stop after the new password
  setup(dir);
  allowFirst(dir);
  chmodSync(join(dir, "sign-in-until"), 0o444);
  // what an older write left must not stop it
  writeFileSync(join(dir, "sign-in-until.new"), "", { mode: 0o444 });
  const password = setup(dir, true);
  allowFirst(dir);
  expect(isPassword(password, readSecrets(dir))).toBe(true);
  expect(isSignInOpen(dir, "11111111")).toBe(true);
  expect(statSync(join(dir, "sign-in-until")).mode & 0o777).toBe(0o600);
  expect(readdirSync(dir).toSorted()).toEqual([
    "secrets.json",
    "sign-in-until",
    "sign-in-until.new",
  ]);
});

it.each([
  ["~", homedir()],
  ["~/state", join(homedir(), "state")],
  ["/srv/~x", "/srv/~x"],
  ["~other/state", "~other/state"],
])("reads the state folder %s of an env file", (given, want) => {
  expect(resolve(stateDir({ GARMIN_REMOTE_STATE_DIR: given }))).toBe(resolve(want));
});

it("keeps the old login when the new one cannot be written", () => {
  setup(dir);
  allowFirst(dir);
  const before = readFileSync(join(dir, "secrets.json"), "utf8");
  vi.mocked(renameSync).mockImplementationOnce(() => {
    throw new Error("ENOSPC");
  });
  expect(() => setup(dir, true)).toThrow("ENOSPC");
  expect(readFileSync(join(dir, "secrets.json"), "utf8")).toBe(before);
  // no half-written file stays, and the old password gets no new sign-in
  expect(readdirSync(dir)).toEqual(["secrets.json"]);
});

it("lets nobody sign in until the caller has ended the old access", () => {
  setup(dir);
  expect(isSignInOpen(dir, "11111111")).toBe(false);
  allowFirst(dir);
  setup(dir, true);
  expect(isSignInOpen(dir, "11111111")).toBe(false);
});

it("keeps the window for one sign-in, but never opens it again after a revoke", () => {
  setup(dir);
  allowFirst(dir);
  closeOthers(dir, "11111111");
  expect(isSignInOpen(dir, "11111111")).toBe(true);
  expect(isSignInOpen(dir, "22222222")).toBe(false);
  closeSignIn(dir);
  closeOthers(dir, "11111111");
  expect(isSignInOpen(dir, "11111111")).toBe(false);
});
