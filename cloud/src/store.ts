// Purser Cloud's storage, behind two small interfaces: Sql (D1 in the Worker, better-sqlite3 in tests and local runs)
// and Blobs (R2 in the Worker, a directory in tests). Nothing above this file knows which one it talks to.

import { sha256Hex } from "./crypto.js";

export type SqlValue = string | number | null;

export interface Sql {
  all<T = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  first<T = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): Promise<T | null>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  /** Several statements as one transaction: all apply or none. */
  batch(statements: { sql: string; params?: SqlValue[] }[]): Promise<void>;
  /** Runs a schema script (several statements separated by ";"). */
  exec(script: string): Promise<void>;
}

export interface Blobs {
  put(key: string, bytes: Uint8Array, meta?: Record<string, string>): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
  /** Whether bytes are stored under the key (without reading them). */
  has?(key: string): Promise<boolean>;
  /**
   * The object at `from` copied over the one at `to`, only if `to` still holds the bytes with this SHA-256 (null: only if
   * nothing is there), checked and written as one step: false, and nothing changed, where it was written meanwhile.
   * `from` stays. The daily job's replacement of a plain file by its encrypted copy (./sealedFiles.ts).
   */
  swap?(from: string, to: string, was: string | null): Promise<boolean>;
}

// The parts of Cloudflare's D1 and R2 bindings used here, typed locally so the repo needs no Workers type package.
interface D1Stmt { bind(...v: SqlValue[]): D1Stmt; all<T>(): Promise<{ results: T[] }>; first<T>(): Promise<T | null>; run(): Promise<{ meta: { changes: number } }> }
export interface D1Like { prepare(sql: string): D1Stmt; batch(s: D1Stmt[]): Promise<unknown>; exec(sql: string): Promise<unknown> }
export interface R2Like {
  /** With onlyIf, null when the object there is another one: nothing was written. */
  put(key: string, value: Uint8Array, opts?: { customMetadata?: Record<string, string>; onlyIf?: { etagMatches: string } }): Promise<unknown>;
  get(key: string): Promise<{ etag?: string; arrayBuffer(): Promise<ArrayBuffer> } | null>;
  head(key: string): Promise<unknown>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
}

/**
 * One wrapper per D1 binding (speed, 12 Nov). The Worker builds its env on every request; a new wrapper each time made
 * every "once per database per isolate" cache keyed on it (the schema, the metrics, the blobs and counters tables) miss,
 * so each request ran the schema's 40 statements against D1 again, one round trip each: about 1.5 s a request next to the
 * database, and about 6 s from across the ocean.
 */
const wrappers = new WeakMap<D1Like, Sql>();

export function d1Sql(db: D1Like, retry: ReadRetry = {}): Sql {
  const had = wrappers.get(db);
  if (had) return had;
  const made = makeD1Sql(db, retry);
  wrappers.set(db, made);
  return made;
}

/**
 * D1's transient failures (21 Dec 2026: one "D1_ERROR: Network connection lost" in purser-cloud's logs in a day):
 * Cloudflare's own list of errors a query may be retried after. The query may or may not have reached the database.
 */
export const isTransientD1Error = (e: unknown): boolean => /Network connection lost|storage caused object to be reset|reset because its code was updated/i.test(e instanceof Error ? e.message : String(e));
/**
 * A statement that only reads: one plain SELECT. Only these are retried. A write is never retried here, not even one
 * that returns rows (INSERT ... RETURNING through first or all): it may have landed before the connection was lost,
 * and a money row (a payout written SUBMITTING before the bank is called) must be written once or not at all.
 */
export const isReadOnlySelect = (sql: string): boolean => /^\s*SELECT\b/i.test(sql) && !/\b(?:INSERT|UPDATE|DELETE|REPLACE|RETURNING)\b/i.test(sql) && !sql.replace(/;\s*$/, "").includes(";");
/** How a read is retried: once, after a short random wait (jitter); the clock and the dice are injectable for tests. */
export interface ReadRetry { sleep?: (ms: number) => Promise<void>; random?: () => number }
const READ_RETRY_MIN_MS = 25;
const READ_RETRY_SPREAD_MS = 100;

/** One read with at most one retry, only for a plain SELECT and only after a transient D1 error. */
async function readOnce<T>(sql: string, run: () => Promise<T>, o: ReadRetry): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (!isReadOnlySelect(sql) || !isTransientD1Error(e)) throw e;
    await (o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(READ_RETRY_MIN_MS + Math.floor((o.random ?? Math.random)() * READ_RETRY_SPREAD_MS));
    return run();
  }
}

function makeD1Sql(db: D1Like, retry: ReadRetry = {}): Sql {
  const stmt = (sql: string, params: SqlValue[] = []) => db.prepare(sql).bind(...params);
  return {
    all: async <T>(sql: string, params?: SqlValue[]) => readOnce(sql, async () => (await stmt(sql, params).all<T>()).results, retry),
    first: <T>(sql: string, params?: SqlValue[]) => readOnce(sql, () => stmt(sql, params).first<T>(), retry),
    run: async (sql, params) => ({ changes: (await stmt(sql, params).run()).meta.changes }),
    batch: async (s) => { await db.batch(s.map((x) => stmt(x.sql, x.params))); },
    // One round trip, all or nothing: one statement at a time took a cold start 15 seconds (21 Dec 2026).
    exec: async (script) => { const parts = splitScript(script); if (parts.length) await db.batch(parts.map((p) => db.prepare(p))); },
  };
}

export function r2Blobs(bucket: R2Like): Blobs {
  return {
    put: async (key, bytes, meta) => { await bucket.put(key, bytes, meta ? { customMetadata: meta } : undefined); },
    get: async (key) => { const o = await bucket.get(key); return o ? new Uint8Array(await o.arrayBuffer()) : null; },
    delete: (key) => bucket.delete(key),
    has: async (key) => (await bucket.head(key)) !== null,
    // The write asks R2 for the object that was read here (its etag): one written meanwhile stays.
    swap: async (from, to, was) => {
      const there = await bucket.get(to);
      if (!there || was === null) { if (there || was !== null) return false; }
      else if ((await sha256Hex(new Uint8Array(await there.arrayBuffer()))) !== was) return false;
      if (there && !there.etag) throw new Error("the store names no version of its objects, so none is replaced");
      const copy = await bucket.get(from);
      if (!copy) return false;
      return (await bucket.put(to, new Uint8Array(await copy.arrayBuffer()), there ? { onlyIf: { etagMatches: there.etag! } } : undefined)) !== null;
    },
    list: async (prefix) => {
      const out: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
        out.push(...page.objects.map((o) => o.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return out;
    },
  };
}

/** A schema script's statements, comments dropped (D1 runs one statement per prepare). */
export function splitScript(script: string): string[] {
  return script.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").split(";").map((s) => s.trim()).filter(Boolean);
}
