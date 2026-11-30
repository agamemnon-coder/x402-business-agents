// Hybrid post-quantum signatures on the signed manifests (30 Nov; src/audit/pq.ts, docs/security/post-quantum.md): an
// audit pack and a compliance-evidence set made now carry ML-DSA-65 (FIPS 204) beside Ed25519, under the scheme marker
// the Ed25519 signature covers; both must verify. One made before (Ed25519 alone) still verifies and says so. A forger
// who can make Ed25519 signatures (an oracle over the Ed25519 key: what Shor's algorithm would give) cannot pass a
// changed hybrid manifest. Without the ML-DSA-65 code the Ed25519 half is checked and the pack is NOT valid. Test keys only.
import { generateKeyPairSync, sign as edSign } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { afterEach, describe, expect, it } from "vitest";
import { rawPublicKey } from "../src/audit/checkpoint.js";
import { audit } from "../src/audit/log.js";
import { buildAuditPack, verifyAuditPack, type AuditPack } from "../src/audit/pack.js";
import { HYBRID_SCHEME, ML_DSA_65, pqSignerFor, simulatePqMissing } from "../src/audit/pq.js";
import { buildComplianceEvidence, verifyComplianceEvidence } from "../src/compliance/evidence.js";
import { openDb } from "../src/db/open.js";

const key = generateKeyPairSync("ed25519").privateKey;
const pub = rawPublicKey(key);
const pq = pqSignerFor(key);
const PERIOD = { from: "2026-11-01", to: "2026-11-30" };

function world() {
  const db = openDb(":memory:");
  audit(db, "system", "x.note", "a", { origin: null }, new Date("2026-11-05T09:00:00Z"));
  audit(db, "system", "x.note", "b", { origin: null }, new Date("2026-11-06T09:00:00Z"));
  return db;
}
const sig = (r: { checks: { check: string; ok: boolean; detail: string; not_checked?: boolean }[] }) => r.checks.find((c) => c.check === "signature")!;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe("an audit pack made now is hybrid", () => {
  const pack = buildAuditPack(world(), PERIOD, { key }, new Date("2026-12-01T08:00:00Z"));

  it("names the scheme and the ML-DSA-65 key inside the signed manifest, and carries both signatures", () => {
    expect(pack.manifest).toMatchObject({ sig_scheme: HYBRID_SCHEME, pq_public_key: pq.publicKey });
    expect(Buffer.from(pack.pq_signature!, "base64url")).toHaveLength(ML_DSA_65.signature);
    const r = verifyAuditPack(clone(pack), { trusted: [pub, pq.publicKey] });
    expect(r.ok).toBe(true);
    expect(sig(r).detail).toContain("Ed25519 and ML-DSA-65 verify");
  });

  it("an Ed25519 forger changes the manifest and re-signs it: ML-DSA-65 does not match", () => {
    const forged = clone(pack);
    forged.manifest.audit.log_rows += 1;
    forged.signature = edSign(null, Buffer.from(jcs(forged.manifest as unknown as Json), "utf8"), key).toString("base64url");
    const r = verifyAuditPack(forged, { trusted: [pub] });
    expect(r.ok).toBe(false);
    expect(sig(r)).toMatchObject({ ok: false, detail: expect.stringContaining("ML-DSA-65 does not verify") });
  });

  it("stripped to Ed25519 alone: without pq_signature it fails; with the marker taken out too, Ed25519 fails (it signed the marker)", () => {
    const noPq = clone(pack) as AuditPack;
    delete noPq.pq_signature;
    expect(sig(verifyAuditPack(noPq, { trusted: [pub] }))).toMatchObject({ ok: false, detail: expect.stringContaining("no pq_signature") });
    delete noPq.manifest.sig_scheme;
    delete noPq.manifest.pq_public_key;
    expect(sig(verifyAuditPack(noPq, { trusted: [pub] }))).toMatchObject({ ok: false, detail: expect.stringContaining("Ed25519 does not verify") });
  });

  it("without the ML-DSA-65 code: the Ed25519 half is checked, the ML-DSA-65 half is NOT, and the pack is not valid", () => {
    simulatePqMissing(true);
    try {
      const r = verifyAuditPack(clone(pack), { trusted: [pub] });
      expect(r.ok).toBe(false);
      expect(sig(r)).toMatchObject({ ok: false, not_checked: true, detail: expect.stringMatching(/Ed25519 verifies.*ML-DSA-65 .*NOT checked/) });
    } finally { simulatePqMissing(false); }
  });
});

describe("a pack made before (Ed25519 alone) still verifies, labelled", () => {
  afterEach(() => simulatePqMissing(false));
  it("verifies with Ed25519 alone, with or without the ML-DSA-65 code, and says it is Ed25519-only", () => {
    // The format before 30 Nov: no marker, no ML-DSA-65 key, Ed25519 over the manifest.
    const old = clone(buildAuditPack(world(), PERIOD, { key }, new Date("2026-12-01T08:00:00Z")));
    delete old.manifest.sig_scheme;
    delete old.manifest.pq_public_key;
    delete old.pq_signature;
    old.signature = edSign(null, Buffer.from(jcs(old.manifest as unknown as Json), "utf8"), key).toString("base64url");
    const r = verifyAuditPack(clone(old), { trusted: [pub] });
    expect(r.ok).toBe(true);
    expect(sig(r).detail).toContain("Ed25519 only");
    simulatePqMissing(true);
    expect(verifyAuditPack(clone(old), { trusted: [pub] }).ok).toBe(true);
    simulatePqMissing(false);
    // With the ML-DSA-65 key pinned, an Ed25519-only pack does not satisfy that pin.
    expect(verifyAuditPack(clone(old), { trusted: [pub, pq.publicKey] }).ok).toBe(false);
  });
});

describe("compliance evidence is hybrid the same way", () => {
  it("verifies with both; an Ed25519 forger's changed manifest fails", () => {
    const db = world();
    const ev = buildComplianceEvidence(db, PERIOD, { key });
    const top = JSON.parse(ev.files["manifest.json"]!) as { manifest: Record<string, unknown>; signature: string; pq_signature?: string };
    expect(top.manifest).toMatchObject({ sig_scheme: HYBRID_SCHEME, pq_public_key: pq.publicKey });
    expect(verifyComplianceEvidence(ev.files, { trusted: [pub] }).checks.find((c) => c.check === "signature")).toMatchObject({ ok: true });
    const forged = { ...top, manifest: { ...top.manifest, period: { from: "2026-10-01", to: "2026-11-30" } } };
    forged.signature = edSign(null, Buffer.from(jcs(forged.manifest as unknown as Json), "utf8"), key).toString("base64url");
    const r = verifyComplianceEvidence({ ...ev.files, "manifest.json": JSON.stringify(forged) }, { trusted: [pub] });
    expect(r.checks.find((c) => c.check === "signature")).toMatchObject({ ok: false, detail: expect.stringContaining("ML-DSA-65 does not verify") });
  });
});
