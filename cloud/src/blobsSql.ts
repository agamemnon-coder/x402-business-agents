// The cloud's document store in its own database, for a deployment without R2 (the Worker uses it when the DOCS binding
// is absent: cloud/src/worker.ts, cloud/src/engine/hostWorker.ts). The same Blobs interface as R2 and the test
// directory (./store.ts), so nothing above it knows the difference.
//
// D1 keeps one value up to about 2 MB and Sql binds text, numbers and null, so a document is kept as base64 text in
// parts of BLOB_PART_BYTES (800,000 characters each), and an invoice of 15 MB (15 × 1024 × 1024 bytes) is 27 parts. A document exists when its
// header row exists, and the header is written after its last part: a put that fails half way leaves no document to
// read or list (its stray parts are cleared by the next put or delete of that key). Keys are the cloud's own,
// prefixed t/<tenant>/ as in R2; the tables are made here, on first use, like the cloud's schema (CREATE ... IF NOT EXISTS).
import { secureRandomBytes } from "../../src/crypto/random.js";
import { sha256Hex, toB64u } from "./crypto.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Blobs, Sql } from "./store.js";

/** Raw bytes per part: 600,000 bytes are 800,000 base64 characters, well under D1's limit on one value. */
export const BLOB_PART_BYTES = 600_000;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS cloud_blobs (key TEXT PRIMARY KEY, parts INTEGER NOT NULL, bytes INTEGER NOT NULL, meta TEXT)",
  "CREATE TABLE IF NOT EXISTS cloud_blob_parts (key TEXT NOT NULL, n INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (key, n))",
];

const tables = oncePerDb(SCHEMA);

function toBase64(u: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Parts read at a time: the largest document's base64 text is never all in memory beside its bytes (a Worker has 128 MB). */
const PARTS_PER_READ = 8;

/** The meta column: what the caller gave, and an id of this one write (w), so that a replacement can ask for the object it read (swap). Nothing reads it back. */
const metaOf = (meta?: Record<string, string>) => JSON.stringify({ ...meta, w: toB64u(secureRandomBytes(16)) });

export function sqlBlobs(sql: Sql): Blobs {
  const header = async (key: string) => sql.first<{ parts: number; bytes: number; meta: string | null }>("SELECT parts, bytes, meta FROM cloud_blobs WHERE key = ?", [key]);
  const remove = async (key: string) => {
    await sql.run("DELETE FROM cloud_blobs WHERE key = ?", [key]);
    await sql.run("DELETE FROM cloud_blob_parts WHERE key = ?", [key]);
  };
  const store: Blobs = {
    async put(key, bytes, meta) {
      await tables(sql);
      await remove(key);
      const parts = Math.max(1, Math.ceil(bytes.byteLength / BLOB_PART_BYTES));
      for (let n = 0; n < parts; n++) {
        const piece = bytes.subarray(n * BLOB_PART_BYTES, (n + 1) * BLOB_PART_BYTES);
        await sql.run("INSERT INTO cloud_blob_parts (key, n, data) VALUES (?, ?, ?)", [key, n, toBase64(piece)]);
      }
      await sql.run("INSERT INTO cloud_blobs (key, parts, bytes, meta) VALUES (?, ?, ?, ?)", [key, parts, bytes.byteLength, metaOf(meta)]);
    },
    async get(key) {
      await tables(sql);
      const h = await header(key);
      if (!h) return null;
      // Without the key: an archive's file name spells its supplier's name, and this ends in logs and answers.
      const incomplete = () => new Error("a stored document is incomplete in the database");
      const out = new Uint8Array(h.bytes);
      let at = 0, n = 0;
      for (;;) {
        const rows = await sql.all<{ n: number; data: string }>("SELECT n, data FROM cloud_blob_parts WHERE key = ? AND n >= ? ORDER BY n LIMIT ?", [key, n, PARTS_PER_READ]);
        for (const r of rows) {
          const bin = atob(r.data);
          if (r.n !== n || at + bin.length > h.bytes) throw incomplete();
          for (let i = 0; i < bin.length; i++) out[at + i] = bin.charCodeAt(i);
          at += bin.length;
          n++;
        }
        if (rows.length < PARTS_PER_READ) break;
      }
      if (n !== h.parts || at !== h.bytes) throw incomplete();
      return out;
    },
    async delete(key) {
      await tables(sql);
      await remove(key);
    },
    async has(key) {
      await tables(sql);
      return (await header(key)) !== null;
    },
    async list(prefix) {
      await tables(sql);
      // substr counts characters, as Array.from does; LIKE would read % and _ in a prefix as patterns.
      const rows = await sql.all<{ key: string }>("SELECT key FROM cloud_blobs WHERE substr(key, 1, ?) = ? ORDER BY key", [Array.from(prefix).length, prefix]);
      return rows.map((r) => r.key);
    },
    // One transaction (D1 batch): first the header of `to`, only if it is still the object that was read here; what follows
    // happens only where that took. "Still" is its size, the id of its last write and, for one part (an archive's index,
    // the one name written again and again), its text itself: the last because a Worker from before the ids writes none.
    async swap(from, to, was) {
      await tables(sql);
      const there = await header(to);
      if ((there === null) !== (was === null)) return false;
      let text: string | null = null;
      if (there) {
        const bytes = await store.get(to);
        if (!bytes || (await sha256Hex(bytes)) !== was) return false;
        if (there.parts === 1) text = toBase64(bytes);
      }
      const mark = metaOf(), took = "EXISTS (SELECT 1 FROM cloud_blobs WHERE key = ? AND meta = ?)";
      await sql.batch([
        there
          ? { sql: `UPDATE cloud_blobs SET meta = ?, parts = (SELECT parts FROM cloud_blobs WHERE key = ?), bytes = (SELECT bytes FROM cloud_blobs WHERE key = ?) WHERE key = ? AND parts = ? AND bytes = ? AND meta IS ? AND EXISTS (SELECT 1 FROM cloud_blobs WHERE key = ?)${text === null ? "" : " AND EXISTS (SELECT 1 FROM cloud_blob_parts WHERE key = ? AND n = 0 AND data = ?)"}`,
              params: [mark, from, from, to, there.parts, there.bytes, there.meta, from, ...(text === null ? [] : [to, text])] }
          : { sql: "INSERT INTO cloud_blobs (key, parts, bytes, meta) SELECT ?, parts, bytes, ? FROM cloud_blobs WHERE key = ? AND NOT EXISTS (SELECT 1 FROM cloud_blobs WHERE key = ?)", params: [to, mark, from, to] },
        { sql: `DELETE FROM cloud_blob_parts WHERE key = ? AND ${took}`, params: [to, to, mark] },
        { sql: `INSERT INTO cloud_blob_parts (key, n, data) SELECT ?, n, data FROM cloud_blob_parts WHERE key = ? AND ${took}`, params: [to, from, to, mark] },
      ]);
      return (await header(to))?.meta === mark;
    },
  };
  return store;
}
