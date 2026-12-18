import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyAccess, isDamaged, readAccess, Store } from "../src/store.ts";

const CLIENT = "https://claude.ai/oauth/mcp-oauth-client-metadata";
let dir = "";
let store: Store;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-16T12:00:00Z") });
  dir = mkdtempSync(join(tmpdir(), "store-"));
  store = new Store(dir);
});
afterEach(() => {
  store.close();
  vi.useRealTimers();
});
const iat = () => Math.floor(Date.now() / 1000);

/** A sign-in with its two tokens, as the login library stores them. */
async function signIn(name: string) {
  const token = { grantId: name, clientId: CLIENT, iat: iat() };
  await store.adapter("Grant").upsert(name, { jti: name, clientId: CLIENT, iat: iat() }, 1000);
  await store.adapter("AccessToken").upsert(`${name}-access`, { ...token, jti: "x" }, 100);
  await store.adapter("RefreshToken").upsert(`${name}-refresh`, { ...token, jti: "x" }, 1000);
}

it("finds a token by its value, and the file has only the hash", async () => {
  await store.adapter("AccessToken").upsert("t0ken", { jti: "t0ken", scope: "s" }, 60);
  expect(await store.adapter("AccessToken").find("t0ken")).toEqual({ jti: "t0ken", scope: "s" });
  expect(await store.adapter("AccessToken").find("other")).toBeUndefined();
  // another kind of token with the same value is another token
  expect(await store.adapter("RefreshToken").find("t0ken")).toBeUndefined();
  expect(readFileSync(join(dir, "access.db"), "latin1")).not.toContain("t0ken");
});

it.skipIf(process.platform === "win32")("lets only the owner read the file", () => {
  expect(statSync(join(dir, "access.db")).mode & 0o777).toBe(0o600);
});

it("updates an item in place", async () => {
  const grants = store.adapter("Grant");
  await grants.upsert("g", { accountId: "a" }, 60);
  await grants.upsert("g", { accountId: "b" }, 60);
  expect(await grants.find("g")).toMatchObject({ accountId: "b" });
});

it("forgets an item when its time ends", async () => {
  const tokens = store.adapter("AccessToken");
  await tokens.upsert("short", {}, 60);
  await tokens.upsert("forever", {}, undefined as never);
  vi.advanceTimersByTime(60_000);
  expect(await tokens.find("short")).toBeUndefined();
  expect(await tokens.find("forever")).toBeDefined();
});

it("removes what has expired from the file: it must not grow for ever", async () => {
  await signIn("old");
  vi.advanceTimersByTime(1000_000);
  await store.adapter("Grant").upsert("new", {}, 60);
  const file = new DatabaseSync(join(dir, "access.db"), { readOnly: true });
  expect(file.prepare("SELECT count(*) AS n FROM item").get()).toEqual({ n: 1 });
  file.close();
});

it("marks an item as used one time only: of two requests with one code, one fails", async () => {
  const codes = store.adapter("AuthorizationCode");
  await codes.upsert("code", {}, 60);
  await codes.consume("code");
  await expect(codes.consume("code")).rejects.toThrow("already used");
  await expect(codes.consume("no such code")).rejects.toThrow("already used");
  expect(await codes.find("code")).toMatchObject({ consumed: iat() });
});

it("keeps access through a restart, but no half-done sign-in", async () => {
  await store.adapter("RefreshToken").upsert("r", {}, 60);
  await store.adapter("Session").upsert("s", { uid: "u" }, 60);
  expect(await store.adapter("Session").findByUid("u")).toMatchObject({ uid: "u" });
  store.close();
  store = new Store(dir);
  expect(await store.adapter("RefreshToken").find("r")).toBeDefined();
  expect(await store.adapter("Session").find("s")).toBeUndefined();
});

it("keeps the id of a session that it finds by uid: the library needs it to end the session", async () => {
  await store.adapter("Session").upsert("s", { uid: "u", jti: "s" }, 60);
  expect(await store.adapter("Session").findByUid("u")).toMatchObject({ jti: "s" });
});

it("has no device codes", async () => {
  expect(await store.adapter("DeviceCode").findByUserCode("x")).toBeUndefined();
});

it("removes one item, or the tokens of one sign-in", async () => {
  await signIn("one");
  await signIn("two");
  await store.adapter("AccessToken").destroy("two-access");
  expect(await store.adapter("AccessToken").find("two-access")).toBeUndefined();
  await store.adapter("RefreshToken").revokeByGrantId("one");
  expect(await store.adapter("RefreshToken").find("one-refresh")).toBeUndefined();
  expect(await store.adapter("RefreshToken").find("two-refresh")).toBeDefined();
});

it("lists who has access, when it began and when it was last renewed", async () => {
  await signIn("one");
  vi.advanceTimersByTime(90_000);
  const renewed = { grantId: "one", iat: iat() };
  await store.adapter("AccessToken").upsert("new", renewed, 100);
  expect(store.access()).toEqual([
    {
      id: expect.stringMatching(/^[0-9a-f]{8}$/),
      client: CLIENT,
      since: "2026-12-16T12:00:00.000Z",
      lastUsed: "2026-12-16T12:01:30.000Z",
      ends: "2026-12-16T12:16:40.000Z",
    },
  ]);
  vi.advanceTimersByTime(1000_000);
  expect(store.access()).toEqual([]);
});

it("shows n/a for what a sign-in does not say", async () => {
  await store.adapter("Grant").upsert("g", {}, 60);
  await store.adapter("RefreshToken").upsert("r", { grantId: "g" }, 60);
  expect(store.access()[0]).toMatchObject({ client: "n/a", since: "n/a", lastUsed: "n/a" });
});

const add = async (model: string, id: string, seconds?: number) =>
  store.adapter(model).upsert(id, { grantId: "g", iat: iat() }, seconds as number);
const ends = () => store.access().map((a) => a.ends);

describe("the end of an access", () => {
  it.each([
    ["the sign-in, when a token lasts longer", 60, 90, "12:01:00"],
    ["the token, when the sign-in lasts longer", 90, 60, "12:01:00"],
    ["the token, when the sign-in has no end", undefined, 60, "12:01:00"],
  ])("is the end of %s", async (_, grant, token, time) => {
    await add("Grant", "g", grant);
    await add("RefreshToken", "r", token);
    expect(ends()).toEqual([`2026-12-16T${time}.000Z`]);
  });

  it("moves when the app gets a new token", async () => {
    await add("Grant", "g", 1000);
    await add("RefreshToken", "r1", 60);
    vi.advanceTimersByTime(30_000);
    await store.adapter("RefreshToken").consume("r1");
    await add("RefreshToken", "r2", 60);
    expect(ends()).toEqual(["2026-12-16T12:01:30.000Z"]);
  });

  it("does not count a token that was used: it cannot make a new one", async () => {
    await add("Grant", "g", 1000);
    await add("AccessToken", "a", 10);
    await add("RefreshToken", "r", 60);
    await store.adapter("RefreshToken").consume("r");
    expect(ends()).toEqual(["2026-12-16T12:00:10.000Z"]);
  });
});

describe("an app that can do nothing more", () => {
  const DAY = 86_400;

  it("is in the list until the last second of its token, and not after it", async () => {
    await add("Grant", "g", 180 * DAY);
    await add("RefreshToken", "r", 30 * DAY);
    vi.advanceTimersByTime((30 * DAY - 1) * 1000);
    expect(store.access()).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(store.access()).toEqual([]);
    expect(readAccess(dir)).toEqual([]);
  });

  it("does not come back to the list when the server deletes the old tokens", async () => {
    await add("Grant", "g", 180 * DAY);
    await add("RefreshToken", "r", 30 * DAY);
    vi.advanceTimersByTime(31 * DAY * 1000);
    await signIn("other");
    expect(store.access().map((a) => a.client)).toEqual([CLIENT]);
  });

  it("is not in the list when its only token was used", async () => {
    await add("Grant", "g", 180 * DAY);
    await add("RefreshToken", "r", 30 * DAY);
    await store.adapter("RefreshToken").consume("r");
    expect(store.access()).toEqual([]);
  });

  it("is not in the list before it gets its first token, but a revoke ends that sign-in too", async () => {
    await add("Grant", "g", 180 * DAY);
    expect(store.access()).toEqual([]);
    expect(store.revoke("--all")).toBe(1);
    expect(await store.adapter("Grant").find("g")).toBeUndefined();
    expect(lines()).toEqual(["access ended by the owner n/a"]);
  });
});

describe("the access for a reader that changes nothing", () => {
  it("is the same as that of the server, also while the server runs", async () => {
    await signIn("one");
    const before = readFileSync(join(dir, "access.db"));
    expect(readAccess(dir)).toEqual(store.access());
    expect(readAccess(dir)).toHaveLength(1);
    expect(readFileSync(join(dir, "access.db"))).toEqual(before);
  });

  it("is empty with no file, and makes none", () => {
    const empty = mkdtempSync(join(tmpdir(), "store-"));
    expect(readAccess(empty)).toEqual([]);
    expect(readdirSync(empty)).toEqual([]);
  });

  it("does not repair the file: after a crash, only the server does", () => {
    const journal = join(dir, "access.db-journal");
    writeFileSync(journal, "x".repeat(1000));
    expect(() => readAccess(dir)).toThrow("readonly");
    expect(readFileSync(journal, "utf8")).toHaveLength(1000);
    store.access();
    expect(existsSync(journal)).toBe(false);
  });
});

it("revokes one sign-in with its tokens, or all", async () => {
  await signIn("one");
  const [{ id }] = store.access();
  await signIn("two");
  expect(store.revoke(id)).toBe(1);
  expect(store.activity()).toHaveLength(1);
  expect(await store.adapter("AccessToken").find("one-access")).toBeUndefined();
  expect(await store.adapter("AccessToken").find("two-access")).toBeDefined();
  expect(store.revoke(id)).toBe(0);
  expect(store.revoke("--all")).toBe(1);
  expect(store.access()).toEqual([]);
  // "%" would match every sign-in
  for (const wrong of ["", "%", "________"]) {
    expect(() => store.revoke(wrong)).toThrow("Give an id");
  }
});

it("counts a sign-in that has no end when it ends it", async () => {
  await add("Grant", "g");
  expect(store.revoke("--all")).toBe(1);
});

const items = () => {
  const file = new DatabaseSync(join(dir, "access.db"), { readOnly: true });
  const rows = file.prepare("SELECT model FROM item").all();
  file.close();
  return rows;
};

describe("a damaged row does not stop a revoke", () => {
  it.each([
    ["a token that is not JSON", "AccessToken", "{", CLIENT],
    ["a token with a time out of range", "AccessToken", '{"iat":1e300}', CLIENT],
    ["a sign-in that is not JSON", "Grant", "{", "n/a"],
    ["a sign-in that is null", "Grant", "null", "n/a"],
    ["a sign-in with a time out of range", "Grant", `{"iat":1e300,"clientId":"${CLIENT}"}`, CLIENT],
  ])("%s", async (_, model, payload, app) => {
    await signIn("one");
    const [{ id }] = store.access();
    await signIn("two");
    const file = new DatabaseSync(join(dir, "access.db"));
    file
      .prepare("UPDATE item SET payload = ? WHERE model = ? AND grantId LIKE ?")
      .run(payload, model, `${id}%`);
    file.close();
    expect(() => store.access()).toThrow();
    expect(store.revoke(id)).toBe(1);
    expect(lines()).toEqual([`access ended by the owner ${app}`]);
    expect(items()).toHaveLength(3); // the other sign-in with its two tokens
    expect(store.revoke("--all")).toBe(1);
    expect(items()).toEqual([]);
  });
});

const lines = () => store.activity().map((e) => `${e.what} ${e.app}`);

describe("the activity", () => {
  it("is empty at the start", () => {
    expect(store.activity()).toEqual([]);
  });

  it("has the time, the event and the app, the newest at the end, also after a restart", () => {
    store.record("wrong password", CLIENT);
    vi.advanceTimersByTime(60_000);
    store.record("access given");
    store.close();
    store = new Store(dir);
    expect(store.activity()).toEqual([
      { when: "2026-12-16T12:00:00.000Z", what: "wrong password", app: CLIENT },
      { when: "2026-12-16T12:01:00.000Z", what: "access given", app: "n/a" },
    ]);
  });

  it("keeps the last 50 of a kind, and a flood of one kind does not remove the others", () => {
    store.record("access given", "first");
    for (let i = 1; i <= 50; i++) store.record("sign-in not allowed yet", `${i}`);
    expect(store.activity()).toHaveLength(51);
    expect(lines()[1]).toBe("sign-in not allowed yet 1");
    store.record("sign-in not allowed yet", "51");
    expect(store.activity()).toHaveLength(51);
    expect(lines()[0]).toBe("access given first");
    expect(lines()[1]).toBe("sign-in not allowed yet 2");
    expect(lines().at(-1)).toBe("sign-in not allowed yet 51");
    // the next event of the rare kind must not remove the one from before the flood
    store.record("access given", "second");
    expect(lines().filter((l) => l.startsWith("access given"))).toEqual([
      "access given first",
      "access given second",
    ]);
  });

  it("names each app whose access the owner ends, one time", async () => {
    await signIn("one");
    await store.adapter("Grant").upsert("two", { clientId: "other" }, 1000);
    await store.adapter("RefreshToken").upsert("t", { grantId: "two" }, 1000);
    expect(store.revoke("--all")).toBe(2);
    expect(store.revoke("--all")).toBe(0);
    expect(lines().toSorted()).toEqual([
      `access ended by the owner ${CLIENT}`,
      "access ended by the owner other",
    ]);
  });

  it("does not say that the owner ended an access that was over", async () => {
    await signIn("one");
    vi.advanceTimersByTime(1000_000);
    expect(store.revoke("--all")).toBe(0);
    expect(store.activity()).toEqual([]);
  });

  it("is added to the file of an older version, which keeps its access", async () => {
    await signIn("one");
    const file = new DatabaseSync(join(dir, "access.db"));
    file.exec("DROP TABLE event");
    file.close();
    store.close();
    store = new Store(dir);
    expect(store.access()).toHaveLength(1);
    expect(store.activity()).toEqual([]);
  });

  it("does not stop a revoke when it cannot be written", async () => {
    await signIn("one");
    const file = new DatabaseSync(join(dir, "access.db"));
    file.exec("DROP TABLE event");
    file.close();
    expect(store.revoke("--all")).toBe(1);
    expect(store.access()).toEqual([]);
  });
});

const errorOf = (run: () => unknown): unknown => {
  try {
    run();
  } catch (e) {
    return e;
  }
  return undefined;
};

describe("a damaged file", () => {
  it("is known from a file that is no database", () => {
    writeFileSync(join(dir, "other.db"), "text".repeat(100));
    const other = new DatabaseSync(join(dir, "other.db"));
    expect(isDamaged(errorOf(() => other.exec("CREATE TABLE a (b)")))).toBe(true);
    other.close();
  });

  it.each([
    [11, true],
    [26, true],
    [267, true], // 11 with a detail in the high byte
    [5, false],
    [14, false],
    [undefined, false],
  ])("has the SQLite code %s: %s", (errcode, damaged) => {
    expect(isDamaged(Object.assign(new Error("x"), { errcode }))).toBe(damaged);
  });

  it.each([null, undefined, "text"])("is not %s", (e) => expect(isDamaged(e)).toBe(false));

  it("is empty after `emptyAccess`, also for a server that has it open, and has no old journal", async () => {
    await signIn("a");
    expect(store.access()).toHaveLength(1);
    writeFileSync(join(dir, "access.db-journal"), "old");
    emptyAccess(dir);
    expect(existsSync(join(dir, "access.db-journal"))).toBe(false);
    expect(() => store.access()).toThrow();
    const next = new Store(dir);
    expect(next.access()).toEqual([]);
    next.close();
  });

  it("can be emptied without a journal", () => {
    emptyAccess(dir);
    expect(readFileSync(join(dir, "access.db"), "utf8")).toBe("");
  });
});
