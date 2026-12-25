/**
 * A payment that waits, with its exact terms, on this laptop (X-591-047). Purser Cloud sends the terms as the CFO's
 * passkey will sign them (GET /v1/engine/proposals/{id}/terms, through the laptop's read-only key). This laptop does not
 * take their word: it reads them, writes them out again in the one canonical form, works out SHA-256 itself, and shows a
 * row for every signed field only when that hash is the one named. Anything else is refused with why, never shown in
 * part. The phone's Face ID signs; nothing here can.
 */
import { z } from "zod";
import { canonicalTerms, sha256Hex, type Terms } from "../../../src/lib/terms.js";
import { UNKNOWN_CLASS, UNSEEN_CLASS } from "../../../src/lib/unseen.js";

const Answer = z.object({ proposal_id: z.string().max(64), canonical: z.string().max(400_000), terms_sha256: z.string().regex(/^[0-9a-f]{64}$/), approved: z.boolean().catch(false), status: z.string().max(40).catch("") });
export interface TermRow { path: string; label: string; value: string; /** One a person compares with the phone; the rest is folded, never left out. */ first: boolean }
export type ExactTerms =
  | { ok: true; proposal_id: string; amount: string | null; payee: string | null; account: string | null; expires_at: string; rows: TermRow[]; terms_sha256: string; approved: boolean; status: string }
  | { ok: false; why: string };

/** The names a person knows; every other field is shown under its own signed name. */
const LABELS: Readonly<Record<string, string>> = {
  amount: "Amount", currency: "Currency", beneficiary_name: "Paid to", payee: "Paid to", vendor: "Supplier", account: "Account", iban_last4: "Account ends in", bic: "Bank (BIC)", invoice_no: "Invoice", memo: "Description",
  kind: "What it is", expires_at: "Must be signed before", proposal_id: "Request", attempt: "Payment attempt", policy_version: "The CFO's rules at that time", tenant: "Company", schema: "Form of the terms", rail: "Paid through", request_id: "The bank's reference",
  "platform_fee.amount": "Purser's fee", "platform_fee.currency": "Fee in", invoice_sha256: "The invoice's own hash",
};
const FIRST = ["amount", "currency", "beneficiary_name", "payee", "vendor", "account", "iban_last4", "bic", "invoice_no", "memo", "platform_fee.amount", "platform_fee.currency", "expires_at"];
const HIDDEN = new RegExp(`[${UNSEEN_CLASS}${UNKNOWN_CLASS}\\p{Cc}\\u2028\\u2029]`, "gu");
/** A character no one would see is shown by its code, never left out: it is part of what is signed. */
const visible = (s: string) => s.replace(HIDDEN, (c) => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`);

function leaves(v: unknown, path: string, out: TermRow[]): void {
  if (v !== null && typeof v === "object") {
    const keys = Array.isArray(v) ? v.map((_, i) => i) : Object.keys(v).sort();
    if (!keys.length) { out.push({ path, label: LABELS[path] ?? path, value: "(empty)", first: FIRST.includes(path) }); return; }
    for (const k of keys) leaves((v as Record<string | number, unknown>)[k], Array.isArray(v) ? `${path}[${k}]` : `${path ? `${path}.` : ""}${k}`, out);
    return;
  }
  out.push({ path, label: LABELS[path] ?? visible(path), value: typeof v === "string" ? visible(v) || "(empty)" : v === null ? "none" : String(v), first: FIRST.includes(path) });
}

export const DOES_NOT_MATCH = "What Purser Cloud sent does not add up to the hash it names. Do not sign it on the phone; look at it in Purser Cloud.";

export function exactTerms(raw: unknown, proposalId: string): ExactTerms {
  const a = Answer.safeParse(raw);
  if (!a.success || a.data.proposal_id !== proposalId) return { ok: false, why: "Purser Cloud's answer could not be read." };
  let terms: Terms;
  try {
    terms = JSON.parse(a.data.canonical) as Terms;
    if (canonicalTerms(terms) !== a.data.canonical || sha256Hex(a.data.canonical) !== a.data.terms_sha256) return { ok: false, why: DOES_NOT_MATCH };
  } catch { return { ok: false, why: DOES_NOT_MATCH }; }
  // Terms of another request under this one's name ("P-PENDING": the engine's own word before the request had its id).
  if (terms.proposal_id !== undefined && terms.proposal_id !== proposalId && terms.proposal_id !== "P-PENDING") return { ok: false, why: DOES_NOT_MATCH };
  const rows: TermRow[] = [];
  leaves(terms, "", rows);
  // Several payments in one, or a change of a rule: no single amount to lead with, so nothing is folded.
  if (!rows.some((r) => r.path === "amount")) for (const r of rows) r.first = r.path !== "schema";
  const rank = (r: TermRow) => { const i = FIRST.indexOf(r.path); return i < 0 ? FIRST.length : i; };
  rows.sort((x, y) => rank(x) - rank(y)); // stable: the rest stays in the signed order
  const one = (...paths: string[]) => { const r = rows.find((x) => paths.includes(x.path)); return r ? r.value : null; };
  const amount = one("amount"), currency = one("currency");
  return { ok: true, proposal_id: proposalId, amount: amount && currency ? `${currency} ${amount}` : null, payee: one("beneficiary_name", "payee", "vendor"), account: one("account", "iban_last4"), expires_at: String(terms.expires_at), rows, terms_sha256: a.data.terms_sha256, approved: a.data.approved, status: a.data.status };
}
