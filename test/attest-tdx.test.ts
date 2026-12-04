// The Intel TDX quote verifier (src/attest/tdx.ts; docs/security/confidential-engine.md). Real Intel vectors first
// (test/fixtures/tdx/: Intel's SGX Root CA, a real TDX quote from a Sapphire Rapids platform with its PCK chain, and
// Intel-signed TCB Info, QE identity and CRLs of June 2023, from google/go-tdx-guest's testdata), then a generated
// world under a TEST-ONLY root (test/fakes/tdx.ts) for every refusal that needs a validly signed quote saying the wrong
// thing. No network.
import { readFileSync } from "node:fs";
import { createHash, generateKeyPairSync, X509Certificate } from "node:crypto";
import { describe, expect, it } from "vitest";
import { crlParts } from "../src/attest/der.js";
import { INTEL_ROOT_SPKI_SHA256S, INTEL_SGX_ROOT_CA_PEM, INTEL_SGX_ROOT_CERT_SHA256, INTEL_SGX_ROOT_SPKI_SHA256 } from "../src/attest/intelRoot.js";
import { AttestError } from "../src/attest/sevSnp.js";
import { checkTdxPolicy, isIntelRoot, parseTdxQuote, pemCertificates, tdAttributes, tdxMeasurementOf, verifyTdxQuote, type TdxCollateral, type TdxPolicy } from "../src/attest/tdx.js";
import { m48, TEE_TCB, TEST_TD, tdxWorld } from "./fakes/tdx.js";

const fx = (f: string) => readFileSync(new URL(`fixtures/tdx/${f}`, import.meta.url));
const code = (f: () => unknown): string => { try { f(); return "accepted"; } catch (e) { return e instanceof AttestError ? e.code : `threw ${String(e)}`; } };
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

// go-tdx-guest appended a 39-byte note to its sample ("extra bytes(only for testing purpose)"); the quote is the first
// 4935 bytes, the length its own signature data declares. The verifier refuses the file whole (trailing bytes).
const REAL_FILE = new Uint8Array(fx("go-tdx-guest-spr-e4-quote.dat"));
const REAL = REAL_FILE.subarray(0, 4935);
const REAL_COLLATERAL: TdxCollateral = {
  tcbInfo: fx("tcb-info-50806f000000.json").toString("utf8"), qeIdentity: fx("qe-identity.json").toString("utf8"), issuerChain: fx("tcb-signing-chain.pem").toString("utf8"),
  pckCrl: new Uint8Array(fx("pck-platform-crl.der")), rootCrl: new Uint8Array(fx("intel-root-crl.der")),
};
// Inside every piece of the real collateral's validity: the TCB Info runs 18 June to 18 July 2023, the QE identity and
// the PCK CRL 8 June to 8 July, the TCB Signing certificate to May 2025.
const THEN = new Date("2023-07-01T00:00:00Z");

describe("Intel's real root, quote and collateral (test/fixtures/tdx)", () => {
  it("the committed root is Intel's: its fingerprint, its key pin, and the root inside the real PCK chain and TCB chain", () => {
    const committed = new X509Certificate(INTEL_SGX_ROOT_CA_PEM);
    const fromIntel = new X509Certificate(fx("Intel_SGX_Provisioning_Certification_RootCA.cer"));
    expect(createHash("sha256").update(committed.raw).digest("hex")).toBe(INTEL_SGX_ROOT_CERT_SHA256);
    expect(committed.fingerprint256.replace(/:/g, "").toLowerCase()).toBe(INTEL_SGX_ROOT_CERT_SHA256);
    expect(fromIntel.raw.equals(committed.raw)).toBe(true);
    expect(createHash("sha256").update(committed.publicKey.export({ type: "spki", format: "der" })).digest("hex")).toBe(INTEL_SGX_ROOT_SPKI_SHA256);
    expect(committed.subject).toContain("Intel SGX Root CA");
    expect(new X509Certificate(parseTdxQuote(REAL).pckChain[2]!).raw.equals(committed.raw)).toBe(true);
    expect(new X509Certificate(pemCertificates("chain", REAL_COLLATERAL.issuerChain)[1]!).raw.equals(committed.raw)).toBe(true);
    expect(INTEL_ROOT_SPKI_SHA256S).toEqual([INTEL_SGX_ROOT_SPKI_SHA256]);
  });

  it("parses the real quote as A.3 lays it out (version 4, ECDSA P-256, TDX, Intel's QE) and refuses the file with trailing bytes", () => {
    const q = parseTdxQuote(REAL);
    expect(q).toMatchObject({ version: 4, attestationKeyType: 2, teeType: 0x81 });
    expect(hex(q.body.mrTd)).toBe("6363b8043668a3ad953278e10389574d326c6749fb78aa810ecd9336923db86f22fc00b8dcd404bc10d5e119d7215cbb");
    expect(hex(q.body.teeTcbSvn).slice(0, 6)).toBe("030004");
    expect(tdAttributes(q.body.tdAttributes)).toMatchObject({ debug: false, septVeDisable: false, pks: true });
    expect(q.qeReport).toMatchObject({ isvProdId: 2, isvSvn: 4 });
    expect(q.pckChain).toHaveLength(3);
    expect(code(() => parseTdxQuote(REAL_FILE))).toBe("bad_quote");
  });

  it("verifies every signature of the real quote and collateral, then refuses it: its TCB is below every level the TCB Info lists", () => {
    // The chain, both CRLs, the QE report's PCK signature, the attestation key binding, the quote's signature, the QE
    // identity and the TCB Info signatures all pass (each is broken one at a time below); the platform's SGX TCB
    // components (3,3,2,...) are below both levels' (5,5,2,...), so no level matches: tcb_unsupported.
    expect(code(() => verifyTdxQuote(REAL, REAL_COLLATERAL, { now: THEN }))).toBe("tcb_unsupported");
  });

  it("each check on the real data refuses on its own: a byte of the body, the quote signature, the QE report, the binding", () => {
    const flip = (at: number) => { const r = Uint8Array.from(REAL); r[at]! ^= 1; return r; };
    expect(code(() => verifyTdxQuote(flip(48 + 136), REAL_COLLATERAL, { now: THEN }))).toBe("bad_quote_signature"); // MRTD
    expect(code(() => verifyTdxQuote(flip(48 + 520), REAL_COLLATERAL, { now: THEN }))).toBe("bad_quote_signature"); // REPORTDATA
    expect(code(() => verifyTdxQuote(flip(636 + 3), REAL_COLLATERAL, { now: THEN }))).toBe("bad_quote_signature");
    expect(code(() => verifyTdxQuote(flip(636 + 134 + 300), REAL_COLLATERAL, { now: THEN }))).toBe("bad_qe_report_signature");
    expect(code(() => verifyTdxQuote(flip(636 + 64 + 5), REAL_COLLATERAL, { now: THEN }))).toBe("qe_binding_mismatch"); // the attestation key
  });

  it("the real collateral: a changed TCB Info or QE identity, an expired one, no CRLs, and a revoked serial are refused", () => {
    const tamperedInfo = REAL_COLLATERAL.tcbInfo.replace('"tcbStatus":"OutOfDate"', '"tcbStatus":"UpToDate"');
    expect(tamperedInfo).not.toBe(REAL_COLLATERAL.tcbInfo);
    expect(code(() => verifyTdxQuote(REAL, { ...REAL_COLLATERAL, tcbInfo: tamperedInfo }, { now: THEN }))).toBe("bad_collateral");
    expect(code(() => verifyTdxQuote(REAL, { ...REAL_COLLATERAL, qeIdentity: REAL_COLLATERAL.qeIdentity.replace('"isvprodid":2', '"isvprodid":3') }, { now: THEN }))).toBe("bad_collateral");
    expect(code(() => verifyTdxQuote(REAL, REAL_COLLATERAL, { now: new Date("2023-07-12T00:00:00Z") }))).toBe("collateral_expired"); // the PCK CRL ran out on 8 July
    expect(code(() => verifyTdxQuote(REAL, { ...REAL_COLLATERAL, pckCrl: undefined }, { now: THEN }))).toBe("collateral_missing");
    // Intel's real PCK CRL lists two revoked serials; this platform's PCK is not one of them (it got past the CRL above).
    expect(crlParts(REAL_COLLATERAL.pckCrl!).revoked).toContain("6fc34e5023e728923435d61aa4b83c618166ad35");
    // Today (4 Dec 2026) the June 2023 collateral and its TCB Signing certificate (to May 2025) are long out of date.
    expect(code(() => verifyTdxQuote(REAL, REAL_COLLATERAL, { now: new Date("2026-12-04T12:00:00Z") }))).toBe("certificate_not_valid_now");
  });
});

describe("a generated TDX world under a TEST-ONLY root: validly signed quotes that say the wrong thing", () => {
  const w = tdxWorld();
  const NOW = new Date("2026-12-04T12:00:00Z");
  const opts = { now: NOW, testOnlyRootSpkiSha256: w.rootSpkiSha256 };
  const policy = (p: Partial<TdxPolicy> = {}): TdxPolicy => ({ measurements: [TEST_TD], ...p });
  const decide = (quote: Uint8Array, p: Partial<TdxPolicy> = {}, col: TdxCollateral = w.collateral()) => code(() => checkTdxPolicy(verifyTdxQuote(quote, col, opts), policy(p)));

  it("the test root is not Intel's, is never in the production trust list, and Intel's own pin refuses its chain", () => {
    expect(isIntelRoot(w.rootSpkiSha256)).toBe(false);
    expect(INTEL_ROOT_SPKI_SHA256S).not.toContain(w.rootSpkiSha256);
    expect(new X509Certificate(w.rootPem).subject).toContain("not Intel");
    expect(code(() => verifyTdxQuote(w.quote(), w.collateral(), { now: NOW }))).toBe("untrusted_root");
  });

  it("a good quote verifies end to end and meets the policy: UpToDate, the pinned MRTD and RTMRs, no debug", () => {
    const v = verifyTdxQuote(w.quote(), w.collateral(), opts);
    expect(v.tcb).toMatchObject({ status: "UpToDate", evaluationDataNumber: 17 });
    expect(v.qe.status).toBe("UpToDate");
    expect(tdxMeasurementOf(v.quote)).toEqual(TEST_TD);
    expect(decide(w.quote())).toBe("accepted");
  });

  it("the TCB status: out of date and revoked are refused whatever the policy says; a status the policy does not list is refused", () => {
    expect(decide(w.quote({ teeTcbSvn: TEE_TCB.outOfDate }))).toBe("tcb_out_of_date");
    expect(decide(w.quote(), {}, w.collateral({ level0Status: "Revoked" }))).toBe("tcb_revoked");
    expect(decide(w.quote(), {}, w.collateral({ level0Status: "SWHardeningNeeded" }))).toBe("tcb_status_not_accepted");
    expect(decide(w.quote(), { acceptedTcbStatuses: ["UpToDate", "SWHardeningNeeded"] }, w.collateral({ level0Status: "SWHardeningNeeded" }))).toBe("accepted");
    expect(decide(w.quote(), { acceptedTcbStatuses: ["UpToDate", "OutOfDate"] })).toBe("bad_policy");
    expect(decide(w.quote({ teeTcbSvn: TEE_TCB.unsupported }))).toBe("tcb_unsupported");
    expect(decide(w.quote({ qeIsvSvn: 3 }))).toBe("tcb_out_of_date"); // the QE's own TCB
    expect(decide(w.quote(), { minTcbEvaluationDataNumber: 18 })).toBe("tcb_too_old");
  });

  it("measurements: another MRTD, any changed RTMR, or another configuration id are not the pinned build", () => {
    expect(decide(w.quote({ mrTd: m48("a patched image") }))).toBe("measurement_mismatch");
    for (let i = 0; i < 4; i++) {
      const rtmr = [...TEST_TD.rtmr] as [string, string, string, string];
      rtmr[i] = m48(`changed rtmr${i}`);
      expect(decide(w.quote({ rtmr })), `RTMR${i}`).toBe("measurement_mismatch");
    }
    expect(decide(w.quote(), { mrConfigId: m48("deployment") })).toBe("td_config_mismatch");
    expect(decide(w.quote(), { measurements: [] })).toBe("bad_policy");
  });

  it("TD attributes: debug (any TUD bit) and reserved security bits are refused; SEPT_VE_DISABLE when required", () => {
    expect(decide(w.quote({ tdAttributes: (1n << 28n) | 1n }))).toBe("debug_enabled");
    expect(decide(w.quote({ tdAttributes: (1n << 28n) | (1n << 3n) }))).toBe("debug_enabled");
    expect(decide(w.quote({ tdAttributes: (1n << 28n) | (1n << 9n) }))).toBe("td_attributes_mismatch");
    expect(decide(w.quote({ tdAttributes: 0n }), { requireSeptVeDisable: true })).toBe("td_attributes_mismatch");
  });

  it("forgeries: a QE report signed by another key, a quote signed by another attestation key, another QE, a TDX module Intel does not name", () => {
    const rogue = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    expect(decide(w.quote({}, { pckKey: rogue }))).toBe("bad_qe_report_signature");
    expect(decide(w.quote({}, { akKey: rogue }))).toBe("bad_quote_signature");
    expect(decide(w.quote({ qeMrSigner: "11".repeat(32) }))).toBe("qe_identity_mismatch");
    expect(decide(w.quote({ mrSignerSeam: m48("another module signer") }))).toBe("tdx_module_mismatch");
    expect(decide(w.quote(), {}, w.collateral({ tcbInfoSigner: rogue }))).toBe("bad_collateral");
    expect(decide(w.quote(), {}, w.collateral({ fmspc: "00906ed50000" }))).toBe("bad_collateral");
  });

  it("revocation and freshness of the collateral: a revoked PCK, expired or not-yet-valid TCB Info, another chain", () => {
    expect(decide(w.quote(), {}, w.collateral({ revokePck: true }))).toBe("pck_revoked");
    expect(decide(w.quote(), {}, w.collateral({ nextUpdate: new Date("2026-12-01T00:00:00Z") }))).toBe("collateral_expired");
    expect(decide(w.quote(), {}, w.collateral({ issueDate: new Date("2026-12-05T00:00:00Z") }))).toBe("collateral_expired");
    const other = tdxWorld();
    expect(decide(w.quote({}, { chain: other.pckChain }))).toBe("untrusted_root");
    expect(code(() => verifyTdxQuote(w.quote(), other.collateral(), opts))).toBe("untrusted_root");
  });
});
