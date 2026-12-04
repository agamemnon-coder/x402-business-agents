// purser-pq-webauthn against official ML-DSA test vectors, through its own path: each public key is wrapped in a COSE
// AKP key (RFC 9964), parsed by parseCosePublicKey and checked with verifySignature (pure ML-DSA, empty context), as a
// WebAuthn assertion's signature is. The vectors are the repository's committed selection (test/fixtures/pq-vectors/,
// provenance.json says where each came from and its SHA-256; docs/security/pq-assurance.md).
//
//   C2SP Wycheproof mldsa_{44,65,87}_verify: every case without a context must give Wycheproof's verdict: "valid"
//     verifies, "invalid" is refused (a wrong signature, a public key of the wrong size). Cases with a non-empty
//     context are counted apart: RFC 9964 signs with the empty context, so this API has no way to pass one.
//   NIST ACVP ML-DSA sigVer, external interface, pure: every case is over a non-empty context except one, so every
//     case must be refused here, the ones ACVP marks as passing included (they verify only under their context,
//     checked with @noble/post-quantum directly): a signature made for another context is not a WebAuthn signature.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vitest";
import { PqWebAuthnError, parseCosePublicKey, verifySignature } from "../src/index.js";

const FIX = resolve(import.meta.dirname, "../../../test/fixtures/pq-vectors");
const read = <T>(f: string): T => JSON.parse(readFileSync(resolve(FIX, f), "utf8")) as T;
const hex = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, "hex"));
const ALG = { "ML-DSA-44": -48, "ML-DSA-65": -49, "ML-DSA-87": -50 } as const;
const NOBLE = { "ML-DSA-44": ml_dsa44, "ML-DSA-65": ml_dsa65, "ML-DSA-87": ml_dsa87 } as const;
type Set = keyof typeof ALG;

/** A COSE AKP key {1: 7, 3: alg, -1: pub} in CBOR, whatever the length of pub (a wrong one must be refused). */
function cose(alg: number, pub: Uint8Array): Uint8Array {
  return Uint8Array.from([0xa3, 0x01, 0x07, 0x03, 0x38, -1 - alg, 0x20, 0x59, pub.length >> 8, pub.length & 0xff, ...pub]);
}

/** true if the package verifies it; false if it refuses the key or the signature. */
async function accepts(set: Set, pub: Uint8Array, msg: Uint8Array, sig: Uint8Array): Promise<boolean> {
  let key;
  try {
    key = parseCosePublicKey(cose(ALG[set], pub));
  } catch (e) {
    expect(e).toBeInstanceOf(PqWebAuthnError);
    return false;
  }
  return verifySignature(key, msg, sig);
}

interface WyTest { tcId: number; msg: string; ctx?: string; sig: string; result: "valid" | "invalid" | "acceptable" }
interface WyFile { parameterSet: Set; testGroups: { publicKey: string; tests: WyTest[] }[] }

describe("Wycheproof ML-DSA verify vectors through the COSE key and verifySignature", () => {
  for (const n of [44, 65, 87] as const) {
    it(`mldsa_${n}_verify: every case without a context gets Wycheproof's verdict`, { timeout: 60_000 }, async () => {
      const f = read<WyFile>(`wycheproof-mldsa-${n}-verify.json`);
      const tally = { valid: 0, invalid: 0, withContext: 0 };
      for (const g of f.testGroups) {
        for (const t of g.tests) {
          if (t.ctx) { tally.withContext++; continue; }
          expect(t.result, `tcId ${t.tcId}`).not.toBe("acceptable");
          const got = await accepts(f.parameterSet, hex(g.publicKey), hex(t.msg), hex(t.sig));
          expect(got, `tcId ${t.tcId}`).toBe(t.result === "valid");
          tally[t.result === "valid" ? "valid" : "invalid"]++;
        }
      }
      expect(tally.valid).toBeGreaterThan(0);
      expect(tally.invalid).toBeGreaterThan(50);
    });
  }
});

interface AcvpTest { tcId: number; testPassed: boolean; pk: string; message: string; context: string; signature: string }
interface AcvpFile { testGroups: { parameterSet: Set; signatureInterface: string; preHash?: string; tests: AcvpTest[] }[] }

describe("NIST ACVP ML-DSA sigVer (external, pure): a signature under another context is refused", () => {
  it("refuses every case; the ones ACVP passes verify only with their context", { timeout: 60_000 }, async () => {
    const f = read<AcvpFile>("acvp-ml-dsa-sigver.json");
    let cases = 0, passingUnderContext = 0;
    for (const g of f.testGroups.filter((x) => x.signatureInterface === "external" && x.preHash === "pure")) {
      for (const t of g.tests) {
        cases++;
        expect(await accepts(g.parameterSet, hex(t.pk), hex(t.message), hex(t.signature)), `tcId ${t.tcId}`).toBe(false);
        if (t.testPassed) {
          expect(t.context.length).toBeGreaterThan(0);
          expect(NOBLE[g.parameterSet].verify(hex(t.signature), hex(t.message), hex(t.pk), { context: hex(t.context) })).toBe(true);
          passingUnderContext++;
        }
      }
    }
    expect({ cases, passingUnderContext }).toEqual({ cases: 15, passingUnderContext: 3 });
  });
});
