// An AMD SEV-SNP attestation report verifier (docs/security/confidential-notary.md): what Purser checks before it
// trusts a key that says it was made inside a confidential VM. Offline: the caller brings the report and the three
// certificates (from the guest's extended report, or AMD's Key Distribution Service: https://kdsintf.amd.com); this
// file never fetches anything.
//
// Sources (read 4 Dec 2026):
// - SEV Secure Nested Paging Firmware ABI Specification (AMD 56860), ATTESTATION_REPORT structure (Table 23 in
//   revision 1.57): 1184 bytes; the signature, ECDSA P-384 with SHA-384, covers bytes 0x000-0x29F; R and S are
//   72-byte little-endian fields at 0x2A0 and 0x2E8. GUEST_POLICY bits (Table 9), PLATFORM_INFO, TCB_VERSION.
// - Versioned Chip Endorsement Key (VCEK) Certificate and KDS Interface Specification (AMD 57230): ARK (self-signed,
//   RSA-4096, RSASSA-PSS with SHA-384) signs ASK, ASK signs the per-chip VCEK (ECDSA P-384 key); the VCEK carries the
//   chip id (1.3.6.1.4.1.3704.1.4, hwID) and the TCB it was derived for (1.3.6.1.4.1.3704.1.3.1/2/3/8: boot loader,
//   TEE, SNP, microcode SPLs) as extensions. A VLEK (cloud providers' shared tenancy, e.g. AWS outside Dedicated
//   Hosts) is signed by the ASVK instead and carries the provider's id (1.3.6.1.4.1.3704.1.5, csp_id) and no chip id.
// - Pinned roots: the ARK public keys of Milan and Genoa as AMD's KDS served them on 4 Dec 2026 (/vcek/v1/<product>/
//   cert_chain and /vlek/v1/<product>/cert_chain carry the same ARK); SHA-256 of the SubjectPublicKeyInfo below.
//
// - The ARK's certificate revocation list (AMD 57230, section 4.1.4, "Get CRL"): /vcek/v1/<product>/crl (the VLEK
//   chain's ARK is the same key, so its CRL is the same list), DER, signed by the ARK with RSASSA-PSS (SHA-384, salt
//   48), lists the ASKs and ASVKs AMD revoked. Required (P02-023, P05-033): a chain whose ASK/ASVK the ARK revoked, or
//   with no current CRL, is refused, as the TDX verifier refuses without the PCK CRL (src/attest/tdx.ts).
//
// Turin (5th gen) uses another TCB_VERSION layout (an FMC field) and is not accepted yet: a Turin report is refused
// (unsupported_product), not misread.

import { constants, createHash, verify as nodeVerify, X509Certificate } from "node:crypto";
import { crlScopeRefusal } from "./crlScope.js";
import { certParts, crlParts, DerError, parseDer, smallIntOf } from "./der.js";

export type AmdProduct = "Milan" | "Genoa";
export const AMD_PRODUCTS: readonly AmdProduct[] = ["Milan", "Genoa"];

/** SHA-256 of each product's ARK SubjectPublicKeyInfo (DER), as AMD's KDS served it on 4 Dec 2026. */
export const AMD_ARK_SPKI_SHA256: Readonly<Record<AmdProduct, string>> = {
  Milan: "9f056bee44377e29308cb5ffa895bdfb62d18881fa6bed8d6f075b0204089cb9",
  Genoa: "429a69c9422aa258ee4d8db5fcda9c6470ef15f8cd5a9cebd6cbc7d90b863831",
};

export type AttestErrorCode =
  | "bad_report" | "unsupported_version" | "unsupported_product" | "bad_signature_algorithm" | "bad_certificate"
  | "untrusted_root" | "bad_chain" | "certificate_not_valid_now" | "endorsement_mismatch" | "chip_mismatch" | "tcb_mismatch"
  | "bad_report_signature" | "debug_enabled" | "migration_agent" | "vmpl_mismatch" | "measurement_mismatch" | "tcb_too_old"
  | "guest_svn_too_old" | "abi_too_old" | "host_data_mismatch" | "smt_enabled" | "report_data_mismatch" | "bad_policy"
  | "untrusted_key" | "bad_cosignature" | "certificate_revoked"
  // Intel TDX (src/attest/tdx.ts, 4 Dec).
  | "bad_quote" | "bad_quote_signature" | "bad_qe_report_signature" | "qe_binding_mismatch" | "pck_revoked" | "collateral_missing"
  | "bad_collateral" | "collateral_expired" | "qe_identity_mismatch" | "tcb_unsupported" | "tcb_revoked" | "tcb_out_of_date"
  | "tcb_status_not_accepted" | "tdx_module_mismatch" | "td_attributes_mismatch" | "td_config_mismatch";

export class AttestError extends Error {
  constructor(readonly code: AttestErrorCode, message: string) { super(message); this.name = "AttestError"; }
}

// --- The report ----------------------------------------------------------------------------------------------------

export const SNP_REPORT_SIZE = 0x4a0;
const SIGNED_END = 0x2a0;

/** Milan and Genoa's TCB_VERSION: boot loader, TEE, SNP firmware and microcode security patch levels. */
export interface TcbVersion { bootloader: number; tee: number; snp: number; microcode: number }

export interface SnpReport {
  version: number;
  guestSvn: number;
  policy: bigint;
  familyId: Uint8Array;
  imageId: Uint8Array;
  vmpl: number;
  signatureAlgo: number;
  currentTcb: TcbVersion;
  platformInfo: bigint;
  authorKeyEn: boolean;
  maskChipKey: boolean;
  /** Which key signed it (bits 4:2 at 0x48): the chip's VCEK, a provider's VLEK, or none. */
  signingKey: "vcek" | "vlek" | "none";
  reportData: Uint8Array;
  measurement: Uint8Array;
  hostData: Uint8Array;
  idKeyDigest: Uint8Array;
  authorKeyDigest: Uint8Array;
  reportId: Uint8Array;
  reportedTcb: TcbVersion;
  chipId: Uint8Array;
  committedTcb: TcbVersion;
  launchTcb: TcbVersion;
  /** Bytes 0x000-0x29F, what the signature covers. */
  signed: Uint8Array;
  /** IEEE P1363 r || s (48 + 48 bytes, big-endian), from the report's little-endian fields. */
  signature: Uint8Array;
}

const tcbOf = (b: Uint8Array, o: number): TcbVersion => ({ bootloader: b[o]!, tee: b[o + 1]!, snp: b[o + 6]!, microcode: b[o + 7]! });

/** Parses a 1184-byte SEV-SNP attestation report (versions 2 to 5); bad_report for anything else. Checks nothing it cannot read. */
export function parseSnpReport(bytes: Uint8Array): SnpReport {
  if (bytes.length !== SNP_REPORT_SIZE) throw new AttestError("bad_report", `an SEV-SNP attestation report is ${SNP_REPORT_SIZE} bytes, not ${bytes.length}`);
  const b = new Uint8Array(bytes);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const version = dv.getUint32(0x00, true);
  if (version < 2 || version > 5) throw new AttestError("unsupported_version", `attestation report version ${version} (2 to 5 are read)`);
  const signatureAlgo = dv.getUint32(0x34, true);
  const keyInfo = dv.getUint32(0x48, true);
  const signingKeyBits = (keyInfo >>> 2) & 0x7;
  // R and S: 72-byte little-endian fields, of which a P-384 value uses 48; the rest must be zero.
  const field = (o: number) => {
    const f = b.subarray(o, o + 72);
    if (f.subarray(48).some((x) => x !== 0)) throw new AttestError("bad_report", "the report signature's R or S does not fit P-384");
    return Uint8Array.from(f.subarray(0, 48)).reverse();
  };
  const signature = new Uint8Array(96);
  signature.set(field(0x2a0), 0);
  signature.set(field(0x2e8), 48);
  if (b.subarray(0x330, SNP_REPORT_SIZE).some((x) => x !== 0)) throw new AttestError("bad_report", "the report's reserved signature bytes are not zero");
  return {
    version, guestSvn: dv.getUint32(0x04, true), policy: dv.getBigUint64(0x08, true),
    familyId: b.slice(0x10, 0x20), imageId: b.slice(0x20, 0x30), vmpl: dv.getUint32(0x30, true), signatureAlgo,
    currentTcb: tcbOf(b, 0x38), platformInfo: dv.getBigUint64(0x40, true),
    authorKeyEn: (keyInfo & 1) === 1, maskChipKey: (keyInfo & 2) === 2,
    signingKey: signingKeyBits === 0 ? "vcek" : signingKeyBits === 1 ? "vlek" : "none",
    reportData: b.slice(0x50, 0x90), measurement: b.slice(0x90, 0xc0), hostData: b.slice(0xc0, 0xe0),
    idKeyDigest: b.slice(0xe0, 0x110), authorKeyDigest: b.slice(0x110, 0x140), reportId: b.slice(0x140, 0x160),
    reportedTcb: tcbOf(b, 0x180), chipId: b.slice(0x1a0, 0x1e0), committedTcb: tcbOf(b, 0x1e0), launchTcb: tcbOf(b, 0x1f0),
    signed: b.slice(0, SIGNED_END), signature,
  };
}

/** GUEST_POLICY's fields (SNP ABI Table 9). */
export interface GuestPolicy { abiMinor: number; abiMajor: number; smt: boolean; migrateMa: boolean; debug: boolean; singleSocket: boolean }

export function guestPolicy(p: bigint): GuestPolicy {
  const bit = (n: number) => ((p >> BigInt(n)) & 1n) === 1n;
  return { abiMinor: Number(p & 0xffn), abiMajor: Number((p >> 8n) & 0xffn), smt: bit(16), migrateMa: bit(18), debug: bit(19), singleSocket: bit(20) };
}

// --- The certificate chain -------------------------------------------------------------------------------------------

/**
 * ARK, then ASK (VCEK chain) or ASVK (VLEK chain), then the VCEK or VLEK: PEM or DER each. `crl` is the ARK's current
 * CRL (DER, as AMD's KDS serves it from /vcek/v1/<product>/crl): required, a chain without it is refused.
 */
export interface AmdCertChain { ark: string | Uint8Array; ask: string | Uint8Array; leaf: string | Uint8Array; crl?: Uint8Array }

const OID_RSASSA_PSS = "1.2.840.113549.1.1.10";
const OID_PRODUCT = "1.3.6.1.4.1.3704.1.2";
const OID_BL = "1.3.6.1.4.1.3704.1.3.1";
const OID_TEE = "1.3.6.1.4.1.3704.1.3.2";
const OID_SNP = "1.3.6.1.4.1.3704.1.3.3";
const OID_UCODE = "1.3.6.1.4.1.3704.1.3.8";
const OID_HWID = "1.3.6.1.4.1.3704.1.4";
const OID_CSP_ID = "1.3.6.1.4.1.3704.1.5";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const sha256Hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function certOf(what: string, c: string | Uint8Array): { x: X509Certificate; der: Uint8Array } {
  try {
    const x = new X509Certificate(typeof c === "string" ? c : Buffer.from(c));
    return { x, der: new Uint8Array(x.raw) };
  } catch {
    throw new AttestError("bad_certificate", `the ${what} is not an X.509 certificate`);
  }
}

const spkiSha256 = (x: X509Certificate) => sha256Hex(new Uint8Array(x.publicKey.export({ type: "spki", format: "der" })));

function rsa4096(what: string, x: X509Certificate): void {
  const d = x.publicKey.asymmetricKeyDetails;
  if (x.publicKey.asymmetricKeyType !== "rsa" || d?.modulusLength !== 4096) throw new AttestError("bad_chain", `the ${what} key is not RSA-4096`);
}

function psSigned(what: string, der: Uint8Array): Map<string, Uint8Array> {
  let parts;
  try { parts = certParts(der); } catch (e) { throw new AttestError("bad_certificate", `the ${what} does not parse (${e instanceof DerError ? e.message : "DER"})`); }
  if (parts.signatureAlgorithm !== OID_RSASSA_PSS) throw new AttestError("bad_chain", `the ${what} is not signed with RSASSA-PSS`);
  return parts.extensions;
}

/**
 * The ARK's CRL (AMD 57230, 4.1.4): issued by the ARK (issuer = the ARK's subject, byte for byte), signed by it with
 * RSASSA-PSS (SHA-384, salt 48), current at `now` (thisUpdate passed, nextUpdate present and not passed), and not
 * listing the ASK/ASVK's serial. Throws AttestError: collateral_missing, bad_collateral, collateral_expired,
 * certificate_revoked.
 */
function checkAmdCrl(crl: Uint8Array | undefined, ark: { x: X509Certificate; der: Uint8Array }, ask: { der: Uint8Array }, askName: string, now: Date): void {
  if (!crl) throw new AttestError("collateral_missing", `the ARK's CRL is required (AMD KDS /vcek/v1/<product>/crl): without it a revoked ${askName} is not seen`);
  let c;
  try { c = crlParts(crl); } catch (e) { throw new AttestError("bad_collateral", `the ARK's CRL does not parse (${e instanceof DerError ? e.message : "DER"})`); }
  if (c.signatureAlgorithm !== OID_RSASSA_PSS) throw new AttestError("bad_collateral", "the ARK's CRL is not signed with RSASSA-PSS");
  if (Buffer.compare(Buffer.from(c.issuer), Buffer.from(certParts(ark.der).subject)) !== 0) throw new AttestError("bad_collateral", "the CRL was not issued by this ARK");
  if (!nodeVerify("sha384", c.tbs, { key: ark.x.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 }, c.signature)) throw new AttestError("bad_collateral", "the CRL's signature does not verify under the ARK");
  if (c.thisUpdate.getTime() > now.getTime() || !c.nextUpdate || c.nextUpdate.getTime() < now.getTime()) throw new AttestError("collateral_expired", `the ARK's CRL is not current on ${now.toISOString()} (fetch it again from AMD's KDS)`);
  const scope = crlScopeRefusal(c, ask.der);
  if (scope && !c.revoked.includes(certParts(ask.der).serial)) throw new AttestError("bad_collateral", `the ARK's CRL does not cover this ${askName}: ${scope}`);
  if (c.revoked.includes(certParts(ask.der).serial)) throw new AttestError("certificate_revoked", `AMD revoked this ${askName} (its serial is on the ARK's CRL)`);
}

function validNow(what: string, x: X509Certificate, now: Date): void {
  const t = now.getTime();
  if (!(Date.parse(x.validFrom) <= t && t <= Date.parse(x.validTo))) throw new AttestError("certificate_not_valid_now", `the ${what} is not valid on ${now.toISOString()}`);
}

function extInt(exts: Map<string, Uint8Array>, oid: string): number {
  const v = exts.get(oid);
  if (!v) throw new AttestError("bad_certificate", `the endorsement key certificate has no ${oid}`);
  try { return smallIntOf(parseDer(v)); } catch { throw new AttestError("bad_certificate", `${oid} is not an INTEGER`); }
}

function extIa5(exts: Map<string, Uint8Array>, oid: string): string | null {
  const v = exts.get(oid);
  if (!v) return null;
  try {
    const t = parseDer(v);
    if (t.tag !== 0x16) throw new DerError("not IA5String");
    return Buffer.from(t.value).toString("latin1");
  } catch { throw new AttestError("bad_certificate", `${oid} is not an IA5String`); }
}

export interface VerifyReportOptions {
  /** The product the caller expects (the CVM's CPU generation). */
  product: AmdProduct;
  now: Date;
  /**
   * The ARK's SubjectPublicKeyInfo SHA-256 to accept: AMD's published one by default (AMD_ARK_SPKI_SHA256). Tests
   * pass a generated root's; production never sets it.
   */
  arkSpkiSha256?: string;
}

/** What an authentic report says, once its signature and chain to AMD's root are checked. Not yet a policy decision. */
export interface VerifiedSnpReport {
  report: SnpReport;
  product: AmdProduct;
  endorsement: "vcek" | "vlek";
  /** The VLEK's cloud provider id (csp_id), when a VLEK signed it. */
  cspId: string | null;
  /** SHA-256 of the VCEK/VLEK SubjectPublicKeyInfo. */
  leafSpkiSha256: string;
}

/**
 * Checks that an SEV-SNP report is authentic: the ARK is AMD's pinned root for the product (self-signed, RSA-4096),
 * the ARK signed the ASK/ASVK and its current CRL does not list it (checkAmdCrl), the ASK/ASVK signed the VCEK/VLEK (RSASSA-PSS, each valid now), the VCEK is this chip's
 * (hwID = CHIP_ID) and this TCB's (its SPLs = REPORTED_TCB), and the report's ECDSA P-384 signature verifies under it.
 * Throws AttestError naming the first check that failed. It decides nothing about what ran: see checkSnpPolicy.
 */
export function verifySnpReport(reportBytes: Uint8Array, chain: AmdCertChain, o: VerifyReportOptions): VerifiedSnpReport {
  if (!AMD_PRODUCTS.includes(o.product)) throw new AttestError("unsupported_product", `product ${String(o.product)} is not verified here (Milan, Genoa)`);
  const report = parseSnpReport(reportBytes);
  if (report.signatureAlgo !== 1) throw new AttestError("bad_signature_algorithm", `signature algorithm ${report.signatureAlgo} (1, ECDSA P-384 with SHA-384, is the only one defined)`);
  if (report.signingKey === "none") throw new AttestError("endorsement_mismatch", "the report says no key signed it");

  const ark = certOf("ARK", chain.ark), ask = certOf(report.signingKey === "vlek" ? "ASVK" : "ASK", chain.ask), leaf = certOf(report.signingKey.toUpperCase(), chain.leaf);
  rsa4096("ARK", ark.x);
  const pinned = o.arkSpkiSha256 ?? AMD_ARK_SPKI_SHA256[o.product];
  if (spkiSha256(ark.x) !== pinned) throw new AttestError("untrusted_root", `the ARK is not AMD's pinned ${o.product} root`);
  psSigned("ARK", ark.der);
  if (!ark.x.verify(ark.x.publicKey)) throw new AttestError("bad_chain", "the ARK is not self-signed");
  validNow("ARK", ark.x, o.now);

  const askName = report.signingKey === "vlek" ? "ASVK" : "ASK";
  rsa4096(askName, ask.x);
  psSigned(askName, ask.der);
  if (ask.x.issuer !== ark.x.subject || !ask.x.verify(ark.x.publicKey)) throw new AttestError("bad_chain", `the ${askName} is not signed by the ARK`);
  validNow(askName, ask.x, o.now);

  const leafName = report.signingKey.toUpperCase();
  const exts = psSigned(leafName, leaf.der);
  if (leaf.x.issuer !== ask.x.subject || !leaf.x.verify(ask.x.publicKey)) throw new AttestError("bad_chain", `the ${leafName} is not signed by the ${askName}`);
  validNow(leafName, leaf.x, o.now);
  if (leaf.x.publicKey.asymmetricKeyType !== "ec" || leaf.x.publicKey.asymmetricKeyDetails?.namedCurve !== "secp384r1") throw new AttestError("bad_chain", `the ${leafName} key is not ECDSA P-384`);
  checkAmdCrl(chain.crl, ark, ask, askName, o.now);

  // Which key the certificate is: a VCEK names its chip (hwID), a VLEK its cloud provider (csp_id).
  const hwId = exts.get(OID_HWID);
  const cspId = extIa5(exts, OID_CSP_ID);
  const leafKind = hwId && !cspId ? "vcek" : cspId && !hwId ? "vlek" : null;
  if (leafKind !== report.signingKey) throw new AttestError("endorsement_mismatch", `the report was signed by a ${report.signingKey.toUpperCase()}, the certificate is ${leafKind ? `a ${leafKind.toUpperCase()}` : "neither a VCEK nor a VLEK"}`);
  const productName = extIa5(exts, OID_PRODUCT);
  if (!productName || !(productName === o.product || productName.startsWith(`${o.product}-`))) throw new AttestError("unsupported_product", `the ${leafName} is for ${productName ?? "no product"}, not ${o.product}`);
  if (report.signingKey === "vcek") {
    if (report.maskChipKey || report.chipId.every((x) => x === 0)) throw new AttestError("chip_mismatch", "the report hides its chip id, so it cannot be tied to its VCEK");
    if (hex(hwId!) !== hex(report.chipId)) throw new AttestError("chip_mismatch", "the VCEK is another chip's");
  }
  const certTcb: TcbVersion = { bootloader: extInt(exts, OID_BL), tee: extInt(exts, OID_TEE), snp: extInt(exts, OID_SNP), microcode: extInt(exts, OID_UCODE) };
  const r = report.reportedTcb;
  if (certTcb.bootloader !== r.bootloader || certTcb.tee !== r.tee || certTcb.snp !== r.snp || certTcb.microcode !== r.microcode) {
    throw new AttestError("tcb_mismatch", `the ${leafName} is for TCB ${JSON.stringify(certTcb)}, the report says ${JSON.stringify(r)}`);
  }
  if (!nodeVerify("sha384", report.signed, { key: leaf.x.publicKey, dsaEncoding: "ieee-p1363" }, report.signature)) {
    throw new AttestError("bad_report_signature", `the report's signature does not verify under the ${leafName}`);
  }
  return { report, product: o.product, endorsement: report.signingKey, cspId, leafSpkiSha256: spkiSha256(leaf.x) };
}

// --- The policy --------------------------------------------------------------------------------------------------------

/** What a verified report must also say before Purser trusts what ran in it. */
export interface SnpPolicy {
  /** The launch measurements accepted (hex, 48 bytes): from the reproducible build of the image, pinned. At least one. */
  measurements: readonly string[];
  /** The lowest REPORTED_TCB accepted, per component (AMD's security bulletins raise it). */
  minTcb?: TcbVersion;
  minGuestSvn?: number;
  /** The VMPL the report must come from (default 0: the guest kernel itself, no paravisor in between). */
  vmpl?: number;
  /** The lowest SNP firmware ABI the guest policy may name (major, minor). */
  minAbi?: { major: number; minor: number };
  /** HOST_DATA the launch must carry (hex, 32 bytes), when the deployment sets it. */
  hostData?: string;
  /** Refuse a platform with SMT on (default false: allowed; SMT widens the side-channel surface). */
  refuseSmt?: boolean;
}

const HEX48 = /^[0-9a-f]{96}$/;

/**
 * Holds a verified report to the policy: never a debug guest (the host could read its memory), never a migration
 * agent (it could move the guest's memory elsewhere), the expected VMPL, a pinned measurement, and at least the TCB,
 * guest SVN and ABI asked. Throws AttestError for the first that fails.
 */
export function checkSnpPolicy(v: VerifiedSnpReport, p: SnpPolicy): void {
  if (!p.measurements.length || !p.measurements.every((m) => HEX48.test(m))) throw new AttestError("bad_policy", "the policy pins no measurement, or one that is not 48 bytes of lowercase hex");
  const r = v.report;
  const gp = guestPolicy(r.policy);
  if (gp.debug) throw new AttestError("debug_enabled", "the guest policy allows debugging: the host can read and change its memory");
  if (gp.migrateMa) throw new AttestError("migration_agent", "the guest policy allows a migration agent");
  if (r.vmpl !== (p.vmpl ?? 0)) throw new AttestError("vmpl_mismatch", `the report comes from VMPL ${r.vmpl}, not ${p.vmpl ?? 0}`);
  if (!p.measurements.includes(hex(r.measurement))) throw new AttestError("measurement_mismatch", `measurement ${hex(r.measurement).slice(0, 16)}… is not a pinned build`);
  if (p.minTcb) {
    const t = r.reportedTcb, m = p.minTcb;
    if (t.bootloader < m.bootloader || t.tee < m.tee || t.snp < m.snp || t.microcode < m.microcode) throw new AttestError("tcb_too_old", `reported TCB ${JSON.stringify(t)} is below the minimum ${JSON.stringify(m)}`);
  }
  if (p.minGuestSvn !== undefined && r.guestSvn < p.minGuestSvn) throw new AttestError("guest_svn_too_old", `guest SVN ${r.guestSvn} is below ${p.minGuestSvn}`);
  if (p.minAbi && (gp.abiMajor < p.minAbi.major || (gp.abiMajor === p.minAbi.major && gp.abiMinor < p.minAbi.minor))) throw new AttestError("abi_too_old", `the guest policy's ABI ${gp.abiMajor}.${gp.abiMinor} is below ${p.minAbi.major}.${p.minAbi.minor}`);
  if (p.hostData !== undefined && hex(r.hostData) !== p.hostData) throw new AttestError("host_data_mismatch", "HOST_DATA is not the deployment's");
  if (p.refuseSmt && (r.platformInfo & 1n) === 1n) throw new AttestError("smt_enabled", "the platform runs with SMT on");
}

