// The zk guard (docs/security/zk-engine.md): a RISC Zero receipt that the verified guard core ran inside the zkVM on a
// payment's private input, binding SHA-256 of the canonical terms itself. Refusals first: a tampered receipt, another
// guest (image id), terms one cent different, another policy, a guard that refused; then the committed receipt verifies
// and its journal is exactly what the guard core computes from the same input outside the zkVM. No Rust and no prover
// needed: the receipt is committed (verified/zk/fixtures), the verifier is the pinned WebAssembly. Test money only.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canonicalTerms, termsHash, type Terms } from "../src/lib/terms.js";
import { loadGuardCore, type GuardIn } from "../src/verified/guardCore.js";
import { checkZkGuard, loadZkGuardVerifier, ZK_GUARD_IMAGE_ID, ZK_VERIFY_WASM_SHA256, ZK_VERIFY_WASM_URL, type ZkJournal } from "../src/verified/zkGuard.js";

const FIX = new URL("../verified/zk/fixtures/", import.meta.url);
const input = (name: string) => JSON.parse(readFileSync(new URL(`${name}.input.json`, FIX), "utf8")) as { guard: GuardIn; salt: string };
const journalOf = (name: string) => JSON.parse(readFileSync(new URL(`${name}.journal.json`, FIX), "utf8")) as ZkJournal;
const receipt = () => new Uint8Array(readFileSync(new URL("signed.receipt.bin", FIX)));
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const signed = journalOf("signed");
const expected = { terms_sha256: signed.terms_sha256, policy_commitment: signed.policy_commitment };

describe("the zk guard verifier refuses", () => {
  it("a module that is not the pinned build; the pinned one has no imports", () => {
    const bytes = readFileSync(ZK_VERIFY_WASM_URL);
    expect(sha(bytes)).toBe(ZK_VERIFY_WASM_SHA256);
    expect(WebAssembly.Module.imports(new WebAssembly.Module(bytes))).toEqual([]);
  });

  it("a receipt with one byte flipped, anywhere we try, or cut short", async () => {
    const verify = await loadZkGuardVerifier();
    const r = receipt();
    for (const at of [8, Math.floor(r.length / 3), Math.floor(r.length / 2), r.length - 40]) {
      const bad = Uint8Array.from(r);
      bad[at] = bad[at]! ^ 0x01;
      expect(verify(bad)).toMatchObject({ ok: false });
    }
    expect(verify(r.subarray(0, r.length - 1))).toMatchObject({ ok: false });
    expect(verify(new Uint8Array(0))).toMatchObject({ ok: false });
  });

  it("the right receipt under another guest's image id", async () => {
    const verify = await loadZkGuardVerifier();
    const other = ZK_GUARD_IMAGE_ID.replace(/^./, (c) => (c === "0" ? "1" : "0"));
    expect(verify(receipt(), other)).toMatchObject({ ok: false });
  });

  it("a valid proof checked against terms one cent different, another policy, or a refusal", async () => {
    const verify = await loadZkGuardVerifier();
    const v = verify(receipt());
    const cent = input("cent-changed");
    expect(checkZkGuard(v, { ...expected, terms_sha256: sha(cent.guard.terms) })).toMatchObject({ ok: false, detail: expect.stringContaining("the proof is about terms") });
    expect(checkZkGuard(v, { ...expected, policy_commitment: journalOf("revoked-key").policy_commitment })).toEqual({ ok: false, detail: "the proof was made under another policy" });
    // A receipt whose guard refused proves the refusal, never a pass.
    for (const name of ["cent-changed", "revoked-key", "no-quorum"]) {
      const j = journalOf(name);
      expect(checkZkGuard({ ok: true, journal: j }, { terms_sha256: j.terms_sha256, policy_commitment: j.policy_commitment })).toMatchObject({ ok: false, detail: expect.stringContaining("the guard refused") });
    }
  });
});

describe("the committed receipt", () => {
  it("verifies, and its journal binds SHA-256 of the canonical terms the CFO signed", async () => {
    const verify = await loadZkGuardVerifier();
    const v = verify(receipt());
    expect(v).toEqual({ ok: true, journal: signed });
    expect(checkZkGuard(v, expected)).toMatchObject({ ok: true });
    const fx = input("signed");
    expect(signed.terms_sha256).toBe(sha(fx.guard.terms));
    expect(signed.terms_sha256).toBe(termsHash(JSON.parse(fx.guard.terms) as Terms));
    expect(canonicalTerms(JSON.parse(fx.guard.terms) as Terms)).toBe(fx.guard.terms);
  });

  it("every recorded journal is what the guard core decides on the same input outside the zkVM", async () => {
    const core = await loadGuardCore();
    for (const name of ["signed", "cent-changed", "revoked-key", "no-quorum"]) {
      const j = journalOf(name);
      const out = core.decide(input(name).guard);
      expect({ name, ok: out.ok, verdict: out.ok ? out.mode : out.refusal, terms_sha256: out.terms_sha256 }).toEqual({ name, ok: j.ok, verdict: j.verdict, terms_sha256: j.terms_sha256 });
    }
    // A revoked approver changes the committed approver log, so its proof names another policy commitment.
    expect(journalOf("revoked-key").policy_commitment).not.toBe(signed.policy_commitment);
    expect(journalOf("no-quorum").policy_commitment).toBe(signed.policy_commitment);
  });
});
