// What the notary signs, always with both of its keys (Ed25519 and ML-DSA-65 over the same bytes; a forger must break
// both). Two kinds of record, each under its own context so one can never pass for the other:
//
//   a payment's co-signature, context "purser.notary/v1":
//     context ‖ 0x00 ‖ terms_sha256 (32 bytes) ‖ policy_sha256 (32 bytes) ‖ request_id (UTF-8) ‖ 0x00 ‖ notarized_at
//   a policy receipt (the notary recorded this enrolment and quorum policy), context "purser.notary/policy/v1":
//     context ‖ 0x00 ‖ policy_sha256 (32 bytes) ‖ company (UTF-8) ‖ 0x00 ‖ active_from
//
// policy_sha256 is the hash of the enrolment (CFO's keys, policy snapshot and notary quorum) the notary held when it
// signed. Hashes are fixed length and the strings are checked against patterns without 0x00, so no two different
// records give the same bytes. ML-DSA-65 is signed under the same context as its FIPS 204 context string,
// deterministically. Purser verifies with its own code (src/notary/cosignature.ts).

import { sign, verify, createPublicKey } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { HEX64, ISO_UTC, REQUEST_ID } from "./canonical.js";
import type { NotaryKeys } from "./keys.js";

export const NOTARY_CONTEXT = "purser.notary/v1";
export const POLICY_CONTEXT = "purser.notary/policy/v1";
export const COSIGN_SCHEME = "ed25519+ml-dsa-65" as const;
const enc = new TextEncoder();
const COMPANY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export interface Cosignature {
  scheme: typeof COSIGN_SCHEME;
  key_id: string;
  terms_sha256: string;
  policy_sha256: string;
  request_id: string;
  notarized_at: string;
  /** Ed25519 signature, base64url. */
  ed25519: string;
  /** ML-DSA-65 signature, base64url. */
  ml_dsa_65: string;
}

export interface PolicyReceipt {
  scheme: typeof COSIGN_SCHEME;
  key_id: string;
  company: string;
  policy_sha256: string;
  active_from: string;
  ed25519: string;
  ml_dsa_65: string;
}

export function cosignMessage(termsSha256: string, policySha256: string, requestId: string, notarizedAt: string): Uint8Array {
  if (!HEX64.test(termsSha256) || !HEX64.test(policySha256)) throw new Error("a hash is 64 lowercase hex characters");
  if (!REQUEST_ID.test(requestId)) throw new Error("the request id is not a well-formed id");
  if (!ISO_UTC.test(notarizedAt)) throw new Error("the time is UTC ISO-8601 with Z");
  return Buffer.concat([enc.encode(NOTARY_CONTEXT), Buffer.from([0]), Buffer.from(termsSha256, "hex"), Buffer.from(policySha256, "hex"), enc.encode(requestId), Buffer.from([0]), enc.encode(notarizedAt)]);
}

export function receiptMessage(company: string, policySha256: string, activeFrom: string): Uint8Array {
  if (!HEX64.test(policySha256)) throw new Error("a hash is 64 lowercase hex characters");
  if (!COMPANY.test(company)) throw new Error("the company id is not well formed");
  if (!ISO_UTC.test(activeFrom)) throw new Error("the time is UTC ISO-8601 with Z");
  return Buffer.concat([enc.encode(POLICY_CONTEXT), Buffer.from([0]), Buffer.from(policySha256, "hex"), enc.encode(company), Buffer.from([0]), enc.encode(activeFrom)]);
}

/** Both of the notary's signatures over `m`, the ML-DSA-65 one under `context` (partner.ts signs its records with it too). */
export function both(k: NotaryKeys, m: Uint8Array, context: string): { ed25519: string; ml_dsa_65: string } {
  return {
    ed25519: sign(null, m, k.ed25519).toString("base64url"),
    ml_dsa_65: Buffer.from(ml_dsa65.sign(m, k.mlDsaSecret, { context: enc.encode(context), extraEntropy: false })).toString("base64url"),
  };
}

export function cosign(k: NotaryKeys, termsSha256: string, policySha256: string, requestId: string, notarizedAt: string): Cosignature {
  const m = cosignMessage(termsSha256, policySha256, requestId, notarizedAt);
  return { scheme: COSIGN_SCHEME, key_id: k.keyId, terms_sha256: termsSha256, policy_sha256: policySha256, request_id: requestId, notarized_at: notarizedAt, ...both(k, m, NOTARY_CONTEXT) };
}

export function policyReceipt(k: NotaryKeys, company: string, policySha256: string, activeFrom: string): PolicyReceipt {
  const m = receiptMessage(company, policySha256, activeFrom);
  return { scheme: COSIGN_SCHEME, key_id: k.keyId, company, policy_sha256: policySha256, active_from: activeFrom, ...both(k, m, POLICY_CONTEXT) };
}

/** The notary's own check of a co-signature it made (a self-test at start, and the tests). */
export function cosignatureVerifies(c: Cosignature, pub: { ed25519: string; ml_dsa_65: string }): boolean {
  try {
    const m = cosignMessage(c.terms_sha256, c.policy_sha256, c.request_id, c.notarized_at);
    const ed = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pub.ed25519 }, format: "jwk" });
    return verify(null, m, ed, Buffer.from(c.ed25519, "base64url"))
      && ml_dsa65.verify(Buffer.from(c.ml_dsa_65, "base64url"), m, Buffer.from(pub.ml_dsa_65, "base64url"), { context: enc.encode(NOTARY_CONTEXT) });
  } catch {
    return false;
  }
}
