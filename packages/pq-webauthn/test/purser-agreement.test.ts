// @purser/pq-webauthn is an extracted copy of Purser's post-quantum passkey checks (src/passkey/mlDsa.ts), without
// Purser's coupling (its ledger, its terms, its challenge). This holds the two to the same answers on shared vectors:
// the same COSE keys accepted and refused, the same SPKI bytes, the same signature verdicts, and a passkey made by
// Purser's own test authenticator (test/support/pqAuthenticator.ts) over Purser's approval challenge verifies here.
import { createHash, randomBytes } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { describe, expect, it } from "vitest";
import { mlDsaKeyOf, mlDsaSpki, mlDsaVerifies, ML_DSA_COSE } from "../../../src/passkey/mlDsa.js";
import { challengeFor } from "../../../src/passkey/storedSignature.js";
import { PqAuthenticator, type PqAlg } from "../../../test/support/pqAuthenticator.js";
import { ML_DSA, parseCosePublicKey, PqWebAuthnError, spki, verifyAssertion, verifySignature, type MlDsaPublicKey } from "../src/index.js";

const map = (...e: [number, unknown][]) => new Map<number, unknown>(e);
const VECTORS: [string, Map<number, unknown>][] = [
  ["ML-DSA-44", map([1, 7], [3, -48], [-1, new Uint8Array(1312).fill(1)])],
  ["ML-DSA-65", map([1, 7], [3, -49], [-1, new Uint8Array(1952).fill(2)])],
  ["ML-DSA-87", map([1, 7], [3, -50], [-1, new Uint8Array(2592).fill(3)])],
  ["priv present", map([1, 7], [3, -49], [-1, new Uint8Array(1952)], [-2, new Uint8Array(32)])],
  ["alg -7 on AKP", map([1, 7], [3, -7], [-1, new Uint8Array(1952)])],
  ["no alg", map([1, 7], [-1, new Uint8Array(1952)])],
  ["44 label, 65 size", map([1, 7], [3, -48], [-1, new Uint8Array(1952)])],
  ["87 label, 44 size", map([1, 7], [3, -50], [-1, new Uint8Array(1312)])],
  ["no pub", map([1, 7], [3, -49])],
  ["pub not bytes", map([1, 7], [3, -49], [-1, "x"])],
];

describe("the package and Purser's src/passkey/mlDsa.ts agree", () => {
  it("on which AKP keys are accepted, their parameters and their SPKI bytes", () => {
    for (const [what, m] of VECTORS) {
      const purser = mlDsaKeyOf(m);
      let mine: MlDsaPublicKey | Error;
      try {
        mine = parseCosePublicKey(isoCBOR.encode(m as never)) as MlDsaPublicKey;
      } catch (e) {
        expect(e).toBeInstanceOf(PqWebAuthnError);
        mine = e as Error;
      }
      expect({ what, accepted: !(mine instanceof Error) }).toEqual({ what, accepted: !(purser instanceof Error) });
      if (purser instanceof Error || mine instanceof Error) continue;
      expect({ name: mine.params.name, publicKey: mine.params.publicKey, signature: mine.params.signature, oid: mine.params.oid })
        .toEqual({ name: purser.params.name, publicKey: purser.params.publicKey, signature: purser.params.signature, oid: purser.params.oid });
      expect(Buffer.from(spki(mine)).equals(Buffer.from(mlDsaSpki(purser)))).toBe(true);
    }
    expect(Object.keys(ML_DSA).sort()).toEqual(Object.keys(ML_DSA_COSE).sort());
  });

  it("on signature verdicts: genuine, other data, one bit flipped, cut short (all three levels)", async () => {
    for (const alg of [-48, -49, -50] as PqAlg[]) {
      const a = new PqAuthenticator(alg);
      const cose = isoCBOR.decodeFirst<Map<number, unknown>>(new Uint8Array(a.coseKey()));
      const purser = mlDsaKeyOf(cose);
      if (purser instanceof Error) throw purser;
      const mine = parseCosePublicKey(a.coseKey());
      const data = randomBytes(64);
      const signed = a.sign({ challenge: "AAAA", origin: "https://x.example", rpId: "x.example" });
      const sig = Buffer.from(signed.response.signature, "base64url");
      const msg = Buffer.concat([Buffer.from(signed.response.authenticatorData, "base64url"), createHash("sha256").update(Buffer.from(signed.response.clientDataJSON, "base64url")).digest()]);
      const flipped = Buffer.from(sig);
      flipped[50] = flipped[50]! ^ 1;
      for (const [d, s] of [[msg, sig], [data, sig], [msg, flipped], [msg, sig.subarray(0, sig.length - 1)]] as const) {
        expect({ alg, ok: await verifySignature(mine, d, s) }).toEqual({ alg, ok: mlDsaVerifies(purser, d, s) });
      }
    }
  });

  it("a passkey from Purser's own test authenticator, over Purser's approval challenge, verifies here", async () => {
    const RP = "kit11.example.workers.dev", ORIGIN = `https://${RP}`;
    const a = new PqAuthenticator(-49);
    const challenge = challengeFor("ab".repeat(32));
    const r = a.sign({ challenge, origin: ORIGIN, rpId: RP, counter: 3 });
    const cred = { id: a.credentialId, publicKey: a.coseKey(), signCount: 2 };
    expect(await verifyAssertion(r, cred, { challenge, origin: ORIGIN, rpId: RP })).toMatchObject({ ok: true, algorithm: "ML-DSA-65", newSignCount: 3 });
    // One cent changed is another terms hash, so another challenge: refused.
    expect(await verifyAssertion(r, cred, { challenge: challengeFor("ac".repeat(32)), origin: ORIGIN, rpId: RP })).toMatchObject({ ok: false, code: "challenge-mismatch" });
  });
});
