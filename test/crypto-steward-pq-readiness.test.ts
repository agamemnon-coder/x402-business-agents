// The Crypto Steward's post-quantum readiness rules (policy v3, src/crypto/steward/): a classical-only signature or KEM
// left on a long-lived secret or record, a rotated key beyond its rotation policy (or an old key past its window, or a
// new one nobody witnessed), the release's post-quantum signing key absent, and harvest-now-decrypt-later exposure per
// data class. Breaks if any of those goes unsaid, or if the steward's rotation periods drift from the rotation engine's.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { POLICIES } from "../src/crypto/rotation/policy.js";
import { gatherFacts, readReleaseKey, rotationKeyFacts, type CbomAsset, type StewardFacts } from "../src/crypto/steward/facts.js";
import { buildReport, computeFindings, hndlTable } from "../src/crypto/steward/findings.js";
import { DATA_CLASSES, LONG_LIVED, RELEASE_KEY, ROTATION_RULES } from "../src/crypto/steward/policy.js";

const NOW = new Date("2026-12-04T00:00:00.000Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const asset = (o: Partial<CbomAsset> & Pick<CbomAsset, "ref" | "name">): CbomAsset => ({ assetType: "algorithm", primitive: "signature", classicalBits: 128, quantumCategory: 0, kexGroups: [], occurrences: 3, ...o });
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const base = (o: Partial<StewardFacts> = {}): StewardFacts => ({
  cbom: { source: "cbom", assets: [] }, keys: [], keySources: { checkpoint: ["x"], "agent-identity": ["x"] }, tls: [], libraries: [], advisorySource: "osv",
  transition: { releaseKey: { path: RELEASE_KEY.path, present: true, wellFormed: true }, rotation: { source: "ledger", keys: [] } }, ...o,
});

describe("v3 readiness rules", () => {
  it("the steward's rotation periods are the rotation engine's", () => {
    for (const [cls, r] of Object.entries(ROTATION_RULES)) {
      const p = POLICIES[cls as keyof typeof POLICIES];
      expect({ cls, ...r }).toEqual({ cls, maxAgeDays: p.maxAgeDays, leadDays: p.leadDays, overlapDays: p.overlapDays });
    }
  });

  it("a long-lived record protected by classical signatures only is a finding; one with a post-quantum signature in use is not", () => {
    const ed = asset({ ref: "crypto/algorithm/ed25519", name: "Ed25519" });
    const ml = asset({ ref: "crypto/algorithm/ml-dsa-65", name: "ML-DSA-65", quantumCategory: 3 });
    const withPq = computeFindings(base({ cbom: { source: "c", assets: [ed, ml] } }), NOW).filter((f) => f.kind === "classical-long-lived");
    expect(withPq).toEqual([]);
    const only = computeFindings(base({ cbom: { source: "c", assets: [ed] } }), NOW).filter((f) => f.kind === "classical-long-lived");
    expect(only.map((f) => [f.id, f.severity])).toContainEqual(["classical-long-lived:audit-checkpoints", "medium"]);
    // ES256 approvals: covered by the hybrid checkpoints, and the platform's to move: low.
    const p256 = computeFindings(base({ cbom: { source: "c", assets: [asset({ ref: "crypto/algorithm/ecdsa-p256", name: "ECDSA P-256" })] } }), NOW).find((f) => f.id === "classical-long-lived:passkey-approvals");
    expect(p256).toMatchObject({ severity: "low", evidence: expect.arrayContaining([expect.stringMatching(/covered meanwhile: the hybrid audit checkpoints/)]) });
    expect(LONG_LIVED.map((u) => u.id)).toContain("key-rotation-log");
  });

  it("a rotated key over its policy is high, due soon medium; an old key past its window not yet revoked, and a key never witnessed, are said", () => {
    const keys = rotationKeyFacts([
      { key_class: "checkpoint", key_id: "a".repeat(16), algorithm: "ed25519+ml-dsa-65", created_at: ago(400), status: "ACTIVE", overlap_until: null },
      { key_class: "byok-data-key", key_id: "b".repeat(16), algorithm: "aes-256-gcm", created_at: ago(80), status: "ACTIVE", overlap_until: null },
      { key_class: "notary", key_id: "c".repeat(16), algorithm: "ed25519+ml-dsa-65", created_at: ago(30), status: "OVERLAP", overlap_until: ago(2) },
      { key_class: "approver-pq-leg", key_id: "d".repeat(16), algorithm: "ml-dsa-65", created_at: ago(3), status: "PENDING", overlap_until: null },
      { key_class: "checkpoint", key_id: "e".repeat(16), algorithm: "ed25519+ml-dsa-87", created_at: ago(10), status: "ACTIVE", overlap_until: null },
    ]);
    const f = computeFindings(base({ transition: { releaseKey: { path: RELEASE_KEY.path, present: true, wellFormed: true }, rotation: { source: "ledger", keys } } }), NOW);
    const r = f.filter((x) => x.kind.startsWith("rotation-")).map((x) => [x.id, x.severity]);
    expect(r).toEqual(expect.arrayContaining([
      [`rotation-over-age:checkpoint:${"a".repeat(16)}`, "high"],
      [`rotation-over-age:byok-data-key:${"b".repeat(16)}`, "medium"],
      [`rotation-overlap-ended:notary:${"c".repeat(16)}`, "medium"],
      [`rotation-unwitnessed:approver-pq-leg:${"d".repeat(16)}`, "medium"],
    ]));
    expect(r).toHaveLength(4);
    expect(() => rotationKeyFacts([{ key_class: "nope", key_id: "x", algorithm: "a", created_at: ago(1), status: "ACTIVE", overlap_until: null }])).toThrow();
    // Without an inventory: said, never read as "no key is old".
    expect(computeFindings(base({ transition: { releaseKey: { path: RELEASE_KEY.path, present: true, wellFormed: true }, rotation: null } }), NOW).map((x) => x.id)).toContain("rotation-age-unknown:keys");
  });

  it("the release's post-quantum key: absent is medium, malformed is high, present and well formed is nothing", () => {
    const d = mkdtempSync(join(tmpdir(), "steward-rk-")); dirs.push(d);
    expect(readReleaseKey(d)).toEqual({ path: RELEASE_KEY.path, present: false, wellFormed: false });
    mkdirSync(join(d, "docs/security"), { recursive: true });
    writeFileSync(join(d, RELEASE_KEY.path), "not a key\n");
    expect(readReleaseKey(d)).toMatchObject({ present: true, wellFormed: false });
    writeFileSync(join(d, RELEASE_KEY.path), `purser-release-key-v1 slh-dsa-sha2-192s ${Buffer.alloc(48, 7).toString("base64")}\n`);
    expect(readReleaseKey(d)).toMatchObject({ present: true, wellFormed: true });
    const at = (present: boolean, wellFormed: boolean) => computeFindings(base({ transition: { releaseKey: { path: RELEASE_KEY.path, present, wellFormed }, rotation: { source: "l", keys: [] } } }), NOW).find((x) => x.kind === "release-key-absent")?.severity ?? null;
    expect([at(false, false), at(true, false), at(true, true)]).toEqual(["medium", "high", null]);
  });

  it("harvest now, decrypt later per data class: classical key agreement only is exposed, unmeasured is unknown, symmetric and post-quantum are none", () => {
    const xw = asset({ ref: "crypto/algorithm/x-wing", name: "X-Wing", primitive: "kem", quantumCategory: 3 });
    const ecdh = asset({ ref: "crypto/algorithm/ecdh-p256", name: "ECDH P-256", primitive: "key-agree" });
    const aes = asset({ ref: "crypto/algorithm/aes-256-gcm", name: "AES-256-GCM", primitive: "ae", quantumCategory: 5 });
    const rows = hndlTable([xw, ecdh, aes]);
    expect(rows.map((r) => r.id)).toEqual(DATA_CLASSES.map((c) => c.id));
    expect(rows.find((r) => r.id === "payment-terms-to-notaries")!.exposure).toBe("none");
    expect(rows.find((r) => r.id === "partner-api-workers")!.exposure).toBe("unknown");
    expect(rows.find((r) => r.id === "web-push-notices")!.exposure).toBe("unknown");
    // Without the notary link's X-Wing, the terms to the notaries are no longer said to be protected.
    expect(hndlTable([ecdh, aes]).find((r) => r.id === "payment-terms-to-notaries")!.exposure).toBe("unknown");
    const findings = computeFindings(base({ cbom: { source: "c", assets: [xw, ecdh, aes] } }), NOW).filter((f) => f.kind === "hndl-exposure");
    expect(findings.find((f) => f.id === "hndl-exposure:partner-api-workers")).toMatchObject({ severity: "medium" });
    expect(findings.find((f) => f.id === "hndl-exposure:web-push-notices")).toMatchObject({ severity: "low" });
  });

  it("the repository's own facts: the release key is committed, the notaries' terms travel post-quantum, and the report carries the table", () => {
    const f = gatherFacts();
    // 13 Dec 2026 (go-live step 1, before v2.0.0): docs/security/pq-release-key.pub is committed.
    expect(f.transition?.releaseKey.present).toBe(true);
    const r = buildReport(f, NOW);
    expect(r.findings.map((x) => x.id)).not.toContain("release-key-absent:slh-dsa");
    expect(r.hndl!.find((h) => h.id === "payment-terms-to-notaries")!.exposure).toBe("none");
    expect(r.findings.filter((x) => x.kind === "hndl-exposure").map((x) => x.id).sort()).toEqual(["hndl-exposure:partner-api-workers", "hndl-exposure:web-push-notices"]);
    // Policy v4: the ICC exchange's RSA-OAEP JWE travels only inside TLS offering X25519MLKEM768 alone (src/icc/pqTransport.ts).
    expect(r.hndl!.find((h) => h.id === "icc-exchange-tokens")!.exposure).toBe("none");
  });
});
