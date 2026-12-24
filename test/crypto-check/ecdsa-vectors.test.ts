// C2SP Wycheproof's ECDSA P-256 / SHA-256 vectors against the functions of ./es256Verifiers.ts,
// not against the library under it: each case's signature bytes go through the product's own parsing, inside a passkey
// assertion that is otherwise right (./es256Verifiers.ts; ./wycheproof.ts movedKey says how a published case is put to a
// verifier that computes its own message). The verdict must be Wycheproof's.
//
//   DER (ecdsa_secp256r1_sha256)      484 cases: 174 valid, 310 invalid.
//   r || s (..._p1363)                262 cases, for what verifies r || s: the phone's check of the runner's signature.
//                                     The 64-byte ones, in canonical DER, also go to the same functions.
import { describe, expect, it } from "vitest";
import { createPublicKey, verify } from "node:crypto";
import { canonicalize, verifyRunnerSignature } from "../../src/approve/client.js";
import { isCanonicalEcdsaDer } from "../../src/crypto/derSignature.js";
import { DECIDING, type Es256Verifier } from "./es256Verifiers.js";
import { b64u, derOf, hex, movedKey, rCandidates, read, spkiOf, type EcdsaGroup, type VectorFile } from "./wycheproof.js";

const DER = read<VectorFile<EcdsaGroup>>("ecdsa_secp256r1_sha256.json").testGroups;
const RAW = read<VectorFile<EcdsaGroup>>("ecdsa_secp256r1_sha256_p1363.json").testGroups;

/** Runs every case; returns how many of each verdict ran and the cases whose answer is not Wycheproof's. */
async function run(v: Es256Verifier, groups: EcdsaGroup[], form: "der" | "raw") {
  const n = { valid: 0, invalid: 0 }, wrong: string[] = [];
  for (const g of groups) {
    for (const t of g.tests) {
      let sig = hex(t.sig);
      if (form === "raw") {
        if (sig.length !== 64) continue; // r || s of another size has no r and s to encode
        sig = derOf(sig);
      }
      let accepted = false;
      for (const r of rCandidates(g, t, form)) accepted = (await v.accepts(movedKey(hex(g.publicKey.uncompressed), r, hex(t.msg), v.signed), sig)) || accepted;
      n[t.result === "valid" ? "valid" : "invalid"]++;
      if (accepted !== (t.result === "valid")) wrong.push(`tcId ${t.tcId} (${t.comment}): ${accepted ? "accepted" : "refused"}, Wycheproof says ${t.result}`);
    }
  }
  return { n, wrong };
}

describe("the moved key keeps a case's verdict", () => {
  it("node:crypto answers the same for the published key and message as for the moved key and another message", () => {
    const other = Buffer.from("another message");
    for (const g of RAW) {
      for (const t of g.tests.filter((x) => hex(x.sig).length === 64)) {
        const key = (p: Uint8Array) => ({ key: createPublicKey({ key: Buffer.from(spkiOf(p)), format: "der", type: "spki" }), dsaEncoding: "ieee-p1363" as const });
        const pub = hex(g.publicKey.uncompressed), moved = movedKey(pub, rCandidates(g, t, "raw")[0]!, hex(t.msg), other);
        expect([verify("sha256", hex(t.msg), key(pub), hex(t.sig)), verify("sha256", other, key(moved), hex(t.sig))], `tcId ${t.tcId}`).toEqual([t.result === "valid", t.result === "valid"]);
      }
    }
  });
});

describe("DER vectors: approval, the execution guard, sign-in, the notary, the receipt check, the second proof verifier", () => {
  it.each(DECIDING)("$name gives Wycheproof's verdict on all 484", { timeout: 60_000 }, async (v) => {
    expect(await run(v, DER, "der")).toEqual({ n: { valid: 174, invalid: 310 }, wrong: [] });
  });

  it("the canonical-DER check passes every valid signature and none of the cases that alter only its encoding", () => {
    const encoding = new Set(["BerEncodedSignature", "InvalidEncoding", "MissingZero"]);
    let refused = 0;
    for (const t of DER.flatMap((g) => g.tests)) {
      if (t.result === "valid") expect(isCanonicalEcdsaDer(hex(t.sig)), `tcId ${t.tcId}`).toBe(true);
      else if (t.flags.some((f) => encoding.has(f))) { refused++; expect(isCanonicalEcdsaDer(hex(t.sig)), `tcId ${t.tcId} (${t.comment})`).toBe(false); }
    }
    expect(refused).toBe(100);
  });
});

describe("r || s vectors", () => {
  it.each(DECIDING)("$name, given r and s in DER", { timeout: 60_000 }, async (v) => {
    const r = await run(v, RAW, "raw");
    expect(r.wrong).toEqual([]);
    expect(r.n.valid).toBe(173);
    expect(r.n.invalid).toBeGreaterThan(60);
  });

  it("the phone's check of the runner's signature (src/approve/client.ts), all 262, the wrong sizes included", { timeout: 60_000 }, async () => {
    const a = { proposals: [], names: {}, passkey: null, policy: {}, ledger_seq: 1 }, signed = new TextEncoder().encode(canonicalize(a));
    let n = 0;
    for (const g of RAW) {
      for (const t of g.tests) {
        let ok = false;
        for (const r of rCandidates(g, t, "raw")) {
          const key = b64u(spkiOf(movedKey(hex(g.publicKey.uncompressed), r, hex(t.msg), signed)));
          ok = (await verifyRunnerSignature({ ...a, signature: { sig: b64u(hex(t.sig)) } }, key)) || ok;
        }
        expect(ok, `tcId ${t.tcId} (${t.comment})`).toBe(t.result === "valid");
        n++;
      }
    }
    expect(n).toBe(262);
  });
});
