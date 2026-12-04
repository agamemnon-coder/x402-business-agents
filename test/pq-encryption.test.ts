// Post-quantum encryption (src/crypto/pqenc/; docs/security/pq-encryption.md). Known answers first: X-Wing against
// draft-connolly-cfrg-xwing-kem-11's appendix C vectors byte for byte, its combiner recomputed here from ML-KEM-768
// and X25519 alone, and the HPKE key schedule against draft-ietf-hpke-pq-05's appendix A.5 (X-Wing, HKDF-SHA256).
// Then the envelope: round trips, and every refusal (a changed ciphertext, header, KEM ciphertext or AAD; the wrong
// recipient; another tenant or purpose; a two-family envelope carrying one family; a disabled, unknown or unavailable
// suite). No network: the vectors are committed under test/fixtures/pqenc/ with their source and its SHA-256.
import { createCipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { x25519 } from "@noble/curves/ed25519.js";
import { ml_kem1024, ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { describe, expect, it } from "vitest";
import { PQ_ENCRYPTION_ALLOWED_SUITES } from "../src/config/cryptoAgility.js";
import {
  localKid, MAGIC, openWithLocalKey, openWithRecipient, parseEnvelope, sealToRecipient, sealWithLocalKey, type RecipientSecret, type SealInput,
} from "../src/crypto/pqenc/envelope.js";
import { AEAD_AES_256_GCM, AEAD_CHACHA20_POLY1305, hpkeSuiteId, KDF_HKDF_SHA256, KEM_X_WING, keySchedule } from "../src/crypto/pqenc/hpke.js";
import { generateRecipient, parseLocalKey, parsePublicKeyFile, parseSecretKeyFile, publicKeyFile, secretKeyFile } from "../src/crypto/pqenc/keys.js";
import { combineFamilies, loadXWing, SECOND_FAMILY_KEMS, UNAVAILABLE, X_WING, type Kem } from "../src/crypto/pqenc/kems.js";
import { PqEncError, resolveSuite, SUITE_LOCAL, SUITE_TWO_FAMILY, SUITE_X_WING, SUITES, type SuiteOptions } from "../src/crypto/pqenc/suites.js";

const h = (s: string) => new Uint8Array(Buffer.from(s, "hex"));
const x = (b: Uint8Array) => Buffer.from(b).toString("hex");
const fixture = <T>(name: string) => JSON.parse(readFileSync(new URL(`fixtures/pqenc/${name}`, import.meta.url), "utf8")) as T;

interface XWingVector { seed: string; sk: string; pk: string; eseed: string; ct: string; ss: string }
const XW = fixture<{ source: string; vectors: XWingVector[] }>("xwing-kem-11-vectors.json");
interface A5Setup { mode: number; kem_id: number; kdf_id: number; aead_id: number; info: string; ikmE: string; ikmR: string; pkRm: string; skRm: string; enc: string; shared_secret: string; key: string; base_nonce: string; exporter_secret: string }
const A5 = fixture<{ source: string; setup: A5Setup; encryptions: { seq: number; pt: string; aad: string; nonce: string; ct: string }[] }>("hpke-pq-05-a5.json");

const code = (f: () => unknown): string => {
  try { f(); } catch (e) { if (e instanceof PqEncError) return e.code; throw e; }
  return "no refusal";
};

describe("X-Wing: draft-connolly-cfrg-xwing-kem-11, appendix C, byte for byte", () => {
  // The library is a dynamic import (test/passkey-pq.test.ts): where a synchronous load is not possible (a Worker), the
  // caller awaits loadXWing() first. It loads here, and loading twice is the same answer.
  it("loads X-Wing's code on demand", async () => {
    expect(await loadXWing()).toBe(true);
    expect(await loadXWing()).toBe(true);
  });

  it("has the draft's three vectors, from the draft named", () => {
    expect(XW.source).toBe("https://www.ietf.org/archive/id/draft-connolly-cfrg-xwing-kem-11.txt");
    expect(XW.vectors).toHaveLength(3);
  });

  for (const [i, v] of XW.vectors.entries()) {
    it(`vector ${i + 1}: key generation, encapsulation and decapsulation give the draft's bytes`, () => {
      const { publicKey, secretKey } = X_WING.keygen(h(v.seed));
      expect(x(secretKey)).toBe(v.sk);
      expect(x(publicKey)).toBe(v.pk);
      const { enc, sharedSecret } = X_WING.encap(h(v.pk), h(v.eseed));
      expect(x(enc)).toBe(v.ct);
      expect(x(sharedSecret)).toBe(v.ss);
      expect(x(X_WING.decap(h(v.ct), h(v.sk), h(v.pk)))).toBe(v.ss);
    });

    it(`vector ${i + 1}: the combiner, recomputed from ML-KEM-768 and X25519, is SHA3-256(ss_M || ss_X || ct_X || pk_X || "\\.//^\\")`, () => {
      // draft section 5.2: expandDecapsulationKey; section 5.3: Combiner; section 5.5: Decapsulate.
      const expanded = new Uint8Array(createHash("shake256", { outputLength: 96 }).update(h(v.sk)).digest());
      const mlkem = ml_kem768.keygen(expanded.subarray(0, 64));
      const skX = expanded.subarray(64, 96);
      const pkX = x25519.getPublicKey(skX);
      expect(x(mlkem.publicKey) + x(pkX)).toBe(v.pk);
      const ct = h(v.ct);
      const ssM = ml_kem768.decapsulate(ct.subarray(0, 1088), mlkem.secretKey);
      const ctX = ct.subarray(1088, 1120);
      const ssX = x25519.getSharedSecret(skX, ctX);
      const label = h("5c2e2f2f5e5c");
      expect(new TextDecoder().decode(label)).toBe("\\.//^\\");
      const ss = createHash("sha3-256").update(ssM).update(ssX).update(ctX).update(pkX).update(label).digest("hex");
      expect(ss).toBe(v.ss);
    });
  }

  it("refuses inputs of the wrong length instead of guessing", () => {
    const v = XW.vectors[0]!;
    expect(() => X_WING.keygen(h(v.seed).subarray(1))).toThrow(/X-Wing seed is 31 bytes, not 32/);
    expect(() => X_WING.encap(h(v.pk).subarray(1), h(v.eseed))).toThrow(/public key is 1215 bytes/);
    expect(() => X_WING.decap(h(v.ct).subarray(1), h(v.sk), h(v.pk))).toThrow(/ciphertext is 1119 bytes/);
  });

  it("a ciphertext with one bit changed decapsulates to another secret (implicit rejection), never to the same", () => {
    const v = XW.vectors[1]!;
    for (const at of [0, 500, 1087, 1088, 1119]) {
      const ct = h(v.ct);
      ct[at]! ^= 1;
      expect(x(X_WING.decap(ct, h(v.sk), h(v.pk)))).not.toBe(v.ss);
    }
  });
});

describe("HPKE (RFC 9180) with X-Wing: draft-ietf-hpke-pq-05, appendix A.5, byte for byte", () => {
  const s = A5.setup;

  it("is the X-Wing codepoint 0x647a with HKDF-SHA256, base mode", () => {
    expect(A5.source).toBe("https://www.ietf.org/archive/id/draft-ietf-hpke-pq-05.txt");
    expect([s.mode, s.kem_id, s.kdf_id, s.aead_id]).toEqual([0, KEM_X_WING, KDF_HKDF_SHA256, AEAD_CHACHA20_POLY1305]);
  });

  it("the recipient key, the encapsulation, the shared secret, the key, the base nonce and the exporter secret", () => {
    expect(x(X_WING.keygen(h(s.skRm)).publicKey)).toBe(s.pkRm);
    const { enc, sharedSecret } = X_WING.encap(h(s.pkRm), h(s.ikmE));
    expect(x(enc)).toBe(s.enc);
    expect(x(sharedSecret)).toBe(s.shared_secret);
    expect(x(X_WING.decap(h(s.enc), h(s.skRm), h(s.pkRm)))).toBe(s.shared_secret);
    const ks = keySchedule(hpkeSuiteId(s.kem_id, s.kdf_id, s.aead_id), h(s.shared_secret), h(s.info));
    expect({ key: x(ks.key), base_nonce: x(ks.baseNonce), exporter_secret: x(ks.exporterSecret) }).toEqual({ key: s.key, base_nonce: s.base_nonce, exporter_secret: s.exporter_secret });
  });

  it("its encryptions (ChaCha20Poly1305 here only to match the vector; Purser seals with AES-256-GCM)", () => {
    const ks = keySchedule(hpkeSuiteId(s.kem_id, s.kdf_id, s.aead_id), h(s.shared_secret), h(s.info));
    for (const e of A5.encryptions) {
      const nonce = new Uint8Array(ks.baseNonce);
      nonce[11]! ^= e.seq;
      expect(x(nonce)).toBe(e.nonce);
      const c = createCipheriv("chacha20-poly1305", ks.key, nonce, { authTagLength: 16 });
      c.setAAD(h(e.aad));
      expect(x(Buffer.concat([c.update(h(e.pt)), c.final(), c.getAuthTag()]))).toBe(e.ct);
    }
  });

  it("Purser's X-Wing suite is that schedule under suite_id HPKE || 0x647a || 0x0001 || 0x0002 (AES-256-GCM)", () => {
    expect(x(SUITES[SUITE_X_WING]!.suiteId)).toBe(`${Buffer.from("HPKE").toString("hex")}647a00010002`);
    expect(AEAD_AES_256_GCM).toBe(2);
  });
});

/** A test stand-in for the second-family slot: ML-KEM-1024 under the slot's id. NOT a second family (it is a lattice
 *  too); it only lets the two-family construction, its combiner and its refusals run. */
const STAND_IN: Kem = {
  id: "hqc-256",
  families: ["test stand-in: ML-KEM-1024 (module lattice), not a second family"],
  publicKeyBytes: 1568, secretKeyBytes: 3168, encBytes: 1568, seedBytes: 64, encapRandomBytes: 32,
  keygen: (seed) => ml_kem1024.keygen(seed),
  encap: (pk, r) => { const o = ml_kem1024.encapsulate(pk, r); return { enc: o.cipherText, sharedSecret: o.sharedSecret }; },
  decap: (enc, sk) => ml_kem1024.decapsulate(enc, sk),
};
const TWO: SuiteOptions = { allowedSuites: [SUITE_X_WING, SUITE_TWO_FAMILY], secondFamily: { "hqc-256": STAND_IN } };

const input = (o: Partial<SealInput> = {}): SealInput => ({ plaintext: new TextEncoder().encode('{"iban":"DE89 3704 0044 0532 0130 00","amount_cents":185000}'), tenant: "co_northwind", purpose: "audit-pack", contentType: "application/json", now: new Date("2026-12-04T09:00:00.000Z"), ...o });
const expectOf = { tenant: "co_northwind", purpose: "audit-pack" } as const;

/** The envelope with its header changed by `f` (re-framed with the right length, still canonical). */
function rewriteHeader(sealed: Uint8Array, f: (hd: Record<string, unknown>) => void): Uint8Array {
  const p = parseEnvelope(sealed);
  const hd = JSON.parse(JSON.stringify(p.header)) as Record<string, unknown>;
  f(hd);
  const order = ["format", "suite", "tenant", "purpose", "content_type", "created_at", "plaintext_bytes", "recipient", "enc", "salt"];
  const keys = [...order.filter((k) => k in hd), ...Object.keys(hd).filter((k) => !order.includes(k))];
  const text = new TextEncoder().encode(JSON.stringify(Object.fromEntries(keys.map((k) => [k, hd[k]]))));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, text.length);
  return new Uint8Array(Buffer.concat([MAGIC, len, text, p.body]));
}

describe("the envelope: X-Wing to a recipient", () => {
  const alice = generateRecipient();
  const bob = generateRecipient();

  it("round trips, from an empty file to a megabyte, and says what it is in its header", () => {
    for (const n of [0, 1, 4096, 1 << 20]) {
      const plaintext = new Uint8Array(n).map((_, i) => (i * 31) & 0xff);
      const sealed = sealToRecipient(input({ plaintext }), alice);
      const { plaintext: back, header } = openWithRecipient(sealed, alice, expectOf);
      expect(x(back)).toBe(x(plaintext));
      expect(header).toMatchObject({ suite: SUITE_X_WING, tenant: "co_northwind", purpose: "audit-pack", plaintext_bytes: n, recipient: { kid: alice.kid, kems: ["x-wing"] } });
      expect(header.enc).toHaveLength(1);
      expect(sealed.length).toBe(parseEnvelope(sealed).framed.length + n + 16);
    }
  });

  it("two seals of the same file differ (fresh encapsulation each time), and both open", () => {
    const a = sealToRecipient(input(), alice), b = sealToRecipient(input(), alice);
    expect(x(a)).not.toBe(x(b));
    expect(openWithRecipient(b, alice, expectOf).plaintext).toEqual(openWithRecipient(a, alice, expectOf).plaintext);
  });

  it("the plaintext appears nowhere in the envelope", () => {
    const sealed = Buffer.from(sealToRecipient(input(), alice));
    expect(sealed.includes(Buffer.from("DE89"))).toBe(false);
    expect(sealed.includes(Buffer.from("185000"))).toBe(false);
  });

  it("refuses one changed byte anywhere in the ciphertext or its tag", () => {
    const sealed = sealToRecipient(input(), alice);
    const start = parseEnvelope(sealed).framed.length;
    for (const at of [start, start + 10, sealed.length - 17, sealed.length - 1]) {
      const t = new Uint8Array(sealed);
      t[at]! ^= 0x01;
      expect(code(() => openWithRecipient(t, alice, expectOf))).toBe("decrypt_failed");
    }
    expect(code(() => openWithRecipient(sealed.subarray(0, sealed.length - 1), alice, expectOf))).toBe("decrypt_failed");
  });

  it("refuses a changed KEM ciphertext: in its ML-KEM part and in its X25519 part", () => {
    const sealed = sealToRecipient(input(), alice);
    for (const at of [5, 1100]) {
      const t = rewriteHeader(sealed, (hd) => {
        const e = (hd.enc as { value: string }[])[0]!;
        const b = Buffer.from(e.value, "base64url");
        b[at]! ^= 0x01;
        e.value = b.toString("base64url");
      });
      expect(code(() => openWithRecipient(t, alice, expectOf))).toBe("decrypt_failed");
    }
  });

  it("refuses a changed header (the additional data): the time, the content type, the length it claims", () => {
    const sealed = sealToRecipient(input(), alice);
    expect(code(() => openWithRecipient(rewriteHeader(sealed, (hd) => { hd.created_at = "2026-12-05T09:00:00.000Z"; }), alice, expectOf))).toBe("decrypt_failed");
    expect(code(() => openWithRecipient(rewriteHeader(sealed, (hd) => { hd.content_type = "text/plain"; }), alice, expectOf))).toBe("decrypt_failed");
    expect(code(() => openWithRecipient(rewriteHeader(sealed, (hd) => { hd.plaintext_bytes = 1; }), alice, expectOf))).toBe("decrypt_failed");
  });

  it("a tenant or purpose rewritten in the header: refused as not the caller's, and, if the caller asks for it, does not open", () => {
    const sealed = sealToRecipient(input(), alice);
    const other = rewriteHeader(sealed, (hd) => { hd.tenant = "co_other"; });
    expect(code(() => openWithRecipient(other, alice, expectOf))).toBe("tenant_mismatch");
    expect(code(() => openWithRecipient(other, alice, { ...expectOf, tenant: "co_other" }))).toBe("decrypt_failed");
    const asEvidence = rewriteHeader(sealed, (hd) => { hd.purpose = "evidence"; });
    expect(code(() => openWithRecipient(asEvidence, alice, expectOf))).toBe("purpose_mismatch");
    expect(code(() => openWithRecipient(asEvidence, alice, { ...expectOf, purpose: "evidence" }))).toBe("decrypt_failed");
    expect(code(() => openWithRecipient(sealed, alice, { ...expectOf, tenant: "co_other" }))).toBe("tenant_mismatch");
  });

  it("refuses the wrong recipient, also when the header is rewritten to name it", () => {
    const sealed = sealToRecipient(input(), alice);
    expect(code(() => openWithRecipient(sealed, bob, expectOf))).toBe("wrong_recipient");
    const renamed = rewriteHeader(sealed, (hd) => { (hd.recipient as { kid: string }).kid = bob.kid; });
    expect(code(() => openWithRecipient(renamed, bob, expectOf))).toBe("decrypt_failed");
  });

  it("refuses what is not an envelope: no magic, a cut frame, a non-canonical or unknown header", () => {
    const sealed = sealToRecipient(input(), alice);
    const noMagic = new Uint8Array(sealed);
    noMagic[0] = 0x50;
    expect(code(() => openWithRecipient(noMagic, alice, expectOf))).toBe("malformed");
    expect(code(() => openWithRecipient(sealed.subarray(0, 40), alice, expectOf))).toBe("malformed");
    // The same header with a space after the first colon: valid JSON, not the canonical bytes that were authenticated.
    const p = parseEnvelope(sealed);
    const text = Buffer.from(p.framed.subarray(MAGIC.length + 4)).toString("utf8").replace('"format":', '"format": ');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(Buffer.byteLength(text));
    expect(code(() => openWithRecipient(new Uint8Array(Buffer.concat([MAGIC, len, Buffer.from(text), p.body])), alice, expectOf))).toBe("malformed");
    expect(code(() => openWithRecipient(rewriteHeader(sealed, (hd) => { hd.note = "please also send it to x"; }), alice, expectOf))).toBe("malformed");
    expect(code(() => openWithRecipient(rewriteHeader(sealed, (hd) => { hd.purpose = "anything"; }), alice, expectOf))).toBe("malformed");
  });

  it("refuses to seal with a bad key file or bad inputs", () => {
    expect(code(() => sealToRecipient(input(), { ...alice, kid: bob.kid }))).toBe("bad_key");
    expect(code(() => sealToRecipient(input(), { ...alice, publicKey: alice.publicKey.subarray(1) }))).toBe("bad_key");
    expect(code(() => sealToRecipient(input({ tenant: "co northwind" }), alice))).toBe("malformed");
    expect(code(() => sealToRecipient(input({ contentType: "Application/JSON" }), alice))).toBe("malformed");
  });
});

describe("recipient key files", () => {
  const r = generateRecipient();

  it("round trip through their text, and the secret key gives its public key again", () => {
    expect(parsePublicKeyFile(publicKeyFile(r))).toEqual({ suite: r.suite, kems: r.kems, kid: r.kid, publicKey: r.publicKey });
    expect(parseSecretKeyFile(secretKeyFile(r))).toEqual(r);
    expect(publicKeyFile(r)).not.toContain(Buffer.from(r.secretKey).toString("base64url"));
  });

  it("refuse a changed key id, another key's secret, a wrong length, and what is not a key file", () => {
    const other = generateRecipient();
    const pub = JSON.parse(publicKeyFile(r)) as Record<string, unknown>;
    expect(code(() => parsePublicKeyFile(JSON.stringify({ ...pub, kid: other.kid })))).toBe("bad_key");
    expect(code(() => parsePublicKeyFile(JSON.stringify({ ...pub, public_key: Buffer.from(r.publicKey.subarray(1)).toString("base64url") })))).toBe("bad_key");
    expect(code(() => parsePublicKeyFile(JSON.stringify({ ...pub, extra: 1 })))).toBe("bad_key");
    expect(code(() => parsePublicKeyFile("not json"))).toBe("bad_key");
    const sec = JSON.parse(secretKeyFile(r)) as Record<string, unknown>;
    expect(code(() => parseSecretKeyFile(JSON.stringify({ ...sec, secret_key: Buffer.from(other.secretKey).toString("base64url") })))).toBe("bad_key");
  });

  it("a local key: 64 hex or 43 base64url characters, and not a repeated byte", () => {
    expect(parseLocalKey("0123456789abcdef".repeat(4))).toHaveLength(32);
    expect(parseLocalKey(Buffer.from(new Uint8Array(32).map((_, i) => 7 + i)).toString("base64url"))).toHaveLength(32);
    expect(code(() => parseLocalKey("00".repeat(32)))).toBe("bad_key");
    expect(code(() => parseLocalKey("ab".repeat(16)))).toBe("bad_key");
  });
});

describe("the envelope: the owner's local key (ledger backups at rest)", () => {
  const key = h("f".repeat(8) + "0123456789abcdef".repeat(3) + "a".repeat(8));
  const other = h("1".repeat(8) + "0123456789abcdef".repeat(3) + "b".repeat(8));
  const backup = input({ purpose: "ledger-backup", tenant: "runner", contentType: "application/vnd.sqlite3" });
  const exp = { tenant: "runner", purpose: "ledger-backup" } as const;

  it("round trips; a fresh salt each time, so no two envelopes share a key", () => {
    const a = sealWithLocalKey(backup, key), b = sealWithLocalKey(backup, key);
    expect(parseEnvelope(a).header.salt).not.toBe(parseEnvelope(b).header.salt);
    expect(openWithLocalKey(a, key, exp).plaintext).toEqual(backup.plaintext);
    expect(parseEnvelope(a).header).toMatchObject({ suite: SUITE_LOCAL, recipient: { kid: localKid(key), kems: [] }, enc: [] });
  });

  it("refuses another key, a changed salt or body, and a recipient key", () => {
    const sealed = sealWithLocalKey(backup, key);
    expect(code(() => openWithLocalKey(sealed, other, exp))).toBe("wrong_recipient");
    const salted = rewriteHeader(sealed, (hd) => { const b = Buffer.from(hd.salt as string, "base64url"); b[0]! ^= 1; hd.salt = b.toString("base64url"); });
    expect(code(() => openWithLocalKey(salted, key, exp))).toBe("decrypt_failed");
    const t = new Uint8Array(sealed);
    t[t.length - 20]! ^= 1;
    expect(code(() => openWithLocalKey(t, key, exp))).toBe("decrypt_failed");
    expect(code(() => openWithRecipient(sealed, generateRecipient(), exp))).toBe("wrong_recipient");
    expect(code(() => openWithLocalKey(sealToRecipient(backup, generateRecipient()), key, exp))).toBe("wrong_recipient");
  });
});

describe("two families: X-Wing AND a second KEM, so both must be broken", () => {
  it("the shared secret is a KDF over both secrets, both ciphertexts and both public keys", () => {
    const kem = combineFamilies(X_WING, STAND_IN);
    expect([kem.id, kem.publicKeyBytes, kem.encBytes]).toEqual(["x-wing+hqc-256", 1216 + 1568, 1120 + 1568]);
    const { publicKey, secretKey } = kem.keygen(new Uint8Array(96).fill(3).map((b, i) => b ^ i));
    const r = new Uint8Array(96).map((_, i) => i);
    const { enc, sharedSecret } = kem.encap(publicKey, r);
    expect(x(kem.decap(enc, secretKey, publicKey))).toBe(x(sharedSecret));
    // Neither part's secret alone is the combined one.
    const xw = X_WING.encap(publicKey.subarray(0, 1216), r.subarray(0, 64));
    expect(x(xw.enc)).toBe(x(enc.subarray(0, 1120)));
    expect(x(xw.sharedSecret)).not.toBe(x(sharedSecret));
    // The right X-Wing half and the wrong second half (or the reverse) give another secret.
    const other = kem.keygen(new Uint8Array(96).fill(9).map((b, i) => b ^ i));
    const mixed1 = new Uint8Array([...secretKey.subarray(0, 32), ...other.secretKey.subarray(32)]);
    const mixed2 = new Uint8Array([...other.secretKey.subarray(0, 32), ...secretKey.subarray(32)]);
    expect(x(kem.decap(enc, mixed1, publicKey))).not.toBe(x(sharedSecret));
    expect(x(kem.decap(enc, mixed2, publicKey))).not.toBe(x(sharedSecret));
  });

  it("round trips under the two-family suite when a second KEM is given (a test stand-in here)", () => {
    const r = generateRecipient(SUITE_TWO_FAMILY, TWO);
    expect(r.kems).toEqual(["x-wing", "hqc-256"]);
    const sealed = sealToRecipient(input(), r, TWO);
    const { header, plaintext } = openWithRecipient(sealed, r, { ...expectOf, suite: SUITE_TWO_FAMILY }, TWO);
    expect(plaintext).toEqual(input().plaintext);
    expect(header.enc.map((e) => [e.kem, Buffer.from(e.value, "base64url").length])).toEqual([["x-wing", 1120], ["hqc-256", 1568]]);
  });

  it("an archive whose second-family key is wrong does not open, though its X-Wing key is right", () => {
    const r = generateRecipient(SUITE_TWO_FAMILY, TWO);
    const other = generateRecipient(SUITE_TWO_FAMILY, TWO);
    const sealed = sealToRecipient(input(), r, TWO);
    const forged: RecipientSecret = { ...r, secretKey: new Uint8Array([...r.secretKey.subarray(0, 32), ...other.secretKey.subarray(32)]) };
    expect(code(() => openWithRecipient(sealed, forged, expectOf, TWO))).toBe("decrypt_failed");
  });

  it("refuses a downgrade: claims two families and carries one, or claims X-Wing alone, or is opened where two are expected", () => {
    const r = generateRecipient(SUITE_TWO_FAMILY, TWO);
    const sealed = sealToRecipient(input(), r, TWO);
    const oneCarried = rewriteHeader(sealed, (hd) => { hd.enc = (hd.enc as unknown[]).slice(0, 1); });
    expect(code(() => openWithRecipient(oneCarried, r, expectOf, TWO))).toBe("downgrade");
    const shortHqc = rewriteHeader(sealed, (hd) => { const e = (hd.enc as { value: string }[])[1]!; e.value = e.value.slice(0, 100); });
    expect(code(() => openWithRecipient(shortHqc, r, expectOf, TWO))).toBe("downgrade");
    const relabelled = rewriteHeader(sealed, (hd) => { hd.suite = SUITE_X_WING; hd.enc = (hd.enc as unknown[]).slice(0, 1); (hd.recipient as { kems: string[] }).kems = ["x-wing"]; });
    expect(code(() => openWithRecipient(relabelled, r, { ...expectOf, suite: SUITE_TWO_FAMILY }, TWO))).toBe("suite_mismatch");
    expect(code(() => openWithRecipient(relabelled, r, expectOf, TWO))).toBe("bad_key");
    const xOnly = generateRecipient();
    expect(code(() => openWithRecipient(sealToRecipient(input(), xOnly), xOnly, { ...expectOf, suite: SUITE_TWO_FAMILY }))).toBe("suite_mismatch");
    // An X-Wing recipient key offered to the two-family suite is not sealed to.
    expect(code(() => sealToRecipient(input(), { ...xOnly, suite: SUITE_TWO_FAMILY }, TWO))).toBe("bad_key");
  });
});

describe("the kill switch (src/config/cryptoAgility.ts) and what is not available", () => {
  it("lists X-Wing and the local key, not the two-family suite; every listed suite is one Purser knows", () => {
    expect(PQ_ENCRYPTION_ALLOWED_SUITES).toEqual([SUITE_X_WING, SUITE_LOCAL]);
    for (const s of PQ_ENCRYPTION_ALLOWED_SUITES) expect(Object.keys(SUITES)).toContain(s);
    expect(PQ_ENCRYPTION_ALLOWED_SUITES).not.toContain(SUITE_TWO_FAMILY);
  });

  it("refuses the two-family suite today, saying why HQC is not available", () => {
    expect(SECOND_FAMILY_KEMS).toEqual({});
    expect(() => generateRecipient(SUITE_TWO_FAMILY)).toThrow(/suite_disabled.*hqc-256: this id is kept for HQC as FIPS 207 will standardise it.*no HQC implementation for JavaScript that Purser can hold to a standard/);
    const r = generateRecipient(SUITE_TWO_FAMILY, TWO);
    expect(code(() => sealToRecipient(input(), r))).toBe("suite_disabled");
    const sealed = sealToRecipient(input(), r, TWO);
    expect(code(() => openWithRecipient(sealed, r, expectOf))).toBe("suite_disabled");
    // Listed but with no implementation: unavailable, with the reason.
    expect(() => resolveSuite(SUITE_TWO_FAMILY, { allowedSuites: [SUITE_TWO_FAMILY] })).toThrow(/suite_unavailable.*FIPS 207 is not published/);
    expect(UNAVAILABLE["classic-mceliece"]).toMatch(/BSI/);
  });

  it("refuses a suite the switch no longer lists, on sealing and on opening, fail closed", () => {
    const r = generateRecipient();
    const sealed = sealToRecipient(input(), r);
    expect(code(() => openWithRecipient(sealed, r, expectOf, { allowedSuites: [SUITE_LOCAL] }))).toBe("suite_disabled");
    expect(code(() => sealToRecipient(input(), r, { allowedSuites: [] }))).toBe("suite_disabled");
    expect(code(() => sealWithLocalKey(input(), h("0123456789abcdef".repeat(4)), { allowedSuites: [SUITE_X_WING] }))).toBe("suite_disabled");
  });

  it("refuses a suite it does not know, whatever the switch says", () => {
    const r = generateRecipient();
    const sealed = rewriteHeader(sealToRecipient(input(), r), (hd) => { hd.suite = "purser.pqenc/rsa-oaep/v1"; });
    expect(code(() => openWithRecipient(sealed, r, expectOf, { allowedSuites: ["purser.pqenc/rsa-oaep/v1"] }))).toBe("suite_unknown");
    expect(code(() => resolveSuite("__proto__"))).toBe("suite_unknown");
  });
});
