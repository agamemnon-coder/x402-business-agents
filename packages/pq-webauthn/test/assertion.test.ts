// @purser/pq-webauthn: registration and assertion round trips with a software authenticator (ES256, ML-DSA-44, -65,
// -87), and every refusal a relying party needs: another RP id, another origin, no user verification, a signature over
// another challenge, a counter going back, a changed byte, a key that is not what its COSE says, an attestation other
// than "none", and ML-DSA with its library missing (refused, never passed; ES256 untouched).
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { setMlDsaLoader, toBase64url, verifyAssertion, verifyRegistration, type StoredCredential } from "../src/index.js";
import { VirtualAuthenticator, type Alg } from "./virtualAuthenticator.js";

const RP = "example.com";
const ORIGIN = "https://example.com";
const newChallenge = () => toBase64url(randomBytes(32));
const expected = (challenge: string) => ({ challenge, origin: ORIGIN, rpId: RP });

async function enrol(a: VirtualAuthenticator): Promise<StoredCredential> {
  const challenge = newChallenge();
  const r = await verifyRegistration(a.register({ challenge, origin: ORIGIN, rpId: RP }), expected(challenge));
  if (!r.ok) throw new Error(r.reason);
  return r.credential;
}

afterEach(() => setMlDsaLoader(null));

describe("round trips: register, then sign in", () => {
  it.each([-7, -48, -49, -50] as Alg[])("COSE alg %i enrols (attestation none) and its assertion verifies", async (alg) => {
    const a = new VirtualAuthenticator(alg);
    const challenge = newChallenge();
    const reg = await verifyRegistration(a.register({ challenge, origin: ORIGIN, rpId: RP }), expected(challenge));
    expect(reg).toMatchObject({ ok: true, alg, postQuantum: alg !== -7, userVerified: true, backupEligible: true, fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) });
    if (!reg.ok) return;
    expect(reg.credential.id).toBe(a.credentialId);
    const c2 = newChallenge();
    const v = await verifyAssertion(a.sign({ challenge: c2, origin: ORIGIN, rpId: RP, counter: 1 }), reg.credential, expected(c2));
    expect(v).toMatchObject({ ok: true, alg, postQuantum: alg !== -7, newSignCount: 1, credentialId: a.credentialId });
  });

  it("accepts bytes as well as base64url, a list of origins, and a passkey that keeps no counter (0 and 0)", async () => {
    const a = new VirtualAuthenticator(-49);
    const cred = await enrol(a);
    const raw = randomBytes(32);
    const r = a.sign({ challenge: toBase64url(raw), origin: ORIGIN, rpId: RP, counter: 0 });
    expect(await verifyAssertion(r, cred, { challenge: raw, origin: ["https://other.example", ORIGIN], rpId: RP })).toMatchObject({ ok: true, newSignCount: 0 });
  });
});

describe("refusals", () => {
  const cases: [string, (a: VirtualAuthenticator, c: string) => Parameters<typeof verifyAssertion>[0], RegExp | string][] = [
    ["wrong rpId", (a, c) => a.sign({ challenge: c, origin: ORIGIN, rpId: "evil.example", counter: 1 }), "rp-id-mismatch"],
    ["wrong origin", (a, c) => a.sign({ challenge: c, origin: "https://evil.example", rpId: RP, counter: 1 }), "origin-mismatch"],
    ["user verification missing", (a, c) => a.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1, userVerified: false }), "user-not-verified"],
    ["a signature over another challenge", (a) => a.sign({ challenge: newChallenge(), origin: ORIGIN, rpId: RP, counter: 1 }), "challenge-mismatch"],
    ["a create ceremony's client data", (a, c) => a.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1, type: "webauthn.create" }), "type-mismatch"],
    ["a cross-origin frame", (a, c) => a.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1, crossOrigin: true }), "cross-origin"],
    ["a counter going back", (a, c) => a.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 4 }), "sign-count-regressed"],
  ];

  for (const alg of [-7, -49] as Alg[]) {
    it.each(cases)(`alg ${alg}: %s`, async (_, make, code) => {
      const a = new VirtualAuthenticator(alg);
      const cred = { ...(await enrol(a)), signCount: 5 };
      const c = newChallenge();
      expect(await verifyAssertion(make(a, c), cred, expected(c))).toMatchObject({ ok: false, code });
    });
  }

  it("client data rewritten to the issued challenge, signature still over the other one: the signature fails", async () => {
    for (const alg of [-7, -49] as Alg[]) {
      const a = new VirtualAuthenticator(alg);
      const cred = await enrol(a);
      const issued = newChallenge();
      const r = a.sign({ challenge: newChallenge(), origin: ORIGIN, rpId: RP, counter: 1 });
      const swapped = { ...r, response: { ...r.response, clientDataJSON: toBase64url(Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: issued, origin: ORIGIN, crossOrigin: false }))) } };
      expect(await verifyAssertion(swapped, cred, expected(issued))).toMatchObject({ ok: false, code: "bad-signature" });
    }
  });

  it("one signature bit changed, a signature cut short, another key's signature, another credential's id", async () => {
    const a = new VirtualAuthenticator(-49);
    const cred = await enrol(a);
    const c = newChallenge();
    const good = a.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 });
    const sig = Buffer.from(good.response.signature, "base64url");
    sig[100] = sig[100]! ^ 1;
    const flip = { ...good, response: { ...good.response, signature: sig.toString("base64url") } };
    expect(await verifyAssertion(flip, cred, expected(c))).toMatchObject({ ok: false, code: "bad-signature" });
    const short = { ...good, response: { ...good.response, signature: good.response.signature.slice(0, 400) } };
    expect(await verifyAssertion(short, cred, expected(c))).toMatchObject({ ok: false, code: "bad-signature" });
    for (const other of [new VirtualAuthenticator(-49), new VirtualAuthenticator(-7)]) {
      const forged = { ...other.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 }), id: a.credentialId };
      expect(await verifyAssertion(forged, cred, expected(c))).toMatchObject({ ok: false, code: "bad-signature" });
    }
    expect(await verifyAssertion({ ...good, id: "b3RoZXI" }, cred, expected(c))).toMatchObject({ ok: false, code: "credential-id-mismatch" });
    // The good one still verifies.
    expect(await verifyAssertion(good, cred, expected(c))).toMatchObject({ ok: true });
  });

  it("at registration: a COSE key with priv, alg and size mismatched, attestation other than none, UV missing, an algorithm not accepted", async () => {
    const verdict = async (a: VirtualAuthenticator, o: { userVerified?: boolean; algorithms?: number[] } = {}) => {
      const c = newChallenge();
      return verifyRegistration(a.register({ challenge: c, origin: ORIGIN, rpId: RP, userVerified: o.userVerified }), { ...expected(c), algorithms: o.algorithms });
    };
    expect(await verdict(new VirtualAuthenticator(-49, { cose: (m) => new Map(m).set(-2, new Uint8Array(32)) }))).toMatchObject({ ok: false, code: "bad-cose-key", reason: expect.stringMatching(/private key/) });
    expect(await verdict(new VirtualAuthenticator(-49, { cose: (m) => new Map(m).set(3, -48) }))).toMatchObject({ ok: false, code: "bad-cose-key", reason: "an ML-DSA-44 public key is 1312 bytes, not 1952" });
    expect(await verdict(new VirtualAuthenticator(-48, { cose: (m) => new Map(m).set(3, -50) }))).toMatchObject({ ok: false, code: "bad-cose-key", reason: "an ML-DSA-87 public key is 2592 bytes, not 1312" });
    expect(await verdict(new VirtualAuthenticator(-49, { cose: (m) => new Map(m).set(1, 2) }))).toMatchObject({ ok: false, code: "unsupported-algorithm" });
    expect(await verdict(new VirtualAuthenticator(-49, { fmt: "packed" }))).toMatchObject({ ok: false, code: "unsupported-attestation" });
    expect(await verdict(new VirtualAuthenticator(-49), { userVerified: false })).toMatchObject({ ok: false, code: "user-not-verified" });
    expect(await verdict(new VirtualAuthenticator(-7), { algorithms: [-49] })).toMatchObject({ ok: false, code: "unsupported-algorithm", reason: "ES256 is not among the algorithms this relying party accepts" });
    expect(await verdict(new VirtualAuthenticator(-49, { flags: (f) => f & ~0x08 }))).toMatchObject({ ok: false, code: "bad-authenticator-data", reason: expect.stringMatching(/BS\) is set without backup eligibility/) });
  });

  it("a pinned key whose alg label was rewritten after enrolment verifies nothing", async () => {
    const a = new VirtualAuthenticator(-49);
    const cred = await enrol(a);
    const relabelled = { ...cred, publicKey: new VirtualAuthenticator(-49, { cose: (m) => new Map(m).set(3, -50) }).coseKey() };
    const c = newChallenge();
    expect(await verifyAssertion(a.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 }), relabelled, expected(c))).toMatchObject({ ok: false, code: "bad-cose-key" });
  });

  it("without the ML-DSA library a post-quantum signature is refused and says why; ES256 is untouched", async () => {
    const pq = new VirtualAuthenticator(-49), es = new VirtualAuthenticator(-7);
    const [pqCred, esCred] = [await enrol(pq), await enrol(es)];
    setMlDsaLoader(async () => { throw new Error("Cannot find package '@noble/post-quantum'"); });
    const c = newChallenge();
    expect(await verifyAssertion(pq.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 }), pqCred, expected(c))).toMatchObject({ ok: false, code: "pq-library-missing", reason: expect.stringMatching(/cannot be checked here/) });
    expect(await verifyAssertion(es.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 }), esCred, expected(c))).toMatchObject({ ok: true });
    // A verifier that answers anything but true is a "no".
    setMlDsaLoader(async () => ({ verify: () => "yes" as unknown as boolean }));
    expect(await verifyAssertion(pq.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 2 }), pqCred, expected(c))).toMatchObject({ ok: false, code: "bad-signature" });
  });

  it("malformed input is a refusal, never an exception", async () => {
    const a = new VirtualAuthenticator(-7);
    const cred = await enrol(a);
    const c = newChallenge();
    const r = a.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 });
    for (const bad of [
      { ...r, response: { ...r.response, authenticatorData: "AAAA" } },
      { ...r, response: { ...r.response, clientDataJSON: toBase64url(Buffer.from("not json")) } },
      { ...r, response: { ...r.response, signature: "!!" } },
      { ...r, response: { ...r.response, clientDataJSON: toBase64url(Buffer.from('{"type":"webauthn.get"}')) } },
    ]) {
      expect(await verifyAssertion(bad, cred, expected(c))).toMatchObject({ ok: false, code: expect.stringMatching(/^(bad-authenticator-data|bad-client-data|bad-input)$/) });
    }
  });
});
