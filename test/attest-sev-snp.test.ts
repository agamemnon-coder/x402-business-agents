// The SEV-SNP attestation verifier and the confidential notary's policy (src/attest/; docs/security/confidential-
// notary.md). Real AMD vectors first (test/fixtures/sev-snp/: AMD's own Milan and Genoa chains, two reports from real
// Milan chips with their VCEKs), then a generated AMD world (test/fakes/sevSnp.ts) for every refusal that needs a
// validly signed report saying the wrong thing. No network.
import { readFileSync } from "node:fs";
import { createHash, generateKeyPairSync, X509Certificate } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { certParts, DerError, parseDer } from "../src/attest/der.js";
import { acceptNotaryCoSignature, notaryReportData, verifyNotaryAttestation, type NotaryAttestation, type NotaryPolicy, type TrustedNotaryKey } from "../src/attest/notary.js";
import { AMD_ARK_SPKI_SHA256, AttestError, checkSnpPolicy, guestPolicy, parseSnpReport, verifySnpReport, type AmdCertChain } from "../src/attest/sevSnp.js";
import { FakeKey } from "./fakes/kms.js";
import { amdExtensions, makeCert, makeCrl, measurementOf, snpWorld, TEST_TCB, type SnpWorld } from "./fakes/sevSnp.js";

const fx = (f: string) => new Uint8Array(readFileSync(new URL(`fixtures/sev-snp/${f}`, import.meta.url)));
const pems = (f: string) => readFileSync(new URL(`fixtures/sev-snp/${f}`, import.meta.url), "utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)!;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const code = (f: () => unknown): string => { try { f(); return "accepted"; } catch (e) { return e instanceof AttestError ? e.code : `threw ${String(e)}`; } };

const [milanAsk, milanArk] = pems("milan-ask-ark.pem");
const [genoaAsk, genoaArk] = pems("genoa-ask-ark.pem");
const NOW = new Date("2026-12-04T12:00:00Z");
// The ARK's CRL as AMD's KDS served it on 12 Dec 2026 (thisUpdate 24 Nov 2026, nextUpdate 9 Jan 2027; nothing revoked).
const milanCrl = fx("milan-vcek-crl.der");
const virtee = { report: fx("virtee-milan-report.bin"), chain: { ark: milanArk!, ask: milanAsk!, leaf: fx("virtee-milan-vcek.der"), crl: milanCrl } };
const goSev = { report: fx("go-sev-guest-milan-report.bin"), chain: { ark: milanArk!, ask: milanAsk!, leaf: fx("go-sev-guest-milan-vcek.der"), crl: milanCrl } };

describe("AMD's real certificates and reports (test/fixtures/sev-snp)", () => {
  it("the pinned ARKs are the ones AMD's KDS serves, and each ASK/ASVK is the ARK's", () => {
    expect(verifySnpReport(virtee.report, virtee.chain, { product: "Milan", now: NOW }).endorsement).toBe("vcek");
    const spkiSha = (pem: string) => createHash("sha256").update(new X509Certificate(pem).publicKey.export({ type: "spki", format: "der" })).digest("hex");
    expect(spkiSha(milanArk!)).toBe(AMD_ARK_SPKI_SHA256.Milan);
    expect(spkiSha(genoaArk!)).toBe(AMD_ARK_SPKI_SHA256.Genoa);
    expect(spkiSha(pems("milan-asvk-ark.pem")[1]!)).toBe(AMD_ARK_SPKI_SHA256.Milan);
    expect(new X509Certificate(genoaAsk!).verify(new X509Certificate(genoaArk!).publicKey)).toBe(true);
    expect(new X509Certificate(pems("milan-asvk-ark.pem")[0]!).verify(new X509Certificate(milanArk!).publicKey)).toBe(true);
  });

  it("verifies a real Milan report end to end: ARK -> ASK -> VCEK (hwID = CHIP_ID, SPLs = REPORTED_TCB), then ECDSA P-384", () => {
    const v = verifySnpReport(virtee.report, virtee.chain, { product: "Milan", now: NOW });
    expect(v.report.version).toBe(2);
    expect(v.report.reportedTcb).toEqual({ bootloader: 3, tee: 0, snp: 8, microcode: 115 });
    expect(hex(v.report.measurement)).toBe("7a1e5c266c0108dbc9bb94fa926951320940915d0aafb42464bd88b579ea158d3e1a0dc39b2c60bd95b9c480cd81841f");
    expect(guestPolicy(v.report.policy)).toMatchObject({ debug: false, migrateMa: false, smt: true });
    expect(verifySnpReport(goSev.report, goSev.chain, { product: "Milan", now: NOW }).report.reportedTcb.microcode).toBe(68);
  });

  it("one changed byte anywhere in the signed part, or in the signature, is refused", () => {
    for (const at of [0x04, 0x50, 0x90, 0x1a0, 0x29f]) {
      const r = Uint8Array.from(virtee.report);
      r[at]! ^= 1;
      expect(code(() => verifySnpReport(r, virtee.chain, { product: "Milan", now: NOW })), `byte ${at}`).toMatch(/bad_report_signature|chip_mismatch|tcb_mismatch/);
    }
    const r = Uint8Array.from(virtee.report);
    r[0x2a0 + 5]! ^= 1;
    expect(code(() => verifySnpReport(r, virtee.chain, { product: "Milan", now: NOW }))).toBe("bad_report_signature");
  });

  it("refuses another chip's VCEK, the Genoa chain for a Milan report, and the wrong product", () => {
    expect(code(() => verifySnpReport(virtee.report, { ...virtee.chain, leaf: goSev.chain.leaf }, { product: "Milan", now: NOW }))).toBe("chip_mismatch");
    expect(code(() => verifySnpReport(virtee.report, { ark: genoaArk!, ask: genoaAsk!, leaf: virtee.chain.leaf }, { product: "Milan", now: NOW }))).toBe("untrusted_root");
    expect(code(() => verifySnpReport(virtee.report, { ark: milanArk!, ask: genoaAsk!, leaf: virtee.chain.leaf }, { product: "Milan", now: NOW }))).toBe("bad_chain");
    expect(code(() => verifySnpReport(virtee.report, { ark: genoaArk!, ask: genoaAsk!, leaf: virtee.chain.leaf }, { product: "Genoa", now: NOW }))).toBe("bad_chain");
    expect(code(() => verifySnpReport(virtee.report, virtee.chain, { product: "Turin" as "Milan", now: NOW }))).toBe("unsupported_product");
  });

  it("refuses a certificate outside its validity (the VCEK of 2023 expires in 2030)", () => {
    expect(code(() => verifySnpReport(virtee.report, virtee.chain, { product: "Milan", now: new Date("2031-01-01T00:00:00Z") }))).toBe("certificate_not_valid_now");
  });

  it("the real go-sev-guest report is authentic but allows DEBUG: the policy refuses it", () => {
    const v = verifySnpReport(goSev.report, goSev.chain, { product: "Milan", now: NOW });
    expect(guestPolicy(v.report.policy).debug).toBe(true);
    expect(code(() => checkSnpPolicy(v, { measurements: [hex(v.report.measurement)] }))).toBe("debug_enabled");
  });

  it("reads the VCEK's AMD extensions with the strict DER reader, and the reader refuses malformed DER", () => {
    const p = certParts(virtee.chain.leaf);
    expect(p.signatureAlgorithm).toBe("1.2.840.113549.1.1.10");
    expect(hex(p.extensions.get("1.3.6.1.4.1.3704.1.4")!)).toBe(hex(virtee.report.subarray(0x1a0, 0x1e0)));
    expect(() => parseDer(Uint8Array.of(0x30, 0x80, 0, 0))).toThrow(DerError);
    expect(() => parseDer(Uint8Array.of(0x30, 0x81, 0x01, 0x00))).toThrow(DerError);
    expect(() => parseDer(Uint8Array.of(0x30, 0x05, 0x00))).toThrow(DerError);
    expect(() => parseDer(Uint8Array.of(0x02, 0x01, 0x00, 0x00))).toThrow(DerError);
  });

  it("refuses what is not a report: a short one, version 1, an unknown signature algorithm", () => {
    expect(code(() => parseSnpReport(virtee.report.subarray(0, 1000)))).toBe("bad_report");
    const v1 = Uint8Array.from(virtee.report);
    v1[0] = 1;
    expect(code(() => parseSnpReport(v1))).toBe("unsupported_version");
    const alg = Uint8Array.from(virtee.report);
    alg[0x34] = 2;
    expect(code(() => verifySnpReport(alg, virtee.chain, { product: "Milan", now: NOW }))).toBe("bad_signature_algorithm");
  });
});

describe("the ARK's CRL (P02-023, P05-033): required, current, signed by the ARK, and the ASK or ASVK not on it", () => {
  it("AMD's real Milan CRL verifies under the real Milan ARK; the Genoa ARK's CRL is not this ARK's", () => {
    expect(verifySnpReport(virtee.report, virtee.chain, { product: "Milan", now: NOW }).endorsement).toBe("vcek");
    expect(code(() => verifySnpReport(virtee.report, { ...virtee.chain, crl: fx("genoa-vcek-crl.der") }, { product: "Milan", now: NOW }))).toBe("bad_collateral");
  });

  it("refuses: no CRL, a CRL that does not parse, one changed bit, a CRL before its thisUpdate or after its nextUpdate", () => {
    const { crl: _drop, ...noCrl } = virtee.chain;
    expect(code(() => verifySnpReport(virtee.report, noCrl, { product: "Milan", now: NOW }))).toBe("collateral_missing");
    expect(code(() => verifySnpReport(virtee.report, { ...virtee.chain, crl: Uint8Array.of(0x30, 0x03, 0x02, 0x01, 0x01) }, { product: "Milan", now: NOW }))).toBe("bad_collateral");
    const flipped = Uint8Array.from(milanCrl);
    flipped[flipped.length - 10]! ^= 1;
    expect(code(() => verifySnpReport(virtee.report, { ...virtee.chain, crl: flipped }, { product: "Milan", now: NOW }))).toBe("bad_collateral");
    // The VCEK is valid until 2030: only the CRL's dates refuse these.
    expect(code(() => verifySnpReport(virtee.report, virtee.chain, { product: "Milan", now: new Date("2027-02-01T00:00:00Z") }))).toBe("collateral_expired");
    expect(code(() => verifySnpReport(virtee.report, virtee.chain, { product: "Milan", now: new Date("2026-11-01T00:00:00Z") }))).toBe("collateral_expired");
  });

  describe("a generated ARK", () => {
    let w: SnpWorld;
    beforeAll(async () => { w = await snpWorld("Milan"); }, 60_000);
    const opts = () => ({ product: "Milan" as const, now: NOW, arkSpkiSha256: w.arkSpkiSha256 });
    const vlekReport = () => w.report({ keyInfo: 1 << 2, chipId: new Uint8Array(64) });

    it("a revoked ASK refuses every VCEK report; a revoked ASVK every VLEK report, and the VCEK chain still verifies", () => {
      const askRevoked = makeCrl({ issuer: "ARK-Milan", signer: w.arkKey, revoked: [7, 2] });
      expect(code(() => verifySnpReport(w.report(), { ...w.vcekChain(), crl: askRevoked }, opts()))).toBe("certificate_revoked");
      const asvkRevoked = makeCrl({ issuer: "ARK-Milan", signer: w.arkKey, revoked: [3] });
      expect(code(() => verifySnpReport(vlekReport(), { ...w.vlekChain(), crl: asvkRevoked }, opts()))).toBe("certificate_revoked");
      expect(verifySnpReport(w.report(), { ...w.vcekChain(), crl: asvkRevoked }, opts()).endorsement).toBe("vcek");
      expect(verifySnpReport(vlekReport(), { ...w.vlekChain(), crl: askRevoked }, opts()).endorsement).toBe("vlek");
    });

    it("refuses a CRL in the ARK's name signed by another key, signed with PKCS#1 v1.5, issued by another name, or without nextUpdate", () => {
      expect(code(() => verifySnpReport(w.report(), { ...w.vcekChain(), crl: makeCrl({ issuer: "ARK-Milan", signer: w.askKey }) }, opts()))).toBe("bad_collateral");
      expect(code(() => verifySnpReport(w.report(), { ...w.vcekChain(), crl: makeCrl({ issuer: "ARK-Milan", signer: w.arkKey, pkcs1: true }) }, opts()))).toBe("bad_collateral");
      expect(code(() => verifySnpReport(w.report(), { ...w.vcekChain(), crl: makeCrl({ issuer: "SEV-Milan", signer: w.arkKey }) }, opts()))).toBe("bad_collateral");
      expect(code(() => verifySnpReport(w.report(), { ...w.vcekChain(), crl: makeCrl({ issuer: "ARK-Milan", signer: w.arkKey, nextUpdate: null }) }, opts()))).toBe("collateral_expired");
    });

    it("the notary's attestation is refused without the CRL, or with its ASK revoked: no key is trusted", () => {
      const key = generateKeyPairSync("ed25519");
      const pub = new Uint8Array(key.publicKey.export({ type: "spki", format: "der" }).subarray(12));
      const report = w.report({ reportData: notaryReportData("ed25519", pub) });
      const policy: NotaryPolicy = { products: ["Milan"], measurements: [hex(measurementOf("notary-image"))], arkSpkiSha256: w.arkSpkiSha256 };
      const att = (chain: AmdCertChain): NotaryAttestation => ({ kind: "sev-snp", product: "Milan", report, chain, key: { algorithm: "ed25519", publicKey: pub } });
      expect(verifyNotaryAttestation(att(w.vcekChain()), policy, NOW).ok).toBe(true);
      const { crl: _drop, ...noCrl } = w.vcekChain();
      expect(verifyNotaryAttestation(att(noCrl), policy, NOW)).toMatchObject({ ok: false, code: "collateral_missing" });
      expect(verifyNotaryAttestation(att({ ...w.vcekChain(), crl: makeCrl({ issuer: "ARK-Milan", signer: w.arkKey, revoked: [2] }) }), policy, NOW)).toMatchObject({ ok: false, code: "certificate_revoked" });
    });
  });
});

describe("a generated AMD world: validly signed reports that say the wrong thing", () => {
  let w: SnpWorld;
  beforeAll(async () => { w = await snpWorld("Milan"); }, 60_000);
  const opts = () => ({ product: "Milan" as const, now: NOW, arkSpkiSha256: w.arkSpkiSha256 });

  it("a good report verifies under the generated chain, and AMD's own root pin refuses that chain", () => {
    expect(verifySnpReport(w.report(), w.vcekChain(), opts()).endorsement).toBe("vcek");
    expect(code(() => verifySnpReport(w.report(), w.vcekChain(), { product: "Milan", now: NOW }))).toBe("untrusted_root");
  });

  it("a VLEK report verifies only against the ASVK chain and a VLEK certificate", () => {
    const r = w.report({ keyInfo: 1 << 2, chipId: new Uint8Array(64) });
    expect(verifySnpReport(r, w.vlekChain(), opts())).toMatchObject({ endorsement: "vlek", cspId: "TestCloud" });
    expect(code(() => verifySnpReport(r, w.vcekChain(), opts()))).toBe("endorsement_mismatch");
    expect(code(() => verifySnpReport(w.report(), { ...w.vcekChain(), leaf: w.vlek }, opts()))).toBe("bad_chain");
    expect(code(() => verifySnpReport(w.report({ keyInfo: 7 << 2 }), w.vcekChain(), opts()))).toBe("endorsement_mismatch");
  });

  it("a report signed by a key AMD never certified is refused", () => {
    const rogue = generateKeyPairSync("ec", { namedCurve: "secp384r1" }).privateKey;
    expect(code(() => verifySnpReport(w.report({}, rogue), w.vcekChain(), opts()))).toBe("bad_report_signature");
  });

  it("a VCEK for another TCB, a hidden chip id, or a certificate signed with PKCS#1 v1.5 is refused", () => {
    expect(code(() => verifySnpReport(w.report({ reportedTcb: { ...TEST_TCB, snp: TEST_TCB.snp + 1 } }), w.vcekChain(), opts()))).toBe("tcb_mismatch");
    expect(code(() => verifySnpReport(w.report({ keyInfo: 2 }), w.vcekChain(), opts()))).toBe("chip_mismatch");
    const pk = makeCert({ serial: 9, issuer: "SEV-Milan", subject: "SEV-VCEK", publicKey: generateKeyPairSync("ec", { namedCurve: "secp384r1" }).publicKey, signer: w.askKey, pkcs1: true, extensions: amdExtensions("Milan-B0", TEST_TCB, { hwId: w.chipId }) });
    expect(code(() => verifySnpReport(w.report(), { ...w.vcekChain(), leaf: pk }, opts()))).toBe("bad_chain");
  });

  it("the policy: pinned measurement, VMPL, minimum TCB and guest SVN, no migration agent, SMT when refused", () => {
    const good = hex(measurementOf("notary-image"));
    const check = (r: Uint8Array, p: Partial<Parameters<typeof checkSnpPolicy>[1]> = {}) => code(() => checkSnpPolicy(verifySnpReport(r, w.vcekChain(), opts()), { measurements: [good], ...p }));
    expect(check(w.report())).toBe("accepted");
    expect(check(w.report({ measurement: measurementOf("a patched image") }))).toBe("measurement_mismatch");
    expect(check(w.report({ vmpl: 1 }))).toBe("vmpl_mismatch");
    expect(check(w.report({ policy: 0x30000n | (1n << 18n) }))).toBe("migration_agent");
    expect(check(w.report({ policy: 0x30000n | (1n << 19n) }))).toBe("debug_enabled");
    expect(check(w.report(), { minTcb: { ...TEST_TCB, microcode: TEST_TCB.microcode + 1 } })).toBe("tcb_too_old");
    expect(check(w.report(), { minGuestSvn: 2 })).toBe("guest_svn_too_old");
    expect(check(w.report(), { minAbi: { major: 1, minor: 0 } })).toBe("abi_too_old");
    expect(check(w.report({ platformInfo: 1n }), { refuseSmt: true })).toBe("smt_enabled");
    expect(check(w.report(), { hostData: "ab".repeat(32) })).toBe("host_data_mismatch");
    expect(check(w.report(), { measurements: [] })).toBe("bad_policy");
  });

  describe("the notary: its key, bound in REPORT_DATA, from a pinned image", () => {
    const notary = new FakeKey("ed25519");
    const policy = (p: Partial<NotaryPolicy> = {}): NotaryPolicy => ({ products: ["Milan"], measurements: [hex(measurementOf("notary-image"))], minTcb: TEST_TCB, arkSpkiSha256: w.arkSpkiSha256, ...p });
    const attestation = (o: { reportData?: Uint8Array; measurement?: Uint8Array; publicKey?: Uint8Array; chain?: AmdCertChain } = {}): NotaryAttestation => ({
      kind: "sev-snp", product: "Milan", chain: o.chain ?? w.vcekChain(), key: { algorithm: "ed25519", publicKey: o.publicKey ?? notary.publicKey },
      report: w.report({ reportData: o.reportData ?? notaryReportData("ed25519", notary.publicKey), ...(o.measurement ? { measurement: o.measurement } : {}) }),
    });
    const msg = new TextEncoder().encode("purser/approve/v1 terms 0f3a");

    it("accepts the notary's co-signature only under the key its attestation bound", () => {
      const r = verifyNotaryAttestation(attestation(), policy(), NOW);
      expect(r.ok).toBe(true);
      const key = (r as { key: TrustedNotaryKey }).key;
      expect(key).toMatchObject({ measurement: hex(measurementOf("notary-image")), endorsement: "vcek", product: "Milan" });
      expect(acceptNotaryCoSignature(key, msg, notary.signMessage(msg))).toEqual({ ok: true });
      expect(acceptNotaryCoSignature(key, msg, new FakeKey("ed25519").signMessage(msg))).toEqual({ ok: false, code: "bad_cosignature" });
      // A look-alike object (the same fields, not made by the verifier) is not trusted.
      expect(acceptNotaryCoSignature({ ...key }, msg, notary.signMessage(msg))).toEqual({ ok: false, code: "untrusted_key" });
    });

    it("refuses a report that binds another key, a key swapped after the report, and a stale nonce", () => {
      const other = new FakeKey("ed25519");
      expect(verifyNotaryAttestation(attestation({ reportData: notaryReportData("ed25519", other.publicKey) }), policy(), NOW)).toMatchObject({ ok: false, code: "report_data_mismatch" });
      expect(verifyNotaryAttestation(attestation({ publicKey: other.publicKey }), policy(), NOW)).toMatchObject({ ok: false, code: "report_data_mismatch" });
      const nonce = new Uint8Array(32).fill(7);
      expect(verifyNotaryAttestation(attestation({ reportData: notaryReportData("ed25519", notary.publicKey, nonce) }), policy({ nonce }), NOW).ok).toBe(true);
      expect(verifyNotaryAttestation(attestation(), policy({ nonce }), NOW)).toMatchObject({ ok: false, code: "report_data_mismatch", reason: expect.stringContaining("not fresh") });
    });

    it("refuses an unpinned image, a VLEK when only VCEK is accepted, another product, and a forged chain", () => {
      expect(verifyNotaryAttestation(attestation({ measurement: measurementOf("debug build") }), policy(), NOW)).toMatchObject({ ok: false, code: "measurement_mismatch" });
      expect(verifyNotaryAttestation(attestation(), policy({ products: ["Genoa"] }), NOW)).toMatchObject({ ok: false, code: "unsupported_product" });
      const vlekAtt: NotaryAttestation = { ...attestation(), chain: w.vlekChain(), report: w.report({ keyInfo: 1 << 2, reportData: notaryReportData("ed25519", notary.publicKey) }) };
      expect(verifyNotaryAttestation(vlekAtt, policy(), NOW).ok).toBe(true);
      expect(verifyNotaryAttestation(vlekAtt, policy({ endorsements: ["vcek"] }), NOW)).toMatchObject({ ok: false, code: "endorsement_mismatch" });
      expect(verifyNotaryAttestation(attestation(), policy({ arkSpkiSha256: undefined }), NOW)).toMatchObject({ ok: false, code: "untrusted_root" });
    });
  });
});
