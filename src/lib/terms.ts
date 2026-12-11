// The approval-hash scheme (build plan 2.4). A person approves the SHA-256 of the exact terms,
// canonicalised with RFC 8785 JCS by the one shared encoder (src/lib/canonicalJson.ts), byte-identical to metal-pay's
// jcs for credential hashes (test/canonical-json.test.ts).

import { createHash } from "node:crypto";
import { cryptoRefusal } from "../config/cryptoAgility.js";
import type { Json, JsonObject } from "@metalntwx/metal-pay/mandates";
import { canonicalJson } from "./canonicalJson.js";
import { termsV3Problem } from "./termsBinding.js";

export const TERMS_SCHEMA = "kit11.approval-terms/v1";
/**
 * Terms v2 (v1.7.0): v1 plus `payee_check`, the Verification of Payee answer the CFO signs over (src/policy/payeeCheck.ts
 * refuses execution on a no_match or a check older than the policy allows). v1 is unchanged: terms filed and receipts
 * signed under it canonicalise, hash and verify exactly as before. v2 terms without a well-formed payee_check are refused.
 */
export const TERMS_SCHEMA_V2 = "kit11.approval-terms/v2";
/**
 * Terms v3 (P08-014, P08-015): v2 plus, for every kind, `tenant` (the company's ledger identity) and `policy_version` (the
 * SHA-256 of the CFO policy in force at filing), and for a kind that moves money its amount, currency, payee, bank
 * details, fee, FX and attempt at fixed paths, each explicit (src/lib/termsBinding.ts). A payee_check, where present, is
 * the v2 one. v1 and v2 are unchanged: terms filed and receipts signed under them canonicalise, hash and verify exactly
 * as before. The execution guard (src/policy/termsV3.ts) refuses v3 terms of another company, under another policy, or
 * whose fee, FX or attempt differ from what is about to be sent.
 */
export const TERMS_SCHEMA_V3 = "kit11.approval-terms/v3";
export const PAYEE_CHECK_RESULTS = ["match", "close_match", "no_match", "not_checked"] as const;
export type PayeeCheckResult = (typeof PAYEE_CHECK_RESULTS)[number];
/** What a Verification of Payee provider answered for the payee's name and account, signed into v2 terms. */
export type PayeeCheck = { result: PayeeCheckResult; checked_at: string; provider_ref: string; name_returned?: string };

export type Terms = JsonObject & {
  schema: typeof TERMS_SCHEMA | typeof TERMS_SCHEMA_V2 | typeof TERMS_SCHEMA_V3;
  kind: string;
  proposal_id: string;
  expires_at: string;
};

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/**
 * Terms carry no JSON numbers: money is a two-decimal string, counts are strings too.
 * A number would let 0.1 + 0.2 style drift change a hash, so it is refused outright.
 */
function assertNoNumbers(value: Json, path: string): void {
  if (typeof value === "number") throw new Error(`terms must not contain numbers (at ${path}); use a decimal string`);
  if (Array.isArray(value)) value.forEach((v, i) => assertNoNumbers(v, `${path}[${i}]`));
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) assertNoNumbers(v, `${path}.${k}`);
  }
}

/** Why `v` is not a well-formed payee_check of v2 terms, or null when it is. */
export function payeeCheckProblem(v: unknown): string | null {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return "v2 terms carry payee_check {result, checked_at, provider_ref}";
  const c = v as Record<string, unknown>;
  const allowed = new Set(["result", "checked_at", "provider_ref", "name_returned"]);
  const extra = Object.keys(c).find((k) => !allowed.has(k));
  if (extra !== undefined) return `payee_check has an unknown member: ${extra}`;
  if (typeof c.result !== "string" || !(PAYEE_CHECK_RESULTS as readonly string[]).includes(c.result)) return `payee_check.result must be one of ${PAYEE_CHECK_RESULTS.join(", ")}`;
  if (typeof c.checked_at !== "string" || !ISO_UTC.test(c.checked_at)) return "payee_check.checked_at must be UTC ISO-8601 with Z";
  if (typeof c.provider_ref !== "string" || c.provider_ref.length < 1 || c.provider_ref.length > 120) return "payee_check.provider_ref must be a string of 1 to 120 characters";
  if (c.name_returned !== undefined && (typeof c.name_returned !== "string" || c.name_returned.length > 140)) return "payee_check.name_returned must be a string of at most 140 characters";
  return null;
}

export function canonicalTerms(terms: Terms): string {
  if (terms.schema !== TERMS_SCHEMA && terms.schema !== TERMS_SCHEMA_V2 && terms.schema !== TERMS_SCHEMA_V3) throw new Error(`unknown terms schema: ${terms.schema}`);
  if (terms.schema === TERMS_SCHEMA_V2 || (terms.schema === TERMS_SCHEMA_V3 && Object.hasOwn(terms, "payee_check"))) {
    const why = payeeCheckProblem((terms as JsonObject).payee_check);
    if (why) throw new Error(why);
  }
  if (terms.schema === TERMS_SCHEMA_V3) {
    const why = termsV3Problem(terms);
    if (why) throw new Error(why);
  }
  // A string, not anything that coerces to one: RegExp.test(["2026-11-19T10:00:00Z"]) is true (found while modelling
  // canonicalTerms in formal/dafny/Terms.dfy, 19 November).
  if (typeof terms.expires_at !== "string" || !ISO_UTC.test(terms.expires_at)) throw new Error(`expires_at must be UTC ISO-8601 with Z: ${String(terms.expires_at)}`);
  assertNoNumbers(terms, "terms");
  return canonicalJson(terms, "no-numbers");
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function termsHash(terms: Terms): string {
  // The crypto-agility switch (ASVS V6.2.4): SHA-256 of the terms is a scheme that can be taken out; then nothing is
  // hashed, so nothing is approved or paid, fail closed.
  const no = cryptoRefusal("terms-hash", "sha256");
  if (no) throw new Error(no);
  return sha256Hex(canonicalTerms(terms));
}

/**
 * What a passkey signs to reject a proposal: a hash derived from the terms hash, so a rejection is bound to those
 * exact terms but its signature can never pass as an approval (whose challenge is the terms hash itself). The phone
 * (src/approve/client.ts) and the relay (worker/src/core.ts) derive it the same way.
 */
export function rejectionSha256(termsSha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(termsSha256)) throw new Error("a terms hash is 64 lowercase hex characters");
  return sha256Hex(`kit11 reject v1 ${termsSha256}`);
}

/** The approver types the first 8 hex characters; the record keeps the full hash. */
export const PREFIX_LENGTH = 8;

export function prefixMatches(fullHash: string, typed: string): boolean {
  const t = typed.trim().toLowerCase();
  return t.length === PREFIX_LENGTH && /^[0-9a-f]+$/.test(t) && fullHash.startsWith(t);
}
