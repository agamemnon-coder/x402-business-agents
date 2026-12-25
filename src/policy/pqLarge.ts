// A second, post-quantum signature (ML-DSA) for large payments (25 Dec 2026): approval.pq_large_eur. Above that amount
// a payment also needs the post-quantum key's signature beside the CFO's passkey, over the same terms; the passkey stays
// needed for everything it was. It stands beside approval.pq_required (every approval, ./pqPolicyRule.ts): a company
// that switches that off keeps the second signature on its large payments until it signs that away too.
//
// In force from the company's first post-quantum key, as pq_required is: a company that never set one up is offered it
// on the payment's page and is never locked out (src/passkey/pqLegGuard.ts pqAsked).
//
// What counts as large is what four eyes counts (./fourEyes.ts), so one bill cut into parts is one bill: the payment's
// own outflow in euros, a batch's lines together, and the earlier payments to the same payee within the split window
// that went out without the second signature. Terms that state no euro value count as over.
//
// The amount is read so that nobody loosens it by writing in the database: the tighter of the settings row and of what
// was signed (or, unsigned yet, Purser Cloud's default as its audit row says). Off or higher counts only once signed.

import type { DB } from "../db/open.js";
import { toCents } from "../lib/money.js";
import { ALONE_KEY } from "../lib/aloneRule.js";
import { PAYMENT_KINDS } from "./paymentOf.js";
import { fxConversionEur, fxPartsEurCents, payeeTotals, supplierEurCents, totalCents, type Part } from "./fourEyes.js";
import { PQ_LARGE_KEY, PQ_PIN_FALLBACK_KEY, PQ_REQUIRED_KEY, pqPolicyLoosens } from "./pqPolicyRule.js";
import type { PolicyChangeRecord } from "./signedPolicyValue.js";

const MONEY = /^\d+\.\d{2}$/;
/** A value of the setting in cents; null: off. */
const centsOf = (v: string | undefined): number | null => (v !== undefined && MONEY.test(v) ? toCents(v) : null);
const tighter = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(a, b));

/**
 * The amount in force, in cents, or null when the setting is off. `changes`: the policy changes of the key, in order,
 * `signed` where the signature behind one counts; `defaults`: what Purser Cloud's engine wrote for a new company;
 * `row`: the settings row.
 */
export function largeLimitOf(a: { changes: readonly PolicyChangeRecord[]; defaults: readonly string[]; row: string | undefined }): number | null {
  const at = a.changes.map((c) => c.signed).lastIndexOf(true);
  const base = at >= 0 ? centsOf(a.changes[at]!.to) : a.defaults.map(centsOf).reduce(tighter, null);
  // A lower amount set since counts without a signature (it only tightens), and stays though the row is put back.
  return a.changes.slice(at + 1).map((c) => centsOf(c.to)).reduce(tighter, tighter(base, centsOf(a.row)));
}

/** Whether an earlier payment carried the second signature: its own, or that of the signed batch it was a line of. */
function hadSecond(db: DB, id: string): boolean {
  const has = (x: string) => db.prepare("SELECT 1 FROM pq_leg_assertions WHERE proposal_id = ? LIMIT 1").get(x) !== undefined;
  try {
    if (has(id)) return true;
    return (db.prepare("SELECT batch_id FROM batch_lines WHERE proposal_id = ?").all(id) as { batch_id: string }[]).some((b) => has(b.batch_id));
  } catch {
    return false;
  }
}

/**
 * Whether these terms are a payment above `limit` cents, or a change of the policy that would let one pass without the
 * second signature: the setting itself, pq_required or the PIN fallback loosened, or a limit paid alone set above it.
 * `parts: false`: a payment that ran, whose earlier payments were weighed before it began.
 */
export function isLarge(db: DB, p: { kind: string; terms_json: string }, limit: number, now: Date, o: { parts?: boolean } = {}): boolean {
  let t: Record<string, unknown>;
  try { t = JSON.parse(p.terms_json) as Record<string, unknown>; } catch { return true; }
  // The kind inside the signed terms, not the column beside them (which the hash does not cover).
  if (typeof t.kind === "string") p = { kind: t.kind, terms_json: p.terms_json };
  const over = (cents: number | null) => cents === null || cents > limit;
  const amount = (v: unknown) => over(typeof v === "string" ? centsOf(v) : null);
  if (p.kind === "policy_change") {
    const cs = Array.isArray(t.changes) ? t.changes as { key?: unknown; from?: unknown; to?: unknown }[] : [];
    return cs.some((c) => {
      const key = String(c.key), to = String(c.to ?? "");
      if (key === PQ_LARGE_KEY || key === PQ_REQUIRED_KEY || key === PQ_PIN_FALLBACK_KEY) return pqPolicyLoosens(key, String(c.from ?? ""), to) === true;
      return key === ALONE_KEY && (centsOf(to) ?? 0) > limit;
    });
  }
  if (p.kind === "agent_onboard") { const m = (t.card as { monthly?: unknown } | undefined)?.monthly; return m !== undefined && amount(m); }
  if (p.kind === "task_card") return amount(t.amount);
  if (p.kind === "fx_conversion") {
    const own = fxConversionEur(p.terms_json);
    if (own === null || over(toCents(own))) return true;
    const parts = o.parts === false ? 0 : fxPartsEurCents(db, p.terms_json, now, () => false);
    return parts === null || over(toCents(own) + parts);
  }
  if (p.kind === "payment_batch") {
    const lines = Array.isArray(t.lines) ? t.lines as { kind?: unknown; terms?: Record<string, unknown> }[] : [];
    let sum = 0;
    for (const l of lines) {
      const c = supplierEurCents(String(l.kind), l.terms ?? {});
      if (c === null) return true;
      sum += c;
    }
    if (over(sum)) return true;
  } else if (p.kind === "mcp_firewall_call" && t.action !== "money_out") return false;
  else if (!PAYMENT_KINDS.has(p.kind)) return false;
  else if (over(supplierEurCents(p.kind, t))) return true;
  if (o.parts === false) return false;
  return payeeTotals(db, p, now, (r: Part) => hadSecond(db, r.proposal_id)).some((x) => over(totalCents(x)));
}
