// Verification of Payee in the signed terms (v1.7.0). Terms v2 (src/lib/terms.ts) carry payee_check: what a Verification
// of Payee provider answered for the payee's name and account (match, close_match, no_match, not_checked), when, and
// the provider's reference. The CFO signs over it with the rest of the terms, so the answer cannot be changed after the
// signature without the hash changing. Execution then refuses, before anything outside Purser is called (hashFirst) and
// again inside the execution guard's write lock (beginExecution):
//   - a no_match: the bank said the name does not belong to the account;
//   - a check older than the CFO's policy allows (approval.payee_check_max_age_hours, 24 by default): an answer from
//     yesterday says little about the account today.
// v1 terms carry no payee_check and run as before: this adds a refusal, it never lets anything through that ran before.
//
// What this does not do: Purser has no Verification of Payee provider connected. The answer in the terms comes from
// whoever planned the payment (a bank's VoP API through a partner, planned); this file checks what was signed.

import type { DB } from "../db/open.js";
import { TERMS_SCHEMA_V2, TERMS_SCHEMA_V3, payeeCheckProblem } from "../lib/terms.js";
import { PAYEE_CHECK_AGE_DEFAULT, PAYEE_CHECK_AGE_KEY } from "./payeeCheckRule.js";

/** The hours a payee check stays good for execution: the CFO's setting, else the default (unreadable values: the default). */
export function payeeCheckMaxAgeHours(db: DB): number {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(PAYEE_CHECK_AGE_KEY) as { value: string } | undefined;
  const v = row?.value ?? PAYEE_CHECK_AGE_DEFAULT;
  return /^\d{1,5}$/.test(v) && Number(v) > 0 ? Number(v) : Number(PAYEE_CHECK_AGE_DEFAULT);
}

/**
 * Why the payee check signed into these terms does not let them run now, or null when it does (and for v1 terms, which
 * carry none). `terms`: the stored terms as parsed. v3 terms that carry a payee_check are held to it as v2 terms are.
 */
export function payeeCheckRefusal(db: DB, terms: { schema?: unknown; payee_check?: unknown }, now: Date): string | null {
  if (terms.schema !== TERMS_SCHEMA_V2 && !(terms.schema === TERMS_SCHEMA_V3 && terms.payee_check !== undefined)) return null;
  const bad = payeeCheckProblem(terms.payee_check);
  if (bad) return `payee check: ${bad}; nothing is paid`;
  const c = terms.payee_check as { result: string; checked_at: string; provider_ref: string };
  if (c.result === "no_match") return `payee check: the payee's bank answered no_match for this name and account (${c.provider_ref}); nothing is paid`;
  const hours = payeeCheckMaxAgeHours(db);
  const age = now.getTime() - Date.parse(c.checked_at);
  if (age > hours * 3_600_000) return `payee check: made at ${c.checked_at}, older than the ${hours} hours the policy allows (${PAYEE_CHECK_AGE_KEY}); a new check and a new signature are needed; nothing is paid`;
  if (age < -5 * 60_000) return `payee check: made at ${c.checked_at}, in the future; nothing is paid`;
  return null;
}
