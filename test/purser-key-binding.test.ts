// The Purser Key's two legs, bound (#378), and its counters and attestation (#322), on the host side
// (src/passkey/purserKeyPair.ts). One press makes an ES256 and an ML-DSA signature over the same challenge,
// SHA-256("purser/approve/v1" || terms_sha256); each leg's signed authenticator data carries the pair hash of both
// (purser-pair), so the verifier takes both or nothing. Refusals first: a missing leg, legs over different challenges,
// swapped keys, a leg of another approval or another key, a counter that did not go up. One case is a recorded output
// of the firmware itself (hardware/purser-key/firmware/purser-key-emulator/tests/vectors/paired-approval.json, written
// by the emulator test the_two_legs_of_an_approval_are_bound_to_each_other); the others are built here, as the
// firmware builds them. No network. Test money only: the terms are fictional.
import { readFileSync } from "node:fs";
import { createHash, generateKeyPairSync, sign as nodeSign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { pairSha256, verifyPurserKeyApproval, verifyPurserKeyAttestation, type PairContext, type PurserKeyPair } from "../src/passkey/purserKeyPair.js";

const sha = (b: Uint8Array | string): Buffer => createHash("sha256").update(b).digest();
const b64u = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
const be32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const ec2 = (x: Uint8Array, y: Uint8Array): string => b64u(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, x], [-3, y]])));
const akp = (pub: Uint8Array, alg = -49): string => b64u(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 7], [3, alg], [-1, pub]])));

// ---- The recorded firmware output ----------------------------------------------------------------------------------

const V = JSON.parse(readFileSync(new URL("../hardware/purser-key/firmware/purser-key-emulator/tests/vectors/paired-approval.json", import.meta.url), "utf8")) as Record<string, string>;
const raw = (k: string): Buffer => Buffer.from(V[k]!, "base64url");
const recordedPair: PurserKeyPair = {
  classical: { id: V.classical_id!, publicKey: ec2(raw("classical_publicKey").subarray(0, 32), raw("classical_publicKey").subarray(32)) },
  pq: { id: V.pq_id!, publicKey: akp(raw("pq_publicKey")) },
};
const recordedCtx = (over: Partial<PairContext> = {}): PairContext => ({
  rpId: V.rpId!, origins: [V.origin!], termsSha256: sha(V.terms!).toString("hex"), pair: recordedPair, last: { classical: 0, pq: 0 }, ...over,
});
const recorded = {
  classical: { id: V.classical_id!, clientDataJSON: V.clientDataJSON!, authenticatorData: V.classical_authenticatorData!, signature: V.classical_signature! },
  pq: { id: V.pq_id!, clientDataJSON: V.clientDataJSON!, authenticatorData: V.pq_authenticatorData!, signature: V.pq_signature! },
};

// ---- A device built here, signing as the firmware does (purser-key-core approval::Confirmed::messages) -------------

const RP = "purser.example";
const ORIGIN = "https://purser.example";
const termsHash = (proposal: string, amount = "1850.00"): string =>
  sha(JSON.stringify({ amount, currency: "EUR", kind: "invoice_payment", payee: "Demo Supplier GmbH", proposal_id: proposal })).toString("hex");

interface Device { pair: PurserKeyPair; es: KeyObject; mlSecret: Uint8Array; counters: { classical: number; pq: number } }

function device(seedByte: number): Device {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const ml = ml_dsa65.keygen(new Uint8Array(32).fill(seedByte));
  return {
    pair: {
      classical: { id: b64u(sha(`es-${seedByte}`)), publicKey: ec2(Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")) },
      pq: { id: b64u(sha(`ml-${seedByte}`)), publicKey: akp(ml.publicKey) },
    },
    es: privateKey, mlSecret: ml.secretKey, counters: { classical: 0, pq: 0 },
  };
}

function authData(counter: number, ext: Map<string, string | Uint8Array> | null, rpId = RP): Buffer {
  const flags = 0x05 | (ext ? 0x80 : 0);
  return Buffer.concat([sha(rpId), Buffer.from([flags]), be32(counter), ext ? Buffer.from(isoCBOR.encode(ext)) : Buffer.alloc(0)]);
}

/** One press of `d`: both legs over the challenge of `terms`, each naming the other. */
function approve(d: Device, terms: string, o: { pair?: boolean; origin?: string } = {}) {
  const cdj = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: challengeFor(terms), origin: o.origin ?? ORIGIN, crossOrigin: false }));
  const cdh = sha(cdj);
  const c1 = ++d.counters.classical, c2 = ++d.counters.pq;
  const pair = pairSha256(cdh, Buffer.from(d.pair.classical.id, "base64url"), c1, Buffer.from(d.pair.pq.id, "base64url"), c2);
  const ext = o.pair === false ? new Map<string, string | Uint8Array>([["purser-uv", "pin"]]) : new Map<string, string | Uint8Array>([["purser-uv", "pin"], ["purser-pair", pair]]);
  const ad1 = authData(c1, ext), ad2 = authData(c2, ext);
  return {
    classical: { id: d.pair.classical.id, clientDataJSON: b64u(cdj), authenticatorData: b64u(ad1), signature: b64u(nodeSign("sha256", Buffer.concat([ad1, cdh]), { key: d.es, dsaEncoding: "der" })) },
    pq: { id: d.pair.pq.id, clientDataJSON: b64u(cdj), authenticatorData: b64u(ad2), signature: b64u(ml_dsa65.sign(Buffer.concat([ad2, cdh]), d.mlSecret)) },
  };
}
const ctx = (d: Device, terms: string, last = { classical: 0, pq: 0 }): PairContext => ({ rpId: RP, origins: [ORIGIN], termsSha256: terms, pair: d.pair, last });

describe("a Purser Key approval: both legs or nothing (#378)", () => {
  it("refuses one leg alone: the ES256 signature without the ML-DSA one, and the other way round", () => {
    expect(verifyPurserKeyApproval({ classical: recorded.classical }, recordedCtx())).toMatchObject({ ok: false, reason: expect.stringMatching(/both legs or nothing/) });
    expect(verifyPurserKeyApproval({ pq: recorded.pq }, recordedCtx())).toMatchObject({ ok: false, reason: expect.stringMatching(/both legs or nothing/) });
    expect(verifyPurserKeyApproval({ classical: recorded.classical, pq: { ...recorded.pq, signature: undefined } }, recordedCtx())).toMatchObject({ ok: false });
    expect(verifyPurserKeyApproval({ ...recorded, extra: "an instruction" }, recordedCtx())).toMatchObject({ ok: false, reason: expect.stringMatching(/not a Purser Key approval/) });
  });

  it("refuses legs over different challenges, and a challenge that is not of these terms", () => {
    const d = device(1);
    const a = approve(d, termsHash("P-0042"));
    const b = approve(d, termsHash("P-0043"));
    expect(verifyPurserKeyApproval({ classical: a.classical, pq: b.pq }, ctx(d, termsHash("P-0042"), { classical: 0, pq: 0 }))).toEqual({ ok: false, reason: "the two legs signed different client data (another challenge)" });
    // Both legs of the recorded approval, held to other terms (one cent changed): not their challenge.
    expect(verifyPurserKeyApproval(recorded, recordedCtx({ termsSha256: sha(V.terms!.replace("1850.00", "1850.01")).toString("hex") }))).toMatchObject({ ok: false, reason: expect.stringMatching(/challenge is not/) });
    // Another origin: refused even though both legs agree.
    const evil = approve(d, termsHash("P-0044"), { origin: "https://purser.example.evil" });
    expect(verifyPurserKeyApproval(evil, ctx(d, termsHash("P-0044"), { classical: 2, pq: 2 }))).toMatchObject({ ok: false, reason: expect.stringMatching(/origin/) });
  });

  it("refuses swapped keys: the legs in each other's places, or checked with the other's key", () => {
    expect(verifyPurserKeyApproval({ classical: recorded.pq, pq: recorded.classical }, recordedCtx())).toMatchObject({ ok: false, reason: expect.stringMatching(/swapped/) });
    // The enrolled keys swapped under the right ids: neither signature verifies with the other's key.
    const crossed = { classical: { id: V.classical_id!, publicKey: recordedPair.pq.publicKey }, pq: { id: V.pq_id!, publicKey: recordedPair.classical.publicKey } };
    expect(verifyPurserKeyApproval(recorded, recordedCtx({ pair: crossed }))).toMatchObject({ ok: false, reason: expect.stringMatching(/must be ES256/) });
    // Another device's ML-DSA key enrolled under this credential id: the pair holds, the signature does not.
    const other = device(2);
    expect(verifyPurserKeyApproval(recorded, recordedCtx({ pair: { ...recordedPair, pq: { id: V.pq_id!, publicKey: other.pair.pq.publicKey } } }))).toEqual({ ok: false, reason: "the ML-DSA signature does not verify" });
  });

  it("refuses a leg of another approval, of another device, or one that names no pair", () => {
    const d = device(3);
    const terms = termsHash("P-0050");
    const first = approve(d, terms), second = approve(d, terms);
    // Same terms, same device, same client data: the first press's ML-DSA leg names the first press's ES256 leg only.
    expect(verifyPurserKeyApproval({ classical: second.classical, pq: first.pq }, ctx(d, terms))).toMatchObject({ ok: false, reason: expect.stringMatching(/does not name the other/) });
    // A leg from another key holding device: not this pair's credential.
    const e = device(4);
    expect(verifyPurserKeyApproval({ classical: first.classical, pq: approve(e, terms).pq }, ctx(d, terms))).toEqual({ ok: false, reason: "the ML-DSA leg is not this pair's credential" });
    // An attacker who knows the ids computes a matching pair hash but cannot sign with this device's ML-DSA key.
    const forged = approve({ ...e, pair: { classical: d.pair.classical, pq: { id: d.pair.pq.id, publicKey: e.pair.pq.publicKey } }, es: d.es, counters: { ...d.counters } }, terms);
    expect(verifyPurserKeyApproval(forged, ctx(d, terms, { classical: 2, pq: 2 }))).toEqual({ ok: false, reason: "the ML-DSA signature does not verify" });
    // Legs without purser-pair (an authenticator that does not bind its legs): refused.
    const f = device(6);
    expect(verifyPurserKeyApproval(approve(f, terms, { pair: false }), ctx(f, terms))).toMatchObject({ ok: false, reason: expect.stringMatching(/no pair hash/) });
  });

  it("refuses one changed bit in either signature or either authenticator data", () => {
    const flip = (s: string, i: number) => { const b = Buffer.from(s, "base64url"); b[i]! ^= 1; return b64u(b); };
    expect(verifyPurserKeyApproval({ ...recorded, pq: { ...recorded.pq, signature: flip(recorded.pq.signature, 100) } }, recordedCtx())).toEqual({ ok: false, reason: "the ML-DSA signature does not verify" });
    expect(verifyPurserKeyApproval({ ...recorded, classical: { ...recorded.classical, signature: flip(recorded.classical.signature, 10) } }, recordedCtx())).toMatchObject({ ok: false });
    expect(verifyPurserKeyApproval({ ...recorded, classical: { ...recorded.classical, authenticatorData: flip(recorded.classical.authenticatorData, 70) } }, recordedCtx())).toMatchObject({ ok: false, reason: expect.stringMatching(/does not name the other/) });
  });

  it("accepts both legs of the firmware's own approval together, and both legs built the same way", () => {
    expect(verifyPurserKeyApproval(recorded, recordedCtx())).toEqual({ ok: true, counters: { classical: 1, pq: 1 }, pairSha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const d = device(7);
    const terms = termsHash("P-0060");
    expect(verifyPurserKeyApproval(approve(d, terms), ctx(d, terms))).toMatchObject({ ok: true, counters: { classical: 1, pq: 1 } });
  });
});

describe("the Purser Key's counters and attestation (#322)", () => {
  it("holds each credential to its own counter: a replay, or one leg going back, is refused", () => {
    const d = device(8);
    const terms = termsHash("P-0070");
    let last = { classical: 0, pq: 0 };
    const seen: number[][] = [];
    const presses = [approve(d, terms), approve(d, terms), approve(d, terms)];
    for (const p of presses) {
      const r = verifyPurserKeyApproval(p, ctx(d, terms, last));
      if (!r.ok) throw new Error(r.reason);
      seen.push([r.counters.classical, r.counters.pq]);
      last = r.counters;
    }
    expect(seen).toEqual([[1, 1], [2, 2], [3, 3]]);
    // The second press replayed after the third was stored.
    expect(verifyPurserKeyApproval(presses[1], ctx(d, terms, last))).toMatchObject({ ok: false, reason: expect.stringMatching(/counter 2 is not above 3: a replay or a cloned key/) });
    // Only the ML-DSA credential's counter fell behind (a clone of that leg): refused although the ES256 one went up.
    d.counters.pq = 1;
    expect(verifyPurserKeyApproval(approve(d, terms), ctx(d, terms, last))).toEqual({ ok: false, reason: "the ML-DSA credential's counter 2 is not above 3: a replay or a cloned key" });
    // The recorded approval, its counters already stored.
    expect(verifyPurserKeyApproval(recorded, recordedCtx({ last: { classical: 1, pq: 0 } }))).toMatchObject({ ok: false, reason: expect.stringMatching(/ES256 credential's counter 1 is not above 1/) });
  });

  it("checks the firmware's packed self attestation, and refuses what it does not make", () => {
    const cdh = raw("attestation_clientDataHash");
    const ok = verifyPurserKeyAttestation(V.attestation_attestationObject!, cdh, V.rpId!);
    expect(ok).toMatchObject({ ok: true, fmt: "packed-self", alg: -7, aaguid: expect.stringMatching(/^[0-9a-f]{32}$/) });
    const pk = raw("attestation_publicKey");
    expect(ok.ok && ok.publicKey).toBe(ec2(pk.subarray(0, 32), pk.subarray(32)));
    // Over another clientDataHash, or for another RP: refused.
    expect(verifyPurserKeyAttestation(V.attestation_attestationObject!, Buffer.alloc(32, 0x34), V.rpId!)).toEqual({ ok: false, reason: "the self attestation's signature does not verify" });
    expect(verifyPurserKeyAttestation(V.attestation_attestationObject!, cdh, "evil.example")).toEqual({ ok: false, reason: "it is for another RP" });
    // Rewritten: a certificate added (basic attestation), the algorithm changed, the format renamed.
    const obj = isoCBOR.decodeFirst<Map<string, unknown>>(new Uint8Array(raw("attestation_attestationObject")));
    const st = obj.get("attStmt") as Map<string, unknown>;
    const re = (fmt: string, stmt: Map<string, unknown>) => b64u(isoCBOR.encode(new Map<string, unknown>([["fmt", fmt], ["attStmt", stmt], ["authData", obj.get("authData")]]) as never));
    expect(verifyPurserKeyAttestation(re("packed", new Map([...st, ["x5c", [new Uint8Array(8)]]])), cdh, V.rpId!)).toMatchObject({ ok: false, reason: expect.stringMatching(/only self attestation/) });
    expect(verifyPurserKeyAttestation(re("packed", new Map([...st, ["alg", -8]])), cdh, V.rpId!)).toMatchObject({ ok: false, reason: expect.stringMatching(/algorithm/) });
    expect(verifyPurserKeyAttestation(re("tpm", st), cdh, V.rpId!)).toMatchObject({ ok: false, reason: expect.stringMatching(/not one a Purser Key makes/) });
    // "none" states nothing and is accepted as such; "none" with a statement is refused.
    expect(verifyPurserKeyAttestation(re("none", new Map()), cdh, V.rpId!)).toMatchObject({ ok: true, fmt: "none" });
    expect(verifyPurserKeyAttestation(re("none", st), cdh, V.rpId!)).toMatchObject({ ok: false });
    // A "new" credential whose counter is not 0.
    const ad = Buffer.from(obj.get("authData") as Uint8Array);
    ad.writeUInt32BE(5, 33);
    const moved = b64u(isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", new Uint8Array(ad)]]) as never));
    expect(verifyPurserKeyAttestation(moved, cdh, V.rpId!)).toEqual({ ok: false, reason: "a new credential's counter starts at 0, not 5" });
  });
});
