import { createHash } from "node:crypto";
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Adapter, AdapterPayload } from "oidc-provider";

/** What must live through a restart. Sessions and half-done logins stay in memory. */
const KEPT = new Set(["Grant", "AccessToken", "RefreshToken"]);

const hash = (id: string) => createHash("sha256").update(id).digest("hex");
const now = () => Math.floor(Date.now() / 1000);

export interface Access {
  id: string;
  client: string;
  since: string;
  lastUsed: string;
  ends: string;
}

/** What `activity` shows. Each text is a kind with its own limit. */
export type What =
  | "access given"
  | "wrong password"
  | "sign-in not allowed yet"
  | "access ended by the owner"
  | "access ended by the app"
  | "access ended: a code or token came twice";

export interface Event {
  when: string;
  what: string;
  app: string;
}

/** The events to keep of each kind: a stranger who causes many of one kind must not remove the others. */
const EVENTS = 50;

/** A stored item that has not expired. `id` is the plain id, which the file does not have. */
function read(row: Record<string, unknown> | undefined, id?: string): AdapterPayload | undefined {
  if (!row || (row.expires !== null && Number(row.expires) <= now())) return undefined;
  const payload = JSON.parse(String(row.payload)) as AdapterPayload;
  if (id !== undefined) payload.jti = id;
  if (row.consumed !== null) payload.consumed = Number(row.consumed);
  return payload;
}

const day = (s: unknown) => (s ? new Date(Number(s) * 1000).toISOString() : "n/a");

function clientOf(payload: unknown): string | undefined {
  try {
    return (JSON.parse(String(payload)) as AdapterPayload).clientId;
  } catch {
    return undefined;
  }
}

function open(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS item (
      model TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
      grantId TEXT, uid TEXT, expires INTEGER, consumed INTEGER,
      PRIMARY KEY (model, id)) STRICT;
    CREATE INDEX IF NOT EXISTS item_grant ON item (grantId);
    CREATE TABLE IF NOT EXISTS event (at INTEGER NOT NULL, what TEXT NOT NULL, app TEXT NOT NULL) STRICT;`);
  return db;
}

// An access ends with its sign-in or with its last token that the app did not use yet, the first of the two.
// A sign-in without such a token gives no access: the app stopped for 30 days, or it has no token yet.
function accessIn(db: DatabaseSync): Access[] {
  const rows = db
    .prepare(
      `SELECT g.id, g.payload, max(json_extract(t.payload, '$.iat')) AS used,
         min(ifnull(g.expires, 9e9), max(t.expires) FILTER (WHERE t.consumed IS NULL)) AS ends
       FROM item g LEFT JOIN item t ON t.grantId = g.id AND t.model <> 'Grant'
       WHERE g.model = 'Grant' GROUP BY g.id HAVING ends > ?`,
    )
    .all(now());
  return rows.map((r) => {
    const p = JSON.parse(String(r.payload)) as AdapterPayload;
    return {
      id: String(r.id).slice(0, 8),
      client: p.clientId ?? "n/a",
      since: day(p.iat),
      lastUsed: day(r.used),
      ends: day(r.ends),
    };
  });
}

/** If SQLite says that the file is damaged (11) or is no database (26). The low byte is the kind. */
export function isDamaged(e: unknown): boolean {
  const kind = Number((e as { errcode?: unknown } | null)?.errcode) & 0xff;
  return kind === 11 || kind === 26;
}

/** Empties a damaged file, which ends every access. In place: a server that runs must not keep the old file. */
export function emptyAccess(dir: string): void {
  rmSync(join(dir, "access.db-journal"), { force: true }); // it would put old pages back
  writeFileSync(join(dir, "access.db"), "");
}

/** Who has access, for a reader that changes nothing: a `Store` makes the file and sets its rights. */
export function readAccess(dir: string): Access[] {
  const path = join(dir, "access.db");
  if (!existsSync(path)) return [];
  const db = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
  try {
    return accessIn(db);
  } finally {
    db.close();
  }
}

/** The storage of the login server. A token is found by its hash, so a copy of the file opens nothing. */
export class Store {
  readonly #file: DatabaseSync;
  readonly #memory = open(":memory:");

  constructor(dir: string) {
    const path = join(dir, "access.db");
    this.#file = open(path);
    chmodSync(path, 0o600);
  }

  adapter = (model: string): Adapter => {
    const db = KEPT.has(model) ? this.#file : this.#memory;
    return {
      async upsert(id, payload, expiresIn) {
        db.prepare("DELETE FROM item WHERE expires <= ?").run(now());
        // the id of a token is the token: the file gets only its hash
        const { jti, ...rest } = payload;
        db.prepare(
          `INSERT INTO item (model, id, payload, grantId, uid, expires) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (model, id) DO UPDATE SET payload = excluded.payload, grantId = excluded.grantId,
             uid = excluded.uid, expires = excluded.expires`,
        ).run(
          model,
          hash(id),
          JSON.stringify(db.location() ? rest : { ...rest, jti }),
          // a grant has its own id here, so that one query removes it with its tokens
          model === "Grant" ? hash(id) : payload.grantId ? hash(payload.grantId) : null,
          payload.uid ?? null,
          expiresIn ? now() + expiresIn : null,
        );
      },
      async find(id) {
        return read(
          db.prepare("SELECT * FROM item WHERE model = ? AND id = ?").get(model, hash(id)),
          id,
        );
      },
      async findByUid(uid) {
        return read(db.prepare("SELECT * FROM item WHERE model = ? AND uid = ?").get(model, uid));
      },
      async findByUserCode() {
        return undefined;
      },
      async consume(id) {
        // one statement: of two requests with the same code or token, only the first passes
        const { changes } = db
          .prepare("UPDATE item SET consumed = ? WHERE model = ? AND id = ? AND consumed IS NULL")
          .run(now(), model, hash(id));
        if (changes !== 1) throw new Error("already used");
      },
      async destroy(id) {
        db.prepare("DELETE FROM item WHERE model = ? AND id = ?").run(model, hash(id));
      },
      async revokeByGrantId(grantId) {
        db.prepare("DELETE FROM item WHERE model = ? AND grantId = ?").run(model, hash(grantId));
      },
    };
  };

  /** Who has access now: one line for each sign-in. */
  access = (): Access[] => accessIn(this.#file);

  /**
   * Ends one sign-in (the id that `access` shows) or all. Returns how many it ended, also those that `access`
   * does not list: an app that has no token yet could still get one.
   */
  revoke(id: string): number {
    const all = id === "--all";
    if (!all && !/^[0-9a-f]{8}$/.test(id)) throw new Error("Give an id from `clients`, or --all");
    const like = all ? "%" : `${id}%`;
    // first the delete, and then the payloads: a damaged row must not keep an access alive
    const ended = this.#file
      .prepare("DELETE FROM item WHERE grantId LIKE ? RETURNING model, payload, expires")
      .all(like)
      .filter((r) => r.model === "Grant" && (r.expires === null || Number(r.expires) > now()));
    for (const { payload } of ended) this.record("access ended by the owner", clientOf(payload));
    return ended.length;
  }

  /** Keeps an event for `activity`. It never fails: a full disk must not stop a sign-in or a revoke. */
  record(what: What, app = "n/a"): void {
    try {
      this.#file
        .prepare("INSERT INTO event (at, what, app) VALUES (?, ?, ?)")
        .run(now(), what, app);
      this.#file
        .prepare(
          `DELETE FROM event WHERE what = ?1 AND rowid NOT IN
             (SELECT rowid FROM event WHERE what = ?1 ORDER BY rowid DESC LIMIT ${EVENTS})`,
        )
        .run(what);
    } catch {
      // the log has the same event
    }
  }

  /** The last events of each kind, the newest at the end. */
  activity = (): Event[] =>
    this.#file
      .prepare("SELECT at, what, app FROM event ORDER BY rowid")
      .all()
      .map((e) => ({ when: day(e.at), what: String(e.what), app: String(e.app) }));

  close(): void {
    this.#file.close();
    this.#memory.close();
  }
}
