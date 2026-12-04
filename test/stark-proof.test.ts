// The per-payment STARK (docs/security/stark-proofs.md): refusals first. The proofs are committed fixtures made by the
// Rust prover (stark/fixtures/; `npm run stark:prove`, and for the forged ones the `forge` feature, a dishonest prover
// whose trace breaks the statement): proving needs Rust, verifying needs only the pinned WebAssembly verifier, so this
// runs everywhere vitest does. The last block checks that each fixture matches the record it was made from.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { verifyProofBundle, type ProofBundle } from "../src/proof/bundle.js";
import { verifyProofBundleNode } from "../src/proof/bundleNode.js";
import { starkCheck, STARK_WASM_SHA256, type StarkPolicyOpening, type StarkProofFile, type StarkVerifier } from "../src/proof/stark.js";
import { loadStarkVerifier, STARK_WASM_URL } from "../src/proof/starkNode.js";

const json = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const fixture = (name: string) => json<StarkProofFile>(`stark/fixtures/${name}.json`);
interface Record { tenant: string; checkpoint: StarkProofFile["public"]["checkpoint"]; canonical: string; terms_sha256: string; approval: string; terms_salt: string; policy: StarkPolicyOpening }
const record = (name: string) => json<Record>(`stark/fixtures/record-${name}.json`);
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const oneCentMore = (canonical: string) => canonical.replace('"amount":"1850.00"', '"amount":"1850.01"');

let v: StarkVerifier;
beforeAll(async () => { v = await loadStarkVerifier(); });

describe("a STARK proof is refused", () => {
  it("for terms one cent different", () => {
    const p = fixture("proof-within");
    const other = oneCentMore(record("within").canonical);
    expect(other).not.toBe(record("within").canonical);
    const q = clone(p);
    q.public.terms_sha256 = sha256(other);
    expect(v.verify(q)).toMatchObject({ ok: false, reason: expect.stringContaining("does not verify") });
    // And the right proof is no proof of those terms.
    expect(starkCheck(v, p, { terms_sha256: sha256(other) }).ok).toBe(false);
    expect(v.termsCommitment(other, p.public.terms_sha256, record("within").terms_salt)).toMatchObject({ ok: false });
  });

  it("against another policy commitment", () => {
    const p = fixture("proof-within");
    const theirs = fixture("proof-signed").public.policy_commitment;
    expect(theirs).not.toBe(p.public.policy_commitment);
    const q = clone(p);
    q.public.policy_commitment = theirs;
    expect(v.verify(q).ok).toBe(false);
    expect(starkCheck(v, p, { policy_commitment: theirs })).toMatchObject({ ok: false, detail: expect.stringContaining("not the published") });
    // Another version of the same policy is another statement too.
    const r = clone(p);
    r.public.policy_version = 4;
    expect(v.verify(r).ok).toBe(false);
  });

  it("for a payee not in the allowlist (a dishonest prover's proof)", () => {
    expect(v.verify(fixture("forged-payee"))).toMatchObject({ ok: false, reason: expect.stringContaining("does not verify") });
  });

  it("for an amount over the limit without the tier bit", () => {
    // A dishonest prover's proof: approved by code, EUR 1850.00 against a EUR 1000.00 limit, claiming it is within.
    expect(v.verify(fixture("forged-limit"))).toMatchObject({ ok: false, reason: expect.stringContaining("does not verify") });
    // The honest proof of that payment stands on the tier bit; without it, it does not hold.
    const p = fixture("proof-signed");
    expect(p.public.cfo_signed).toBe(true);
    const q = clone(p);
    q.public.cfo_signed = false;
    expect(v.verify(q).ok).toBe(false);
  });

  it("with a tampered proof byte", () => {
    const p = fixture("proof-within");
    const bytes = Buffer.from(p.proof, "base64url");
    for (const at of [0, 7, Math.floor(bytes.length / 4), Math.floor(bytes.length / 2), bytes.length - 2, bytes.length - 1]) {
      const b = Buffer.from(bytes);
      b[at] = b[at]! ^ 0x01;
      expect(v.verify({ ...p, proof: b.toString("base64url") }).ok, `byte ${at}`).toBe(false);
    }
    expect(v.verify({ ...p, proof: `${p.proof}A` }).ok).toBe(false);
    expect(v.verify({ ...p, proof: "" }).ok).toBe(false);
  });

  it("from another tenant", () => {
    const p = fixture("proof-within");
    const q = clone(p);
    q.public.tenant = "t_try_other";
    expect(v.verify(q).ok).toBe(false);
    expect(starkCheck(v, p, { tenant: "t_try_other" })).toMatchObject({ ok: false, detail: expect.stringContaining("not t_try_other's") });
  });

  it("with another checkpoint, terms commitment, format or AIR, or anything that is not a proof file", () => {
    const p = fixture("proof-within");
    const edits: ((q: StarkProofFile) => void)[] = [
      (q) => { q.public.checkpoint.n += 1; },
      (q) => { q.public.checkpoint.head = sha256("another head"); },
      (q) => { q.public.terms_commitment = fixture("proof-signed").public.terms_commitment; },
      (q) => { (q as { format: string }).format = "purser.stark-proof/v0"; },
      (q) => { (q as { air: string }).air = "another"; },
      (q) => { (q.public as unknown as { extra: number }).extra = 1; },
    ];
    for (const e of edits) { const q = clone(p); e(q); expect(v.verify(q).ok).toBe(false); }
    for (const x of [null, 1, "x", [], {}, { proof: p.proof }]) expect(v.verify(x).ok).toBe(false);
  });

  it("when the WebAssembly verifier is not the pinned build", () => {
    expect(createHash("sha256").update(readFileSync(STARK_WASM_URL)).digest("hex")).toBe(STARK_WASM_SHA256);
  });
});

describe("a proof bundle with a STARK proof", () => {
  const paid = () => json<ProofBundle>("docs/proof/try-paid.json");
  const withStark = (proof: StarkProofFile, salt?: string): ProofBundle => ({ ...paid(), stark: { proof, ...(salt ? { opening: { terms_salt: salt } } : {}) } });
  const starkOf = (r: { checks: { check: string; ok: boolean; detail: string; unchecked?: true }[] }) => r.checks.find((c) => c.check === "stark proof");

  it("fails when the proof does not hold, is about other terms, or its salt does not re-derive the commitment", async () => {
    for (const b of [withStark(fixture("forged-payee")), withStark(fixture("forged-limit"), record("within").terms_salt)]) {
      const r = await verifyProofBundleNode(b);
      expect(r.ok).toBe(false);
      expect(starkOf(r)).toMatchObject({ ok: false });
    }
    const salt = record("signed").terms_salt; // another salt
    const r = await verifyProofBundleNode(withStark(fixture("proof-within"), salt));
    expect(r.ok).toBe(false);
    expect(starkOf(r)?.detail).toContain("not to the proof's");
    // Terms one cent different in the bundle: the terms hash fails, and the proof is not about them.
    const b = withStark(fixture("proof-within"), record("within").terms_salt);
    b.terms = { ...b.terms, amount: "1850.01" };
    b.canonical = oneCentMore(b.canonical);
    b.terms_sha256 = sha256(b.canonical);
    const r2 = await verifyProofBundleNode(b);
    expect(r2.ok).toBe(false);
    expect(starkOf(r2)?.detail).toContain("not this bundle's");
  });

  it("is said NOT checked, never passed, where no STARK verifier is handed in (the /verify page)", async () => {
    const r = await verifyProofBundle(withStark(fixture("proof-within"), record("within").terms_salt));
    expect(starkOf(r)).toMatchObject({ ok: false, unchecked: true });
    expect(r.complete).toBe(false);
  });

  it("passes with the proof of its own payment, bound to its terms", async () => {
    const r = await verifyProofBundleNode(withStark(fixture("proof-within"), record("within").terms_salt));
    expect(starkOf(r)).toMatchObject({ ok: true, detail: expect.stringContaining("re-derived from these terms") });
    expect(r.ok).toBe(true);
    expect(r.complete).toBe(true);
    // A bundle without one is checked exactly as before.
    expect(starkOf(await verifyProofBundleNode(paid()))).toBeUndefined();
  });
});

describe("the fixtures", () => {
  it("verify, and each matches the record it was made from", () => {
    expect(record("within").canonical).toBe(paid().canonical);
    for (const name of ["within", "signed"] as const) {
      const rec = record(name);
      const p = fixture(`proof-${name}`);
      const r = v.verify(p);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.conjectured_bits).toBeGreaterThanOrEqual(128);
      expect(r.proven_bits).toBeGreaterThanOrEqual(128);
      expect(p.public.terms_sha256).toBe(sha256(rec.canonical));
      expect(p.public.terms_sha256).toBe(rec.terms_sha256);
      expect(p.public.tenant).toBe(rec.tenant);
      expect(p.public.policy_version).toBe(rec.policy.version);
      expect(p.public.checkpoint).toEqual(rec.checkpoint);
      expect(p.public.cfo_signed).toBe(rec.approval === "passkey");
      expect(v.termsCommitment(rec.canonical, rec.terms_sha256, rec.terms_salt)).toEqual({ ok: true, commitment: p.public.terms_commitment });
      expect(v.policyCommitment(rec.tenant, rec.policy)).toEqual({ ok: true, commitment: p.public.policy_commitment });
    }
    // The forged ones are of the within record's payment, with the payee or the limit changed under them.
    expect(fixture("forged-payee").public.terms_sha256).toBe(record("within").terms_sha256);
    expect(fixture("forged-limit").public.cfo_signed).toBe(false);
  });

  function paid() { return json<ProofBundle>("docs/proof/try-paid.json"); }
});
