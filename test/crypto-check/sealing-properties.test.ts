// Properties of Purser's sealing at rest, over generated data: what is sealed opens to the same bytes, only for the
// company, row, column, file and purpose it was sealed for; any changed bit and any cut is refused; no nonce repeats.
// Covered: the keyring's values (cloud/src/sealed.ts), a company's fields (cloud/src/sealedFields.ts, under its data
// key, cloud/src/tenantDek.ts), its files (cloud/src/sealedFiles.ts) and the post-quantum envelope
// (src/crypto/pqenc/envelope.ts). Made-up keys and data, no network.
import { createHash, randomBytes } from "node:crypto";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqliteSql } from "../../cloud/src/node.js";
import { SCHEMA } from "../../cloud/src/schema.js";
import { aadOf, sealKeyring, sealWith, SealError, unsealWith } from "../../cloud/src/sealed.js";
import { openField, SEALED_FIELDS, sealField, useFieldKey, type SealedTable } from "../../cloud/src/sealedFields.js";
import { isSealedFile, SEGMENT, sealedFiles, type SealedFiles } from "../../cloud/src/sealedFiles.js";
import type { Sql } from "../../cloud/src/store.js";
import { useTenantKeys } from "../../cloud/src/tenantKeys.js";
import { openWithLocalKey, openWithRecipient, PURPOSES, recipientKid, sealToRecipient, sealWithLocalKey, type RecipientSecret } from "../../src/crypto/pqenc/envelope.js";
import { X_WING } from "../../src/crypto/pqenc/kems.js";
import { SUITE_X_WING } from "../../src/crypto/pqenc/suites.js";
import { memBlobs } from "../support/memBlobs.js";

const KEY = Buffer.alloc(32, 41).toString("base64");
const A = "t_northwind01", B = "t_southwind01";
const NOW = new Date("2026-12-24T09:00:00Z");
const TABLES = Object.keys(SEALED_FIELDS) as SealedTable[];
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const text = fc.string({ unit: "binary", maxLength: 80 });
const id = fc.stringMatching(/^[a-z0-9][a-z0-9_]{0,15}$/);
const bytes = fc.uint8Array({ maxLength: 300 });

/** `b` with one bit changed; the place is taken modulo its length. */
const flip = (b: Uint8Array, at: number, bit: number): Uint8Array => { const c = b.slice(); c[at % c.length]! ^= 1 << bit; return c; };
/** A dotted value with one bit changed in the bytes of its last two parts (the nonce, the ciphertext and its tag). */
function flipSealed(v: string, at: number, bit: number): string {
  const p = v.split("."), n = p.length, iv = Buffer.from(p[n - 2]!, "base64url"), ct = Buffer.from(p[n - 1]!, "base64url");
  const both = flip(new Uint8Array(Buffer.concat([iv, ct])), at, bit);
  return [...p.slice(0, n - 2), Buffer.from(both.subarray(0, iv.length)).toString("base64url"), Buffer.from(both.subarray(iv.length)).toString("base64url")].join(".");
}
/** The same value with its last `n` ciphertext bytes cut off, never below a tag's length (its shape stays a sealed one). */
function cutSealed(v: string, n: number): string {
  const at = v.lastIndexOf(".") + 1, ct = Buffer.from(v.slice(at), "base64url");
  return v.slice(0, at) + ct.subarray(0, Math.max(16, ct.length - n)).toString("base64url");
}

describe("the keyring's values", () => {
  it("open to what was sealed, for the same company, provider, field and purpose only; a change or a cut is refused", async () => {
    const ring = await sealKeyring(KEY);
    await fc.assert(fc.asyncProperty(text, id, id, id, fc.nat(), fc.integer({ min: 0, max: 7 }), fc.integer({ min: 1, max: 40 }), async (plain, tenant, provider, field, at, bit, cut) => {
      const v = await sealWith(ring, "oauth", plain, aadOf(tenant, provider, field));
      expect(await unsealWith(ring, "oauth", v, aadOf(tenant, provider, field))).toBe(plain);
      const no = (value: string, aad = aadOf(tenant, provider, field), purpose: "oauth" | "fields" = "oauth") => expect(unsealWith(ring, purpose, value, aad)).rejects.toBeInstanceOf(SealError);
      await no(v, aadOf(`${tenant}x`, provider, field));
      await no(v, aadOf(tenant, `${provider}x`, field));
      await no(v, aadOf(tenant, provider, `${field}x`));
      await no(v, undefined, "fields");
      await no(flipSealed(v, at, bit));
      if (cutSealed(v, cut) !== v) await no(cutSealed(v, cut));
    }), { numRuns: 60 });
  });

  it("never repeat a nonce, and the same text sealed twice differs", async () => {
    const ring = await sealKeyring(KEY), seen = new Set<string>(), values = new Set<string>(), N = 4000;
    for (let i = 0; i < N; i++) { const v = await sealWith(ring, "fields", "the same text", "the same place"); seen.add(v.split(".")[2]!); values.add(v); }
    expect(seen.size).toBe(N);
    expect(values.size).toBe(N);
  });
});

describe("a company's fields and files", () => {
  let sql: Sql & { close(): void }, m: ReturnType<typeof memBlobs>, files: SealedFiles;
  beforeEach(async () => {
    useFieldKey(KEY);
    sql = sqliteSql(":memory:");
    await sql.exec(SCHEMA);
    useTenantKeys(sql);
    for (const t of [A, B]) await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', '2026-12-01')", [t, t.slice(2), t]);
    m = memBlobs();
    files = sealedFiles(m.store, sql, { now: () => NOW });
  });
  afterEach(() => { useFieldKey(undefined); useTenantKeys(null); sql.close(); });

  it("a field opens only in its table, company and row; a change or a cut is refused", async () => {
    await sealField("webhooks", B, "first", "so that both companies have a data key");
    await fc.assert(fc.asyncProperty(text, fc.constantFrom(...TABLES), fc.constantFrom(...TABLES), id, id, fc.nat(), fc.integer({ min: 0, max: 7 }), fc.integer({ min: 1, max: 40 }), async (plain, table, other, row, row2, at, bit, cut) => {
      const v = await sealField(table, A, row, plain);
      expect(await openField(table, A, row, v)).toBe(plain);
      await expect(openField(table, B, row, v)).rejects.toBeInstanceOf(SealError);
      if (other !== table) await expect(openField(other, A, row, v)).rejects.toBeInstanceOf(SealError);
      if (row2 !== row) await expect(openField(table, A, row2, v)).rejects.toBeInstanceOf(SealError);
      await expect(openField(table, A, row, flipSealed(v, at, bit))).rejects.toBeInstanceOf(SealError);
      if (cutSealed(v, cut) !== v) await expect(openField(table, A, row, cutSealed(v, cut))).rejects.toBeInstanceOf(SealError);
    }), { numRuns: 60 });
  });

  it("a file opens only under its own key and company; a change, a cut or an added byte is refused", async () => {
    await files.put(`t/${B}/docs/${sha(Buffer.from("b"))}`, new Uint8Array(Buffer.from("b")), { kind: "document" });
    await fc.assert(fc.asyncProperty(bytes, bytes, fc.nat(), fc.integer({ min: 0, max: 7 }), fc.nat(), async (one, two, at, bit, cut) => {
      const key = `t/${A}/docs/${sha(one)}`;
      await files.put(key, one, { kind: "document" });
      const sealed = m.kept.get(key)!;
      expect(isSealedFile(sealed)).toBe(true);
      expect(await files.get(key)).toEqual(one);
      const refused = async (k: string, stored: Uint8Array) => { m.kept.set(k, stored); await expect(files.get(k)).rejects.toBeInstanceOf(SealError); };
      await refused(`t/${B}/docs/${sha(one)}`, sealed); // another company
      if (sha(two) !== sha(one)) {
        const key2 = `t/${A}/docs/${sha(two)}`;
        await files.put(key2, two, { kind: "document" });
        await refused(key2, sealed); // another file of the same company
      }
      const head = "PURSER-SEALED/1\n".length;
      await refused(key, Uint8Array.from([...sealed.subarray(0, head), ...flip(sealed.subarray(head), at, bit)]));
      await refused(key, sealed.slice(0, head + (cut % (sealed.length - head))));
      await refused(key, Uint8Array.from([...sealed, 0]));
    }), { numRuns: 30 });
  });

  it("a file of several segments: swapped, repeated or dropped segments are refused", async () => {
    const plain = new Uint8Array(randomBytes(2 * SEGMENT + 77)), key = `t/${A}/docs/${sha(plain)}`;
    await files.put(key, plain, { kind: "document" });
    const sealed = m.kept.get(key)!.slice();
    expect(sha((await files.get(key))!)).toBe(sha(plain));
    const S = SEGMENT + 16, head = sealed.length - (2 * S + 77 + 16);
    const part = (i: number) => sealed.subarray(head + i * S, head + (i + 1) * S);
    for (const order of [[1, 0, 2], [0, 0, 2], [1, 1, 2], [0, 2], [1, 2], [0, 1], [0]]) {
      m.kept.set(key, new Uint8Array(Buffer.concat([sealed.subarray(0, head), ...order.map(part)])));
      await expect(files.get(key), order.join()).rejects.toBeInstanceOf(SealError);
    }
    m.kept.set(key, sealed);
    expect(sha((await files.get(key))!)).toBe(sha(plain));
  });

  it("no two stored files share a header (file id and nonce), and no two fields a nonce", async () => {
    const heads = new Set<string>(), nonces = new Set<string>(), N = 300;
    for (let i = 0; i < N; i++) {
      const b = new Uint8Array(Buffer.from(`file ${i}`)), key = `t/${A}/docs/${sha(b)}`;
      await files.put(key, b, { kind: "document" });
      const s = m.kept.get(key)!;
      heads.add(Buffer.from(s.subarray(36, 48)).toString("hex")); // the mark (16), the file's id (12), its length (8), the nonce (12)
      nonces.add((await sealField("webhooks", A, "w", "the same text")).split(".")[2]!);
    }
    expect(heads.size).toBe(N);
    expect(nonces.size).toBe(N);
  });
});

describe("the post-quantum envelope", () => {
  const recipient = (fill: number): RecipientSecret => {
    const { publicKey, secretKey } = X_WING.keygen(new Uint8Array(32).fill(fill));
    return { suite: SUITE_X_WING, kems: ["x-wing"], kid: recipientKid(["x-wing"], publicKey), publicKey, secretKey };
  };
  const purpose = fc.constantFrom(...PURPOSES);

  it("under a local key: opens for its tenant, purpose and key only; a changed bit or a cut is refused", () => {
    const key = new Uint8Array(32).fill(7), other = new Uint8Array(32).fill(8);
    fc.assert(fc.property(bytes, id, purpose, purpose, fc.nat(), fc.integer({ min: 0, max: 7 }), fc.nat(), (plaintext, tenant, p, q, at, bit, cut) => {
      const e = sealWithLocalKey({ plaintext, tenant, purpose: p, contentType: "application/json", now: NOW }, key);
      expect(openWithLocalKey(e, key, { tenant, purpose: p }).plaintext).toEqual(plaintext);
      expect(() => openWithLocalKey(e, key, { tenant: `${tenant}x`, purpose: p })).toThrow();
      if (q !== p) expect(() => openWithLocalKey(e, key, { tenant, purpose: q })).toThrow();
      expect(() => openWithLocalKey(e, other, { tenant, purpose: p })).toThrow();
      expect(() => openWithLocalKey(flip(e, at, bit), key, { tenant, purpose: p })).toThrow();
      expect(() => openWithLocalKey(e.slice(0, cut % e.length), key, { tenant, purpose: p })).toThrow();
    }), { numRuns: 100 });
  });

  it("to a recipient (X-Wing): opens for that recipient, tenant and purpose only; a changed bit or a cut is refused", () => {
    const me = recipient(1), other = recipient(2);
    fc.assert(fc.property(bytes, id, purpose, purpose, fc.nat(), fc.integer({ min: 0, max: 7 }), fc.nat(), (plaintext, tenant, p, q, at, bit, cut) => {
      const e = sealToRecipient({ plaintext, tenant, purpose: p, contentType: "application/json", now: NOW }, me);
      expect(openWithRecipient(e, me, { tenant, purpose: p }).plaintext).toEqual(plaintext);
      expect(() => openWithRecipient(e, me, { tenant: `${tenant}x`, purpose: p })).toThrow();
      if (q !== p) expect(() => openWithRecipient(e, me, { tenant, purpose: q })).toThrow();
      expect(() => openWithRecipient(e, other, { tenant, purpose: p })).toThrow();
      expect(() => openWithRecipient(flip(e, at, bit), me, { tenant, purpose: p })).toThrow();
      expect(() => openWithRecipient(e.slice(0, cut % e.length), me, { tenant, purpose: p })).toThrow();
    }), { numRuns: 25 });
  });
});
