// Terms v3 against the ledger (P08-014, P08-015): what a new proposal's terms carry of this company and its policy, and
// what the execution guard (src/policy/approvals.ts beginExecution) refuses before anything moves:
//
//   - tenant: the ledger's identity (ledgerTenant, derived from its company key, which a backup carries and no other
//     company shares). Terms signed for one company never run in another's ledger, whatever signatures they carry.
//   - policy_version: the SHA-256 of the CFO policy in force at filing (policySha, src/policy/versions.ts). At execution
//     the policy in force must hash the same, or differ from it only in ways that cannot refuse the payment now. The
//     rules that decide how a payment is approved (approval.* and ap.*: four eyes, a second key, the limit to pay alone,
//     the anomaly and structuring holds, the confirmation channel, device-bound keys, ...) are judged when it is filed
//     and approved, not again at execution; any change of one since filing that tightens it, or that cannot be read as
//     loosening both ways round (src/policy/loosens.ts asked in both directions, so an unreadable value refuses),
//     refuses the payment, whether or not it would have changed this payment's approval: we do not judge that. Every
//     other rule (the emergency stop, a pause, floors, caps, cards, counterparties, payee controls, secure time) and the
//     post-quantum requirement (approval.pq_required, approval.pq_large_eur, approval.pq_pin_fallback: pqLegRefusal) is enforced at execution
//     against the policy in force by its own gate before this one, so a change of it refuses there, with its own words.
//     Why not refuse on any difference, the strictest reading: enrolling a new company's first passkey switches its
//     post-quantum requirement on, and a payment filed before that, in the onboarding order, could never run; and a
//     payment that met the stricter rules it was signed under meets looser ones. One exception, as at the other incident
//     gates: a policy change that only tightens (the emergency stop, a pause, a lower limit) runs whatever changed. The
//     policy a proposal was filed under is the version recorded when its terms were made (policy_versions); none
//     recorded refuses.
//   - fee, FX and attempt, where the kind moves money: what the executor is about to send must be what was signed. The
//     attempt is read back from the request id about to be sent (src/payouts/requestId.ts attemptOfRequestId); the FX
//     quote from the bank's own quote as the ledger recorded it when planning (fx_quotes); Purser's fee from the fee in
//     force and whether it is sent at all (AIRWALLEX_PLATFORM_FEE).
//
// v1 and v2 terms carry none of this and run as before (receipts signed over them verify unchanged).

import type { DB } from "../db/open.js";
import { ledgerTenant } from "../fraudmodel/gate.js";
import { fromCents, toCents } from "../lib/money.js";
import { TERMS_SCHEMA_V3 } from "../lib/terms.js";
import { TERMS_BINDINGS, termsV3Problem } from "../lib/termsBinding.js";
import { attemptOfRequestId } from "../payouts/requestId.js";
import { feeBpsOf, platformFeeCents } from "../airwallex/binding.js";
import { platformFeeOn } from "../airwallex/platform.js";
import { loosens } from "./loosens.js";
import { policySha, policyValues } from "./versions.js";

type Env = Record<string, string | undefined>;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const short = (h: string) => `${h.slice(0, 8)}…`;

/** The SHA-256 of the CFO policy as it stands (its rules and task mandates). Writes nothing. */
export function policyInForce(db: DB): string {
  return policySha(policyValues(db));
}

/**
 * What every new v3 proposal's terms begin with: the schema, this ledger's identity and the policy in force. Writes
 * nothing: createProposal, which refuses terms whose policy is not the one in force, records that policy as a version
 * (src/policy/versions.ts), so the guard can read later what it was.
 */
export function termsEnvelopeV3(db: DB): { schema: typeof TERMS_SCHEMA_V3; tenant: string; policy_version: string } {
  return { schema: TERMS_SCHEMA_V3, tenant: ledgerTenant(db), policy_version: policyInForce(db) };
}

/** A change that loosens the policy and whose reverse does not: anything else (a tightening, an unreadable value) is not. */
const onlyLoosens = (c: { key: string; from: string; to: string }) => loosens(c) && !loosens({ key: c.key, from: c.to, to: c.from });

/** The rules judged when a payment is filed and approved, not again at execution (see the header). */
const RE_CHECKED_AT_EXECUTION = new Set(["approval.pq_required", "approval.pq_large_eur", "approval.pq_pin_fallback"]);
const judgedAtApproval = (key: string) => (key.startsWith("approval.") || key.startsWith("ap.")) && !RE_CHECKED_AT_EXECUTION.has(key);

/**
 * The approval rules changed since the policy `filedSha` that do not only loosen it, or null when that policy is not
 * recorded. Empty: the approval rules in force are those, or looser in every changed one.
 */
export function tightenedSince(db: DB, filedSha: string): string[] | null {
  const row = db.prepare("SELECT values_json FROM policy_versions WHERE sha256 = ? ORDER BY version DESC LIMIT 1").get(filedSha) as { values_json: string } | undefined;
  if (!row) return null;
  const before = JSON.parse(row.values_json) as Record<string, string>;
  const now = policyValues(db);
  return Object.keys({ ...before, ...now }).sort()
    .filter((key) => judgedAtApproval(key) && (before[key] ?? "") !== (now[key] ?? "") && !onlyLoosens({ key, from: before[key] ?? "", to: now[key] ?? "" }));
}

/** Filing (createProposal, inside its write lock): v3 terms name this ledger and the policy in force now, or are refused. */
export function filingRefusal(db: DB, terms: Record<string, unknown>): string | null {
  if (terms.schema !== TERMS_SCHEMA_V3) return null;
  const form = termsV3Problem(terms);
  if (form) return form;
  if (terms.tenant !== ledgerTenant(db)) return `these terms name another company (tenant ${short(String(terms.tenant))}), not this ledger's; nothing is filed`;
  const policy = policyInForce(db);
  if (terms.policy_version !== policy) return `these terms were prepared under another CFO policy (${short(String(terms.policy_version))}) than the policy in force (${short(policy)}); prepare them again`;
  return null;
}

/** The money context of a payment: which attempt, which FX quote, which fee of Purser's. Null where there is none. */
export interface MoneyContext {
  attempt: string | null;
  fx: { quote_id: string; client_rate: string; buy_currency: string; buy_amount: string; sell_currency: string; sell_amount: string } | null;
  fee: { amount: string; currency: string } | null;
}

const fxOf = (c: unknown): MoneyContext["fx"] => (isObj(c)
  ? { quote_id: String(c.quote_id), client_rate: String(c.client_rate), buy_currency: String(c.buy_currency), buy_amount: String(c.buy_amount), sell_currency: String(c.sell_currency), sell_amount: String(c.sell_amount) }
  : null);

/** What the terms signed of the money context. */
export function signedContext(t: Record<string, unknown>): MoneyContext {
  const m = TERMS_BINDINGS[String(t.kind)]?.money ?? null;
  return {
    attempt: m?.attempt && typeof t.attempt === "string" ? t.attempt : null,
    fx: m?.fx.includes("conversion") ? fxOf(t.conversion) : null,
    fee: m?.fee.includes("platform_fee") && isObj(t.platform_fee) ? { amount: String(t.platform_fee.amount), currency: String(t.platform_fee.currency) } : null,
  };
}

/** What would be sent now for these terms, read from the ledger and the executor's own settings, not from the terms. */
export function sendingNow(db: DB, t: Record<string, unknown>, env: Env = process.env): MoneyContext {
  const m = TERMS_BINDINGS[String(t.kind)]?.money ?? null;
  let attempt: string | null = null;
  if (m?.attempt && typeof t.transfer_request_id === "string") {
    const negotiation = isObj(t.negotiation) ? t.negotiation as { original_invoice_no?: string } : null;
    const k = attemptOfRequestId(db, { invoice_no: String(t.invoice_no), vendor: String(t.vendor), negotiation }, t.transfer_request_id);
    attempt = k === null ? null : String(k);
  }
  let fx: MoneyContext["fx"] = null;
  if (m?.fx.includes("conversion") && isObj(t.conversion)) {
    const q = db.prepare("SELECT quote_id, pair, buy_amount, sell_amount, client_rate FROM fx_quotes WHERE quote_id = ?").get(String(t.conversion.quote_id)) as
      { quote_id: string; pair: string; buy_amount: string; sell_amount: string; client_rate: string } | undefined;
    const [sell, buy] = q ? q.pair.split("/") : [];
    fx = q ? { quote_id: q.quote_id, client_rate: q.client_rate, buy_currency: String(buy), buy_amount: q.buy_amount, sell_currency: String(sell), sell_amount: q.sell_amount } : null;
  }
  let fee: MoneyContext["fee"] = null;
  if (m?.fee.includes("platform_fee") && platformFeeOn(env) && typeof t.amount === "string") {
    const bps = feeBpsOf(db);
    const cents = bps === null ? -1 : platformFeeCents(toCents(t.amount), bps);
    fee = cents > 0 ? { amount: fromCents(cents), currency: String(t.currency) } : cents === 0 ? null : { amount: "unreadable fee in the policy", currency: String(t.currency) };
  }
  return { attempt, fx, fee };
}

/** Where what is about to be sent differs from what was signed: one line each, empty when they agree. */
export function contextDifferences(signed: MoneyContext, sending: MoneyContext): string[] {
  const out: string[] = [];
  if (signed.attempt !== sending.attempt) out.push(`attempt: signed ${signed.attempt ?? "none"}, the request id about to be sent is ${sending.attempt === null ? "no attempt of this bill" : `attempt ${sending.attempt}`}`);
  const fx = (f: MoneyContext["fx"]) => (f ? `${f.sell_currency} ${f.sell_amount} into ${f.buy_currency} ${f.buy_amount} at ${f.client_rate} (quote ${f.quote_id})` : "none");
  if (JSON.stringify(signed.fx) !== JSON.stringify(sending.fx)) out.push(`FX: signed ${fx(signed.fx)}, the bank's quote on record is ${sending.fx || !signed.fx ? fx(sending.fx) : "missing"}`);
  const fee = (f: MoneyContext["fee"]) => (f ? `${f.currency} ${f.amount}` : "none");
  if (JSON.stringify(signed.fee) !== JSON.stringify(sending.fee)) out.push(`Purser's fee: signed ${fee(signed.fee)}, about to be sent ${fee(sending.fee)}`);
  return out;
}

/** A policy change none of whose changes loosens the policy (src/policy/loosens.ts; unreadable loosens). */
function onlyTightens(t: Record<string, unknown>): boolean {
  if (t.kind !== "policy_change" || !Array.isArray(t.changes)) return false;
  return !(t.changes as unknown[]).some((c) => !isObj(c) || loosens({ key: String(c.key ?? ""), from: String(c.from ?? ""), to: String(c.to ?? "") }));
}

/**
 * Why v3 terms may not run in this ledger now, or null (and null for v1 and v2 terms). Called by the execution guard
 * inside its write lock, after the hash and signature checks, before anything moves to EXECUTING.
 */
export function executionRefusal(db: DB, t: Record<string, unknown>, env: Env = process.env): string | null {
  if (t.schema !== TERMS_SCHEMA_V3) return null;
  const form = termsV3Problem(t);
  if (form) return `terms v3: ${form}; nothing runs`;
  const tenant = ledgerTenant(db);
  if (t.tenant !== tenant) return `terms v3: these terms were signed for another company (tenant ${short(String(t.tenant))}), not this ledger's (${short(tenant)}); nothing runs`;
  const policy = policyInForce(db);
  if (t.policy_version !== policy && !onlyTightens(t)) {
    const tightened = tightenedSince(db, String(t.policy_version));
    if (tightened === null) return `terms v3: the CFO policy these terms were filed under (${short(String(t.policy_version))}) is not recorded in this ledger, so the policy in force (${short(policy)}) cannot be compared with it; nothing runs`;
    if (tightened.length) return `terms v3: the CFO policy in force (${short(policy)}) is stricter than the one these terms were filed and signed under (${short(String(t.policy_version))}): ${tightened.slice(0, 5).join(", ")}${tightened.length > 5 ? ` and ${tightened.length - 5} more` : ""} changed since; nothing runs: file the payment again for a new signature`;
  }
  const diff = contextDifferences(signedContext(t), sendingNow(db, t, env));
  return diff.length ? `terms v3: what is about to be sent is not what was signed (${diff.join("; ")}); nothing runs` : null;
}
