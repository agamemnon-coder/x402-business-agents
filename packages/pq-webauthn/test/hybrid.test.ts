// @purser/pq-webauthn's hybrid policy: an ES256 leg and an ML-DSA leg over the same challenge; an ES256-only assertion
// refused where the policy needs both; a downgrade refused once a post-quantum credential is enrolled; legs over two
// challenges, one credential twice, an unknown credential, and removing the last post-quantum credential refused.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { assertNoDowngrade, requiredLevel, toBase64url, verifyHybridAssertion, verifyRegistration, type HybridPolicy, type StoredCredential } from "../src/index.js";
import { VirtualAuthenticator } from "./virtualAuthenticator.js";

const RP = "example.com";
const ORIGIN = "https://example.com";
const newChallenge = () => toBase64url(randomBytes(32));
const expected = (challenge: string) => ({ challenge, origin: ORIGIN, rpId: RP });

async function enrol(a: VirtualAuthenticator): Promise<StoredCredential> {
  const c = newChallenge();
  const r = await verifyRegistration(a.register({ challenge: c, origin: ORIGIN, rpId: RP }), expected(c));
  if (!r.ok) throw new Error(r.reason);
  return r.credential;
}

async function user() {
  const es = new VirtualAuthenticator(-7), pq = new VirtualAuthenticator(-49);
  return { es, pq, esCred: await enrol(es), pqCred: await enrol(pq) };
}
const HYBRID: HybridPolicy = { mode: "hybrid-required" };
const ANY: HybridPolicy = { mode: "any" };

describe("hybrid-required: both legs over the same challenge", () => {
  it("an ES256 leg and an ML-DSA leg over one challenge pass, with both counters to store", async () => {
    const { es, pq, esCred, pqCred } = await user();
    const c = newChallenge();
    const v = await verifyHybridAssertion({ policy: HYBRID, enrolled: [esCred, pqCred], expected: expected(c), responses: [es.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 }), pq.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 7 })] });
    expect(v).toMatchObject({ ok: true, level: "hybrid", required: "hybrid" });
    if (v.ok) expect(v.legs.map((l) => [l.algorithm, l.newSignCount])).toEqual([["ES256", 1], ["ML-DSA-65", 7]]);
  });

  it("ES256 alone is refused under a hybrid policy, and so is ML-DSA alone", async () => {
    const { es, pq, esCred, pqCred } = await user();
    const c = newChallenge();
    const only = async (a: VirtualAuthenticator) => verifyHybridAssertion({ policy: { mode: "hybrid-required", refuseDowngrade: false }, enrolled: [esCred, pqCred], expected: expected(c), responses: [a.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 })] });
    expect(await only(es)).toMatchObject({ ok: false, code: "hybrid-leg-missing", reason: "the policy requires an ES256 and an ML-DSA leg over the same challenge; only classical was given" });
    expect(await only(pq)).toMatchObject({ ok: false, code: "hybrid-leg-missing", reason: expect.stringMatching(/only pq was given/) });
  });

  it("legs over two challenges are refused: the ML-DSA leg signed another challenge", async () => {
    const { es, pq, esCred, pqCred } = await user();
    const c = newChallenge();
    const v = await verifyHybridAssertion({ policy: HYBRID, enrolled: [esCred, pqCred], expected: expected(c), responses: [es.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 }), pq.sign({ challenge: newChallenge(), origin: ORIGIN, rpId: RP, counter: 1 })] });
    expect(v).toMatchObject({ ok: false, code: "challenge-mismatch" });
  });

  it("one credential twice, an unknown credential, no assertion, a failing leg: refused", async () => {
    const { es, pq, esCred, pqCred } = await user();
    const c = newChallenge();
    const e1 = es.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 });
    expect(await verifyHybridAssertion({ policy: HYBRID, enrolled: [esCred, pqCred], expected: expected(c), responses: [e1, e1] })).toMatchObject({ ok: false, code: "duplicate-credential" });
    const stranger = new VirtualAuthenticator(-49).sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 });
    expect(await verifyHybridAssertion({ policy: HYBRID, enrolled: [esCred, pqCred], expected: expected(c), responses: [e1, stranger] })).toMatchObject({ ok: false, code: "unknown-credential" });
    expect(await verifyHybridAssertion({ policy: HYBRID, enrolled: [esCred, pqCred], expected: expected(c), responses: [] })).toMatchObject({ ok: false, code: "hybrid-leg-missing" });
    const wrongRp = pq.sign({ challenge: c, origin: ORIGIN, rpId: "evil.example", counter: 1 });
    expect(await verifyHybridAssertion({ policy: HYBRID, enrolled: [esCred, pqCred], expected: expected(c), responses: [e1, wrongRp] })).toMatchObject({ ok: false, code: "rp-id-mismatch" });
  });
});

describe("no downgrade once a post-quantum credential is enrolled", () => {
  it("mode any: a classical-only user signs in with ES256; once hybrid is enrolled, ES256 alone is a downgrade", async () => {
    const { es, esCred, pqCred } = await user();
    const c = newChallenge();
    const esOnly = es.sign({ challenge: c, origin: ORIGIN, rpId: RP, counter: 1 });
    expect(await verifyHybridAssertion({ policy: ANY, enrolled: [esCred], expected: expected(c), responses: [esOnly] })).toMatchObject({ ok: true, level: "classical", required: "any" });
    expect(await verifyHybridAssertion({ policy: ANY, enrolled: [esCred, pqCred], expected: expected(c), responses: [esOnly] })).toMatchObject({ ok: false, code: "downgrade-refused", reason: expect.stringMatching(/a classical and a post-quantum credential: a classical assertion is a downgrade/) });
    // With downgrade protection turned off (not the default), the same assertion passes.
    expect(await verifyHybridAssertion({ policy: { mode: "any", refuseDowngrade: false }, enrolled: [esCred, pqCred], expected: expected(c), responses: [esOnly] })).toMatchObject({ ok: true });
  });

  it("the required level rises with what is enrolled, never falls below the mode", () => {
    return user().then(({ esCred, pqCred }) => {
      expect(requiredLevel(ANY, [esCred])).toBe("any");
      expect(requiredLevel(ANY, [pqCred])).toBe("pq");
      expect(requiredLevel(ANY, [esCred, pqCred])).toBe("hybrid");
      expect(requiredLevel({ mode: "pq-required" }, [esCred])).toBe("pq");
      expect(requiredLevel(HYBRID, [pqCred])).toBe("hybrid");
    });
  });

  it("credential management: removing the last post-quantum credential, or all, is a downgrade; adding one is not", async () => {
    const { esCred, pqCred } = await user();
    expect(assertNoDowngrade(ANY, [esCred, pqCred], [esCred])).toMatchObject({ ok: false, code: "downgrade-refused", reason: "the user's credentials would go from hybrid to classical" });
    expect(assertNoDowngrade(ANY, [pqCred], [])).toMatchObject({ ok: false, code: "downgrade-refused" });
    expect(assertNoDowngrade(ANY, [esCred], [esCred, pqCred])).toEqual({ ok: true });
    expect(assertNoDowngrade({ mode: "any", refuseDowngrade: false }, [esCred, pqCred], [esCred])).toEqual({ ok: true });
  });
});
