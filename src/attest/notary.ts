// The approval notary in a confidential VM (docs/security/confidential-notary.md): Purser accepts the notary's
// co-signature only from a key the notary made inside an AMD SEV-SNP guest that ran a pinned, reproducibly built
// image. The notary (notary/, branch approval-notary) generates its key in the CVM at boot, asks the AMD secure
// processor for a report whose REPORT_DATA binds the key, and publishes { report, certificate chain, public key }.
// Purser verifies that once per notary boot (verifyNotaryAttestation) and then each co-signature against the key it
// got back (acceptNotaryCoSignature). A key Purser did not get from a verified attestation is never accepted: the
// trusted key is an object only verifyNotaryAttestation makes.
//
// REPORT_DATA (64 bytes) = SHA-256("purser/notary-key/v1" || 0x00 || algorithm || 0x00 || public key) || nonce, with
// a 32-byte nonce Purser chose for a fresh attestation, or 32 zero bytes for the one published at boot.

import { createHash } from "node:crypto";
import { verifySignature, type SignatureAlgorithm, ALGORITHMS } from "../crypto/signer/signer.js";
import { AMD_PRODUCTS, AttestError, checkSnpPolicy, verifySnpReport, type AmdCertChain, type AmdProduct, type AttestErrorCode, type SnpPolicy, type TcbVersion } from "./sevSnp.js";

export const NOTARY_REPORT_DATA_DOMAIN = "purser/notary-key/v1";

/** The first half of REPORT_DATA: what binds the notary's public key (and its algorithm) to the report. */
export function notaryKeyDigest(algorithm: SignatureAlgorithm, publicKey: Uint8Array): Uint8Array {
  const enc = new TextEncoder();
  return new Uint8Array(createHash("sha256").update(enc.encode(NOTARY_REPORT_DATA_DOMAIN)).update(new Uint8Array([0])).update(enc.encode(algorithm)).update(new Uint8Array([0])).update(publicKey).digest());
}

/** The 64 bytes the notary passes as REPORT_DATA when it asks for its report. */
export function notaryReportData(algorithm: SignatureAlgorithm, publicKey: Uint8Array, nonce?: Uint8Array): Uint8Array {
  if (nonce && nonce.length !== 32) throw new AttestError("bad_policy", "a notary attestation nonce is 32 bytes");
  const out = new Uint8Array(64);
  out.set(notaryKeyDigest(algorithm, publicKey), 0);
  if (nonce) out.set(nonce, 32);
  return out;
}

/** What the notary publishes. */
export interface NotaryAttestation {
  kind: "sev-snp";
  product: AmdProduct;
  report: Uint8Array;
  chain: AmdCertChain;
  key: { algorithm: SignatureAlgorithm; publicKey: Uint8Array };
}

/** What Purser requires of it: the SEV-SNP policy (pinned measurements first) and, for a fresh attestation, the nonce asked. */
export interface NotaryPolicy extends SnpPolicy {
  /** The CPU generations accepted. */
  products: readonly AmdProduct[];
  /** VCEK (dedicated hardware) and/or VLEK (a provider's shared tenancy); default both. */
  endorsements?: readonly ("vcek" | "vlek")[];
  /** When set, REPORT_DATA's second half must be this nonce (a fresh attestation); unset, it must be zeros. */
  nonce?: Uint8Array;
  /** Tests only: the root to accept instead of AMD's pinned ARK. */
  arkSpkiSha256?: string;
}

/** A notary key Purser verified: made only by verifyNotaryAttestation. */
export interface TrustedNotaryKey {
  readonly algorithm: SignatureAlgorithm;
  readonly publicKey: Uint8Array;
  /** SHA-256 of the public key, hex. */
  readonly fingerprint: string;
  readonly measurement: string;
  readonly product: AmdProduct;
  readonly endorsement: "vcek" | "vlek";
  readonly chipId: string;
  readonly reportedTcb: TcbVersion;
  readonly verifiedAt: string;
}

const trusted = new WeakSet<TrustedNotaryKey>();

export type NotaryAttestationResult = { ok: true; key: TrustedNotaryKey } | { ok: false; code: AttestErrorCode; reason: string };

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/**
 * Verifies a notary's attestation: an authentic SEV-SNP report (AMD's chain, pinned root), that meets the policy
 * (pinned measurement, no debug, no migration agent, the VMPL, the minimum TCB), and whose REPORT_DATA binds this
 * very public key (and the nonce, when one was asked). Never throws; says which check refused.
 */
export function verifyNotaryAttestation(att: NotaryAttestation, policy: NotaryPolicy, now: Date): NotaryAttestationResult {
  try {
    if (att.kind !== "sev-snp") throw new AttestError("unsupported_product", `attestation kind ${String(att.kind)} is not verified here (sev-snp)`);
    if (!policy.products.length || !policy.products.every((p) => AMD_PRODUCTS.includes(p))) throw new AttestError("bad_policy", "the policy names no product, or one not verified here");
    if (!policy.products.includes(att.product)) throw new AttestError("unsupported_product", `${att.product} is not a product this policy accepts`);
    if (!ALGORITHMS.includes(att.key.algorithm)) throw new AttestError("bad_policy", `unknown key algorithm ${String(att.key.algorithm)}`);
    const v = verifySnpReport(att.report, att.chain, { product: att.product, now, ...(policy.arkSpkiSha256 ? { arkSpkiSha256: policy.arkSpkiSha256 } : {}) });
    if (!(policy.endorsements ?? ["vcek", "vlek"]).includes(v.endorsement)) throw new AttestError("endorsement_mismatch", `a ${v.endorsement.toUpperCase()}-signed report is not accepted by this policy`);
    checkSnpPolicy(v, policy);
    const want = notaryReportData(att.key.algorithm, att.key.publicKey, policy.nonce);
    if (hex(v.report.reportData) !== hex(want)) {
      const keyHalf = hex(v.report.reportData.subarray(0, 32)) === hex(want.subarray(0, 32));
      throw new AttestError("report_data_mismatch", keyHalf ? "the report is not fresh: its nonce is not the one asked" : "the report does not bind this public key");
    }
    const key: TrustedNotaryKey = Object.freeze({
      algorithm: att.key.algorithm, publicKey: new Uint8Array(att.key.publicKey), fingerprint: createHash("sha256").update(att.key.publicKey).digest("hex"),
      measurement: hex(v.report.measurement), product: v.product, endorsement: v.endorsement, chipId: hex(v.report.chipId),
      reportedTcb: Object.freeze({ ...v.report.reportedTcb }), verifiedAt: now.toISOString(),
    });
    trusted.add(key);
    return { ok: true, key };
  } catch (e) {
    if (e instanceof AttestError) return { ok: false, code: e.code, reason: e.message };
    return { ok: false, code: "bad_report", reason: "the attestation could not be read" };
  }
}

/**
 * Accepts the notary's co-signature over `message` only under a key verifyNotaryAttestation returned (untrusted_key
 * for any other object, however it looks) and only if the signature verifies (bad_cosignature).
 */
export function acceptNotaryCoSignature(key: TrustedNotaryKey, message: Uint8Array, signature: Uint8Array, context?: Uint8Array): { ok: true } | { ok: false; code: "untrusted_key" | "bad_cosignature" } {
  if (!trusted.has(key)) return { ok: false, code: "untrusted_key" };
  return verifySignature(key.algorithm, key.publicKey, message, signature, context) ? { ok: true } : { ok: false, code: "bad_cosignature" };
}
