// What the encrypted document store (cloud/src/sealedFiles.ts) does when something is cut off, missing or half done: a file
// that does not open is never answered and never replaced by a guess, a run that died is finished or left as it was, one bad
// file keeps no other waiting, and nothing is written for a company that is gone. Made-up keys and data, no network.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { SealError } from "../cloud/src/sealed.js";
import { useFieldKey, fieldKeyring } from "../cloud/src/sealedFields.js";
import { asSealedFiles, FileKeyAway, FileUnopenable, isSealedFile, rekeyFiles, sealedFiles, unwrapFileKey, fileKeyAad, type SealedFiles } from "../cloud/src/sealedFiles.js";
import type { Blobs, Sql } from "../cloud/src/store.js";
import { rotateTenantDek } from "../cloud/src/tenantDek.js";
import { useTenantKeys } from "../cloud/src/tenantKeys.js";
import { fakeAwsKms, fakeSymmetricKey, testCredentials } from "./fakes/kms.js";
import { stepUpHeaders, testCloud } from "./support/cloud.js";
import { memBlobs } from "./support/memBlobs.js";

const KEY = Buffer.alloc(32, 31).toString("base64");
const A = "t_northwind01", B = "t_southwind01";
const DAY = 86_400_000;
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const bytes = (s: string) => new TextEncoder().encode(s);

let sql: Sql & { close(): void }, m: ReturnType<typeof memBlobs>, files: SealedFiles, now: Date;
const over = (o: Partial<Blobs>) => sealedFiles({ ...m.store, ...o }, sql, { now: () => now });
beforeEach(async () => {
  useFieldKey(KEY);
  sql = sqliteSql(":memory:");
  await sql.exec(SCHEMA);
  useTenantKeys(sql);
  for (const [i, t] of [A, B].entries()) await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', '2026-12-01')", [t, `company-${i}`, `Company ${i}`]);
  now = new Date("2026-12-22T09:00:00Z");
  m = memBlobs();
  files = over({});
});
afterEach(() => { useFieldKey(undefined); useTenantKeys(null); sql.close(); });

const doc = (t: string, s: string) => `t/${t}/docs/${sha(bytes(s))}`;
const plain = (t: string, s: string) => { const k = doc(t, s); m.kept.set(k, bytes(s)); return k; };
const copyOf = (t: string, key: string) => `t/${t}/resealing/${sha(key)}`;
const kinds = async (t: string) => (await sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? ORDER BY kind", [t])).map((e) => e.kind);
const rows = (t: string) => sql.all<{ blob_key: string; fid: string; wrapped: string; live: number }>("SELECT blob_key, fid, wrapped, live FROM sealed_files WHERE tenant_id = ? ORDER BY blob_key", [t]);
/** A run that died with the encrypted copy made and the plain file still standing. */
const diedBeforeSwap = async (t: string, s: string) => { const key = plain(t, s); await over({ swap: async () => { throw new Error("the Worker died here"); } }).seal(); expect(m.kept.has(copyOf(t, key))).toBe(true); return key; };
const spoil = (key: string) => { const b = m.kept.get(key)!; b[b.length - 1]! ^= 1; };

describe("reading and deleting", () => {
  it("an encrypted file cut down to its first bytes does not open, and the company is told", async () => {
    const key = doc(A, "invoice one");
    await files.put(key, bytes("invoice one"));
    m.kept.set(key, m.kept.get(key)!.slice(0, 30));
    await expect(files.get(key)).rejects.toBeInstanceOf(FileUnopenable);
    expect(await kinds(A)).toEqual(["sealed.unopenable"]);
  });

  it("for a company that is gone the refusal stands and nothing is written about it", async () => {
    const key = doc(A, "invoice one"), other = doc(A, "invoice two");
    await files.put(key, bytes("invoice one"));
    await files.put(other, bytes("invoice two"));
    await sql.run("UPDATE tenants SET name = '[purged]' WHERE id = ?", [A]);
    spoil(key);
    await expect(files.get(key)).rejects.toBeInstanceOf(FileUnopenable);
    useFieldKey(null);
    await expect(files.get(other)).rejects.toBeInstanceOf(FileKeyAway);
    expect(await kinds(A)).toEqual([]);
  });

  it("the store's own object is deleted as it is; a company's encrypted copy can be deleted by itself", async () => {
    await files.put("health/ping", bytes("ok"));
    await files.delete("health/ping");
    const key = await diedBeforeSwap(A, "older");
    await files.delete(copyOf(A, key));
    expect([...m.kept.keys()]).toEqual([key]);
    expect(await files.get(key)).toEqual(bytes("older"));
  });

  it("a copy that is not encrypted is never answered for a file that is gone", async () => {
    const key = doc(A, "invoice one");
    await files.put(key, bytes("invoice one"));
    m.kept.delete(key);
    m.kept.set(copyOf(A, key), bytes("someone's plain bytes"));
    expect(await files.get(key)).toBeNull();
  });

  it("a store that cannot say what it holds still marks the file encrypted once written: a plain one is then refused", async () => {
    const { has: _has, ...rest } = m.store;
    const f = sealedFiles(rest, sql, { now: () => now });
    expect(f.has).toBeUndefined();
    const key = doc(A, "invoice one");
    await f.put(key, bytes("invoice one"));
    expect((await rows(A)).map((r) => r.live)).toEqual([1]);
    m.kept.set(key, bytes("invoice one"));
    await expect(f.get(key)).rejects.toMatchObject({ code: "file_downgrade" });
  });

  it("is wrapped once, and a store that does not encrypt has no daily job", () => {
    expect(sealedFiles(files, sql)).toBe(files);
    expect(asSealedFiles(files)).toBe(files);
    expect(asSealedFiles(m.store)).toBeNull();
  });
});

describe("the daily job over what a dead run left", () => {
  it("a write cut off before its last step is opened and marked, not encrypted twice", async () => {
    const key = doc(A, "invoice one");
    await files.put(key, bytes("invoice one"));
    await sql.run("UPDATE sealed_files SET live = 0");
    const was = m.kept.get(key)!.slice();
    expect(await files.seal()).toMatchObject({ sealed: 0, plain_left: 0, unopenable: 0 });
    expect((await rows(A)).map((r) => r.live)).toEqual([1]);
    expect(m.kept.get(key)).toEqual(was);
  });

  it("one that does not open is counted and told, and the company's plain files are still encrypted", async () => {
    const bad = doc(A, "invoice one");
    await files.put(bad, bytes("invoice one"));
    await sql.run("UPDATE sealed_files SET live = 0");
    spoil(bad);
    const good = plain(A, "older");
    expect(await files.seal()).toMatchObject({ sealed: 1, unopenable: 1, marked: 0 });
    expect(isSealedFile(m.kept.get(good)!)).toBe(true);
    expect((await rows(A)).find((r) => r.blob_key === bad)!.live).toBe(0);
    expect(await kinds(A)).toEqual(["sealed.unopenable"]);
  });

  it("the file gone and its copy damaged: told, the copy kept as it is, nothing put in the file's place", async () => {
    const key = await diedBeforeSwap(A, "older");
    m.kept.delete(key);
    spoil(copyOf(A, key));
    const good = plain(A, "another");
    expect(await files.seal()).toMatchObject({ sealed: 1, unopenable: 1 });
    expect(m.kept.has(key)).toBe(false);
    expect(m.kept.has(copyOf(A, key))).toBe(true);
    expect(isSealedFile(m.kept.get(good)!)).toBe(true);
    expect(await kinds(A)).toEqual(["sealed.unopenable"]);
  });

  it("the file gone and a plain copy in its place: never taken for the file", async () => {
    const key = await diedBeforeSwap(A, "older");
    m.kept.delete(key);
    m.kept.set(copyOf(A, key), bytes("someone's plain bytes"));
    expect(await files.seal()).toMatchObject({ sealed: 0 });
    expect(m.kept.has(key)).toBe(false);
  });

  it("the encrypted file in place does not open: told, and its copy is kept", async () => {
    const key = await diedBeforeSwap(A, "older");
    const copy = m.kept.get(copyOf(A, key))!.slice();
    m.kept.set(key, copy.slice());
    spoil(key);
    expect((await files.seal()).unopenable).toBeGreaterThan(0);
    expect(m.kept.get(copyOf(A, key))).toEqual(copy);
    expect(await kinds(A)).toEqual(["sealed.unopenable"]);
  });

  it("the encrypted file in place opens: marked, and its copy goes", async () => {
    const key = await diedBeforeSwap(A, "older");
    m.kept.set(key, m.kept.get(copyOf(A, key))!.slice());
    expect(await files.seal()).toMatchObject({ unopenable: 0, plain_left: 0 });
    expect([...m.kept.keys()]).toEqual([key]);
    expect(await files.get(key)).toEqual(bytes("older"));
  });

  it("a copy no row names is deleted, and only that", async () => {
    const key = plain(A, "older");
    m.kept.set(`t/${A}/resealing/${sha("nothing")}`, bytes("left over"));
    expect(await files.seal()).toMatchObject({ sealed: 1, unopenable: 0 });
    expect([...m.kept.keys()]).toEqual([key]);
  });

  it("the company's data key not opening while a copy waits: the copy is kept, and opens once the key is back", async () => {
    const key = await diedBeforeSwap(A, "older");
    m.kept.delete(key);
    await sql.run("UPDATE tenant_deks SET wrapped = replace(wrapped, 'w1.', 'w9.')");
    await files.seal();
    expect(m.kept.has(copyOf(A, key))).toBe(true);
    await sql.run("UPDATE tenant_deks SET wrapped = replace(wrapped, 'w9.', 'w1.')");
    expect(await files.get(key)).toEqual(bytes("older"));
  });
});

describe("the daily job when the store misbehaves", () => {
  it("a store that cannot replace a file only where it is unchanged leaves every plain file as it was", async () => {
    const key = plain(A, "older");
    const { swap: _swap, ...rest } = m.store;
    expect(await sealedFiles(rest, sql, { now: () => now }).seal()).toMatchObject({ sealed: 0, plain_left: 1, marked: 0 });
    expect([...m.kept]).toEqual([[key, bytes("older")]]);
  });

  it("a copy that is gone when it is read back leaves the plain file; the next run finishes", async () => {
    const key = plain(A, "older");
    expect(await over({ get: async (k) => (k.includes("/resealing/") ? null : m.store.get(k)) }).seal()).toMatchObject({ sealed: 0, plain_left: 1 });
    expect(m.kept.get(key)).toEqual(bytes("older"));
    expect(await files.seal()).toMatchObject({ sealed: 1, plain_left: 0 });
  });

  it("a replacement that does not read back keeps the encrypted copy, and the file still reads", async () => {
    const key = plain(A, "older");
    let swapped = false;
    const f = over({ swap: async (...a) => { swapped = await m.store.swap!(...a); return swapped; }, get: async (k) => (swapped && k === key ? null : m.store.get(k)) });
    expect(await f.seal()).toMatchObject({ sealed: 0, plain_left: 1 });
    expect(m.kept.has(copyOf(A, key))).toBe(true);
    expect(await f.get(key)).toEqual(bytes("older"));
  });

  it("a file deleted between the list and its turn is not waiting any more", async () => {
    const key = plain(A, "older");
    expect(await over({ get: async () => null }).seal()).toMatchObject({ sealed: 0, plain_left: 0, unopenable: 0 });
    let looked = 0;
    expect(await over({ get: async (k) => (k === key && ++looked > 1 ? null : m.store.get(k)) }).seal()).toMatchObject({ sealed: 0, plain_left: 0 });
    expect(m.kept.get(key)).toEqual(bytes("older"));
  });

  it("a file written again, encrypted, right after its replacement keeps the newer bytes", async () => {
    const index = `t/${A}/vault/Company/index.json`;
    m.kept.set(index, bytes("{\"files\":1}"));
    const f = over({ swap: async (...a) => { const ok = await m.store.swap!(...a); await files.put(index, bytes("{\"files\":2}")); return ok; } });
    expect(await f.seal()).toMatchObject({ sealed: 1, unopenable: 0 });
    expect(await files.get(index)).toEqual(bytes("{\"files\":2}"));
    expect([...m.kept.keys()]).toEqual([index]);
  });

  it("whatever a failing store throws, one company's failure keeps no other waiting", async () => {
    const a = plain(A, "a's"), b = plain(B, "b's");
    // Not an Error, as a binding may throw.
    const f = over({ get: (k) => (k === a ? Promise.reject("storage away" as unknown as Error) : m.store.get(k)) });
    expect(await f.seal()).toMatchObject({ sealed: 1, plain_left: 1 });
    expect(m.kept.get(a)).toEqual(bytes("a's"));
    expect(isSealedFile(m.kept.get(b)!)).toBe(true);
  });
});

describe("the files' keys", () => {
  it("the key of contents replaced or deleted goes after a day, not before; the key of a file that stands stays", async () => {
    const gone = doc(A, "invoice one"), stays = doc(A, "invoice two");
    await files.put(gone, bytes("invoice one"));
    await files.put(stays, bytes("invoice two"));
    m.kept.delete(gone);
    now = new Date(now.getTime() + DAY - 60_000);
    await files.seal();
    expect(await rows(A)).toHaveLength(2);
    now = new Date(now.getTime() + 120_000);
    await files.seal();
    expect((await rows(A)).map((r) => r.blob_key)).toEqual([stays]);
    expect(await files.get(stays)).toEqual(bytes("invoice two"));
  });

  it("a rotation passes a key that does not unwrap, counts it, and wraps the others; the damaged row is left as it is", async () => {
    const bad = doc(A, "invoice one"), good = doc(A, "invoice two");
    await files.put(bad, bytes("invoice one"));
    await files.put(good, bytes("invoice two"));
    const was = (await rows(A)).find((r) => r.blob_key === bad)!;
    const broken = `${was.wrapped.slice(0, -2)}${was.wrapped.endsWith("AA") ? "BB" : "AA"}`;
    await sql.run("UPDATE sealed_files SET wrapped = ? WHERE blob_key = ?", [broken, bad]);
    const { id } = await rotateTenantDek(sql, (await fieldKeyring())!, A, "documents", now);
    expect(await rekeyFiles(sql, A, 200, now)).toEqual({ rekeyed: 1, left: 0, unopenable: 1 });
    const after = await rows(A);
    expect(after.find((r) => r.blob_key === bad)!.wrapped).toBe(broken);
    expect(after.find((r) => r.blob_key === good)!.wrapped.startsWith(`v4.${id}.`)).toBe(true);
    expect(await files.get(good)).toEqual(bytes("invoice two"));
  });

  it("a key written again meanwhile is not overwritten: it waits for the next run", async () => {
    const key = doc(A, "invoice one");
    await files.put(key, bytes("invoice one"));
    await rotateTenantDek(sql, (await fieldKeyring())!, A, "documents", now);
    const [r] = await rows(A);
    // Another run wraps it first, in the moment between this run's read and its write.
    let raced = false;
    const racing: Sql = new Proxy(sql, { get: (t, p) => p !== "run" ? Reflect.get(t, p) as unknown : async (q: string, params: unknown[]) => {
      if (!raced && q.startsWith("UPDATE sealed_files SET wrapped")) { raced = true; expect((await rekeyFiles(sql, A, 200, now)).rekeyed).toBe(1); }
      return sql.run(q, params as never);
    } });
    expect(await rekeyFiles(racing, A, 200, now)).toEqual({ rekeyed: 0, left: 1, unopenable: 0 });
    expect((await rows(A))[0]!.wrapped).not.toBe(r!.wrapped);
    expect(await files.get(key)).toEqual(bytes("invoice one"));
  });

  it("one company's wrapped key does not unwrap for another", async () => {
    const key = doc(A, "invoice one");
    await files.put(key, bytes("invoice one"));
    await files.put(doc(B, "b's"), bytes("b's"));
    const [r] = await rows(A);
    await expect(unwrapFileKey(sql, B, r!.wrapped, fileKeyAad(A, key, r!.fid))).rejects.toBeInstanceOf(SealError);
  });
});

describe("the company's own KMS key refusing Purser", () => {
  const ARN = `arn:aws:kms:eu-central-1:${["1111", "2222", "3333"].join("")}:key/1234abcd-12ab-34cd-56ef-1234567890ab`;

  it("the daily job says nothing is damaged and deletes nothing, whatever it was in the middle of; with the key back it finishes", async () => {
    const c = testCloud();
    try {
      c.env.outbound = async () => new Response("{}");
      const t = await c.tenant("northwind");
      const credentials = testCredentials(), kms = fakeAwsKms({ region: "eu-central-1", credentials, now: () => c.clock.now }), key = { ...fakeSymmetricKey(), tenant: t.id };
      kms.symmetric.set(ARN, key);
      useTenantKeys(c.env.sql, { aws: { credentials: async () => credentials }, fetch: kms.fetch, now: () => c.clock.now });
      expect((await c.req("POST", "/v1/security/customer-key", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { mode: "hyok", provider: "aws-kms", key: ARN } })).status).toBe(200);
      const f = sealedFiles(m.store, c.env.sql, { now: () => c.clock.now });
      const file = doc(t.id, "invoice one"), copy = copyOf(t.id, file);
      const damaged = async () => (await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ?", [t.id])).filter((e) => /unopenable|downgrade/.test(e.kind));
      await f.put(file, bytes("invoice one"));
      const sealed = m.kept.get(file)!.slice();
      // A write cut off before its last step; a file gone with its copy there; a file in place with its copy still there.
      const states: [string, Record<string, Uint8Array>][] = [["cut off", { [file]: sealed }], ["only the copy", { [copy]: sealed }], ["both", { [file]: sealed, [copy]: sealed }]];
      for (const [what, objects] of states) {
        await c.env.sql.run("UPDATE sealed_files SET live = 0");
        m.kept.clear();
        for (const [k, b] of Object.entries(objects)) m.kept.set(k, b.slice());
        key.state = "Disabled";
        expect(await f.seal(), what).toMatchObject({ sealed: 0, unopenable: 0, marked: 0 });
        expect([...m.kept.keys()].sort(), what).toEqual(Object.keys(objects).sort());
        expect(await damaged(), what).toEqual([]);
        key.state = "Enabled";
        expect(await f.seal(), what).toMatchObject({ unopenable: 0, plain_left: 0 });
        expect([...m.kept.keys()], what).toEqual([file]);
        expect(await f.get(file), what).toEqual(bytes("invoice one"));
      }
    } finally { c.close(); }
  }, 30_000);
});
