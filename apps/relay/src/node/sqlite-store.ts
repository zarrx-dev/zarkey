import { DatabaseSync } from "node:sqlite";
import type { Envelope } from "@zarkey/protocol";
import type {
  ChannelRow,
  PairingRow,
  RequestRow,
  Store,
} from "../core/types.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS channels (
  c TEXT PRIMARY KEY,
  hello TEXT NOT NULL,
  phone TEXT,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pairings (
  rid TEXT PRIMARY KEY,
  push_token TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  created INTEGER NOT NULL,
  last_used INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (
  q TEXT PRIMARY KEY,
  rid TEXT NOT NULL,
  env TEXT NOT NULL,
  answer TEXT,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS requests_rid ON requests (rid);
CREATE TABLE IF NOT EXISTS seen (
  q TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS hits (
  rid TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hits_rid_at ON hits (rid, at);
`;

type Row = Record<string, string | number | null>;

function envelope(text: unknown): Envelope {
  return JSON.parse(String(text)) as Envelope;
}

/** Store backed by one SQLite file. All statements are synchronous, so each method is atomic. */
export class SqliteStore implements Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec(SCHEMA);
    this.migrate();
  }

  /** Adds columns that older databases lack; safe to run on every start. */
  private migrate(): void {
    const columns = this.db.prepare("PRAGMA table_info(pairings)").all() as {
      name: string;
    }[];
    if (!columns.some((column) => column.name === "self_present")) {
      this.db.exec(
        "ALTER TABLE pairings ADD COLUMN self_present INTEGER NOT NULL DEFAULT 0",
      );
    }
    if (!columns.some((column) => column.name === "expires_at")) {
      this.db.exec("ALTER TABLE pairings ADD COLUMN expires_at INTEGER");
    }
    if (!columns.some((column) => column.name === "phone_token_hash")) {
      this.db.exec("ALTER TABLE pairings ADD COLUMN phone_token_hash TEXT");
    }
    const requestColumns = this.db
      .prepare("PRAGMA table_info(requests)")
      .all() as { name: string }[];
    if (!requestColumns.some((column) => column.name === "done_sent")) {
      this.db.exec(
        "ALTER TABLE requests ADD COLUMN done_sent INTEGER NOT NULL DEFAULT 0",
      );
    }
  }

  close(): void {
    this.db.close();
  }

  async createChannel(row: ChannelRow, now: number): Promise<boolean> {
    this.db
      .prepare("DELETE FROM channels WHERE c = ? AND expires_at <= ?")
      .run(row.c, now);
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO channels (c, hello, phone, expires_at) VALUES (?, ?, NULL, ?)",
      )
      .run(row.c, JSON.stringify(row.hello), row.expiresAt);
    return result.changes === 1;
  }

  async getChannel(c: string): Promise<ChannelRow | null> {
    const r = this.db.prepare("SELECT * FROM channels WHERE c = ?").get(c) as
      | Row
      | undefined;
    if (!r) {
      return null;
    }
    return {
      c: String(r.c),
      hello: envelope(r.hello),
      phone: r.phone ? envelope(r.phone) : null,
      expiresAt: Number(r.expires_at),
    };
  }

  async setChannelPhone(c: string, env: Envelope): Promise<"ok" | "exists"> {
    const result = this.db
      .prepare("UPDATE channels SET phone = ? WHERE c = ? AND phone IS NULL")
      .run(JSON.stringify(env), c);
    return result.changes === 1 ? "ok" : "exists";
  }

  async deleteChannel(c: string): Promise<void> {
    this.db.prepare("DELETE FROM channels WHERE c = ?").run(c);
  }

  async insertPairing(row: PairingRow): Promise<boolean> {
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO pairings (rid, push_token, token_hash, created, last_used, self_present, expires_at, phone_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        row.rid,
        row.pushToken,
        row.tokenHash,
        row.created,
        row.lastUsed,
        row.selfPresent ? 1 : 0,
        row.expiresAt,
        row.phoneTokenHash,
      );
    return result.changes === 1;
  }

  async getPairing(rid: string): Promise<PairingRow | null> {
    const r = this.db
      .prepare("SELECT * FROM pairings WHERE rid = ?")
      .get(rid) as Row | undefined;
    if (!r) {
      return null;
    }
    return {
      rid: String(r.rid),
      pushToken: String(r.push_token),
      tokenHash: String(r.token_hash),
      created: Number(r.created),
      lastUsed: Number(r.last_used),
      selfPresent: Number(r.self_present) === 1,
      expiresAt: r.expires_at === null ? null : Number(r.expires_at),
      phoneTokenHash:
        r.phone_token_hash === null ? null : String(r.phone_token_hash),
    };
  }

  async updatePushToken(
    rid: string,
    pushToken: string,
    selfPresent?: boolean,
  ): Promise<void> {
    if (selfPresent === undefined) {
      this.db
        .prepare("UPDATE pairings SET push_token = ? WHERE rid = ?")
        .run(pushToken, rid);
      return;
    }
    this.db
      .prepare(
        "UPDATE pairings SET push_token = ?, self_present = ? WHERE rid = ?",
      )
      .run(pushToken, selfPresent ? 1 : 0, rid);
  }

  async touchPairing(rid: string, now: number): Promise<void> {
    this.db
      .prepare("UPDATE pairings SET last_used = ? WHERE rid = ?")
      .run(now, rid);
  }

  async deletePairing(rid: string): Promise<void> {
    this.deletePairingRows(rid);
  }

  async setPairingExpiry(rid: string, expiresAt: number | null): Promise<void> {
    this.db
      .prepare("UPDATE pairings SET expires_at = ? WHERE rid = ?")
      .run(expiresAt, rid);
  }

  private deletePairingRows(rid: string): void {
    this.db.prepare("DELETE FROM requests WHERE rid = ?").run(rid);
    this.db.prepare("DELETE FROM hits WHERE rid = ?").run(rid);
    this.db.prepare("DELETE FROM pairings WHERE rid = ?").run(rid);
  }

  async markSeen(q: string, expiresAt: number, now: number): Promise<boolean> {
    this.db
      .prepare("DELETE FROM seen WHERE q = ? AND expires_at <= ?")
      .run(q, now);
    const result = this.db
      .prepare("INSERT OR IGNORE INTO seen (q, expires_at) VALUES (?, ?)")
      .run(q, expiresAt);
    return result.changes === 1;
  }

  async isSeen(q: string, now: number): Promise<boolean> {
    const r = this.db
      .prepare("SELECT 1 AS x FROM seen WHERE q = ? AND expires_at > ?")
      .get(q, now);
    return r !== undefined;
  }

  async takeHit(
    rid: string,
    now: number,
    windowMs: number,
    limit: number,
  ): Promise<boolean> {
    this.db
      .prepare("DELETE FROM hits WHERE rid = ? AND at <= ?")
      .run(rid, now - windowMs);
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM hits WHERE rid = ?")
      .get(rid) as Row;
    if (Number(r.n) >= limit) {
      return false;
    }
    this.db.prepare("INSERT INTO hits (rid, at) VALUES (?, ?)").run(rid, now);
    return true;
  }

  async putRequest(row: RequestRow): Promise<void> {
    this.db
      .prepare(
        "INSERT OR REPLACE INTO requests (q, rid, env, answer, expires_at) VALUES (?, ?, ?, NULL, ?)",
      )
      .run(row.q, row.rid, JSON.stringify(row.env), row.expiresAt);
  }

  async getRequest(q: string): Promise<RequestRow | null> {
    const r = this.db.prepare("SELECT * FROM requests WHERE q = ?").get(q) as
      | Row
      | undefined;
    if (!r) {
      return null;
    }
    return {
      q: String(r.q),
      rid: String(r.rid),
      env: envelope(r.env),
      answer: r.answer ? envelope(r.answer) : null,
      expiresAt: Number(r.expires_at),
    };
  }

  async setAnswer(
    q: string,
    env: Envelope,
    expiresAt: number,
  ): Promise<"ok" | "exists" | "missing"> {
    const result = this.db
      .prepare(
        "UPDATE requests SET answer = ?, expires_at = ? WHERE q = ? AND answer IS NULL",
      )
      .run(JSON.stringify(env), expiresAt, q);
    if (result.changes === 1) {
      return "ok";
    }
    const exists = this.db
      .prepare("SELECT 1 AS x FROM requests WHERE q = ?")
      .get(q);
    return exists ? "exists" : "missing";
  }

  async deleteRequest(q: string): Promise<void> {
    this.db.prepare("DELETE FROM requests WHERE q = ?").run(q);
  }

  async claimDone(q: string): Promise<string | null> {
    const r = this.db
      .prepare("SELECT rid FROM requests WHERE q = ? AND done_sent = 0")
      .get(q) as Row | undefined;
    if (!r) {
      return null;
    }
    const result = this.db
      .prepare(
        "UPDATE requests SET done_sent = 1 WHERE q = ? AND done_sent = 0",
      )
      .run(q);
    return result.changes === 1 ? String(r.rid) : null;
  }

  async claimExpiredDone(now: number): Promise<{ q: string; rid: string }[]> {
    const rows = this.db
      .prepare(
        "SELECT q, rid FROM requests WHERE done_sent = 0 AND answer IS NULL AND expires_at <= ?",
      )
      .all(now) as Row[];
    this.db
      .prepare(
        "UPDATE requests SET done_sent = 1 WHERE done_sent = 0 AND answer IS NULL AND expires_at <= ?",
      )
      .run(now);
    return rows.map((r) => ({ q: String(r.q), rid: String(r.rid) }));
  }

  async sweep(now: number): Promise<void> {
    const ended = this.db
      .prepare(
        "SELECT rid FROM pairings WHERE expires_at IS NOT NULL AND expires_at <= ?",
      )
      .all(now) as Row[];
    for (const r of ended) {
      this.deletePairingRows(String(r.rid));
    }
    this.db.prepare("DELETE FROM channels WHERE expires_at <= ?").run(now);
    this.db.prepare("DELETE FROM requests WHERE expires_at <= ?").run(now);
    this.db.prepare("DELETE FROM seen WHERE expires_at <= ?").run(now);
    this.db.prepare("DELETE FROM hits WHERE at <= ?").run(now - 60 * 60_000);
  }
}
