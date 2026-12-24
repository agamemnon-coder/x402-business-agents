// What a Claude connector reads of an invoice (24 Dec 2026): these fields, named one by one, and no other. An invoice's
// record is what the reader and the engine stored, and it grows: a new field stays inside until somebody names it here
// (test/mcp-invoice-fields.test.ts). Not named on purpose: the reader's raw reading (which repeats the invoice with the
// supplier's VAT number), the BIC, and which person reviewed or accepted something.
const INVOICE = ["id", "version", "vendor", "invoice_no", "doc_kind", "doc_sha256", "issue_date", "due_date", "currency", "subtotal", "tax", "total", "iban_last4", "read_by",
  "gl_account", "gl_rule", "cost_centre", "status", "status_words", "payment", "payable", "proposal_id", "review_note", "received_at", "updated_at", "paid_at"] as const;
const FINDING = ["level", "code", "message"] as const;
const EARLIER = ["version", "replaced_at"] as const;
/** Why its payment was paid as it was, or refused (src/payouts/rationale.ts); not the account it was funded from. */
const RATIONALE = ["proposal_id", "kind", "outcome", "amount", "currency", "payee", "invoice_no", "rail", "rule", "approval", "transfer", "replacement", "refused"] as const;

type Row = Record<string, unknown>;
const pick = (o: unknown, names: readonly string[]): Row => (o && typeof o === "object" && !Array.isArray(o) ? Object.fromEntries(names.filter((n) => Object.hasOwn(o, n)).map((n) => [n, (o as Row)[n]])) : {});

/** The invoice with only the named fields; its findings, earlier versions and rationale likewise. */
export function invoiceForClaude<T extends object>(inv: T): T {
  const o = inv as Row, out = pick(o, INVOICE);
  if (Array.isArray(o.findings)) out.findings = o.findings.map((f) => pick(f, FINDING));
  if (Array.isArray(o.earlier_versions)) out.earlier_versions = o.earlier_versions.map((v) => pick(v, EARLIER));
  if ("rationale" in o) out.rationale = o.rationale === null ? null : pick(o.rationale, RATIONALE);
  return out as T;
}
