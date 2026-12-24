// C2SP Wycheproof's Ed25519 and RSASSA-PKCS1-v1_5 (2048, SHA-256) vectors.
//
// Ed25519 is always one half of a pair here (with ML-DSA) or a pinned key's signature. The product calls three
// verifiers: node:crypto (a JWK key, as the notary, the checkpoints and the witnesses build it), WebCrypto (browser
// pages, offers) and @noble/curves (the Worker's composite signatures). They must all give Wycheproof's verdict, and so
// must hybridVerifies, whose other half is right in every case, so only the Ed25519 half decides.
// Wycheproof marks a key of small or mixed order "acceptable": RFC 8032 lets a verifier take it or not, so no verdict is
// held there but one: a strict check (zip215: false, as Roughtime and the second channel ask) refuses small-order keys.
//
// RS256 is a passkey algorithm and OIDC's: node:crypto and WebCrypto, the two the product calls.
import { createPublicKey, verify } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vitest";
import { hybridVerifies } from "../../src/crypto/pqChannelAuth.js";
import { verifyEd25519 } from "../../src/crypto/frost/frost.js";
import { b64u, hex, read, type Case, type VectorFile } from "./wycheproof.js";

interface Signed extends Case { msg: string; sig: string }
const ED = read<VectorFile<{ publicKey: { pk: string }; tests: Signed[] }>>("ed25519.json").testGroups;
const RSA = read<VectorFile<{ publicKeyDer: string; tests: Signed[] }>>("rsa_signature_2048_sha256.json").testGroups;
type Verify = (pub: Uint8Array<ArrayBuffer>, msg: Uint8Array<ArrayBuffer>, sig: Uint8Array<ArrayBuffer>) => boolean | Promise<boolean>;
/** As every caller does: a verifier that throws has not verified. */
const orNo = (f: Verify): Verify => async (p, m, s) => { try { return await f(p, m, s); } catch { return false; } };

const CONTEXT = "purser.crypto-check/v1", pq = ml_dsa65.keygen(new Uint8Array(32).fill(7));
const VERIFIERS: [string, Verify][] = [
  ["node:crypto, a JWK key", orNo((p, m, s) => verify(null, m, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b64u(p) }, format: "jwk" }), s))],
  ["WebCrypto", orNo(async (p, m, s) => crypto.subtle.verify("Ed25519", await crypto.subtle.importKey("raw", p, "Ed25519", false, ["verify"]), s, m))],
  ["@noble/curves", orNo((p, m, s) => ed25519.verify(s, m, p))],
  ["@noble/curves, strict", orNo((p, m, s) => ed25519.verify(s, m, p, { zip215: false }))],
  ["the threshold signer's check (src/crypto/frost/frost.ts)", (p, m, s) => verifyEd25519(s, m, p)],
  ["hybridVerifies (src/crypto/pqChannelAuth.ts), its ML-DSA half right", (p, m, s) =>
    hybridVerifies({ ed25519: b64u(s), ml_dsa_65: b64u(ml_dsa65.sign(m, pq.secretKey, { context: new TextEncoder().encode(CONTEXT) })) }, m, { ed25519: b64u(p), ml_dsa_65: b64u(pq.publicKey) }, CONTEXT)],
];

describe("Ed25519", () => {
  it.each(VERIFIERS)("%s: 117 valid, 64 invalid", { timeout: 60_000 }, async (_name, f) => {
    const n = { valid: 0, invalid: 0, acceptable: 0 };
    for (const g of ED) {
      for (const t of g.tests) {
        n[t.result]++;
        if (t.result !== "acceptable") expect(await f(hex(g.publicKey.pk), hex(t.msg), hex(t.sig)), `tcId ${t.tcId} (${t.comment})`).toBe(t.result === "valid");
      }
    }
    expect(n).toEqual({ valid: 117, invalid: 64, acceptable: 29 });
  });

  it("a strict check refuses every small-order key", async () => {
    const strict = VERIFIERS[3]![1];
    const small = ED.flatMap((g) => g.tests.filter((t) => t.flags.includes("SmallOrderPublicKey")).map((t) => ({ pk: g.publicKey.pk, t })));
    expect(small.length).toBe(8);
    for (const { pk, t } of small) expect(await strict(hex(pk), hex(t.msg), hex(t.sig)), `tcId ${t.tcId}`).toBe(false);
  });
});

describe("RS256", () => {
  it("node:crypto and WebCrypto: the 9 valid pass; the 249 invalid and the one with no NULL parameter are refused", async () => {
    let passed = 0, refused = 0;
    for (const g of RSA) {
      const spki = hex(g.publicKeyDer), key = createPublicKey({ key: Buffer.from(spki), format: "der", type: "spki" });
      const web = await crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      for (const t of g.tests) {
        const want = t.result === "valid";
        expect(verify("sha256", hex(t.msg), key, hex(t.sig)), `node, tcId ${t.tcId} (${t.comment})`).toBe(want);
        expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", web, hex(t.sig), hex(t.msg)), `WebCrypto, tcId ${t.tcId} (${t.comment})`).toBe(want);
        if (want) passed++; else refused++;
      }
    }
    expect([passed, refused]).toEqual([9, 250]);
  });
});
