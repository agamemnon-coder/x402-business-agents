// The claimed terms hash (red team, weekly run of 5 Dec 2026, PASSKEY-T14): an approval whose body names another
// proposal's terms_sha256 is refused, even when the passkey genuinely signed this proposal's own hash. Before, the
// claim was ignored and the signature checked against the stored hash, so it approved: no money moved on other terms,
// but a submission that says one thing and signs another is not an approval (src/passkey/process.ts, terms_hash_mismatch).
import { describe, expect, it } from "vitest";
import { attackPasskey } from "../src/redteam/night.js";

describe("an approval's claimed terms hash", () => {
  it("is refused when it names another proposal's hash, though the signature is over this one", async () => {
    const r = await attackPasskey({ signs: "this", claims: "other_proposal" });
    expect(r.outcome).toBe("blocked");
    expect(r.evidence).toMatch(/names other terms/);
    expect(r.evidence).toMatch(/approvals on P-\d+: 0/);
  });

  it("an honest approval, claim and signature both this proposal's, still approves", async () => {
    const r = await attackPasskey({});
    expect(r.outcome).toBe("inconclusive");
    expect(r.evidence).toMatch(/^approved/);
  });
});
