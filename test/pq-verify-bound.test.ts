// The cost of a post-quantum check is bounded per request (P03-031). A request on Purser's own channels carries one
// proof: one Ed25519 and one ML-DSA-65 signature, each of its fixed length (the schema is strict), so a request costs
// at most one hybrid verification. The proof header has a hard size cap, refused before it is decoded; and the cheap
// checks (the role, the pinned key, the time) run before any signature is verified, so a flood of wrong proofs costs
// no ML-DSA work. Purser Cloud verifies no certificate chain from a request (src/crypto/pqCa.ts checks one issuer, for
// its own private CA only).
import { describe, expect, it } from "vitest";
import { MAX_PROOF_HEADER, MemoryNonceStore, signerFromSeed, signRequest, verifyRequest } from "../src/crypto/pqChannelAuth.js";

const runner = signerFromSeed(new Uint8Array(32).fill(20));
const stranger = signerFromSeed(new Uint8Array(32).fill(21));
const request = { method: "POST", path: "/v1/sync", body: "{}" };
const verify = (header: string, o: Partial<Parameters<typeof verifyRequest>[0]> = {}) =>
  verifyRequest({ channel: "cloud-sync", role: "runner", header, request, pinned: runner, nonces: new MemoryNonceStore(), ...o });
const proof = (h: string) => JSON.parse(Buffer.from(h, "base64url").toString("utf8")) as Record<string, unknown>;
const header = (p: Record<string, unknown>) => Buffer.from(JSON.stringify(p), "utf8").toString("base64url");
// A proof whose ML-DSA-65 signature is the right length but garbage: verifying it would cost the full ML-DSA work.
const garbage = (h: string) => header({ ...proof(h), ml_dsa_65: Buffer.alloc(3309, 7).toString("base64url") });

describe("PQ verification cost per request (P03-031)", () => {
  it("a real proof fits well under the header cap; a header over it is refused before it is decoded", async () => {
    const h = signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request });
    expect(h.length).toBeLessThan(MAX_PROOF_HEADER);
    expect(MAX_PROOF_HEADER).toBeLessThanOrEqual(8_192);
    await expect(verify(h + "A".repeat(MAX_PROOF_HEADER))).rejects.toMatchObject({ code: "bad_frame", message: expect.stringMatching(/longer than/) });
    await expect(verify("A".repeat(1_000_000))).rejects.toMatchObject({ code: "bad_frame", message: expect.stringMatching(/longer than/) });
  });

  it("one signature per leg: a second ML-DSA signature, or a list of them, is refused as a malformed proof", async () => {
    const h = signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request });
    await expect(verify(header({ ...proof(h), ml_dsa_65_2: proof(h).ml_dsa_65 }))).rejects.toMatchObject({ code: "bad_frame" });
    await expect(verify(header({ ...proof(h), ml_dsa_65: [proof(h).ml_dsa_65, proof(h).ml_dsa_65] }))).rejects.toMatchObject({ code: "bad_frame" });
  });

  it("the role, the pinned key and the time are refused before any signature is verified", async () => {
    // Each carries a garbage ML-DSA signature: had it been verified first, the refusal would be bad_signature.
    await expect(verify(garbage(signRequest({ channel: "cloud-sync", role: "cloud", signer: runner, request })))).rejects.toMatchObject({ code: "wrong_role" });
    await expect(verify(garbage(signRequest({ channel: "cloud-sync", role: "runner", signer: stranger, request })))).rejects.toMatchObject({ code: "wrong_peer_key" });
    const old = signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request, now: new Date("2026-01-01T00:00:00Z") });
    await expect(verify(garbage(old))).rejects.toMatchObject({ code: "stale" });
    // And with every cheap check passing, the garbage signature itself is refused.
    await expect(verify(garbage(signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request })))).rejects.toMatchObject({ code: "bad_signature" });
  });
});
