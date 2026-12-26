// A payment is filed first, and its bill is marked with it a moment later (./pay.ts payApInvoice: the payee checks lie in
// between). A process that dies there leaves the payment waiting for the CFO and the bill "ready", with no link. Found on
// 24 December: the CFO rejects that payment, the bill hears nothing of it, is planned again, and within the limit code
// paid it alone. Two rules, so neither rests on the other:
//
//   - the payment's terms name the document they were made from (its SHA-256 and number, supplier, currency and amount): the
//     link is put back before a bill is planned and on every follow-up, so what the CFO decides reaches it. Only a payment
//     that no bill was ever marked with, and only where exactly one bill can be meant: a copy of the bill is another one;
//   - a bill of which a person refused a payment is never paid by code alone (src/policy/refusedBefore.ts).

import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { readDoc } from "./docStore.js";
import { documentText } from "./docText.js";
import { ledgerInvoiceNo } from "./ledgerKey.js";
import { apInvoice, apInvoices, setStatus, type ApInvoiceRow } from "./store.js";

/** A payment whose filing began this recently may still be on its way to its bill, in the process that files it. */
const UNDER_WAY_MS = 10 * 60_000;
const keyOf = (no: string | null, vendor: string | null, currency: string | null, amount: string | null) => JSON.stringify([no, vendor, currency, amount]);
/** One whose reading does not open now is known by its own row, which has the same number and supplier. */
const billKey = (i: ApInvoiceRow) => i.unopened ? keyOf(ledgerInvoiceNo(i.invoice_no, i.vendor), i.vendor, i.currency, i.total) : keyOf(ledgerInvoiceNo(i.reading.invoice_no, i.reading.vendor), i.reading.vendor, i.currency, i.total);

/** The hash the planner signs for this bill's document; null when it cannot be read, and then nothing is linked. */
async function documentSha(db: DB, inv: ApInvoiceRow): Promise<string | null> {
  const doc = db.prepare("SELECT path FROM ap_documents WHERE sha256 = ?").get(inv.doc_sha256) as { path: string } | undefined;
  try { return doc ? sha256Hex((await documentText(readDoc(db, doc.path), db)).text) : null; } catch { return null; }
}

/** Marks each ready bill with the payment that was filed for it and never linked (`only`: just these bills). Pays nothing. */
export async function relinkLost(db: DB, now: Date, only?: readonly string[]): Promise<void> {
  const bills = (only ? only.map((id) => apInvoice(db, id)) : apInvoices(db, { status: "ready" })).filter((i): i is ApInvoiceRow => i?.status === "ready" && !i.proposal_id);
  if (!bills.length) return;
  const payments = new Map<string, { proposal_id: string; status: string; created_at: string; document: string | null }[]>();
  // The newest first. A signed one waits out the same minutes: marking its bill earlier would make the filing process close it.
  for (const p of db.prepare(`SELECT proposal_id, status, created_at, json_extract(terms_json, '$.invoice_no') AS no, json_extract(terms_json, '$.vendor') AS vendor, json_extract(terms_json, '$.currency') AS currency,
      json_extract(terms_json, '$.amount') AS amount, (SELECT json_extract(e.value, '$.sha256') FROM json_each(proposals.terms_json, '$.evidence') e WHERE json_extract(e.value, '$.type') = 'invoice' LIMIT 1) AS document
      FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment', 'bank_file_payment')
      AND (status IN ('EXECUTING', 'EXECUTED', 'FAILED', 'REJECTED') OR (status = 'APPROVED' AND created_at <= @old) OR (status = 'PENDING_APPROVAL' AND expires_at > @now AND created_at <= @old)) ORDER BY rowid DESC`)
    .all({ now: now.toISOString(), old: new Date(now.getTime() - UNDER_WAY_MS).toISOString() }) as { proposal_id: string; status: string; created_at: string; no: string | null; vendor: string | null; currency: string | null; amount: string | null; document: string | null }[]) {
    const k = keyOf(p.no, p.vendor, p.currency, p.amount);
    payments.set(k, [...(payments.get(k) ?? []), p]);
  }
  const known = db.prepare("SELECT 1 FROM ap_invoices WHERE proposal_id = @p UNION ALL SELECT 1 FROM audit_log WHERE event = 'ap.status' AND json_extract(payload_json, '$.proposal_id') = @p LIMIT 1");
  // Every payment a bill was ever marked with, read once and only when one is looked at; asked anew right before a link is put back.
  let marked: Set<string> | null = null;
  const wasMarked = (p: string): boolean => (marked ??= new Set((db.prepare(`SELECT proposal_id AS p FROM ap_invoices WHERE proposal_id IS NOT NULL
    UNION SELECT json_extract(payload_json, '$.proposal_id') FROM audit_log WHERE event = 'ap.status' AND json_extract(payload_json, '$.proposal_id') IS NOT NULL`).all() as { p: string }[]).map((r) => r.p))).has(p);
  for (const inv of bills) {
    const k = billKey(inv);
    // One that a bill was marked with before is on that bill's own record: another bill's, or given back for a reason that stands.
    const lost = (payments.get(k) ?? []).filter((p) => p.created_at >= inv.received_at && p.document !== null && !wasMarked(p.proposal_id));
    if (!lost.length) continue;
    const sha = await documentSha(db, inv), p = lost.find((x) => x.document === sha);
    if (!p) continue;
    // Another file of the same bill with the same text (or two scans, which have none): which one is meant is not known.
    const twins = await Promise.all(apInvoices(db, {}).filter((x) => x.id !== inv.id && billKey(x) === k).map((x) => documentSha(db, x)));
    if (twins.some((x) => x === null || x === sha)) continue;
    const fresh = apInvoice(db, inv.id);
    if (!fresh || fresh.status !== "ready" || fresh.proposal_id || known.get({ p: p.proposal_id })) continue;
    setStatus(db, inv.id, "waiting_cfo", "system", { proposal_id: p.proposal_id, reason: `${p.proposal_id} was filed for it and the link was lost: put back (${p.status.toLowerCase().replace(/_/g, " ")})` }, now);
  }
}
