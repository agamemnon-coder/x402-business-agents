// An Intel TDX quote verifier, beside the SEV-SNP one (./sevSnp.ts) and with the same shape: verifyTdxQuote decides
// whether a quote is authentic (Intel's chain, Intel's signed collateral, the TCB status), checkTdxPolicy whether what
// ran in it is what Purser pins (docs/security/confidential-engine.md). Offline: the caller brings the quote and Intel's
// collateral (from Intel's PCS, or a caching service of the provider's); this file never fetches anything.
//
// Sources (read 4 Dec 2026):
// - Intel TDX DCAP: Quote Generation Library and Quote Verification Library, Rev 0.9
//   (https://download.01.org/intel-sgx/latest/dcap-latest/linux/docs/Intel_TDX_DCAP_Quoting_Library_API.pdf),
//   Appendix A.3, "Version 4 Quote Format": the 48-byte header (version 4, attestation key type 2 = ECDSA P-256, TEE
//   type 0x81 = TDX, the Intel QE vendor id), the 584-byte TD Quote Body (TEE_TCB_SVN, MRSEAM, MRSIGNERSEAM,
//   SEAMATTRIBUTES, TDATTRIBUTES, XFAM, MRTD, MRCONFIGID, MROWNER, MROWNERCONFIG, RTMR0-3, REPORTDATA), then the
//   signature data: the quote's ECDSA P-256 signature over header and body by the attestation key, that key, and the
//   QE certification data (type 6): the QE's SGX report (A.3.10, 384 bytes), its signature by the PCK, the QE
//   authentication data, and the PCK certificate chain (type 5, PEM: leaf, intermediate CA, root). The QE report's
//   REPORTDATA is SHA-256(attestation key || QE authentication data) || 32 zero bytes (A.3.11). TD attributes (A.3.4):
//   bits 7:0 are "TD under debug" (any set: untrusted), bits 27:8 and 29 reserved (must be 0), 28 SEPT_VE_DISABLE.
//   Section 2.3.2, "Extended TD Checks": what the verifier must check itself (MRTD, RTMRs, the debug bits, REPORTDATA).
// - Intel SGX and TDX PCS API v4 (https://api.portal.trustedservices.intel.com/content/documentation.html): TDX TCB
//   Info (GET /tdx/certification/v4/tcb, version 3, id "TDX") and the TD QE identity (GET /tdx/certification/v4/qe/
//   identity, id "TD_QE"), each signed with ECDSA P-256 over the exact bytes of its JSON object as served, by the TCB
//   Signing certificate in the TCB-Info-Issuer-Chain header; the TCB level algorithm (the first level whose SGX
//   components and PCESVN the PCK certificate meets and whose TDX components TEE_TCB_SVN meets) and the statuses
//   (UpToDate, SWHardeningNeeded, ConfigurationNeeded, ConfigurationAndSWHardeningNeeded, OutOfDate,
//   OutOfDateConfigurationNeeded, Revoked).
// - Intel SGX PCK Certificate and Certificate Revocation List Profile Specification 1.4
//   (https://download.01.org/intel-sgx/latest/dcap-latest/linux/docs/SGX_PCK_Certificate_CRL_Spec-1.4.pdf): the SGX
//   extensions (1.2.840.113741.1.13.1): TCB (.2: SGX TCB components .2.1 to .2.16, PCESVN .2.17), PCE-ID (.3), FMSPC (.4).
//
// Not built: quote version 5 (TDX 1.5's body descriptor) is refused as unsupported_version, not misread; TCB Info's
// tdxModuleIdentities (TDX module major versions above 0) are not evaluated: a quote whose TEE_TCB_SVN[1] is not the
// selected level's is refused (tcb_unsupported), as the PCS algorithm's step 4 says. The ECDSA in all of this is
// classical; see docs/security/confidential-engine.md.

import { createHash, createPublicKey, verify as nodeVerify, X509Certificate, type KeyObject } from "node:crypto";
import { z } from "zod";
import { crlScopeRefusal } from "./crlScope.js";
import { children, crlParts, DerError, oidOf, parseDer, smallIntOf, type Tlv } from "./der.js";
import { INTEL_ROOT_SPKI_SHA256S } from "./intelRoot.js";
import { AttestError } from "./sevSnp.js";

// --- The quote ---------------------------------------------------------------------------------------------------------

const HEADER = 48;
const BODY = 584;
export const TDX_SIGNED_END = HEADER + BODY;
const QE_REPORT = 384;
/** The Intel SGX QE vendor id (A.3.1). */
export const INTEL_QE_VENDOR_ID = "939a7233f79c4ca9940a0db3957f0607";
export const TEE_TYPE_TDX = 0x81;

export interface TdReportBody {
  teeTcbSvn: Uint8Array;
  mrSeam: Uint8Array;
  mrSignerSeam: Uint8Array;
  seamAttributes: Uint8Array;
  /** TDATTRIBUTES as a 64-bit little-endian integer. */
  tdAttributes: bigint;
  xfam: Uint8Array;
  mrTd: Uint8Array;
  mrConfigId: Uint8Array;
  mrOwner: Uint8Array;
  mrOwnerConfig: Uint8Array;
  rtmr: [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  reportData: Uint8Array;
}

/** The QE's SGX report (A.3.10): what the PCK signs. */
export interface QeReport {
  cpuSvn: Uint8Array;
  miscSelect: number;
  attributes: Uint8Array;
  mrEnclave: Uint8Array;
  mrSigner: Uint8Array;
  isvProdId: number;
  isvSvn: number;
  reportData: Uint8Array;
  raw: Uint8Array;
}

export interface TdxQuote {
  version: number;
  attestationKeyType: number;
  teeType: number;
  qeVendorId: string;
  body: TdReportBody;
  /** Header and body: what the attestation key signs. */
  signed: Uint8Array;
  /** IEEE P1363 r || s. */
  signature: Uint8Array;
  /** The attestation key, x || y (64 bytes). */
  attestationKey: Uint8Array;
  qeReport: QeReport;
  qeReportSignature: Uint8Array;
  qeAuthData: Uint8Array;
  /** The PCK chain's certificates, leaf first (PEM). */
  pckChain: string[];
}

const PEM_CERT = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/** The certificates of a PEM chain, in order; bad_certificate when anything but certificates and whitespace is there. */
export function pemCertificates(what: string, pem: string): string[] {
  const certs = pem.match(PEM_CERT) ?? [];
  // A NUL terminator (as the QE writes one) is allowed after the last certificate; nothing else outside them.
  if (pem.replace(PEM_CERT, "").replace(/[\s\0]/g, "") !== "") throw new AttestError("bad_certificate", `the ${what} holds something besides PEM certificates`);
  return certs;
}

function qeReportOf(b: Uint8Array): QeReport {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return {
    cpuSvn: b.slice(0, 16), miscSelect: dv.getUint32(16, true), attributes: b.slice(48, 64), mrEnclave: b.slice(64, 96), mrSigner: b.slice(128, 160),
    isvProdId: dv.getUint16(256, true), isvSvn: dv.getUint16(258, true), reportData: b.slice(320, 384), raw: b.slice(),
  };
}

/**
 * Parses a version 4 TDX quote (A.3), ECDSA P-256, with QE report certification data and a PEM PCK chain; bad_quote for
 * anything else, trailing bytes included. Checks nothing it cannot read.
 */
export function parseTdxQuote(bytes: Uint8Array): TdxQuote {
  const b = new Uint8Array(bytes);
  if (b.length < TDX_SIGNED_END + 4) throw new AttestError("bad_quote", `a TDX quote is at least ${TDX_SIGNED_END + 4} bytes, not ${b.length}`);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const version = dv.getUint16(0, true);
  if (version !== 4) throw new AttestError("unsupported_version", `quote version ${version} (4 is read; 5 is not built)`);
  const attestationKeyType = dv.getUint16(2, true);
  if (attestationKeyType !== 2) throw new AttestError("bad_signature_algorithm", `attestation key type ${attestationKeyType} (2, ECDSA P-256, is the only one supported)`);
  const teeType = dv.getUint32(4, true);
  if (teeType !== TEE_TYPE_TDX) throw new AttestError("bad_quote", `TEE type 0x${teeType.toString(16)} is not TDX (0x81)`);
  if (b.subarray(8, 12).some((x) => x !== 0)) throw new AttestError("bad_quote", "the header's reserved bytes are not zero");
  const qeVendorId = Buffer.from(b.subarray(12, 28)).toString("hex");
  const o = HEADER;
  const at = (off: number, n: number) => b.slice(o + off, o + off + n);
  const body: TdReportBody = {
    teeTcbSvn: at(0, 16), mrSeam: at(16, 48), mrSignerSeam: at(64, 48), seamAttributes: at(112, 8), tdAttributes: dv.getBigUint64(o + 120, true), xfam: at(128, 8),
    mrTd: at(136, 48), mrConfigId: at(184, 48), mrOwner: at(232, 48), mrOwnerConfig: at(280, 48),
    rtmr: [at(328, 48), at(376, 48), at(424, 48), at(472, 48)], reportData: at(520, 64),
  };
  const sigLen = dv.getUint32(TDX_SIGNED_END, true);
  const s0 = TDX_SIGNED_END + 4;
  if (s0 + sigLen !== b.length) throw new AttestError("bad_quote", `the signature data is ${sigLen} bytes, but ${b.length - s0} follow the body`);
  if (sigLen < 64 + 64 + 6) throw new AttestError("bad_quote", "the signature data is too short");
  const signature = b.slice(s0, s0 + 64);
  const attestationKey = b.slice(s0 + 64, s0 + 128);
  const certType = dv.getUint16(s0 + 128, true);
  const certSize = dv.getUint32(s0 + 130, true);
  const c0 = s0 + 134;
  if (certType !== 6) throw new AttestError("bad_quote", `QE certification data type ${certType} (6, QE report certification data, is read)`);
  if (c0 + certSize !== b.length) throw new AttestError("bad_quote", "the QE certification data does not fill the signature data");
  if (certSize < QE_REPORT + 64 + 2 + 6) throw new AttestError("bad_quote", "the QE certification data is too short");
  const qeReport = qeReportOf(b.subarray(c0, c0 + QE_REPORT));
  const qeReportSignature = b.slice(c0 + QE_REPORT, c0 + QE_REPORT + 64);
  const authLen = dv.getUint16(c0 + QE_REPORT + 64, true);
  const a0 = c0 + QE_REPORT + 66;
  if (a0 + authLen + 6 > b.length) throw new AttestError("bad_quote", "the QE authentication data runs past the quote");
  const qeAuthData = b.slice(a0, a0 + authLen);
  const i0 = a0 + authLen;
  const innerType = dv.getUint16(i0, true);
  const innerSize = dv.getUint32(i0 + 2, true);
  if (innerType !== 5) throw new AttestError("bad_quote", `the PCK certification data type is ${innerType} (5, the PEM PCK chain, is read)`);
  if (i0 + 6 + innerSize !== b.length) throw new AttestError("bad_quote", "the PCK chain does not fill the certification data");
  const pckChain = pemCertificates("PCK chain", Buffer.from(b.subarray(i0 + 6)).toString("latin1"));
  return { version, attestationKeyType, teeType, qeVendorId, body, signed: b.slice(0, TDX_SIGNED_END), signature, attestationKey, qeReport, qeReportSignature, qeAuthData, pckChain };
}

/** TD attributes (A.3.4). */
export interface TdAttributes { debug: boolean; tudBits: number; septVeDisable: boolean; reservedSecBits: boolean; pks: boolean; kl: boolean; perfmon: boolean }

export function tdAttributes(a: bigint): TdAttributes {
  const bit = (n: number) => ((a >> BigInt(n)) & 1n) === 1n;
  const reservedSec = ((a >> 8n) & 0xfffffn) !== 0n || bit(29); // bits 27:8 and 29
  return { debug: bit(0), tudBits: Number(a & 0xffn), septVeDisable: bit(28), reservedSecBits: reservedSec, pks: bit(30), kl: bit(31), perfmon: bit(63) };
}

// --- Certificates, CRLs and the PCK's SGX extensions ------------------------------------------------------------------

const OID_ECDSA_SHA256 = "1.2.840.10045.4.3.2";
const OID_SGX = "1.2.840.113741.1.13.1";
const OID_SGX_TCB = `${OID_SGX}.2`;
const OID_SGX_PCESVN = `${OID_SGX}.2.17`;
const OID_SGX_PCEID = `${OID_SGX}.3`;
const OID_SGX_FMSPC = `${OID_SGX}.4`;

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const sha256Hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function certOf(what: string, c: string | Uint8Array): X509Certificate {
  try { return new X509Certificate(typeof c === "string" ? c : Buffer.from(c)); } catch { throw new AttestError("bad_certificate", `the ${what} is not an X.509 certificate`); }
}
const spkiSha256 = (x: X509Certificate) => sha256Hex(new Uint8Array(x.publicKey.export({ type: "spki", format: "der" })));

function p256(what: string, x: X509Certificate): void {
  if (x.publicKey.asymmetricKeyType !== "ec" || x.publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new AttestError("bad_chain", `the ${what} key is not ECDSA P-256`);
}
function validNow(what: string, x: X509Certificate, now: Date): void {
  const t = now.getTime();
  if (!(Date.parse(x.validFrom) <= t && t <= Date.parse(x.validTo))) throw new AttestError("certificate_not_valid_now", `the ${what} is not valid on ${now.toISOString()}`);
}
const serialOf = (x: X509Certificate) => x.serialNumber.toLowerCase().replace(/^(?:00)+(?=.)/, "");

/** The pinned root, checked: one of the trust list's (or the test-only one), self-signed, P-256, valid now. */
function pinnedRoot(what: string, pem: string, roots: readonly string[], now: Date): X509Certificate {
  const root = certOf(what, pem);
  p256(what, root);
  if (!roots.includes(spkiSha256(root))) throw new AttestError("untrusted_root", `the ${what} is not Intel's pinned SGX Root CA`);
  if (root.issuer !== root.subject || !root.verify(root.publicKey)) throw new AttestError("bad_chain", `the ${what} is not self-signed`);
  validNow(what, root, now);
  return root;
}

function signedBy(what: string, cert: X509Certificate, issuer: X509Certificate, issuerName: string, now: Date): void {
  p256(what, cert);
  if (cert.issuer !== issuer.subject || !cert.verify(issuer.publicKey)) throw new AttestError("bad_chain", `the ${what} is not signed by the ${issuerName}`);
  validNow(what, cert, now);
}

/** A CRL signed by `issuer`, current at `now`, that covers `certs` (./crlScope.ts) unless it lists them; the serials it revokes. */
function checkedCrl(what: string, der: Uint8Array, issuer: X509Certificate, now: Date, certs: readonly X509Certificate[]): Set<string> {
  let c;
  try { c = crlParts(der); } catch (e) { throw new AttestError("bad_collateral", `the ${what} does not parse (${e instanceof DerError ? e.message : "DER"})`); }
  if (c.signatureAlgorithm !== OID_ECDSA_SHA256) throw new AttestError("bad_collateral", `the ${what} is not signed with ecdsa-with-SHA256`);
  if (!nodeVerify("sha256", c.tbs, issuer.publicKey, c.signature)) throw new AttestError("bad_collateral", `the ${what} is not signed by its CA`);
  if (c.thisUpdate.getTime() > now.getTime() || (c.nextUpdate && c.nextUpdate.getTime() < now.getTime())) throw new AttestError("collateral_expired", `the ${what} is not current on ${now.toISOString()}`);
  const revoked = new Set(c.revoked);
  for (const x of certs) {
    const scope = revoked.has(serialOf(x)) ? null : crlScopeRefusal(c, new Uint8Array(x.raw));
    if (scope) throw new AttestError("bad_collateral", `the ${what} does not cover a certificate it is asked about: ${scope}`);
  }
  return revoked;
}

/** What the PCK certificate says about its platform (the SGX extensions). */
export interface PckFacts { fmspc: string; pceId: string; sgxTcb: number[]; pceSvn: number }

function seqOf(t: Tlv): Map<string, Tlv> {
  const m = new Map<string, Tlv>();
  for (const e of children(t)) {
    const [o, v] = children(e);
    if (!o || !v) throw new DerError("an SGX extension entry without its value");
    m.set(oidOf(o), v);
  }
  return m;
}

export function pckFacts(der: Uint8Array): PckFacts {
  try {
    const cert = parseDer(der);
    const tbs = children(cert)[0]!;
    const exts = children(children(tbs).find((c) => c.tag === 0xa3) ?? (() => { throw new DerError("no extensions"); })())[0]!;
    let sgx: Uint8Array | null = null;
    for (const ext of children(exts)) {
      const p = children(ext);
      if (oidOf(p[0]!) === OID_SGX) sgx = p[p.length - 1]!.value;
    }
    if (!sgx) throw new DerError("no SGX extensions");
    const top = seqOf(parseDer(sgx));
    const tcb = seqOf(top.get(OID_SGX_TCB) ?? (() => { throw new DerError("no TCB"); })());
    const sgxTcb = Array.from({ length: 16 }, (_, i) => smallIntOf(tcb.get(`${OID_SGX_TCB}.${i + 1}`) ?? (() => { throw new DerError(`no SGX TCB component ${i + 1}`); })()));
    const pceSvn = smallIntOf(tcb.get(OID_SGX_PCESVN) ?? (() => { throw new DerError("no PCESVN"); })());
    const octets = (oid: string, n: number) => {
      const v = top.get(oid);
      if (!v || v.tag !== 0x04 || v.value.length !== n) throw new DerError(`${oid} is not ${n} octets`);
      return hex(v.value);
    };
    return { fmspc: octets(OID_SGX_FMSPC, 6), pceId: octets(OID_SGX_PCEID, 2), sgxTcb, pceSvn };
  } catch (e) {
    throw new AttestError("bad_certificate", `the PCK certificate's SGX extensions do not read (${e instanceof DerError ? e.message : "DER"})`);
  }
}

// --- Intel's collateral ------------------------------------------------------------------------------------------------

/** Intel's collateral for a quote, as the PCS (or a cache of it) serves it. */
export interface TdxCollateral {
  /** The body of GET /tdx/certification/v4/tcb?fmspc=…, exactly as served ({"tcbInfo":{…},"signature":"…"}). */
  tcbInfo: string;
  /** The body of GET /tdx/certification/v4/qe/identity, exactly as served. */
  qeIdentity: string;
  /** The TCB-Info-Issuer-Chain (and SGX-Enclave-Identity-Issuer-Chain) header, URL-decoded: TCB Signing cert, root. */
  issuerChain: string;
  /** GET /sgx/certification/v4/pckcrl?ca=platform|processor&encoding=der: the PCK CA's CRL (DER). */
  pckCrl?: Uint8Array;
  /** Intel's root CA CRL (https://certificates.trustedservices.intel.com/IntelSGXRootCA.der). */
  rootCrl?: Uint8Array;
}

export const TCB_STATUSES = ["UpToDate", "SWHardeningNeeded", "ConfigurationNeeded", "ConfigurationAndSWHardeningNeeded", "OutOfDate", "OutOfDateConfigurationNeeded", "Revoked"] as const;
export type TcbStatus = (typeof TCB_STATUSES)[number];

const Hex = (n: number) => z.string().regex(new RegExp(`^[0-9a-fA-F]{${n}}$`));
const Svn = z.object({ svn: z.number().int().min(0).max(255) }).passthrough();
const IsoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "a date");
const TcbInfoSchema = z.object({
  id: z.literal("TDX"), version: z.literal(3), issueDate: IsoDate, nextUpdate: IsoDate, fmspc: Hex(12), pceId: Hex(4),
  tcbType: z.number().int(), tcbEvaluationDataNumber: z.number().int().min(0),
  tdxModule: z.object({ mrsigner: Hex(96), attributes: Hex(16), attributesMask: Hex(16) }).passthrough(),
  tcbLevels: z.array(z.object({
    tcb: z.object({ sgxtcbcomponents: z.array(Svn).length(16), pcesvn: z.number().int().min(0), tdxtcbcomponents: z.array(Svn).length(16) }).passthrough(),
    tcbDate: IsoDate, tcbStatus: z.enum(TCB_STATUSES), advisoryIDs: z.array(z.string().max(40)).optional(),
  }).passthrough()).min(1),
}).passthrough();
const QeIdentitySchema = z.object({
  id: z.literal("TD_QE"), version: z.literal(2), issueDate: IsoDate, nextUpdate: IsoDate, tcbEvaluationDataNumber: z.number().int().min(0),
  miscselect: Hex(8), miscselectMask: Hex(8), attributes: Hex(32), attributesMask: Hex(32), mrsigner: Hex(64), isvprodid: z.number().int(),
  tcbLevels: z.array(z.object({ tcb: z.object({ isvsvn: z.number().int().min(0) }), tcbDate: IsoDate, tcbStatus: z.enum(TCB_STATUSES) }).passthrough()).min(1),
}).passthrough();

/** The exact text of the top-level object `key` in a PCS body: what Intel signed (byte for byte, never re-serialised). */
export function signedJsonOf(body: string, key: string): { raw: string; signature: string } {
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { throw new AttestError("bad_collateral", `the ${key} body is not JSON`); }
  const sig = (parsed as { signature?: unknown }).signature;
  if (typeof sig !== "string" || !/^[0-9a-fA-F]{128}$/.test(sig)) throw new AttestError("bad_collateral", `the ${key} body has no 64-byte signature`);
  const head = `{"${key}":`;
  if (!body.startsWith(head)) throw new AttestError("bad_collateral", `the ${key} body does not begin with its signed object`);
  let depth = 0, inStr = false, i = head.length;
  for (; i < body.length; i++) {
    const ch = body[i];
    if (inStr) { if (ch === "\\") i++; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) break;
  }
  if (depth !== 0) throw new AttestError("bad_collateral", `the ${key} object does not close`);
  return { raw: body.slice(head.length, i + 1), signature: sig };
}

function signedCollateral<T>(what: string, body: string, key: string, schema: z.ZodType<T>, signer: KeyObject, now: Date): T {
  const { raw, signature } = signedJsonOf(body, key);
  if (!nodeVerify("sha256", Buffer.from(raw, "utf8"), { key: signer, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "hex"))) {
    throw new AttestError("bad_collateral", `the ${what} is not signed by Intel's TCB Signing key`);
  }
  const p = schema.safeParse(JSON.parse(raw));
  if (!p.success) throw new AttestError("bad_collateral", `the ${what} is not a ${key} Purser reads (${p.error.issues[0]?.message ?? "shape"})`);
  const v = p.data as { issueDate: string; nextUpdate: string };
  if (Date.parse(v.issueDate) > now.getTime() || Date.parse(v.nextUpdate) < now.getTime()) throw new AttestError("collateral_expired", `the ${what} is not current on ${now.toISOString()} (${v.issueDate} to ${v.nextUpdate})`);
  return p.data;
}

const maskEq = (value: Uint8Array, mask: string, want: string) => {
  const m = Buffer.from(mask, "hex"), w = Buffer.from(want, "hex");
  if (m.length !== value.length || w.length !== value.length) return false;
  return value.every((b, i) => (b & m[i]!) === w[i]);
};

// --- Verification ------------------------------------------------------------------------------------------------------

export interface VerifyQuoteOptions {
  now: Date;
  /**
   * Tests only: a generated root to accept instead of Intel's (INTEL_ROOT_SPKI_SHA256S). Production never sets it; the
   * test root is never in the trust list (test/attest-tdx.test.ts asserts it).
   */
  testOnlyRootSpkiSha256?: string;
  /** Whether the PCK CRL and the root CA CRL must be given (default true). Without them a revoked PCK cannot be seen. */
  requireCrls?: boolean;
}

/** What an authentic quote says, once its chain, its signatures and Intel's collateral are checked. Not yet a policy decision. */
export interface VerifiedTdxQuote {
  quote: TdxQuote;
  pck: PckFacts & { spkiSha256: string };
  /** The platform's TCB status from Intel's TCB Info, and the level's date and advisories. */
  tcb: { status: TcbStatus; date: string; advisoryIds: string[]; evaluationDataNumber: number };
  /** The QE's own TCB status from Intel's QE identity. */
  qe: { status: TcbStatus; isvSvn: number };
}

/**
 * Checks that a TDX quote is authentic and evaluates its TCB: the PCK chain ends in Intel's pinned root (each link
 * ECDSA P-256, each valid now, none revoked by the CRLs); the PCK signed the QE report; the QE report binds the
 * attestation key (and the QE authentication data); the attestation key signed the header and body; Intel's TCB Signing
 * key (chained to the same root) signed the QE identity and the TCB Info, both current; the QE is Intel's TD QE; and
 * the TCB level the PCK certificate and TEE_TCB_SVN reach. Throws AttestError naming the first check that failed. It
 * decides nothing about what ran or which TCB status is enough: see checkTdxPolicy.
 */
export function verifyTdxQuote(quoteBytes: Uint8Array, collateral: TdxCollateral, o: VerifyQuoteOptions): VerifiedTdxQuote {
  const quote = parseTdxQuote(quoteBytes);
  if (quote.qeVendorId !== INTEL_QE_VENDOR_ID) throw new AttestError("bad_quote", `QE vendor ${quote.qeVendorId} is not Intel's`);
  const roots = o.testOnlyRootSpkiSha256 ? [o.testOnlyRootSpkiSha256] : INTEL_ROOT_SPKI_SHA256S;

  // The PCK chain: leaf, intermediate (Platform or Processor CA), root.
  if (quote.pckChain.length !== 3) throw new AttestError("bad_chain", `the PCK chain holds ${quote.pckChain.length} certificates, not 3`);
  const root = pinnedRoot("PCK chain's root", quote.pckChain[2]!, roots, o.now);
  const ca = certOf("PCK CA", quote.pckChain[1]!);
  signedBy("PCK CA", ca, root, "root", o.now);
  const leaf = certOf("PCK certificate", quote.pckChain[0]!);
  signedBy("PCK certificate", leaf, ca, "PCK CA", o.now);
  const pck = pckFacts(new Uint8Array(leaf.raw));

  // Intel's TCB Signing chain, to the same pinned root.
  const issuer = pemCertificates("collateral issuer chain", collateral.issuerChain);
  if (issuer.length !== 2) throw new AttestError("bad_collateral", `the collateral issuer chain holds ${issuer.length} certificates, not 2`);
  const tcbRoot = pinnedRoot("collateral's root", issuer[1]!, roots, o.now);
  if (spkiSha256(tcbRoot) !== spkiSha256(root)) throw new AttestError("bad_chain", "the collateral and the PCK chain end in different roots");
  const tcbSigner = certOf("TCB Signing certificate", issuer[0]!);
  signedBy("TCB Signing certificate", tcbSigner, root, "root", o.now);

  // Revocation: the root's CRL (the PCK CA, the TCB Signing cert) and the PCK CA's CRL (the PCK certificate).
  if (o.requireCrls !== false && (!collateral.rootCrl || !collateral.pckCrl)) throw new AttestError("collateral_missing", "the PCK CRL and the root CA CRL are required: without them a revoked PCK is not seen");
  if (collateral.rootCrl) {
    const revoked = checkedCrl("root CA CRL", collateral.rootCrl, root, o.now, [ca, tcbSigner]);
    if (revoked.has(serialOf(ca))) throw new AttestError("pck_revoked", "Intel revoked the PCK CA");
    if (revoked.has(serialOf(tcbSigner))) throw new AttestError("bad_collateral", "Intel revoked the TCB Signing certificate");
  }
  if (collateral.pckCrl) {
    const revoked = checkedCrl("PCK CRL", collateral.pckCrl, ca, o.now, [leaf]);
    if (revoked.has(serialOf(leaf))) throw new AttestError("pck_revoked", "Intel revoked this platform's PCK certificate");
  }

  // The QE report: signed by the PCK, binding the attestation key.
  if (!nodeVerify("sha256", quote.qeReport.raw, { key: leaf.publicKey, dsaEncoding: "ieee-p1363" }, quote.qeReportSignature)) {
    throw new AttestError("bad_qe_report_signature", "the QE report's signature does not verify under the PCK certificate");
  }
  const binding = createHash("sha256").update(quote.attestationKey).update(quote.qeAuthData).digest();
  if (hex(quote.qeReport.reportData.subarray(0, 32)) !== hex(binding) || quote.qeReport.reportData.subarray(32).some((x) => x !== 0)) {
    throw new AttestError("qe_binding_mismatch", "the QE report does not bind this attestation key");
  }
  let ak: KeyObject;
  try {
    ak = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: Buffer.from(quote.attestationKey.subarray(0, 32)).toString("base64url"), y: Buffer.from(quote.attestationKey.subarray(32)).toString("base64url") } });
  } catch { throw new AttestError("bad_quote", "the attestation key is not a P-256 point"); }
  if (!nodeVerify("sha256", quote.signed, { key: ak, dsaEncoding: "ieee-p1363" }, quote.signature)) {
    throw new AttestError("bad_quote_signature", "the quote's signature does not verify under its attestation key");
  }

  // The QE identity: Intel's TD QE, and its TCB status.
  const qeId = signedCollateral("QE identity", collateral.qeIdentity, "enclaveIdentity", QeIdentitySchema, tcbSigner.publicKey, o.now);
  const qr = quote.qeReport;
  const miscOk = (qr.miscSelect & parseInt(qeId.miscselectMask, 16)) >>> 0 === parseInt(qeId.miscselect, 16) >>> 0;
  if (hex(qr.mrSigner) !== qeId.mrsigner.toLowerCase() || qr.isvProdId !== qeId.isvprodid || !miscOk || !maskEq(qr.attributes, qeId.attributesMask, qeId.attributes)) {
    throw new AttestError("qe_identity_mismatch", "the quoting enclave is not Intel's TD QE (MRSIGNER, ISVPRODID, MISCSELECT or ATTRIBUTES)");
  }
  const qeLevel = [...qeId.tcbLevels].sort((a, b) => b.tcb.isvsvn - a.tcb.isvsvn).find((l) => l.tcb.isvsvn <= qr.isvSvn);
  if (!qeLevel) throw new AttestError("tcb_unsupported", `the QE's ISVSVN ${qr.isvSvn} is below every level Intel lists`);

  // The TCB Info for this platform (FMSPC, PCE-ID), and the level the PCK and TEE_TCB_SVN reach.
  const info = signedCollateral("TCB Info", collateral.tcbInfo, "tcbInfo", TcbInfoSchema, tcbSigner.publicKey, o.now);
  if (info.fmspc.toLowerCase() !== pck.fmspc || info.pceId.toLowerCase() !== pck.pceId) throw new AttestError("bad_collateral", `the TCB Info is for FMSPC ${info.fmspc}, the PCK certificate's is ${pck.fmspc}`);
  const b = quote.body;
  if (hex(b.mrSignerSeam) !== info.tdxModule.mrsigner.toLowerCase() || !maskEq(b.seamAttributes, info.tdxModule.attributesMask, info.tdxModule.attributes)) {
    throw new AttestError("tdx_module_mismatch", "the TDX module is not the one Intel's TCB Info names (MRSIGNERSEAM, SEAMATTRIBUTES)");
  }
  const level = info.tcbLevels.find((l) =>
    l.tcb.sgxtcbcomponents.every((c, i) => pck.sgxTcb[i]! >= c.svn) && pck.pceSvn >= l.tcb.pcesvn && l.tcb.tdxtcbcomponents.every((c, i) => b.teeTcbSvn[i]! >= c.svn));
  if (!level) throw new AttestError("tcb_unsupported", "the platform's TCB is below every level Intel's TCB Info lists for it");
  if (level.tcb.tdxtcbcomponents[1]!.svn !== b.teeTcbSvn[1]) throw new AttestError("tcb_unsupported", "TEE_TCB_SVN[1] does not match the selected level's (TDX module identities are not evaluated)");
  return {
    quote, pck: { ...pck, spkiSha256: spkiSha256(leaf) },
    tcb: { status: level.tcbStatus, date: level.tcbDate, advisoryIds: level.advisoryIDs ?? [], evaluationDataNumber: info.tcbEvaluationDataNumber },
    qe: { status: qeLevel.tcbStatus, isvSvn: qr.isvSvn },
  };
}

// --- The policy --------------------------------------------------------------------------------------------------------

/** A TD build Purser pins: MRTD and the four RTMRs (hex, 48 bytes each), from the reproducible build of the image. */
export interface TdxMeasurement { mrTd: string; rtmr: readonly [string, string, string, string] }

/** The statuses a policy may accept; OutOfDate, OutOfDateConfigurationNeeded and Revoked never. */
const ACCEPTABLE: ReadonlySet<TcbStatus> = new Set(["UpToDate", "SWHardeningNeeded", "ConfigurationNeeded", "ConfigurationAndSWHardeningNeeded"]);

export interface TdxPolicy {
  /** The builds accepted. At least one. */
  measurements: readonly TdxMeasurement[];
  /** The platform TCB statuses accepted (default UpToDate only). An out-of-date or revoked status may not be listed. */
  acceptedTcbStatuses?: readonly TcbStatus[];
  /** The QE TCB statuses accepted (default UpToDate only); the same limits. */
  acceptedQeStatuses?: readonly TcbStatus[];
  /** The lowest tcbEvaluationDataNumber of Intel's collateral accepted: older collateral may call a fixed TCB up to date. */
  minTcbEvaluationDataNumber?: number;
  /** MRCONFIGID, MROWNER, MROWNERCONFIG the launch must carry (hex, 48 bytes), when the deployment sets them. */
  mrConfigId?: string;
  mrOwner?: string;
  mrOwnerConfig?: string;
  /** Require SEPT_VE_DISABLE (bit 28), as a Linux guest should set it (default false). */
  requireSeptVeDisable?: boolean;
}

const HEX48 = /^[0-9a-f]{96}$/;

/**
 * Holds a verified quote to the policy: never a TD under debug (the host VMM can read its memory), no reserved security
 * attribute set, a pinned MRTD and RTMR0-3, the configuration ids when set, a TCB status the policy accepts (never
 * out of date, never revoked) and recent enough collateral. Throws AttestError for the first that fails.
 */
export function checkTdxPolicy(v: VerifiedTdxQuote, p: TdxPolicy): void {
  if (!p.measurements.length || !p.measurements.every((m) => HEX48.test(m.mrTd) && m.rtmr.length === 4 && m.rtmr.every((r) => HEX48.test(r)))) {
    throw new AttestError("bad_policy", "the policy pins no measurement, or one whose MRTD or RTMRs are not 48 bytes of lowercase hex");
  }
  const accepted = p.acceptedTcbStatuses ?? ["UpToDate"], acceptedQe = p.acceptedQeStatuses ?? ["UpToDate"];
  if (![...accepted, ...acceptedQe].every((s) => ACCEPTABLE.has(s))) throw new AttestError("bad_policy", "a policy never accepts an out-of-date or revoked TCB");
  const b = v.quote.body;
  const attrs = tdAttributes(b.tdAttributes);
  if (attrs.tudBits !== 0) throw new AttestError("debug_enabled", "the TD runs under debug: the host VMM can read and change its memory");
  if (attrs.reservedSecBits) throw new AttestError("td_attributes_mismatch", "a reserved security attribute of the TD is set");
  if (p.requireSeptVeDisable && !attrs.septVeDisable) throw new AttestError("td_attributes_mismatch", "SEPT_VE_DISABLE is not set");
  const mrTd = hex(b.mrTd), rtmr = b.rtmr.map(hex);
  if (!p.measurements.some((m) => m.mrTd === mrTd && m.rtmr.every((r, i) => r === rtmr[i]))) throw new AttestError("measurement_mismatch", `MRTD ${mrTd.slice(0, 16)}… with its RTMRs is not a pinned build`);
  for (const [field, want, got] of [["MRCONFIGID", p.mrConfigId, b.mrConfigId], ["MROWNER", p.mrOwner, b.mrOwner], ["MROWNERCONFIG", p.mrOwnerConfig, b.mrOwnerConfig]] as const) {
    if (want !== undefined && hex(got) !== want) throw new AttestError("td_config_mismatch", `${field} is not the deployment's`);
  }
  for (const [what, status, ok] of [["platform", v.tcb.status, accepted], ["QE", v.qe.status, acceptedQe]] as const) {
    if (status === "Revoked") throw new AttestError("tcb_revoked", `Intel lists the ${what}'s TCB as revoked`);
    if (status.startsWith("OutOfDate")) throw new AttestError("tcb_out_of_date", `Intel lists the ${what}'s TCB as ${status}: patch it`);
    if (!ok.includes(status)) throw new AttestError("tcb_status_not_accepted", `the ${what}'s TCB status ${status} is not one this policy accepts`);
  }
  if (p.minTcbEvaluationDataNumber !== undefined && v.tcb.evaluationDataNumber < p.minTcbEvaluationDataNumber) {
    throw new AttestError("tcb_too_old", `Intel's collateral is evaluation ${v.tcb.evaluationDataNumber}, below ${p.minTcbEvaluationDataNumber}`);
  }
}

/** TEE_TCB_SVN as a list, and the quote's RTMRs and MRTD in hex: what a log line and the engine's release record show. */
export const tdxMeasurementOf = (q: TdxQuote): TdxMeasurement => ({ mrTd: hex(q.body.mrTd), rtmr: [hex(q.body.rtmr[0]), hex(q.body.rtmr[1]), hex(q.body.rtmr[2]), hex(q.body.rtmr[3])] });
export const isIntelRoot = (spkiSha256: string): boolean => INTEL_ROOT_SPKI_SHA256S.includes(spkiSha256);
