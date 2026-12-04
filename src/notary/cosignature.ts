// The approval notaries' signatures, checked by Purser with its own code (not the notary's: notary/src/cosign.ts makes
// them, this verifies them, and test/notary-service.test.ts holds the two to the same bytes). Both halves must verify
// with the notary's pinned keys (Ed25519 and ML-DSA-65; neither alone counts). Two records, each under its own context:
//
//   a payment's co-signature: "purser.notary/v1" ‖ 0x00 ‖ terms_sha256 ‖ policy_sha256 (32 raw bytes each) ‖
//                              request id (UTF-8) ‖ 0x00 ‖ notarized_at (UTF-8)
//   a policy receipt:         "purser.notary/policy/v1" ‖ 0x00 ‖ policy_sha256 ‖ company (UTF-8) ‖ 0x00 ‖ active_from
//
// with ML-DSA-65 under the same context as its FIPS 204 context string. Synchronous, so the execution guard (one
// synchronous transaction) can call it: @noble/post-quantum is loaded lazily, as src/audit/pq.ts and
// src/passkey/mlDsa.ts load it (loadNotaryPq() in a Worker before the guard runs; in Node synchronously on first use).
// Where it cannot be loaded nothing verifies: fail closed.

import { createPublicKey, verify } from "node:crypto";
import type * as MlDsa from "@noble/post-quantum/ml-dsa.js";

export const NOTARY_CONTEXT = "purser.notary/v1";
export const POLICY_CONTEXT = "purser.notary/policy/v1";
export const NOTARY_SCHEME = "ed25519+ml-dsa-65";
const enc = new TextEncoder();
const HEX64 = /^[0-9a-f]{64}$/;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const COMPANY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const B64URL = /^[A-Za-z0-9_-]+$/;

/** A notary's public keys as pinned from its console (base64url, raw). */
export interface PinnedNotary { ed25519: string; ml_dsa_65: string; key_id: string }

/** A payment's co-signature as a notary returns it. */
export interface Cosignature {
  scheme: string;
  key_id: string;
  terms_sha256: string;
  policy_sha256: string;
  request_id: string;
  notarized_at: string;
  ed25519: string;
  ml_dsa_65: string;
}

/** A notary's signed receipt of the enrolment and quorum policy it recorded for a company. */
export interface PolicyReceipt { scheme: string; key_id: string; company: string; policy_sha256: string; active_from: string; ed25519: string; ml_dsa_65: string }

export function notaryMessage(termsSha256: string, policySha256: string, requestId: string, notarizedAt: string): Uint8Array {
  if (!HEX64.test(termsSha256) || !HEX64.test(policySha256) || !REQUEST_ID.test(requestId) || !ISO_UTC.test(notarizedAt)) throw new Error("a co-signature names a terms hash, a policy hash, a request id and a UTC time");
  return Buffer.concat([enc.encode(NOTARY_CONTEXT), Buffer.from([0]), Buffer.from(termsSha256, "hex"), Buffer.from(policySha256, "hex"), enc.encode(requestId), Buffer.from([0]), enc.encode(notarizedAt)]);
}

export function receiptMessage(company: string, policySha256: string, activeFrom: string): Uint8Array {
  if (!HEX64.test(policySha256) || !COMPANY.test(company) || !ISO_UTC.test(activeFrom)) throw new Error("a receipt names a policy hash, a company and a UTC time");
  return Buffer.concat([enc.encode(POLICY_CONTEXT), Buffer.from([0]), Buffer.from(policySha256, "hex"), enc.encode(company), Buffer.from([0]), enc.encode(activeFrom)]);
}

type Lib = typeof MlDsa;
let lib: Lib | null = null;

/** Loads the ML-DSA code (a dynamic import, for a Worker). */
export async function loadNotaryPq(): Promise<boolean> {
  if (lib) return true;
  try { lib = await import("@noble/post-quantum/ml-dsa.js"); } catch { return false; }
  return true;
}

function ml(): Lib | null {
  if (lib) return lib;
  try {
    const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => Lib } | undefined;
    if (mod?.createRequire && typeof import.meta.url === "string") lib = mod.createRequire(import.meta.url)("@noble/post-quantum/ml-dsa.js");
  } catch { /* a Worker: loadNotaryPq() first */ }
  return lib;
}

/** Why a pinned notary key pair is malformed, or null. */
export function pinnedProblem(k: PinnedNotary): string | null {
  if (!B64URL.test(k.ed25519) || Buffer.from(k.ed25519, "base64url").length !== 32) return "a notary's Ed25519 key is 32 bytes, base64url";
  if (!B64URL.test(k.ml_dsa_65) || Buffer.from(k.ml_dsa_65, "base64url").length !== 1952) return "a notary's ML-DSA-65 key is 1952 bytes, base64url";
  if (!/^[0-9a-f]{16}$/.test(k.key_id)) return "a notary's key id is 16 hex characters";
  return null;
}

/** Both halves over `m` with `pinned`: null, or which half fails (partners.ts checks a partner's records with it too). */
export function hybridProblem(m: Uint8Array, sigs: { ed25519: string; ml_dsa_65: string }, pinned: PinnedNotary, context: string, what: string): string | null {
  if (!B64URL.test(sigs.ed25519) || !B64URL.test(sigs.ml_dsa_65)) return `the ${what} is not base64url`;
  const ed = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pinned.ed25519 }, format: "jwk" });
  if (!verify(null, m, ed, Buffer.from(sigs.ed25519, "base64url"))) return `the Ed25519 half of the ${what} does not verify with the pinned notary key`;
  const l = ml();
  if (!l) return `the ML-DSA-65 half of the ${what} cannot be checked here (@noble/post-quantum is not loaded), so it does not count`;
  let pq: boolean;
  try { pq = l.ml_dsa65.verify(Buffer.from(sigs.ml_dsa_65, "base64url"), m, Buffer.from(pinned.ml_dsa_65, "base64url"), { context: enc.encode(context) }) === true; } catch { pq = false; }
  return pq ? null : `the ML-DSA-65 half of the ${what} does not verify with the pinned notary key`;
}

export type Verdict = { ok: true } | { ok: false; reason: string };

/**
 * Whether `c` is the pinned notary's co-signature over exactly `expected` (these terms, this request id, under this
 * notary policy): ok, or why not. Never throws.
 */
export function verifyCosignature(c: Cosignature, pinned: PinnedNotary, expected: { terms_sha256: string; request_id: string; policy_sha256: string }): Verdict {
  const no = (reason: string) => ({ ok: false as const, reason });
  try {
    if (c.scheme !== NOTARY_SCHEME) return no(`the co-signature's scheme is ${String(c.scheme).slice(0, 40)}, not ${NOTARY_SCHEME}`);
    if (c.terms_sha256 !== expected.terms_sha256) return no("the notary co-signed other terms");
    if (c.request_id !== expected.request_id) return no("the notary co-signed another payout (request id)");
    if (c.policy_sha256 !== expected.policy_sha256) return no("the notary co-signed under another notary policy than the one in force");
    if (c.key_id !== pinned.key_id) return no(`the co-signature is from notary key ${String(c.key_id).slice(0, 16)}, not the pinned ${pinned.key_id}`);
    const why = hybridProblem(notaryMessage(c.terms_sha256, c.policy_sha256, c.request_id, c.notarized_at), c, pinned, NOTARY_CONTEXT, "co-signature");
    return why ? no(why) : { ok: true };
  } catch (e) {
    return no(`the co-signature cannot be checked: ${(e as Error).message.slice(0, 160)}`);
  }
}

/** Whether `r` is the pinned notary's receipt of exactly this company's policy: ok, or why not. Never throws. */
export function verifyReceipt(r: PolicyReceipt, pinned: PinnedNotary, expected: { company: string; policy_sha256: string }): Verdict {
  const no = (reason: string) => ({ ok: false as const, reason });
  try {
    if (r.scheme !== NOTARY_SCHEME) return no("the receipt's scheme is not the hybrid one");
    if (r.company !== expected.company || r.policy_sha256 !== expected.policy_sha256) return no("the receipt is for another company or another policy");
    if (r.key_id !== pinned.key_id) return no(`the receipt is from notary key ${String(r.key_id).slice(0, 16)}, not the pinned ${pinned.key_id}`);
    const why = hybridProblem(receiptMessage(r.company, r.policy_sha256, r.active_from), r, pinned, POLICY_CONTEXT, "receipt");
    return why ? no(why) : { ok: true };
  } catch (e) {
    return no(`the receipt cannot be checked: ${(e as Error).message.slice(0, 160)}`);
  }
}
