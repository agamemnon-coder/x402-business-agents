// 22 Dec 2026 (review of the files' encryption): this cloud's sealing key (OAUTH_TOKEN_KEY) exchanged by mistake and put
// back must lose nothing. While the database names a data key wrapped by a key this cloud does not have, no new data key is
// made and no older plain file is encrypted (cloud/src/tenantDek.ts), in the document store and in a company's engine. The
// two ways out: the missing key set again (as the current or the previous one), or the operator's own declaration that it is
// lost for good (PURSER_SEALING_KEYS_LOST), never by itself. Made-up keys and data, no network.
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { docChunks } from "../cloud/src/engine/docChunks.js";
import { engineFiles } from "../cloud/src/engine/fileKey.js";
import { sqliteSql } from "../cloud/src/node.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { sealKeyring } from "../cloud/src/sealed.js";
import { resealAll, sealField, useFieldKey } from "../cloud/src/sealedFields.js";
import { FileUnopenable, isSealedFile, sealedFiles, type SealedFiles } from "../cloud/src/sealedFiles.js";
import { useSealingKeys } from "../cloud/src/sealingEnv.js";
import type { Sql } from "../cloud/src/store.js";
import { rotateTenantDek, SealingKeyMismatch, useDekPqKey, useLostSealingKeys } from "../cloud/src/tenantDek.js";
import { useTenantKeys } from "../cloud/src/tenantKeys.js";
import { loadXwing } from "../src/crypto/xwingLean.js";
import { cutAad, DocUnopenable } from "../src/db/ledgerSeal.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { memBlobs } from "./support/memBlobs.js";

/** Test values, not secrets. */
const K0 = Buffer.alloc(32, 61).toString("base64"), K1 = Buffer.alloc(32, 62).toString("base64");
const A = "t_northwind01", B = "t_southwind01";
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const bytes = (s: string) => new TextEncoder().encode(s);
const doc = (t: string, b: Uint8Array) => `t/${t}/docs/${sha(b)}`;
const INVOICE = bytes("%PDF-1.7 Bergtex Textil GmbH, invoice BTX-2026-21, EUR 1,850.00"), OLDER = bytes("an older invoice"), NEXT = bytes("the next invoice");

let sql: Sql & { close(): void }, m: ReturnType<typeof memBlobs>, files: SealedFiles, now: Date;
const idOf = async (k: string) => (await sealKeyring(k)).current.id;
const count = async (table: string, t: string) => (await sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`, [t]))!.n;
let errors: string[];
beforeEach(async () => {
  errors = [];
  vi.spyOn(console, "error").mockImplementation((l: string) => { errors.push(String(l)); });
  useFieldKey(K0);
  sql = sqliteSql(":memory:");
  await sql.exec(SCHEMA);
  useTenantKeys(sql);
  for (const [i, t] of [A, B].entries()) await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', '2026-12-01')", [t, `company-${i}`, `Company ${i}`]);
  now = new Date("2026-12-22T09:00:00Z");
  m = memBlobs();
  files = sealedFiles(m.store, sql, { now: () => now });
});
afterEach(() => { vi.restoreAllMocks(); useFieldKey(undefined); useDekPqKey(null, null); useLostSealingKeys(null); useTenantKeys(null); sql.close(); });

/** A company's engine store on an object of its own. */
function engineOf(tenantId: string, object = new Database(":memory:")) {
  const storage = { ...sqliteDoStorage(object), deleteAll: async () => undefined };
  storage.sql.exec("CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
  storage.sql.exec("CREATE TABLE IF NOT EXISTS ap_scan_readings (invoice_id TEXT PRIMARY KEY, doc_sha256 TEXT NOT NULL, boxes_json TEXT NOT NULL DEFAULT '[]', transcription TEXT)");
  const state = { get: (k: string) => (storage.sql.exec("SELECT value FROM do_state WHERE key = ?", k).toArray()[0]?.value as string | undefined) ?? null, set: (k: string, v: string) => { storage.sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", k, v); } };
  const n = (table: string) => (object.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { object, storage, state, n, open: () => engineFiles({ storage: storage as never, sql, tenantId, state }) };
}

describe("another sealing key than the one the database knows", () => {
  it("company A has a data key under K0, B only plain files, K1 is set: storing and the daily job refuse for B, and its plain files are untouched", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    m.kept.set(doc(B, OLDER), OLDER);
    useFieldKey(K1);
    await expect(files.put(doc(B, NEXT), NEXT)).rejects.toBeInstanceOf(SealingKeyMismatch);
    // The same older file sent again must not take the plain one's place either.
    await expect(files.put(doc(B, OLDER), OLDER)).rejects.toBeInstanceOf(SealingKeyMismatch);
    expect(await files.seal()).toMatchObject({ sealed: 0, blocked: 1 });
    expect(m.kept.get(doc(B, OLDER))).toEqual(OLDER);
    expect([...m.kept.keys()].sort()).toEqual([doc(A, INVOICE), doc(B, OLDER)].sort());
    expect([await count("tenant_deks", B), await count("sealed_files", B)]).toEqual([0, 0]);
    expect(await files.get(doc(B, OLDER))).toEqual(OLDER);
    // An error for the operator, with the public ids of the keys and never a key.
    const said = errors.filter((l) => l.includes("sealing_key_mismatch"));
    expect(said.length).toBeGreaterThan(0);
    expect(said[0]).toContain(await idOf(K0));
    for (const l of errors) expect(l.includes(K0) || l.includes(K1)).toBe(false);
    // Put back, everything goes on and opens.
    useFieldKey(K0);
    expect(await files.seal()).toMatchObject({ sealed: 1, blocked: 0 });
    expect(await files.get(doc(B, OLDER))).toEqual(OLDER);
    expect(await files.get(doc(A, INVOICE))).toEqual(INVOICE);
  });

  it("a company that already has a data key under the current secret gets no older file encrypted either", async () => {
    await files.put(doc(B, INVOICE), INVOICE);
    m.kept.set(doc(B, OLDER), OLDER);
    await sql.run("INSERT INTO tenant_deks (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at) VALUES (?, 'aaaaaaaa', 'fields', 1, 'w1.x.y', 'gonegone', 'active', '2026-12-01')", [A]);
    expect(await files.seal()).toMatchObject({ sealed: 0, blocked: 1 });
    expect(m.kept.get(doc(B, OLDER))).toEqual(OLDER);
  });

  it("nor is any other secret of B's sealed under a new data key, nor a data key rotated", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    await files.put(doc(B, INVOICE), INVOICE);
    useFieldKey(K1);
    await expect(sealField("webhooks", B, "w1", "whsec-made-up")).rejects.toBeInstanceOf(SealingKeyMismatch);
    await expect(rotateTenantDek(sql, await sealKeyring(K1), B, "documents", now)).rejects.toBeInstanceOf(SealingKeyMismatch);
  });

  it("B's engine: nothing is filed, its plain documents are read and stay, no key is made; with K0 back it encrypts them", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    const e = engineOf(B);
    docChunks(e.storage as never).put(sha(OLDER), Buffer.from(OLDER));
    useFieldKey(K1);
    const wrong = e.open();
    await wrong.enter();
    expect(() => wrong.docs.put(sha(NEXT), Buffer.from(NEXT))).toThrow(DocUnopenable);
    expect(Buffer.from(wrong.docs.get(`do:${sha(OLDER)}`))).toEqual(Buffer.from(OLDER));
    await wrong.leave();
    expect([e.n("do_doc_chunks"), e.n("do_sealed_docs"), await count("engine_file_keys", B), await count("tenant_deks", B)]).toEqual([1, 0, 0, 0]);
    useFieldKey(K0);
    const right = e.open();
    await right.enter();
    expect([e.n("do_doc_chunks"), e.n("do_sealed_docs")]).toEqual([0, 1]);
    expect(Buffer.from(right.docs.get(`do:${sha(OLDER)}`))).toEqual(Buffer.from(OLDER));
  });

  it("an engine with a key of its own under the current secret encrypts no older document meanwhile", async () => {
    const e = engineOf(B);
    const first = e.open();
    await first.enter();
    await first.leave();
    e.object.prepare("DELETE FROM do_state WHERE key IN ('docs_plain_refused_at')").run();
    docChunks(e.storage as never).put(sha(OLDER), Buffer.from(OLDER));
    await sql.run("INSERT INTO tenant_deks (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at) VALUES (?, 'aaaaaaaa', 'fields', 1, 'w1.x.y', 'gonegone', 'active', '2026-12-01')", [A]);
    const again = e.open();
    await again.enter();
    expect([e.n("do_doc_chunks"), e.n("do_sealed_docs")]).toEqual([1, 0]);
    again.docs.put(sha(NEXT), Buffer.from(NEXT)); // its own key is under the current secret: new ones are filed
    expect(e.n("do_sealed_docs")).toBe(1);
  });

  it("the post-quantum key exchanged: the same refusal", async () => {
    await loadXwing();
    useDekPqKey(K0);
    await files.put(doc(A, INVOICE), INVOICE);
    m.kept.set(doc(B, OLDER), OLDER);
    useDekPqKey(K1);
    await expect(files.put(doc(B, NEXT), NEXT)).rejects.toBeInstanceOf(SealingKeyMismatch);
    expect(await files.seal()).toMatchObject({ sealed: 0, blocked: 1 });
    useDekPqKey(K1, K0);
    await files.put(doc(B, NEXT), NEXT);
    expect(await files.get(doc(B, NEXT))).toEqual(NEXT);
  });
});

describe("the ways out", () => {
  it("a rotation: the old secret as the previous one refuses nothing; taken away before the daily job wrapped every key again it refuses, set again it goes on", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    useFieldKey(K1, K0);
    await files.put(doc(B, NEXT), NEXT);
    useFieldKey(K1);
    m.kept.set(doc(B, OLDER), OLDER);
    expect(await files.seal()).toMatchObject({ sealed: 0, blocked: 1 });
    useFieldKey(K1, K0);
    expect(await resealAll(sql, now)).toMatchObject({ rewrapped: 1, left: 0 });
    useFieldKey(K1);
    expect(await files.seal()).toMatchObject({ sealed: 1, blocked: 0 });
    for (const [t, b] of [[A, INVOICE], [B, NEXT], [B, OLDER]] as const) expect(await files.get(doc(t, b))).toEqual(b);
  });

  it("declared lost by the operator: every company goes on under the new key; what the lost one held stays closed, is kept, and opens if it is found after all", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    m.kept.set(doc(B, OLDER), OLDER);
    useFieldKey(K1);
    useLostSealingKeys(await idOf(K0));
    await files.put(doc(B, NEXT), NEXT);
    await files.put(doc(A, NEXT), NEXT);
    expect(await files.seal()).toMatchObject({ blocked: 0 });
    expect(isSealedFile(m.kept.get(doc(B, OLDER))!)).toBe(true);
    expect(await files.get(doc(A, NEXT))).toEqual(NEXT);
    await expect(files.get(doc(A, INVOICE))).rejects.toBeInstanceOf(FileUnopenable);
    // The lost data key's row is never cleared away by the daily job.
    now = new Date(now.getTime() + 5 * 86_400_000);
    await resealAll(sql, now);
    expect(await sql.first("SELECT state FROM tenant_deks WHERE tenant_id = ? AND kek_id = ?", [A, await idOf(K0)])).toEqual({ state: "retired" });
    useLostSealingKeys(null);
    useFieldKey(K1, K0);
    expect(await files.get(doc(A, INVOICE))).toEqual(INVOICE);
    // Or the same file is sent again.
    useFieldKey(K1);
    useLostSealingKeys(await idOf(K0));
    await files.put(doc(A, INVOICE), INVOICE);
    expect(await files.get(doc(A, INVOICE))).toEqual(INVOICE);
  });

  it("an engine whose key is lost gets a new one only by that declaration; the old wrapped key is kept", async () => {
    const e = engineOf(A);
    const first = e.open();
    await first.enter();
    first.docs.put(sha(INVOICE), Buffer.from(INVOICE));
    await first.leave();
    const was = (await sql.first<{ wrapped: string }>("SELECT wrapped FROM engine_file_keys WHERE tenant_id = ?", [A]))!.wrapped;
    useFieldKey(K1);
    const refused = e.open();
    await refused.enter();
    expect(() => refused.docs.put(sha(NEXT), Buffer.from(NEXT))).toThrow(DocUnopenable);
    expect((await sql.first<{ wrapped: string }>("SELECT wrapped FROM engine_file_keys WHERE tenant_id = ?", [A]))!.wrapped).toBe(was);
    useLostSealingKeys(await idOf(K0));
    const next = e.open();
    await next.enter();
    next.docs.put(sha(NEXT), Buffer.from(NEXT));
    expect(Buffer.from(next.docs.get(`do:${sha(NEXT)}`))).toEqual(Buffer.from(NEXT));
    expect(() => next.docs.get(`do:${sha(INVOICE)}`)).toThrow(DocUnopenable);
    next.docs.put(sha(INVOICE), Buffer.from(INVOICE));
    expect(Buffer.from(next.docs.get(`do:${sha(INVOICE)}`))).toEqual(Buffer.from(INVOICE));
    expect(e.object.prepare("SELECT 1 AS x FROM do_state WHERE value = ?").get(was)).toEqual({ x: 1 });
    // And a restart keeps the new one.
    const later = e.open();
    await later.enter();
    expect(Buffer.from(later.docs.get(`do:${sha(NEXT)}`))).toEqual(Buffer.from(NEXT));
  });

  // The engine's old wrapped key is in its object, where the daily job sees nothing of it: the data key it needs is never
  // cleared away, also once it is under the new secret like any other.
  for (const left of [true, false]) {
    it(`lost and found again, the setting ${left ? "left in place" : "removed"}: after two daily runs more than a day apart the engine's old document opens, and the new one`, async () => {
      const e = engineOf(A);
      const first = e.open();
      await first.enter();
      first.docs.put(sha(INVOICE), Buffer.from(INVOICE));
      const text = first.seal.seal("read from a scan", "scan|1");
      await first.leave();
      useFieldKey(K1);
      useLostSealingKeys(await idOf(K0));
      const next = e.open();
      await next.enter();
      next.docs.put(sha(NEXT), Buffer.from(NEXT));
      expect(() => next.docs.get(`do:${sha(INVOICE)}`)).toThrow(DocUnopenable);
      await next.leave();
      if (!left) useLostSealingKeys(null);
      useFieldKey(K1, K0);
      for (const days of [2, 4]) {
        const at = new Date(Date.now() + days * 86_400_000);
        expect(await resealAll(sql, at)).toMatchObject({ left: 0, unopenable: 0, destroyed: 0 });
        expect(await files.seal()).toMatchObject({ blocked: 0 });
      }
      // The found secret is not needed any more: every data key is under the new one.
      useFieldKey(K1);
      const found = e.open();
      await found.enter();
      expect(Buffer.from(found.docs.get(`do:${sha(INVOICE)}`))).toEqual(Buffer.from(INVOICE));
      expect(Buffer.from(found.docs.get(`do:${sha(NEXT)}`))).toEqual(Buffer.from(NEXT));
      expect(found.seal.open(text, "scan|1")).toBe("read from a scan");
      expect(() => found.seal.open(text, "scan|2")).toThrow(DocUnopenable);
      await found.leave();
      expect(await sql.first("SELECT engine_unopenable AS n FROM file_seal_state WHERE tenant_id = ?", [A])).toEqual({ n: 0 });
      // What it sealed is changed by a byte: no key opens it.
      e.object.prepare("UPDATE do_sealed_docs SET data = zeroblob(length(data)) WHERE sha256 = ?").run(sha(INVOICE));
      expect(() => found.docs.get(`do:${sha(INVOICE)}`)).toThrow(DocUnopenable);
    });
  }

  it("what a found key opened is encrypted again under the current one: it opens without the found key; what could not be written again stays as it was", async () => {
    const e = engineOf(A), row = (b: Uint8Array) => e.object.prepare("SELECT hex(iv) AS iv FROM do_sealed_docs WHERE sha256 = ? AND n = 0").get(sha(b)) as { iv: string };
    const first = e.open();
    await first.enter();
    for (const b of [INVOICE, OLDER, NEXT]) first.docs.put(sha(b), Buffer.from(b));
    const kept = `\u0001purser-sealed/1:${first.seal.seal("read from a scan", "scan|1")}`;
    e.object.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, transcription) VALUES ('AP-1', 'x', ?)").run(kept);
    // The name cut out of three scans, which nobody looks at meanwhile; the last one is no cut of ours and stays.
    const cutOf = (n: number, sealed: string) => JSON.stringify([{ page: n }, { cut: "name", sealed: `\u0001purser-sealed/1:${sealed}` }]), cuts = () => (e.object.prepare("SELECT boxes_json AS b FROM ap_scan_readings WHERE invoice_id LIKE 'AP-C%' ORDER BY invoice_id").all() as { b: string }[]).map((r) => r.b);
    for (const n of [1, 2]) e.object.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, boxes_json) VALUES (?, ?, ?)").run(`AP-C${n}`, `c${n}`, cutOf(n, first.seal.seal(`picture ${n}`, cutAad(`c${n}`))));
    e.object.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, boxes_json) VALUES ('AP-C3', 'c3', ?)").run(cutOf(3, "bm90IG91cnM"));
    const before = cuts();
    await first.leave();
    useFieldKey(K1);
    useLostSealingKeys(await idOf(K0));
    const next = e.open();
    await next.enter();
    await next.leave();
    expect(cuts()).toEqual(before);
    useFieldKey(K1, K0);
    const found = e.open();
    await found.enter();
    expect(cuts().map((b, i) => b === before[i])).toEqual([false, false, true]);
    const text = () => (e.object.prepare("SELECT transcription AS t FROM ap_scan_readings WHERE invoice_id = 'AP-1'").get() as { t: string }).t.slice("\u0001purser-sealed/1:".length);
    // The write refused: the document is still given, and stands as it stood.
    const was = row(INVOICE);
    e.object.exec("CREATE TRIGGER full BEFORE INSERT ON do_sealed_docs BEGIN SELECT RAISE(ABORT, 'full'); END");
    expect(Buffer.from(found.docs.get(`do:${sha(INVOICE)}`))).toEqual(Buffer.from(INVOICE));
    expect(row(INVOICE)).toEqual(was);
    e.object.exec("DROP TRIGGER full");
    expect(Buffer.from(found.docs.get(`do:${sha(INVOICE)}`))).toEqual(Buffer.from(INVOICE));
    expect(row(INVOICE)).not.toEqual(was);
    found.docs.put(sha(OLDER), Buffer.from(OLDER)); // sent again: the same
    expect(found.seal.open(text(), "scan|1")).toBe("read from a scan");
    await found.leave();
    // The found key gone for good (as when the company sets its own KMS key): opened since, they stay; the one never opened does not.
    await sql.run("DELETE FROM tenant_deks WHERE lost_at IS NOT NULL");
    const later = e.open();
    await later.enter();
    expect(Buffer.from(later.docs.get(`do:${sha(INVOICE)}`))).toEqual(Buffer.from(INVOICE));
    expect(Buffer.from(later.docs.get(`do:${sha(OLDER)}`))).toEqual(Buffer.from(OLDER));
    expect(later.seal.open(text(), "scan|1")).toBe("read from a scan");
    for (const n of [1, 2]) {
      const [box, cut] = JSON.parse(cuts()[n - 1]!) as [unknown, { sealed: string }];
      expect([box, later.seal.open(cut.sealed.slice("\u0001purser-sealed/1:".length), cutAad(`c${n}`))]).toEqual([{ page: n }, `picture ${n}`]);
    }
    expect(() => later.docs.get(`do:${sha(NEXT)}`)).toThrow(DocUnopenable);
  });

  it("a key this cloud has is never lost, whatever the setting says; what is not a key's id is ignored and logged", async () => {
    await files.put(doc(A, INVOICE), INVOICE);
    useSealingKeys({ OAUTH_TOKEN_KEY: K0, PURSER_SEALING_KEYS_LOST: `${await idOf(K0)}, *` }, sql);
    expect(await files.get(doc(A, INVOICE))).toEqual(INVOICE);
    await files.put(doc(A, NEXT), NEXT);
    expect(await count("tenant_deks", A)).toBe(1);
    expect(errors.some((l) => l.includes("sealing_keys_lost_not_read"))).toBe(true);
    // An unknown key stays a refusal: only the one named is given up.
    useSealingKeys({ OAUTH_TOKEN_KEY: K1, PURSER_SEALING_KEYS_LOST: "zzzzzzzz" }, sql);
    await expect(files.put(doc(B, NEXT), NEXT)).rejects.toBeInstanceOf(SealingKeyMismatch);
  });
});

