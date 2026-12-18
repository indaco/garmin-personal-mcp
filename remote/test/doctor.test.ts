import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicOrigin } from "../src/app.ts";
import { doctor, type DoctorInput } from "../src/doctor.ts";
import { readSecrets, setup } from "../src/state.ts";
import { Store } from "../src/store.ts";

vi.mock("node:fs", { spy: true });

const ADDRESS = "https://garmin.example";
const BODY_SECRET = "body-secret-of-the-public-address";
let root = "";
let dir = "";
let password = "";
const META = "/.well-known/oauth-protected-resource/mcp";
/** What the server answers at the metadata path, or what `status` and `body` say. */
const answers = (
  status = 200,
  body: string | null = JSON.stringify({ resource: `${ADDRESS}/mcp` }),
) => vi.fn(async () => new Response(body, { status }));
const input = (more: Partial<DoctorInput> = {}): DoctorInput => ({
  dir,
  dataDir: join(root, "data"),
  url: ADDRESS,
  testKey: async () => {},
  fetch: answers() as unknown as typeof fetch,
  tz: undefined,
  ...more,
});
const run = async (more: Partial<DoctorInput> = {}) => doctor(input(more));
const testKey = async () => {
  throw new Error("Token request failed: HTTP 401 - the key is incorrect");
};
const line = (lines: string[], name: string) =>
  lines.find((l) => l.slice(8).startsWith(`${name}:`)) ?? "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "doctor-"));
  dir = join(root, "state");
  password = setup(dir);
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("passes when everything is right", async () => {
  const { lines, code } = await run();
  expect(code).toBe(0);
  expect(lines.slice(0, 6)).toEqual([
    "ok      login: setup was run",
    `ok      address: ${ADDRESS}`,
    `ok      answer: ${ADDRESS}${META} names this address`,
    "ok      garmin key: Garmin accepts it",
    `ok      state folder: ${dir} can be written`,
    `ok      data folder: ${join(root, "data")} can be written`,
  ]);
  expect(lines[6]).toMatch(/^ok {6}time zone: the day is \d{4}-\d\d-\d\d/);
  expect(lines.slice(7)).toEqual(["ok      access: no apps have access", "All checks passed."]);
});

/** Sign-ins as [app, seconds until the end]. */
async function signIns(...list: [string, number][]) {
  const store = new Store(dir);
  for (const [i, [clientId, seconds]] of list.entries()) {
    const grantId = `grant-${i}`;
    await store.adapter("Grant").upsert(grantId, { clientId }, 180 * DAY);
    await store.adapter("RefreshToken").upsert(`${grantId}-token`, { grantId }, seconds);
  }
  store.close();
}
const DAY = 24 * 60 * 60;
const CLAUDE = "https://claude.ai/app";
const CHATGPT = "https://chatgpt.com/app";
const endsOn = (app: string, date: string) =>
  `${app} ends on ${date}: after that, connect it again`;

describe("the access of the apps", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-16T12:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, [string, number][], string]>([
    ["one app", [[CLAUDE, 30 * DAY]], "1 app has access"],
    [
      "two apps",
      [
        [CLAUDE, 30 * DAY],
        [CHATGPT, 20 * DAY],
      ],
      "2 apps have access",
    ],
    ["an app 1 second before the notice", [[CLAUDE, 14 * DAY + 1]], "1 app has access"],
    [
      "an app that ends in 14 days",
      [[CLAUDE, 14 * DAY]],
      `1 app has access; ${endsOn(CLAUDE, "2026-12-30")}`,
    ],
    [
      "two apps that end soon",
      [
        [CLAUDE, DAY],
        [CHATGPT, 2 * DAY],
      ],
      `2 apps have access; ${endsOn(CLAUDE, "2026-12-17")}; ${endsOn(CHATGPT, "2026-12-18")}`,
    ],
    [
      "the app that ends first in the first place",
      [
        [CLAUDE, 2 * DAY],
        [CHATGPT, DAY],
      ],
      `2 apps have access; ${endsOn(CHATGPT, "2026-12-17")}; ${endsOn(CLAUDE, "2026-12-18")}`,
    ],
    [
      "an app that was connected again after",
      [
        [CLAUDE, DAY],
        [CLAUDE, 30 * DAY],
      ],
      "1 app has access",
    ],
    [
      "an app that was connected again before",
      [
        [CLAUDE, 30 * DAY],
        [CLAUDE, DAY],
      ],
      "1 app has access",
    ],
  ])("shows %s, and never fails on it", async (_, list, text) => {
    await signIns(...list);
    const { lines, code } = await run();
    expect(line(lines, "access")).toBe(`ok      access: ${text}`);
    expect(code).toBe(0);
  });

  it("does not count an app that ended, also while its sign-in is in the file", async () => {
    await signIns([CLAUDE, DAY]);
    vi.setSystemTime(Date.now() + DAY * 1000);
    expect(line((await run()).lines, "access")).toBe("ok      access: no apps have access");
  });

  it.each([
    ["is a folder", (file: string) => mkdirSync(file)],
    ["has no table", (file: string) => writeFileSync(file, "")],
  ])("fails with a fixed text when the file %s", async (_, damage) => {
    damage(join(dir, "access.db"));
    const { lines, code } = await run();
    expect(line(lines, "access")).toBe(
      "failed  access: access.db cannot be read: correct its rights, or put a copy of the state folder back",
    );
    expect(code).toBe(1);
  });
});

it("says how to go on without a copy when access.db is damaged", async () => {
  writeFileSync(join(dir, "access.db"), BODY_SECRET.repeat(100));
  const { lines, code } = await run();
  expect(line(lines, "access")).toBe(
    'failed  access: access.db is damaged: put a copy of the state folder back, or run "setup --force"',
  );
  expect(code).toBe(1);
});

it("shows the time zone, and a TZ that is not a name, and never fails on it", async () => {
  const { lines, code } = await run({ tz: "Europe/Rom" });
  expect(line(lines, "time zone")).toContain("is not a name such as Europe/Rome");
  expect(code).toBe(0);
});

it("tells to run setup before it, and goes on with the other checks", async () => {
  const none = join(root, "none");
  const { lines, code } = await run({ dir: none });
  expect(line(lines, "login")).toBe(
    `failed  login: No login in ${none}: run "setup" first, or set GARMIN_REMOTE_STATE_DIR to the folder of your login.`,
  );
  expect(line(lines, "garmin key")).toContain("ok ");
  expect(code).toBe(1);
  expect(lines.at(-1)).toBe("1 check failed.");
});

it("does not quote a damaged secrets file, and tells that a new password ends the access", async () => {
  writeFileSync(join(dir, "secrets.json"), `{"passwordHash": "${BODY_SECRET}" oops`);
  const { lines } = await run();
  expect(line(lines, "login")).toContain(
    'secrets.json is damaged: "setup --force" makes a new password and ends the access of all apps.',
  );
  expect(lines.join("\n")).not.toContain(BODY_SECRET);
});

it("does not tell setup --force for a login that it cannot read", async () => {
  for (const code of ["EACCES", "EPERM"]) {
    vi.mocked(readFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error("denied"), { code });
    });
    const text = line((await run()).lines, "login");
    expect(text).toContain(
      `secrets.json cannot be read (${code}): run this as the user of the server`,
    );
    expect(text).not.toContain("--force");
  }
});

it("does not pass a secrets file without its fields", async () => {
  writeFileSync(join(dir, "secrets.json"), "{}");
  expect(line((await run()).lines, "login")).toContain("is damaged");
});

it.each([undefined, ""])("makes two lines and no call for the address %j", async (url) => {
  const get = answers();
  const { lines, code } = await run({ url, fetch: get as unknown as typeof fetch });
  expect(line(lines, "address")).toContain("GARMIN_REMOTE_URL is not set");
  expect(line(lines, "answer")).toContain("not tested");
  expect(get).not.toHaveBeenCalled();
  expect(code).toBe(1);
  expect(lines.at(-1)).toBe("2 checks failed.");
});

it.each([
  ["http://garmin.example", "must be https://<host>, without a path"],
  ["https://garmin.example/mcp", "without a path"],
  ["garmin.example", "must be https://<host>, without a path"],
])("says what is wrong with the address %s, and makes no call", async (url, why) => {
  const get = answers();
  const { lines } = await run({ url, fetch: get as unknown as typeof fetch });
  expect(line(lines, "address")).toMatch(new RegExp(`^failed {2}address: .*${why}`));
  expect(get).not.toHaveBeenCalled();
});

it("shows the origin of an address, not its credentials", async () => {
  const { lines } = await run({ url: "https://owner:hunter2@garmin.example" });
  expect(line(lines, "address")).toBe(`ok      address: ${ADDRESS}`);
  expect(lines.join("\n")).not.toContain("hunter2");
});

it("asks the metadata path without a redirect and with a limit of 10 seconds", async () => {
  const get = answers();
  await run({ fetch: get as unknown as typeof fetch });
  expect(get).toHaveBeenCalledWith(`${ADDRESS}${META}`, {
    redirect: "manual",
    signal: expect.any(AbortSignal),
  });
});

it.each([
  [404, "", "is not this server (HTTP 404)"],
  [502, BODY_SECRET, "is not this server (HTTP 502)"],
  [302, "", "sends the call somewhere else (HTTP 302)"],
  [421, "", "GARMIN_REMOTE_URL of the server is not this address"],
  [200, "not JSON " + BODY_SECRET, "does not answer as this server"],
  [200, "null", "does not answer as this server"],
  [200, "[]", "does not answer as this server"],
  [200, "{}", "does not answer as this server"],
  [200, JSON.stringify({ resource: 5, x: BODY_SECRET }), "does not answer as this server"],
  [
    200,
    JSON.stringify({ resource: "https://old.example/mcp" }),
    "GARMIN_REMOTE_URL of the server is not this address",
  ],
  [
    200,
    JSON.stringify({ resource: `${ADDRESS}/mcp/` }),
    "GARMIN_REMOTE_URL of the server is not this address",
  ],
])("fails when the address answers %i %j, and shows no body", async (status, body, why) => {
  const { lines, code } = await run({ fetch: answers(status, body) as unknown as typeof fetch });
  const text = line(lines, "answer");
  expect(text).toMatch(/^failed {2}answer: /);
  expect(text).toContain(why);
  expect(lines.join("\n")).not.toContain(BODY_SECRET);
  expect(lines.join("\n")).not.toContain("old.example");
  expect(code).toBe(1);
});

const RIGHT = JSON.stringify({ resource: `${ADDRESS}/mcp` });
it.each([
  [10_000, "ok      answer: "],
  [10_001, "failed  answer: "],
])("reads an answer of at most 10,000 bytes: %i", async (size, start) => {
  const get = answers(200, RIGHT.padEnd(size));
  const text = line((await run({ fetch: get as unknown as typeof fetch })).lines, "answer");
  expect(text.startsWith(start)).toBe(true);
});

it("fails when the address answers without a body", async () => {
  const get = answers(200, null);
  const text = line((await run({ fetch: get as unknown as typeof fetch })).lines, "answer");
  expect(text).toContain("does not answer as this server");
});

it("joins the parts of an answer", async () => {
  const body = new ReadableStream({
    start(c) {
      for (const part of [RIGHT.slice(0, 9), RIGHT.slice(9)]) c.enqueue(Buffer.from(part));
      c.close();
    },
  });
  const get = vi.fn(async () => new Response(body));
  expect((await run({ fetch: get as unknown as typeof fetch })).code).toBe(0);
});

it.each([
  [200, "does not answer as this server", 11],
  [404, "is not this server (HTTP 404)", 1],
  [302, "sends the call somewhere else (HTTP 302)", 1],
  [421, "GARMIN_REMOTE_URL of the server is not this address", 1],
])("stops an answer with no end: HTTP %i", async (status, why, most) => {
  let sent = 0;
  const cancel = vi.fn();
  const body = new ReadableStream({
    pull(c) {
      sent++;
      // the end is only for a doctor that reads on: the test fails then, and does not hang
      if (sent > 100) c.close();
      else c.enqueue(Buffer.alloc(1000, 97));
    },
    cancel,
  });
  const get = vi.fn(async () => new Response(body, { status }));
  const text = line((await run({ fetch: get as unknown as typeof fetch })).lines, "answer");
  expect(text).toContain(why);
  expect(sent).toBeLessThanOrEqual(most + 1); // a stream reads one part ahead
  expect(cancel).toHaveBeenCalledOnce();
});

it("gives the hint for a network that cannot reach its own address", async () => {
  const text = line(
    (await run({ fetch: answers(404, "") as unknown as typeof fetch })).lines,
    "answer",
  );
  expect(text).toContain("open it in a browser too");
});

it("fails when the address cannot be reached, and when it gives no answer in 10 seconds", async () => {
  const down = vi.fn(async () => {
    throw new TypeError(`fetch failed ${BODY_SECRET}`);
  });
  const refused = await run({ fetch: down as unknown as typeof fetch });
  expect(line(refused.lines, "answer")).toContain("cannot be reached");
  expect(refused.lines.join("\n")).not.toContain(BODY_SECRET);

  // the limit is a native timer: give a signal that has run out
  const limit = vi
    .spyOn(AbortSignal, "timeout")
    .mockReturnValue(AbortSignal.abort(new DOMException("", "TimeoutError")));
  const never = vi.fn(async (_: unknown, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    return new Response("ok");
  });
  const slow = await run({ fetch: never as unknown as typeof fetch });
  expect(limit).toHaveBeenCalledWith(10_000);
  expect(line(slow.lines, "answer")).toContain("gave no answer in 10 seconds");
});

it("shows the text of testKey, and the other checks still run", async () => {
  const { lines, code } = await run({ testKey });
  expect(line(lines, "garmin key")).toBe(
    "failed  garmin key: Token request failed: HTTP 401 - the key is incorrect",
  );
  expect(line(lines, "login")).toContain("ok ");
  expect(code).toBe(1);
  const odd = await run({ testKey: () => Promise.reject("x") });
  expect(line(odd.lines, "garmin key")).toContain("Garmin refused it");
});

const MAKE = "make this folder and give it to this user, or correct";
const NOT_ROOT = process.platform === "win32" || process.getuid?.() === 0;

it.each([
  ["data folder", "dataDir", "GARMIN_DATA_DIR"],
  ["state folder", "dir", "GARMIN_REMOTE_STATE_DIR"],
] as const)("checks the %s as it is, and names it", async (name, key, variable) => {
  const nested = join(root, "a", "b", name);
  const ok = await run({ [key]: nested });
  expect(line(ok.lines, name)).toBe(`ok      ${name}: ${nested} can be written`);

  const file = join(root, `file-${name}`);
  writeFileSync(file, "x");
  for (const folder of [file, join(file, "x")]) {
    const bad = await run({ [key]: folder });
    expect(line(bad.lines, name)).toBe(
      `failed  ${name}: ${folder} cannot be made or written (ENOTDIR): ${MAKE} ${variable}`,
    );
    expect(bad.code).toBe(1);
  }
});

it.skipIf(process.platform === "win32")(
  "fails for a link to nothing, not for the folder above it",
  async () => {
    const link = join(root, "link");
    symlinkSync(join(root, "nothing"), link);
    const { lines } = await run({ dataDir: link });
    expect(line(lines, "data folder")).toContain(`${link} cannot be made or written (ENOENT)`);
  },
);

it.skipIf(NOT_ROOT)("fails with the reason for a folder that this user cannot use", async () => {
  const locked = join(root, "locked");
  mkdirSync(locked);
  try {
    // above a folder that is not there: no write; and a folder with no search right
    chmodSync(locked, 0o500);
    for (const dataDir of [join(locked, "data"), locked]) {
      const { lines } = await run({ dataDir });
      expect(line(lines, "data folder")).toContain(`${dataDir} cannot be made or written (EACCES)`);
    }
    chmodSync(locked, 0o600);
    expect(line((await run({ dataDir: locked })).lines, "data folder")).toContain("(EACCES)");
    expect(line((await run({ dir: locked })).lines, "state folder")).toContain(
      `${locked} cannot be made or written (EACCES): ${MAKE} GARMIN_REMOTE_STATE_DIR`,
    );
  } finally {
    chmodSync(locked, 0o700);
  }
});

it("changes nothing", async () => {
  await signIns([CLAUDE, DAY]);
  const access = readFileSync(join(dir, "access.db"));
  const { readdirSync } = await import("node:fs");
  const snapshot = () =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .toSorted()
      .map((f) => f);
  const before = snapshot();
  const secrets = readFileSync(join(dir, "secrets.json"), "utf8");
  await run({ dataDir: join(root, "not-yet", "data") });
  expect(snapshot()).toEqual(before);
  expect(readFileSync(join(dir, "secrets.json"), "utf8")).toBe(secrets);
  expect(readFileSync(join(dir, "access.db"))).toEqual(access);
});

it("prints no password, hash, key of secrets.json or answer, also when everything fails", async () => {
  const secrets = readSecrets(dir);
  await signIns([CLAUDE, DAY]);
  const { id } = new Store(dir).access()[0];
  const secret = [
    id, // the hash of the sign-in
    password,
    secrets.passwordHash,
    ...secrets.cookieKeys,
    JSON.stringify(secrets.jwks),
    BODY_SECRET,
  ];
  const everything = [
    await run(),
    await run({ fetch: answers(500, BODY_SECRET) as unknown as typeof fetch }),
    await run({ url: "http://x", dir: join(root, "none") }),
  ];
  const text = everything.flatMap((r) => r.lines).join("\n");
  for (const s of secret) expect(text).not.toContain(s);
  // the keys of secrets.json
  for (const k of Object.keys(secrets)) expect(text).not.toContain(k);
  // the test can fail: a line that had one would be seen
  expect(`${text}\n${password}`).toContain(password);
});

it("has the check of the address that the server has", () => {
  expect(publicOrigin("https://garmin.example")).toBe("https://garmin.example");
  expect(() => publicOrigin("https://garmin.example/?a=1")).toThrow("without a path");
  expect(() => publicOrigin("https://garmin.example/#a")).toThrow("without a path");
});

const green = (t: string) => `\u001B[32m${t}\u001B[39m`;
const red = (t: string) => `\u001B[31m${t}\u001B[39m`;
const bold = (t: string) => `\u001B[1m${t}\u001B[22m`;
const dim = (t: string) => `\u001B[2m${t}\u001B[22m`;

describe("the styles for a terminal with colors", () => {
  it("makes what is right quiet", async () => {
    const { lines } = await run({ colors: true });
    expect(lines[0]).toBe(`${green("ok    ")}  ${bold("login:")} ${dim("setup was run")}`);
    expect(lines.at(-1)).toBe(green("All checks passed."));
  });

  it("makes what is wrong easy to see", async () => {
    const { lines } = await run({ colors: true, url: undefined });
    expect(lines[1]).toBe(
      `${red("failed")}  ${bold("address:")} GARMIN_REMOTE_URL is not set: use https://<host>`,
    );
    expect(lines.at(-1)).toBe(red("2 checks failed."));
  });

  it("does not make the notice of an access that ends soon quiet", async () => {
    await signIns(["soon", DAY], ["later", 30 * DAY]);
    const { lines } = await run({ colors: true });
    expect(lines.at(-2)).toContain(`${dim("2 apps have access")}; soon ends on `);
  });

  it("changes no text", async () => {
    await signIns(["soon", DAY]);
    const more = { testKey, url: undefined };
    const { lines, code } = await run({ ...more, colors: true });
    const plain = await run(more);
    expect(lines.map(stripVTControlCharacters)).toEqual(plain.lines);
    expect(lines).not.toEqual(plain.lines);
    expect(code).toBe(plain.code);
  });
});
