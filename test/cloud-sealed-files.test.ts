// 22 Dec 2026: a company's files encrypted at rest under its own key (cloud/src/sealedFiles.ts). The refusals first:
//   - another company's file, one moved to another key, one changed by a byte, cut short, or with its key missing, wrong
//     or tampered with does not open: nothing of it is returned, and the company gets a security event;
//   - a plain file where only an encrypted one may stand is refused (no downgrade), in three ways: the file's own row, the
//     company's mark, and the Worker setting outside the database;
//   - a file stored before is read as it is and encrypted by the daily job, never overwritten before its encrypted copy was
//     read back, also when the job dies at any step;
//   - without the sealing key nothing is stored in production, nor for a company that already has encrypted files;
//   - the purge leaves nothing that opens, even where a copy of the objects survives.
// Then: both rotations and a company's own KMS key only wrap the files' keys again, and the SHA-256 a file is stored,
// found and proven by is that of its plain bytes. Made-up keys and data, no network.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqlBlobs } from "../cloud/src/blobsSql.js";
import { sweepCloudBlobs } from "../cloud/src/blobSweep.js";
import { toB64u } from "../cloud/src/crypto.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { sqliteSql } from "../cloud/src/node.js";
import { FieldKeyMissing, resealAll, useFieldKey } from "../cloud/src/sealedFields.js";
import { asSealedFiles, fileKeyAad, FileDowngrade, FileUnopenable, isSealedFile, sealedFiles, SEGMENT, shredFileKeys, wrapFileKey, type SealedFiles, type SealedFilesOptions } from "../cloud/src/sealedFiles.js";
import { r2Blobs, type Blobs, type R2Like, type Sql } from "../cloud/src/store.js";
import { rotateTenantDek } from "../cloud/src/tenantDek.js";
import { fieldKeyring } from "../cloud/src/sealedFields.js";
import { useTenantKeys } from "../cloud/src/tenantKeys.js";
import { memBlobs } from "./support/memBlobs.js";

const KEY_A = Buffer.alloc(32, 21).toString("base64");
const KEY_B = Buffer.alloc(32, 22).toString("base64");
const A = "t_northwind01", B = "t_southwind01";
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const bytes = (s: string) => new TextEncoder().encode(s);
const INVOICE = bytes("%PDF-1.7 Bergtex Textil GmbH, invoice BTX-2026-21, EUR 1,850.00");

let sql: Sql & { close(): void }, m: ReturnType<typeof memBlobs>, files: SealedFiles, now: Date;
const open = (o: SealedFilesOptions = {}) => sealedFiles(m.store, sql, { now: () => now, ...o });
beforeEach(async () => {
  useFieldKey(KEY_A);
  sql = sqliteSql(":memory:");
  await sql.exec(SCHEMA);
  useTenantKeys(sql);
  for (const [i, t] of [A, B].entries()) await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', '2026-12-01')", [t, `company-${i}`, `Company ${i}`]);
  now = new Date("2026-12-22T09:00:00Z");
  m = memBlobs();
  files = open();
});
afterEach(() => { useFieldKey(undefined); useTenantKeys(null); sql.close(); });

const doc = (t: string, b: Uint8Array) => `t/${t}/docs/${sha(b)}`;
const events = (t: string) => sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? ORDER BY kind", [t]);
const rows = (t: string) => sql.all<{ blob_key: string; fid: string; wrapped: string; live: number }>("SELECT blob_key, fid, wrapped, live FROM sealed_files WHERE tenant_id = ?", [t]);
/** What a company looked like before this: plain files, no row of any. */
const before = (t: string, contents: string[]) => contents.map((c) => { const k = doc(t, bytes(c)); m.kept.set(k, bytes(c)); return k; });
const refused = async (key: string, kind = "sealed.unopenable", store: Blobs = files, how: typeof FileUnopenable | typeof FileDowngrade = FileUnopenable) => {
  await expect(store.get(key)).rejects.toBeInstanceOf(how);
  expect((await events(key.split("/")[1]!)).map((e) => e.kind)).toContain(kind);
};

describe("a file is stored encrypted, and opens only as itself", () => {
  it("nothing of its bytes is in the store; it opens to the same bytes, whose SHA-256 is as before", async () => {
    const key = doc(A, INVOICE);
    await files.put(key, INVOICE, { kind: "document" });
    const stored = m.kept.get(key)!;
    expect(isSealedFile(stored)).toBe(true);
    expect(Buffer.from(stored).includes("Bergtex")).toBe(false);
    const got = (await files.get(key))!;
    expect(got).toEqual(INVOICE);
    expect(`t/${A}/docs/${sha(got)}`).toBe(key);
    const [row] = await rows(A);
    expect(row!.wrapped).toMatch(/^v4\./);
    expect(row!.live).toBe(1);
    expect(await sql.first("SELECT purpose FROM tenant_deks WHERE tenant_id = ?", [A])).toEqual({ purpose: "documents" });
    expect(await events(A)).toEqual([]);
  });

  it("an empty file, one of exactly a segment, one byte more, and one of several", async () => {
    for (const n of [0, 1, SEGMENT - 1, SEGMENT, SEGMENT + 1, 3 * SEGMENT + 77]) {
      const b = new Uint8Array(n).map((_, i) => (i * 31) & 255);
      await files.put(doc(A, b), b);
      expect(sha((await files.get(doc(A, b)))!)).toBe(sha(b));
    }
  });

  it("the same file stored twice has other bytes each time: a fresh key and nonce per object", async () => {
    const key = `t/${A}/vault/Company/index.json`;
    await files.put(key, INVOICE);
    const first = m.kept.get(key)!;
    await files.put(key, INVOICE);
    expect(sha(m.kept.get(key)!)).not.toBe(sha(first));
    expect(await files.get(key)).toEqual(INVOICE);
  });

  it("another company's file does not open, copied with or without its row", async () => {
    const key = doc(A, INVOICE), theirs = doc(B, INVOICE);
    await files.put(key, INVOICE);
    await files.put(doc(B, bytes("their own")), bytes("their own"));
    m.kept.set(theirs, m.kept.get(key)!);
    await refused(theirs);
    await sql.run("INSERT INTO sealed_files SELECT ?, ?, fid, wrapped, bytes, 1, sealed_at FROM sealed_files WHERE tenant_id = ?", [B, theirs, A]);
    await refused(theirs);
    // Nor with company A's data key's row copied as well: the wrapping names company A.
    await sql.run("INSERT INTO tenant_deks SELECT ?, id, purpose, version + 1, wrapped, kek_id, 'retired', created_at, retired_at, lost_at FROM tenant_deks WHERE tenant_id = ?", [B, A]);
    await refused(theirs);
    expect(await events(A)).toEqual([]);
  });

  it("nor where someone who holds a company's data key wraps the file's own key for it: the bytes name their company and place", async () => {
    const key = doc(A, INVOICE);
    const seen: string[] = [];
    // The file's key as this process handles it, taken from the wrapping step of a store of its own.
    await files.put(key, INVOICE);
    const { unwrapFileKey } = await import("../cloud/src/sealedFiles.js");
    const [r] = await rows(A);
    seen.push(await unwrapFileKey(sql, A, r!.wrapped, fileKeyAad(A, key, r!.fid)));
    for (const [t, at] of [[B, doc(B, INVOICE)], [A, `t/${A}/vault/x.pdf`]] as const) {
      m.kept.set(at, m.kept.get(key)!);
      await sql.run("INSERT INTO sealed_files VALUES (?, ?, ?, ?, 1, 1, '2026-12-22')", [t, at, r!.fid, await wrapFileKey(sql, t, seen[0]!, fileKeyAad(t, at, r!.fid))]);
      await refused(at);
    }
  });

  it("moved to another key of the same company, or swapped with another of its files, it does not open", async () => {
    const one = doc(A, INVOICE), two = doc(A, bytes("another invoice"));
    await files.put(one, INVOICE);
    await files.put(two, bytes("another invoice"));
    const [x, y] = [m.kept.get(one)!, m.kept.get(two)!];
    m.kept.set(one, y); m.kept.set(two, x);
    await refused(one);
    await refused(two);
  });

  it("one changed byte, anywhere in it, and it does not open", async () => {
    const big = new Uint8Array(SEGMENT + 500).fill(7);
    const key = doc(A, big);
    await files.put(key, big);
    const good = m.kept.get(key)!;
    // The file's id, the length, the nonce, the first segment, its tag, the last byte.
    for (const at of [18, 35, 40, 60, 48 + SEGMENT + 3, good.length - 1]) {
      const bad = good.slice();
      bad[at]! ^= 1;
      m.kept.set(key, bad);
      await expect(files.get(key), `byte ${at}`).rejects.toBeInstanceOf(FileUnopenable);
    }
    m.kept.set(key, good);
    expect(sha((await files.get(key))!)).toBe(sha(big));
  });

  it("cut short at a segment's end, or with its segments in another order, it does not open", async () => {
    const big = new Uint8Array(3 * SEGMENT).map((_, i) => i >> 20);
    const key = doc(A, big);
    await files.put(key, big);
    const good = m.kept.get(key)!, seg = SEGMENT + 16;
    m.kept.set(key, good.slice(0, 48 + 2 * seg));
    await refused(key);
    const swapped = good.slice();
    swapped.set(good.subarray(48 + seg, 48 + 2 * seg), 48);
    swapped.set(good.subarray(48, 48 + seg), 48 + seg);
    m.kept.set(key, swapped);
    await refused(key);
  });

  it("with its key's row gone, its key changed, the data key gone, or the sealing key wrong or missing, it does not open", async () => {
    const key = doc(A, INVOICE);
    await files.put(key, INVOICE);
    const [r] = await rows(A);
    // Only the sealing key away: the file is whole, and that is what is told, not that it is damaged.
    useFieldKey(KEY_B);
    await refused(key, "sealed.key_missing");
    useFieldKey(null);
    await refused(key, "sealed.key_missing");
    expect((await events(A)).map((e) => e.kind)).toEqual(["sealed.key_missing"]);
    useFieldKey(KEY_A);
    expect(await files.get(key)).toEqual(INVOICE);
    await sql.run("UPDATE sealed_files SET wrapped = ?", [`${r!.wrapped.slice(0, -2)}${r!.wrapped.endsWith("AA") ? "BB" : "AA"}`]);
    await refused(key);
    await sql.run("UPDATE sealed_files SET wrapped = ?", [r!.wrapped]);
    await sql.run("UPDATE tenant_deks SET wrapped = replace(wrapped, 'w1.', 'w9.')");
    await refused(key);
    await sql.run("UPDATE tenant_deks SET wrapped = replace(wrapped, 'w9.', 'w1.')");
    await sql.run("DELETE FROM tenant_deks");
    await refused(key);
    await sql.run("DELETE FROM sealed_files");
    await refused(key);
  });

  it("the security event says which document and never its name or bytes; one a day for each", async () => {
    const key = doc(A, INVOICE);
    await files.put(key, INVOICE);
    await sql.run("DELETE FROM sealed_files");
    await refused(key);
    await refused(key);
    const all = await events(A);
    expect(all).toHaveLength(1);
    expect(JSON.parse(all[0]!.detail_json)).toMatchObject({ table: "files", column: "docs", row: sha(INVOICE), what: expect.stringContaining("no new payment is made from it") });
    expect(all[0]!.detail_json).not.toContain("paid on");
  });

  it("a key that is no well-formed company's place is refused; the store's own objects pass as they are", async () => {
    await expect(files.put("t/acme/docs/x", INVOICE)).rejects.toThrow("not a company's place");
    await files.put("health/ping", bytes("ok"));
    expect(m.kept.get("health/ping")).toEqual(bytes("ok"));
    expect(await files.get("health/ping")).toEqual(bytes("ok"));
  });

  it("the store that does it is made in one place: no other file of the Worker opens R2 or D1 as a document store", () => {
    const uses: string[] = [];
    for (const f of readdirSync("cloud/src", { recursive: true, encoding: "utf8" }).filter((n) => n.endsWith(".ts"))) {
      const name = f.replaceAll("\\", "/");
      if (/\b(?:sqlBlobs|r2Blobs)\(/.test(readFileSync(`cloud/src/${name}`, "utf8").replace(/^export function .*$/gm, ""))) uses.push(name);
    }
    expect(uses).toEqual(["sealedFiles.ts"]);
    expect(asSealedFiles(files)).toBe(files);
    expect(asSealedFiles(m.store)).toBeNull();
    expect(sealedFiles(files, sql)).toBe(files);
  });
});

/** The daily job on two days with nothing plain to find: every company is refused a plain file from then on. */
async function marked() { await files.seal(); now = new Date(now.getTime() + 86_400_000); await files.seal(); }

describe("no downgrade: a plain file never takes an encrypted one's place unnoticed", () => {
  it("a company marked by the daily job is refused every plain one", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    await marked();
    m.kept.set(doc(A, INVOICE), INVOICE);
    await refused(doc(A, INVOICE), "sealed.downgrade_refused", files, FileDowngrade);
    const other = doc(A, bytes("planted"));
    m.kept.set(other, bytes("planted"));
    await refused(other, "sealed.downgrade_refused", files, FileDowngrade);
    // The daily job does not make it one of the company's either.
    expect(await files.seal()).toMatchObject({ sealed: 0, unopenable: 1 });
    expect(m.kept.get(other)).toEqual(bytes("planted"));
  });

  it("while older files are still plain, a file that was encrypted is refused plain; the older ones are read", async () => {
    const [old] = before(A, ["an older invoice"]);
    await files.put(doc(A, INVOICE), INVOICE);
    expect(new TextDecoder().decode((await files.get(old!))!)).toBe("an older invoice");
    m.kept.set(doc(A, INVOICE), INVOICE);
    await refused(doc(A, INVOICE), "sealed.downgrade_refused", files, FileDowngrade);
  });

  it("only the daily job makes that mark, on the second day it finds nothing plain: an old Worker still running during a deploy loses nothing", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    const refusedFrom = async () => (await sql.first<{ at: string | null }>("SELECT plain_refused_at AS at FROM file_seal_state WHERE tenant_id = ?", [A]))?.at ?? null;
    expect(await refusedFrom()).toBeNull();
    // The old Worker stores a file as it always did, before and after a run of the job.
    const [first] = before(A, ["stored by the old Worker"]);
    expect(await files.get(first!)).toEqual(bytes("stored by the old Worker"));
    expect(await files.seal()).toMatchObject({ sealed: 1, marked: 0 });
    const [second] = before(A, ["and another"]);
    expect(await files.get(second!)).toEqual(bytes("and another"));
    now = new Date(now.getTime() + 60_000);
    expect(await files.seal()).toMatchObject({ sealed: 1, marked: 0 });
    // Run again within the day, nothing plain: still not marked. A day later: marked.
    now = new Date(now.getTime() + 60_000);
    expect(await files.seal()).toMatchObject({ sealed: 0, marked: 0 });
    expect(await refusedFrom()).toBeNull();
    now = new Date(now.getTime() + 86_400_000);
    expect(await files.seal()).toMatchObject({ sealed: 0, marked: 1 });
    expect(await refusedFrom()).toBe(now.toISOString());
  });

  it("a plain file whose bytes are not those its name says is not returned", async () => {
    const [old] = before(A, ["an older invoice"]);
    m.kept.set(old!, bytes("another account"));
    await refused(old!);
  });

  it("with PURSER_PLAIN_FILES_REFUSED no plain file is read, whatever the database says", async () => {
    const [old] = before(A, ["an older invoice"]);
    const anchored = open({ plainRefused: true });
    await refused(old!, "sealed.downgrade_refused", sealedFiles({ ...m.store }, sql, { now: () => now, plainRefused: true }), FileDowngrade);
    expect(await anchored.seal()).toMatchObject({ sealed: 0, unopenable: 1 });
  });
});

describe("without the sealing key", () => {
  it("production stores nothing and names the secret; reading what is plain still works", async () => {
    const [old] = before(A, ["an older invoice"]);
    const prod = open({ production: true });
    useFieldKey(null);
    await expect(prod.put(doc(A, INVOICE), INVOICE)).rejects.toThrow(/OAUTH_TOKEN_KEY.*nothing was stored/);
    await expect(prod.put(doc(A, INVOICE), INVOICE)).rejects.toBeInstanceOf(FieldKeyMissing);
    useFieldKey("not a key");
    await expect(prod.put(doc(A, INVOICE), INVOICE)).rejects.toBeInstanceOf(FieldKeyMissing);
    expect([...m.kept.keys()]).toEqual([old]);
    expect(await prod.get(old!)).toEqual(bytes("an older invoice"));
  });

  it("the public demo stores as before; a company that ever had an encrypted file gets no plain one there either", async () => {
    useFieldKey(null);
    await files.put(doc(A, INVOICE), INVOICE);
    expect(m.kept.get(doc(A, INVOICE))).toEqual(INVOICE);
    expect(await files.get(doc(A, INVOICE))).toEqual(INVOICE);
    useFieldKey(KEY_A);
    await files.put(doc(B, INVOICE), INVOICE);
    useFieldKey(null);
    await expect(files.put(doc(B, bytes("next")), bytes("next"))).rejects.toBeInstanceOf(FieldKeyMissing);
    // And the daily job, with no key, changes nothing; the one plain file is counted, the encrypted one is not.
    expect(await files.seal()).toMatchObject({ sealed: 0, plain_left: 1 });
  });
});

describe("files stored before: read as they are, encrypted by the daily job in small batches", () => {
  it("takes a batch a day, says how many are left, and then refuses plain ones", async () => {
    const old = before(A, ["one", "two", "three", "four", "five"]);
    expect(await files.seal({ files: 2 })).toMatchObject({ sealed: 2, plain_left: 3, marked: 0 });
    for (const k of old) expect(sha((await files.get(k))!)).toBe(k.split("/")[3]);
    now = new Date(now.getTime() + 86_400_000);
    expect(await files.seal({ files: 2 })).toMatchObject({ sealed: 2, plain_left: 1, marked: 0 });
    now = new Date(now.getTime() + 86_400_000);
    expect(await files.seal({ files: 2 })).toMatchObject({ sealed: 1, plain_left: 0, marked: 0 });
    for (const k of old) { expect(isSealedFile(m.kept.get(k)!)).toBe(true); expect(sha((await files.get(k))!)).toBe(k.split("/")[3]); }
    expect([...m.kept.keys()].sort()).toEqual([...old].sort());
    now = new Date(now.getTime() + 86_400_000);
    expect(await files.seal()).toMatchObject({ sealed: 0, plain_left: 0, marked: 1 });
    expect(await events(A)).toEqual([]);
    m.kept.set(old[0]!, bytes("one"));
    await refused(old[0]!, "sealed.downgrade_refused", files, FileDowngrade);
  });

  it("keeps the batch within its bytes, and takes at least one file", async () => {
    before(A, ["x".repeat(5000), "y".repeat(5000), "z".repeat(5000)]);
    expect(await files.seal({ bytes: 6000 })).toMatchObject({ sealed: 2, plain_left: 1 });
    expect(await files.seal({ bytes: 1 })).toMatchObject({ sealed: 1, plain_left: 0 });
  });

  it("the plain file is touched only after its encrypted copy was read back; a copy that reads back wrong leaves it as it was", async () => {
    const [old] = before(A, ["an older invoice"]);
    const order: string[] = [];
    const lossy: Blobs = { ...m.store, put: async (k, b) => { order.push(`put ${k.includes("/resealing/") ? "copy" : "file"}`); const x = b.slice(); if (k.includes("/resealing/")) x[60]! ^= 1; await m.store.put(k, x); }, get: async (k) => { order.push(`get ${k.includes("/resealing/") ? "copy" : "file"}`); return m.store.get(k); } };
    const bad = sealedFiles(lossy, sql, { now: () => now });
    await bad.seal();
    expect(m.kept.get(old!)).toEqual(bytes("an older invoice"));
    expect(order.indexOf("put file")).toBe(-1);
    // The next run, on a store that works, finishes it.
    expect(await files.seal()).toMatchObject({ sealed: 1, plain_left: 0 });
    expect(await files.get(old!)).toEqual(bytes("an older invoice"));
  });

  it("dies at every step of a run in turn: the file always reads, and the next run finishes", async () => {
    for (let n = 0; n < 3; n++) {
      m.kept.clear();
      await shredFileKeys(sql, A);
      const [old] = before(A, [`invoice ${n}`]);
      m.dieIn(n);
      await files.seal();
      expect(sha((await files.get(old!))!), `after dying at step ${n}`).toBe(old!.split("/")[3]);
      expect(await files.seal(), `step ${n}`).toMatchObject({ plain_left: 0, unopenable: 0 });
      expect(isSealedFile(m.kept.get(old!)!)).toBe(true);
      expect([...m.kept.keys()]).toEqual([old]);
      expect(await files.get(old!)).toEqual(bytes(`invoice ${n}`));
    }
    expect(await events(A)).toEqual([]);
  });

  it("dies while the store itself was replacing the file (D1: the old parts gone, the new not yet there): the copy opens, and the next run puts it back", async () => {
    const [old] = before(A, ["an older invoice"]);
    let gone = false;
    const half: Blobs = { ...m.store, swap: async (from, to, was) => { if (!gone) { gone = true; m.kept.delete(to); throw new Error("the Worker died here"); } return m.store.swap!(from, to, was); } };
    const f = sealedFiles(half, sql, { now: () => now });
    await f.seal();
    expect(m.kept.has(old!)).toBe(false);
    expect(await f.get(old!)).toEqual(bytes("an older invoice"));
    expect(await f.seal()).toMatchObject({ sealed: 1, plain_left: 0, unopenable: 0 });
    expect(await f.get(old!)).toEqual(bytes("an older invoice"));
    expect([...m.kept.keys()]).toEqual([old]);
  });

  it("a plain file whose bytes are not those its name says is not made into one that opens: it is reported", async () => {
    const [old] = before(A, ["an older invoice"]);
    m.kept.set(old!, bytes("other bytes"));
    expect(await files.seal()).toMatchObject({ sealed: 0, unopenable: 1, marked: 0 });
    expect(m.kept.get(old!)).toEqual(bytes("other bytes"));
    expect((await events(A)).map((e) => e.kind)).toEqual(["sealed.unopenable"]);
  });

  // The archive's index is written again and again under one name. A write that lands exactly between the job's last look at
  // the plain file and its replacement must win.
  const INDEX = `t/${A}/vault/Company/2026/index.json`;
  for (const [what, size] of [["one part", 20], ["several parts, of the same length", 1_300_000]] as const) {
    it(`in D1, an index of ${what} written exactly between the check and the replacement keeps the newer bytes`, async () => {
      const was = new Uint8Array(size).fill(65), next = new Uint8Array(size).fill(65);
      next[size - 1] = 66;
      await sqlBlobs(sql).put(INDEX, was);
      let armed = false, landed = false;
      const land = async (statements: { sql: string; params?: unknown[] }[]) => {
        if (!armed || landed || !statements.some((x) => /cloud_blob/.test(x.sql) && !/^\s*(?:SELECT|CREATE)/i.test(x.sql) && x.params?.includes(INDEX))) return;
        landed = true;
        await sealedFiles(sqlBlobs(sql), sql, { now: () => now }).put(INDEX, next);
      };
      const racing: Sql = { all: (q, x) => sql.all(q, x), first: (q, x) => sql.first(q, x), exec: (q) => sql.exec(q),
        run: async (q, x) => { await land([{ sql: q, ...(x ? { params: x } : {}) }]); return sql.run(q, x); }, batch: async (st) => { await land(st); return sql.batch(st); } };
      const f = sealedFiles(sqlBlobs(racing), sql, { now: () => now });
      armed = true;
      await f.seal();
      expect(landed).toBe(true);
      const after = sealedFiles(sqlBlobs(sql), sql, { now: () => now });
      expect(sha((await after.get(INDEX))!)).toBe(sha(next));
      expect(await after.seal()).toMatchObject({ plain_left: 0, unopenable: 0 });
      expect(sha((await after.get(INDEX))!)).toBe(sha(next));
      expect((await after.list(`t/${A}/`))).toEqual([INDEX]);
    });
  }

  it("in R2 the same: the replacement asks for the object it read (its etag)", async () => {
    const kept = new Map<string, Uint8Array>();
    let race: (() => Promise<void>) | null = null;
    const bucket: R2Like = {
      put: async (k, b, o) => {
        if (race && k === INDEX) { const go = race; race = null; await go(); }
        const is = kept.get(k);
        if (o?.onlyIf && (!is || sha(is) !== o.onlyIf.etagMatches)) return null;
        kept.set(k, b.slice());
        return {};
      },
      get: async (k) => { const b = kept.get(k); return b ? { etag: sha(b), arrayBuffer: async () => b.slice().buffer } : null; },
      head: async (k) => (kept.has(k) ? {} : null),
      delete: async (k) => { kept.delete(k); },
      list: async ({ prefix }) => ({ objects: [...kept.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    };
    kept.set(INDEX, bytes("{\"files\":1}"));
    const f = sealedFiles(r2Blobs(bucket), sql, { now: () => now });
    race = async () => { await sealedFiles({ ...r2Blobs(bucket) }, sql, { now: () => now }).put(INDEX, bytes("{\"files\":2}")); };
    await f.seal();
    expect(race).toBeNull();
    expect(await f.get(INDEX)).toEqual(bytes("{\"files\":2}"));
    expect(await f.seal()).toMatchObject({ plain_left: 0, unopenable: 0 });
    expect([...kept.keys()]).toEqual([INDEX]);
    // And with nothing in between it is replaced.
    kept.set(INDEX, bytes("{\"files\":3}"));
    await sql.run("DELETE FROM sealed_files");
    expect(await f.seal()).toMatchObject({ sealed: 1 });
    expect(await f.get(INDEX)).toEqual(bytes("{\"files\":3}"));
  });

  it("each company gets its share of the day's batch: one with many older files keeps no other waiting", async () => {
    before(A, Array.from({ length: 40 }, (_, i) => `a ${i}`));
    const theirs = before(B, ["b's only one"]);
    expect(await files.seal({ files: 6 })).toMatchObject({ sealed: 6, plain_left: 35 });
    expect(isSealedFile(m.kept.get(theirs[0]!)!)).toBe(true);
    // More companies than files a day: each has its turn.
    before(B, ["b's second"]);
    for (let day = 0; day < 2; day++) { now = new Date(now.getTime() + 86_400_000); await files.seal({ files: 1 }); }
    expect(await sql.first("SELECT COUNT(*) AS n FROM sealed_files WHERE tenant_id = ?", [B])).toEqual({ n: 2 });
  });

  it("a file that cannot be read now is not a missing one: nothing of it is replaced or deleted, the company's other files go on, and it is not marked", async () => {
    const [a1] = before(A, ["one", "two"]);
    // A run that died after it made the copy.
    const dying = sealedFiles({ ...m.store, swap: async () => { throw new Error("the Worker died here"); } }, sql, { now: () => now });
    await dying.seal({ files: 1 });
    const copies = [...m.kept.keys()].filter((k) => k.includes("/resealing/"));
    expect(copies).toHaveLength(1);
    const at = (await sql.first<{ blob_key: string }>("SELECT blob_key FROM sealed_files WHERE tenant_id = ?", [A]))!.blob_key;
    const away = sealedFiles({ ...m.store, get: async (k) => { if (k === at) throw new Error("storage away"); return m.store.get(k); } }, sql, { now: () => now });
    await expect(away.get(at)).rejects.toThrow("storage away");
    expect(await away.seal()).toMatchObject({ sealed: 1, plain_left: 1, marked: 0 });
    expect(isSealedFile(m.kept.get(at)!)).toBe(false);
    expect([...m.kept.keys()].filter((k) => k.includes("/resealing/"))).toEqual(copies);
    expect(await files.seal()).toMatchObject({ sealed: 1, plain_left: 0 });
    expect(await files.get(a1!)).toEqual(bytes("one"));
    expect(await events(A)).toEqual([]);
  });

  it("two jobs never work on one company at once; a lease a dead one left runs out", async () => {
    before(A, ["one", "two", "three"]);
    const [x, y] = await Promise.all([files.seal(), files.seal()]);
    expect([x.sealed, y.sealed].sort()).toEqual([0, 3]);
    expect(x.busy + y.busy).toBe(1);
    before(A, ["four"]);
    await sql.run("UPDATE file_seal_state SET job_lease = ? WHERE tenant_id = ?", [`${new Date(now.getTime() + 600_000).toISOString()}|left`, A]);
    expect(await files.seal()).toMatchObject({ sealed: 0, busy: 1 });
    now = new Date(now.getTime() + 3_600_000);
    expect(await files.seal()).toMatchObject({ sealed: 1, busy: 0 });
  });

  it("a file deleted while its encrypted copy stood beside it does not come back", async () => {
    const [old] = before(A, ["an older invoice"]);
    await sealedFiles({ ...m.store, swap: async () => { throw new Error("the Worker died here"); } }, sql, { now: () => now }).seal();
    await files.delete(old!);
    expect([...m.kept.keys()]).toEqual([]);
    expect(await files.get(old!)).toBeNull();
    expect(await files.seal()).toMatchObject({ sealed: 0, unopenable: 0 });
  });

  it("a file written again while the job was at it keeps the newer bytes", async () => {
    const index = `t/${A}/vault/Company/2026/index.json`;
    m.kept.set(index, bytes("{\"files\":1}"));
    let n = 0;
    const racing: Blobs = { ...m.store, get: async (k) => { if (k === index && ++n === 2) await files.put(index, bytes("{\"files\":2}")); return m.store.get(k); } };
    await sealedFiles(racing, sql, { now: () => now }).seal();
    expect(await files.get(index)).toEqual(bytes("{\"files\":2}"));
    expect(await files.seal()).toMatchObject({ plain_left: 0, unopenable: 0 });
    expect(await files.get(index)).toEqual(bytes("{\"files\":2}"));
  });

  it("one company whose store fails keeps no other company waiting", async () => {
    const [a] = before(A, ["a's"]), [b] = before(B, ["b's"]);
    const f = sealedFiles({ ...m.store, get: async (k) => { if (k === a) throw new Error("storage away"); return m.store.get(k); } }, sql, { now: () => now });
    expect(await f.seal()).toMatchObject({ sealed: 1 });
    expect(isSealedFile(m.kept.get(b!)!)).toBe(true);
  });
});

describe("rotation wraps the files' keys again and writes no file", () => {
  const all = async () => { const out: Uint8Array[] = []; for (const r of await rows(A)) out.push((await files.get(r.blob_key))!); return out.map(sha).sort(); };
  it("the company's data key", async () => {
    const texts = ["one", "two", "three"];
    for (const t of texts) await files.put(doc(A, bytes(t)), bytes(t));
    const stored = new Map(m.kept);
    const ring = (await fieldKeyring())!;
    const { id } = await rotateTenantDek(sql, ring, A, "documents", now);
    expect(await all()).toEqual(texts.map(sha).sort());
    // The retired data key is not deleted while a file's key is still wrapped under it, however long ago it was retired.
    now = new Date(now.getTime() + 3 * 86_400_000);
    await resealAll(sql, now);
    expect(await sql.all("SELECT state FROM tenant_deks WHERE tenant_id = ?", [A])).toHaveLength(2);
    expect(await files.seal({ rekeys: 2 })).toMatchObject({ rekeyed: 2, rekey_left: 1 });
    expect(await files.seal()).toMatchObject({ rekeyed: 1, rekey_left: 0 });
    for (const r of await rows(A)) expect(r.wrapped.startsWith(`v4.${id}.`)).toBe(true);
    await resealAll(sql, now);
    expect(await sql.all("SELECT id FROM tenant_deks WHERE tenant_id = ?", [A])).toEqual([{ id }]);
    expect(await all()).toEqual(texts.map(sha).sort());
    expect(new Map(m.kept)).toEqual(stored);
  });

  it("this cloud's sealing key (OAUTH_TOKEN_KEY): the files open during it and after the previous one is gone", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    const stored = m.kept.get(doc(A, INVOICE));
    useFieldKey(KEY_B, KEY_A);
    expect(await files.get(doc(A, INVOICE))).toEqual(INVOICE);
    expect(await resealAll(sql, now)).toMatchObject({ rewrapped: 1, left: 0 });
    useFieldKey(KEY_B);
    expect(await files.get(doc(A, INVOICE))).toEqual(INVOICE);
    expect(m.kept.get(doc(A, INVOICE))).toBe(stored);
  });
});

describe("a company that is gone", () => {
  it("its keys go first: a copy of every object, put back afterwards, does not open", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    await files.put(doc(B, INVOICE), INVOICE);
    const copy = new Map(m.kept);
    await shredFileKeys(sql, A);
    for (const t of ["sealed_files", "engine_file_keys", "file_seal_state"]) expect(await sql.all(`SELECT * FROM ${t} WHERE tenant_id = ?`, [A]), t).toEqual([]);
    for (const [k, v] of copy) m.kept.set(k, v);
    await refused(doc(A, INVOICE));
    expect(await files.get(doc(B, INVOICE))).toEqual(INVOICE);
  });

  it("the daily job leaves a purged company's leftovers alone (the sweep reports them)", async () => {
    before(A, ["left behind"]);
    await sql.run("UPDATE tenants SET name = '[purged]' WHERE id = ?", [A]);
    expect(await files.seal()).toMatchObject({ sealed: 0, plain_left: 0 });
  });
});

describe("the stores and the sweep around it", () => {
  it("in D1: the largest accepted file (25 MB of mail) goes in and comes out, and its parts hold only encrypted bytes", async () => {
    const f = sealedFiles(sqlBlobs(sql), sql, { now: () => now });
    const big = new Uint8Array(25 * 1024 * 1024).map((_, i) => (i * 7 + (i >> 11)) & 255);
    const key = `t/${A}/mail/${sha(big)}.eml`;
    await f.put(key, big);
    expect(sha((await f.get(key))!)).toBe(sha(big));
    const first = await sql.first<{ data: string }>("SELECT data FROM cloud_blob_parts WHERE key = ? AND n = 0", [key]);
    expect(isSealedFile(Buffer.from(first!.data, "base64"))).toBe(true);
    await f.delete(key);
    expect(await f.get(key)).toBeNull();
  }, 60_000);

  it("an incomplete object in D1 is refused without its name, which spells a supplier's", async () => {
    const key = `t/${A}/vault/Bergtex Textil GmbH/2026/BTX-2026-21.pdf`;
    const store = sqlBlobs(sql);
    await store.put(key, INVOICE);
    await sql.run("DELETE FROM cloud_blob_parts WHERE key = ?", [key]);
    const said = await store.get(key).then(() => "", (e: Error) => e.message);
    expect(said).toContain("incomplete");
    expect(said).not.toContain("Bergtex");
    expect(said).not.toContain(A);
  });

  it("the sweep for keys and accounts reads the plain bytes, and reports a file that does not open without stopping", async () => {
    const iban = bytes("Rechnung, IBAN NL91ABNA0417164300");
    await files.put(doc(A, iban), iban);
    await files.put(doc(A, INVOICE), INVOICE);
    await sql.run("DELETE FROM sealed_files WHERE blob_key = ?", [doc(A, INVOICE)]);
    const r = await sweepCloudBlobs(sql, files, now);
    expect(r.holding.docs.account).toBe(1);
    expect(r.findings).toEqual([expect.objectContaining({ place: "docs", tenant: A, problems: ["unopenable"] })]);
  });

  it("the file's id, nonce and key are never taken from the file's name or bytes", async () => {
    const k1 = `t/${A}/vault/a.pdf`, k2 = `t/${A}/vault/b.pdf`;
    await files.put(k1, INVOICE);
    await files.put(k2, INVOICE);
    const head = (k: string) => toB64u(m.kept.get(k)!.subarray(16, 48));
    expect(head(k1)).not.toBe(head(k2));
    expect(sha(m.kept.get(k1)!.subarray(48))).not.toBe(sha(m.kept.get(k2)!.subarray(48)));
  });
});
