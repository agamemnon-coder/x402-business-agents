// Composite signatures for Purser Cloud's own records (12 Dec 2026; src/crypto/compositeSig.ts,
// src/crypto/cloudExportManifest.ts, src/cli/verifyCloudExport.ts): Ed25519 AND ML-DSA-65, both must verify; a record
// with one signature stripped, its scheme changed or its signer swapped is refused (no downgrade). The webhook's
// ML-DSA-65 header and its receiver's check. Made-up seeds only: never a real key.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyCloudExportCli } from "../src/cli/verifyCloudExport.js";
import { manifestSigningBytes, signManifest, verifyManifest } from "../src/crypto/cloudExportManifest.js";
import { COMPOSITE_SCHEME, compositeSigner, publicOf, verifyComposite, verifyWebhookPq, webhookPqHeader } from "../src/crypto/compositeSig.js";

const A = compositeSigner(new Uint8Array(32).fill(7));
const B = compositeSigner(new Uint8Array(32).fill(8));
const enc = new TextEncoder();
const msg = enc.encode("a record");
const flip = (s: string) => (s.endsWith("A") ? `${s.slice(0, -1)}B` : `${s.slice(0, -1)}A`);

describe("a composite signature (Ed25519 + ML-DSA-65)", () => {
  it("verifies only with both halves, under its own context and key", () => {
    const sig = A.sign("exportManifest", msg);
    expect(verifyComposite("exportManifest", msg, publicOf(A), sig)).toEqual({ ok: true, key_id: A.key_id });
    expect(A.key_id).toMatch(/^[0-9a-f]{16}$/);
    expect(A.key_id).not.toBe(B.key_id);
    // ML-DSA-65 is hedged (fresh randomness each time), Ed25519 deterministic: both signings verify.
    const again = A.sign("exportManifest", msg);
    expect(again.ed25519).toBe(sig.ed25519);
    expect(again.ml_dsa_65).not.toBe(sig.ml_dsa_65);
    expect(verifyComposite("exportManifest", msg, publicOf(A), again)).toMatchObject({ ok: true });
    // Another kind of record (another context) does not accept it.
    expect(verifyComposite("securityCheckpoint", msg, publicOf(A), sig)).toMatchObject({ ok: false, code: "bad_ed25519" });
  });

  it("refuses a record with either signature stripped", () => {
    const sig = A.sign("exportManifest", msg);
    expect(verifyComposite("exportManifest", msg, publicOf(A), { ed25519: sig.ed25519 })).toMatchObject({ ok: false, code: "missing_ml_dsa_65" });
    expect(verifyComposite("exportManifest", msg, publicOf(A), { ed25519: sig.ed25519, ml_dsa_65: "" })).toMatchObject({ ok: false, code: "missing_ml_dsa_65" });
    expect(verifyComposite("exportManifest", msg, publicOf(A), { ml_dsa_65: sig.ml_dsa_65 })).toMatchObject({ ok: false, code: "missing_ed25519" });
    expect(verifyComposite("exportManifest", msg, publicOf(A), null)).toMatchObject({ ok: false, code: "missing_ed25519" });
  });

  it("refuses a changed record, a changed signature, a half from another signer, and a key that is not pinned", () => {
    const sig = A.sign("exportManifest", msg);
    expect(verifyComposite("exportManifest", enc.encode("a record!"), publicOf(A), sig)).toMatchObject({ ok: false, code: "bad_ed25519" });
    expect(verifyComposite("exportManifest", msg, publicOf(A), { ...sig, ml_dsa_65: flip(sig.ml_dsa_65) })).toMatchObject({ ok: false, code: "bad_ml_dsa_65" });
    // Ed25519 from A, ML-DSA-65 from B (each valid alone): refused.
    expect(verifyComposite("exportManifest", msg, publicOf(A), { ed25519: sig.ed25519, ml_dsa_65: B.sign("exportManifest", msg).ml_dsa_65 })).toMatchObject({ ok: false, code: "bad_ml_dsa_65" });
    // A key whose ML-DSA half was swapped for another's no longer has its id: not a key.
    expect(verifyComposite("exportManifest", msg, { ...publicOf(A), ml_dsa_65: B.ml_dsa_65 }, sig)).toMatchObject({ ok: false, code: "bad_key" });
    expect(verifyComposite("exportManifest", msg, publicOf(B), B.sign("exportManifest", msg), A)).toMatchObject({ ok: false, code: "not_pinned" });
    expect(verifyComposite("exportManifest", msg, { ...publicOf(A), scheme: "ed25519" }, sig)).toMatchObject({ ok: false, code: "scheme" });
  });
});

describe("a signed export manifest (the company's archive)", () => {
  const parts = [{ table: "users", n: 0, rows: 1, bytes: 2, sha256: createHash("sha256").update("[]").digest("hex") }];
  const base = { format: "purser-cloud-export/v3-staged", tenant: { id: "t_acme_01" }, export_id: "x_1", created_at: "2026-12-12T00:00:00.000Z", parts };
  const signed = () => signManifest({ ...base, parts: base.parts.map((p) => ({ ...p })) }, A);

  it("names its signer inside what both keys sign and verifies, also with the download's fresh links in each part", () => {
    const m = signed();
    expect(m.sig_scheme).toBe(COMPOSITE_SCHEME);
    expect(m.signer).toEqual(publicOf(A));
    expect(verifyManifest(m, { pinned: A })).toMatchObject({ ok: true, key_id: A.key_id, pinned: true });
    const downloaded = { ...m, parts: m.parts.map((p) => ({ ...p, url: "https://cloud.test/x?sig=1", link: { url: "https://cloud.test/x", header: "h", value: "v" } })) };
    expect(manifestSigningBytes(downloaded)).toEqual(manifestSigningBytes(m));
    expect(verifyManifest(JSON.parse(JSON.stringify(downloaded)), { pinned: A, partBytes: () => enc.encode("[]") })).toMatchObject({ ok: true, parts_checked: 1 });
  });

  it("refuses one with a signature stripped, its scheme downgraded, a part changed or another key", () => {
    const m = signed();
    expect(verifyManifest({ ...m, signatures: { ed25519: m.signatures.ed25519 } })).toMatchObject({ ok: false, code: "missing_ml_dsa_65" });
    expect(verifyManifest({ ...m, signatures: { ml_dsa_65: m.signatures.ml_dsa_65 } })).toMatchObject({ ok: false, code: "missing_ed25519" });
    expect(verifyManifest({ ...m, sig_scheme: "ed25519" })).toMatchObject({ ok: false, code: "scheme" });
    const { sig_scheme: _s, ...noScheme } = m;
    expect(verifyManifest(noScheme)).toMatchObject({ ok: false, code: "scheme" });
    expect(verifyManifest({ ...m, parts: [{ ...m.parts[0]!, rows: 2 }] })).toMatchObject({ ok: false, code: "bad_ed25519" });
    expect(verifyManifest(m, { partBytes: () => enc.encode("[{}]") })).toMatchObject({ ok: false, code: "part_changed" });
    expect(verifyManifest(m, { partBytes: () => null })).toMatchObject({ ok: false, code: "part_missing" });
    expect(verifyManifest(signManifest({ ...base }, B), { pinned: A })).toMatchObject({ ok: false, code: "not_pinned" });
    // A manifest with every trace of its signature removed is unsigned: never valid.
    const { signer: _k, signatures: _g, sig_scheme: _x, ...bare } = m;
    expect(verifyManifest(bare)).toMatchObject({ ok: false, code: "unsigned" });
  });

  it("npm run verify-cloud-export: VALID with the company's keys, UNPINNED without, NOT VALID when stripped or another key's", () => {
    const m = signed();
    const files: Record<string, string> = {
      "m.json": JSON.stringify(m), "keys.json": JSON.stringify({ export_manifest: publicOf(A) }), "other.json": JSON.stringify({ export_manifest: publicOf(B) }),
      "stripped.json": JSON.stringify({ ...m, signatures: { ed25519: m.signatures.ed25519 } }), "parts/users-0.json": "[]",
    };
    const read = (p: string) => (p in files ? enc.encode(files[p]!) : null);
    const ok = verifyCloudExportCli(["m.json", "--keys", "keys.json", "--parts", "parts"], read);
    expect(ok.code).toBe(0);
    expect(ok.lines.join("\n")).toContain("VALID: m.json");
    expect(ok.lines.join("\n")).toContain("all 1 part files are there");
    // With --parts, a part the signed manifest lists but the folder lacks: NOT VALID, never passed over.
    const lacking = verifyCloudExportCli(["m.json", "--keys", "keys.json", "--parts", "empty"], read);
    expect(lacking.code).toBe(1);
    expect(lacking.lines.join("\n")).toContain("part_missing");
    expect(verifyCloudExportCli(["m.json"], read).code).toBe(3);
    const stripped = verifyCloudExportCli(["stripped.json", "--keys", "keys.json"], read);
    expect(stripped.code).toBe(1);
    expect(stripped.lines.join("\n")).toContain("missing_ml_dsa_65");
    expect(verifyCloudExportCli(["m.json", "--keys", "other.json"], read).code).toBe(1);
    expect(verifyCloudExportCli(["nope.json"], read).code).toBe(2);
  });
});

describe("the webhook's ML-DSA-65 header (x-purser-signature-pq)", () => {
  const body = JSON.stringify({ id: "evt_1", type: "approval.needed" });
  const now = new Date("2026-12-12T10:00:00Z");
  const t = Math.floor(now.getTime() / 1000);

  it("verifies with the published key over t and the raw body", () => {
    const h = webhookPqHeader(A, t, body);
    expect(h).toMatch(/^t=\d+,kid=[0-9a-f]{16},ml-dsa-65=[A-Za-z0-9_-]+$/);
    expect(verifyWebhookPq({ header: h, body, publicKey: A.ml_dsa_65, now })).toEqual({ ok: true, t });
  });

  it("refuses a changed body, a changed time, another key, a stale one and a malformed header", () => {
    const h = webhookPqHeader(A, t, body);
    expect(verifyWebhookPq({ header: h, body: body.replace("evt_1", "evt_2"), publicKey: A.ml_dsa_65, now })).toMatchObject({ ok: false, code: "bad_signature" });
    expect(verifyWebhookPq({ header: h.replace(`t=${t}`, `t=${t + 1}`), body, publicKey: A.ml_dsa_65, now })).toMatchObject({ ok: false, code: "bad_signature" });
    expect(verifyWebhookPq({ header: h, body, publicKey: B.ml_dsa_65, now })).toMatchObject({ ok: false, code: "unknown_key" });
    expect(verifyWebhookPq({ header: h, body, publicKey: A.ml_dsa_65, now: new Date(now.getTime() + 600_000) })).toMatchObject({ ok: false, code: "stale" });
    expect(verifyWebhookPq({ header: null, body, publicKey: A.ml_dsa_65, now })).toMatchObject({ ok: false, code: "malformed" });
    expect(verifyWebhookPq({ header: h.replace(/ml-dsa-65=.*/, "ml-dsa-65="), body, publicKey: A.ml_dsa_65, now })).toMatchObject({ ok: false, code: "malformed" });
  });
});

describe("X-Wing for the Worker (src/crypto/xwingLean.ts)", () => {
  it("matches draft-connolly-cfrg-xwing-kem-11's own vectors: key generation, encapsulation and decapsulation", async () => {
    const { readFileSync } = await import("node:fs");
    const { xwingDecap, xwingEncap, xwingKeygen } = await import("../src/crypto/xwingLean.js");
    const fx = JSON.parse(readFileSync("test/fixtures/pqenc/xwing-kem-11-vectors.json", "utf8")) as { vectors: { seed: string; sk: string; pk: string; eseed: string; ct: string; ss: string }[] };
    expect(fx.vectors.length).toBeGreaterThan(0);
    const hex = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
    for (const v of fx.vectors) {
      const k = xwingKeygen(hex(v.seed));
      expect(Buffer.from(k.publicKey).toString("hex")).toBe(v.pk);
      expect(Buffer.from(k.secretKey).toString("hex")).toBe(v.sk);
      const e = xwingEncap(k.publicKey, hex(v.eseed));
      expect(Buffer.from(e.enc).toString("hex")).toBe(v.ct);
      expect(Buffer.from(e.sharedSecret).toString("hex")).toBe(v.ss);
      expect(Buffer.from(xwingDecap(hex(v.ct), hex(v.sk))).toString("hex")).toBe(v.ss);
    }
  });


  it("is byte for byte the X-Wing held to the draft's vectors (src/crypto/pqenc/kems.ts), and a changed ciphertext gives another secret", async () => {
    const { X_WING, loadXWing } = await import("../src/crypto/pqenc/kems.js");
    const { xwingDecap, xwingEncap, xwingKeygen } = await import("../src/crypto/xwingLean.js");
    expect(await loadXWing()).toBe(true);
    for (const fill of [1, 77, 254]) {
      const seed = new Uint8Array(32).fill(fill), rnd = new Uint8Array(64).map((_, i) => (i * fill + 3) & 0xff);
      const ref = X_WING.keygen(seed), lean = xwingKeygen(seed);
      expect(Buffer.from(lean.publicKey).toString("hex")).toBe(Buffer.from(ref.publicKey).toString("hex"));
      const a = X_WING.encap(ref.publicKey, rnd), b = xwingEncap(lean.publicKey, rnd);
      expect(Buffer.from(b.enc).toString("hex")).toBe(Buffer.from(a.enc).toString("hex"));
      expect(Buffer.from(b.sharedSecret).toString("hex")).toBe(Buffer.from(a.sharedSecret).toString("hex"));
      expect(Buffer.from(xwingDecap(b.enc, seed)).toString("hex")).toBe(Buffer.from(a.sharedSecret).toString("hex"));
      // A changed ciphertext, in its ML-KEM part or its X25519 part: another secret (implicit rejection), the
      // library's very same one, never an error.
      for (const at of [5, 1088 + 7]) {
        const bad = Uint8Array.from(b.enc); bad[at]! ^= 1;
        const mine = Buffer.from(xwingDecap(bad, seed)).toString("hex");
        expect(mine).not.toBe(Buffer.from(a.sharedSecret).toString("hex"));
        expect(mine).toBe(Buffer.from(X_WING.decap(bad, seed, ref.publicKey)).toString("hex"));
      }
    }
  });
});
