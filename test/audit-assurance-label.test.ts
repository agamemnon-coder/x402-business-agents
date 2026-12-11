// P03-017: every audit row carries an honest assurance label. A checkpoint signs the chain's head, and each row's hash
// is chained into that head with SHA-256, so a row is post-quantum protected once any valid hybrid checkpoint
// (Ed25519 + ML-DSA) covers it, even a row written before hybrid checkpoints began: that is the explicit migration of the
// classical-only history. A row covered by Ed25519 checkpoints alone is labelled classical-only; one no checkpoint covers
// is labelled uncovered. Never a label a signature does not back.
import { describe, expect, it } from "vitest";
import { assuranceOf } from "../src/audit/checkpoint.js";

const cp = (n: number, entries: number, scheme?: "ed25519+ml-dsa-65" | "ed25519+ml-dsa-87") => ({ n, entries, ...(scheme ? { sig_scheme: scheme } : {}) });

describe("assuranceOf", () => {
  const chain = [cp(1, 10), cp(2, 25), cp(3, 40, "ed25519+ml-dsa-65"), cp(4, 60, "ed25519+ml-dsa-87"), cp(5, 70)];
  it("a row a later hybrid checkpoint covers is post-quantum, named by the first such checkpoint and its scheme", () => {
    expect(assuranceOf(3, chain)).toEqual({ label: "post-quantum", checkpoint: 3, scheme: "ed25519+ml-dsa-65", note: expect.stringMatching(/before hybrid checkpoints|re-anchored/) });
    expect(assuranceOf(40, chain)).toMatchObject({ label: "post-quantum", checkpoint: 3 });
    expect(assuranceOf(41, chain)).toMatchObject({ label: "post-quantum", checkpoint: 4, scheme: "ed25519+ml-dsa-87" });
  });
  it("refuse: a row covered by Ed25519 checkpoints alone is classical-only, one no checkpoint covers is uncovered", () => {
    expect(assuranceOf(65, chain)).toEqual({ label: "classical-only", checkpoint: 5, scheme: "ed25519", note: expect.any(String) });
    expect(assuranceOf(71, chain)).toEqual({ label: "uncovered", checkpoint: null, scheme: null, note: expect.any(String) });
    expect(assuranceOf(5, [cp(1, 10)])).toMatchObject({ label: "classical-only" });
  });
  it("refuse: nonsense seqs and an unknown scheme are never post-quantum", () => {
    expect(assuranceOf(0, chain).label).toBe("uncovered");
    expect(assuranceOf(Number.NaN, chain).label).toBe("uncovered");
    expect(assuranceOf(3, [{ n: 1, entries: 10, sig_scheme: "rot13" }]).label).toBe("classical-only");
  });
});
