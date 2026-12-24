// The appliance image's post-quantum signature (scripts/appliance-pq-sign.ts): what it accepts and, above all, what it
// refuses: another key, a changed SHA256SUMS, a release signature (another context), a malformed file. And the two
// things the appliance's OpenSSL relies on: the SubjectPublicKeyInfo encoding (RFC 9909) and the committed known answer.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { slh_dsa_sha2_192s as slh } from "@noble/post-quantum/slh-dsa.js";
import { beforeAll, describe, expect, it } from "vitest";
import {
  ALGORITHM, CONTEXT, fingerprint, formatPublicKey, formatSecretKey, generateKeyPair, knownAnswer, parsePublicKey,
  parseSecretKey, publicKeyOf, signSums, spkiDer, spkiPem, verifySums,
} from "../scripts/appliance-pq-sign.js";
import { signSums as signReleaseSums } from "../scripts/pq-release-sign.js";

// Fixed seeds (3n = 72 bytes) keep key generation deterministic; signing is still hedged. SLH-DSA signing takes
// seconds, so each signature is made once, in beforeAll.
const seed = (b: number) => new Uint8Array(72).fill(b);
const sums = new TextEncoder().encode("0123abcd  purser-appliance_2026.12.04.1.efi\n4567ef01  purser-appliance_2026.12.04.1.image.json\n");
let A: ReturnType<typeof generateKeyPair>, B: ReturnType<typeof generateKeyPair>, sig: string, release: string;
beforeAll(() => {
  A = generateKeyPair(seed(1));
  B = generateKeyPair(seed(2));
  sig = signSums(sums, A.secretKey);
  // The repository's release signature (purser.release-sha256sums/v1) with the same raw key, on purpose.
  release = signReleaseSums(sums, A.secretKey);
  // Two signatures and two keys in plain JavaScript: just under three minutes on a CI runner that shares its cores (24 Dec 2026).
}, 480_000);

describe("appliance image signature", () => {
  it("verifies with the signing key and says what it checked", () => {
    const v = verifySums(sums, sig, A.publicKey);
    expect(v.ok).toBe(true);
    expect(sig).toContain(`context: ${CONTEXT}`);
    expect(sig).toContain(`algorithm: ${ALGORITHM}`);
  });

  it("refuses another key", () => {
    const v = verifySums(sums, sig, B.publicKey);
    expect(v).toMatchObject({ ok: false });
    expect(!v.ok && v.reason).toMatch(/another key/);
  });

  it("refuses a SHA256SUMS with one byte changed", () => {
    const changed = sums.slice();
    changed[0] = changed[0]! ^ 1;
    expect(verifySums(changed, sig, A.publicKey)).toMatchObject({ ok: false });
  });

  it("refuses a file whose signed-sha256 was edited to match (the signature itself decides)", () => {
    const changed = new TextEncoder().encode("ffff  purser-appliance_2026.12.04.1.efi\n");
    const forged = sig.replace(/signed-sha256: \S+/, `signed-sha256: ${createHash("sha256").update(changed).digest("hex")}`);
    const v = verifySums(changed, forged, A.publicKey);
    expect(v).toMatchObject({ ok: false });
    expect(!v.ok && v.reason).toMatch(/does not verify/);
  });

  it("refuses a repository release signature (another context), even under the same key", () => {
    // pq-release-sign.ts signs under purser.release-sha256sums/v1; a key shared by mistake still gives no cross-use.
    expect(verifySums(sums, release, A.publicKey)).toMatchObject({ ok: false });
    // And the raw signature under the release context does not verify under the appliance context.
    const raw = /signature: (\S+)/.exec(release)![1]!;
    const forged = sig.replace(/signature: \S+/, `signature: ${raw}`);
    expect(verifySums(sums, forged, A.publicKey)).toMatchObject({ ok: false });
  });

  it("refuses a malformed or truncated file", () => {
    expect(verifySums(sums, "", A.publicKey)).toMatchObject({ ok: false });
    expect(verifySums(sums, sig.replace("purser-appliance-signature-v1", "purser-release-signature-v1"), A.publicKey)).toMatchObject({ ok: false });
    expect(verifySums(sums, sig.replace(/signature: (\S{20})\S+/, "signature: $1"), A.publicKey)).toMatchObject({ ok: false });
    expect(verifySums(sums, `${sig}context: ${CONTEXT}\n`, A.publicKey)).toMatchObject({ ok: false });
  });
});

describe("keys", () => {
  it("round-trips the key files and never accepts the other tag", () => {
    expect(parsePublicKey(formatPublicKey(A.publicKey))).toEqual(A.publicKey);
    expect(parseSecretKey(formatSecretKey(A.secretKey))).toEqual(A.secretKey);
    expect(publicKeyOf(A.secretKey)).toEqual(A.publicKey);
    expect(() => parsePublicKey(formatSecretKey(A.secretKey))).toThrow();
    expect(() => parsePublicKey(`purser-release-key-v1 ${ALGORITHM} ${Buffer.from(A.publicKey).toString("base64")}`)).toThrow();
  });

  it("encodes the public key as an RFC 9909 SubjectPublicKeyInfo (id-slh-dsa-sha2-192s, no parameters)", () => {
    const der = spkiDer(A.publicKey);
    expect(der.length).toBe(18 + 48);
    // SEQUENCE(64) { SEQUENCE(11) { OID(9) 2.16.840.1.101.3.4.3.22 } BIT STRING(49, 0 unused bits) }
    expect(Buffer.from(der.slice(0, 18)).toString("hex")).toBe("3040300b0609608648016503040316033100");
    expect(der.slice(18)).toEqual(A.publicKey);
    expect(spkiPem(A.publicKey)).toMatch(/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PUBLIC KEY-----\n$/);
    expect(() => spkiDer(A.publicKey.slice(1))).toThrow();
  });

  it("fingerprints a key by the SHA-256 of its bytes", () => {
    expect(fingerprint(A.publicKey)).toBe(createHash("sha256").update(A.publicKey).digest("hex"));
  });
});

describe("the committed known answer (appliance/pins/slh-dsa-kat), which the image build checks with OpenSSL", () => {
  const dir = resolve(import.meta.dirname, "../appliance/pins/slh-dsa-kat");
  const pem = readFileSync(resolve(dir, "public-key.pem"), "utf8");
  const der = Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ""), "base64");
  const publicKey = new Uint8Array(der.subarray(18));
  const message = readFileSync(resolve(dir, "message.txt"));
  const context = readFileSync(resolve(dir, "context.txt"), "utf8");
  const signature = new Uint8Array(Buffer.from(readFileSync(resolve(dir, "signature.b64"), "utf8").trim(), "base64"));

  it("is an SLH-DSA-SHA2-192s signature under the appliance context that verifies", () => {
    expect(context).toBe(CONTEXT);
    expect(Buffer.from(der.subarray(0, 18)).toString("hex")).toBe("3040300b0609608648016503040316033100");
    expect(signature.length).toBe(16224);
    expect(slh.verify(signature, new Uint8Array(message), publicKey, { context: new TextEncoder().encode(context) })).toBe(true);
  });

  it("does not verify a changed message or another context (what the build's OpenSSL check also requires)", () => {
    const changed = new Uint8Array([...message, 0x78]);
    expect(slh.verify(signature, changed, publicKey, { context: new TextEncoder().encode(context) })).toBe(false);
    expect(slh.verify(signature, new Uint8Array(message), publicKey, { context: new TextEncoder().encode("another-context") })).toBe(false);
  });

  it("is made with a test key, never a release key, and a fresh one verifies too", () => {
    expect(message.toString("utf8")).toMatch(/test key only/);
    const k = knownAnswer(seed(3));
    expect(k.context).toBe(CONTEXT);
    const kDer = Buffer.from(k.publicKeyPem.replace(/-----[^-]+-----|\s/g, ""), "base64");
    const ok = slh.verify(new Uint8Array(Buffer.from(k.signatureB64, "base64")), new TextEncoder().encode(k.message),
      new Uint8Array(kDer.subarray(18)), { context: new TextEncoder().encode(CONTEXT) });
    expect(ok).toBe(true);
  }, 360_000);
});
