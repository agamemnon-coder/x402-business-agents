// An early-payment offer a person accepted, on the company's own audit log, from before its agreed invoice is filed until it
// has taken the original's place (24 Dec 2026, src/engine/host.ts earlyPaymentAgreed). The two are one bill:
//   - while it is open neither may be planned for payment (src/ap/pay.ts preparePayment), so an engine that stopped half
//     way never leaves two invoices to pay; the engine's next action finishes it or takes it back;
//   - the document Purser made for it is payable only as the invoice that took the original's place (ap.negotiated),
//     whatever is read from it and whenever: known by its SHA-256, never by the supplier or number a reader gave back;
//   - what was agreed is signed by the CFO, whatever the limit to pay alone (./approvals.ts approveWithinLimit), and so is
//     what is negotiated out of it later.
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";

const STARTED = "ap.early_started", ENDED = "ap.early_ended";
export interface EarlyStart { offer_id: string; original_id: string; vendor: string; agreed_no: string; agreed_amount: string; doc_sha256: string; agreement_sha256: string; agreement: string; offer_sha256: string; original_invoice_no: string; original_amount: string }

export const startEarly = (db: DB, x: EarlyStart, now: Date): void => { audit(db, "human", STARTED, x.original_id, { ...x }, now); };
/** Given up: the agreed invoice does not exist or was taken back, and the original stands as it was. */
export const endEarly = (db: DB, x: EarlyStart, why: string, now: Date): void => { audit(db, "human", ENDED, x.original_id, { offer_id: x.offer_id, agreement_sha256: x.agreement_sha256, why: why.slice(0, 300) }, now); };

/** The accepted offers begun and neither finished (ap.negotiated) nor given up since. */
export function openEarly(db: DB): EarlyStart[] {
  return (db.prepare(`SELECT s.payload_json AS j FROM audit_log s WHERE s.event = '${STARTED}'
    AND NOT EXISTS (SELECT 1 FROM audit_log e WHERE e.event = '${ENDED}' AND e.subject = s.subject AND e.seq > s.seq)
    AND NOT EXISTS (SELECT 1 FROM audit_log n WHERE n.event = 'ap.negotiated' AND n.seq > s.seq AND json_extract(n.payload_json, '$.agreement_sha256') = json_extract(s.payload_json, '$.agreement_sha256'))
    ORDER BY s.seq`).all() as { j: string }[]).map((r) => JSON.parse(r.j) as EarlyStart);
}
/** The invoice that took the original's place under this offer, or null. */
export function finishedEarly(db: DB, originalId: string, offerId: string): string | null {
  const r = db.prepare(`SELECT n.subject AS id FROM audit_log s JOIN audit_log n ON n.event = 'ap.negotiated' AND n.seq > s.seq AND json_extract(n.payload_json, '$.agreement_sha256') = json_extract(s.payload_json, '$.agreement_sha256')
    WHERE s.event = '${STARTED}' AND s.subject = ? AND json_extract(s.payload_json, '$.offer_id') = ? LIMIT 1`).get(originalId, offerId) as { id: string } | undefined;
  return r?.id ?? null;
}
/** Whether this document is one Purser made for an accepted offer. */
const madeForOffer = (db: DB, docSha256: string): boolean => !!db.prepare(`SELECT 1 FROM audit_log WHERE event = '${STARTED}' AND json_extract(payload_json, '$.doc_sha256') = ? LIMIT 1`).get(docSha256);
/** Why this invoice may not be planned for payment now, or null. */
export function earlyHold(db: DB, inv: { id: string; doc_sha256: string }): string | null {
  const x = openEarly(db).find((e) => e.original_id === inv.id || e.doc_sha256 === inv.doc_sha256);
  if (x) return `${inv.id}: an early-payment offer on ${x.original_invoice_no} was accepted and is not finished: one bill is paid once, so neither invoice is paid until it is`;
  return madeForOffer(db, inv.doc_sha256) && !db.prepare("SELECT 1 FROM audit_log WHERE event = 'ap.negotiated' AND subject = ? LIMIT 1").get(inv.id)
    ? `${inv.id} was made for an early-payment offer that was not finished: the invoice it was to replace stands, and this one is never paid` : null;
}
/** Whether this offer was begun and its agreed invoice taken back since: that is its end, whatever the day; the supplier can make another. */
export const takenBack = (db: DB, originalId: string, offerId: string): boolean => finishedEarly(db, originalId, offerId) === null && !!db.prepare(`SELECT 1 FROM audit_log s JOIN ap_invoices i ON i.doc_sha256 = json_extract(s.payload_json, '$.doc_sha256') AND i.status = 'rejected'
    WHERE s.event = '${STARTED}' AND s.subject = ? AND json_extract(s.payload_json, '$.offer_id') = ? AND EXISTS (SELECT 1 FROM audit_log e WHERE e.event = '${ENDED}' AND e.subject = s.subject AND e.seq > s.seq) LIMIT 1`).get(originalId, offerId);

/**
 * Why code may not approve this payment alone, or null: an accepted early-payment offer is behind it. Followed from the agreement
 * its terms name and from its document (`docSha256`, and every SHA-256 the terms carry), back through each negotiation
 * since: what was negotiated again out of an early-agreed invoice is signed too.
 */
export function earlyNeverAlone(db: DB, terms: object, docSha256?: string): string | null {
  const said = "it was agreed for early payment: the CFO signs it, whatever the limit";
  const agreement = (terms as { negotiation?: { agreement_sha256?: unknown } }).negotiation?.agreement_sha256;
  const begun = db.prepare(`SELECT 1 FROM audit_log WHERE event = '${STARTED}' AND json_extract(payload_json, '$.agreement_sha256') = ? LIMIT 1`);
  if (typeof agreement === "string" && begun.get(agreement)) return said;
  const docs = new Set([...(docSha256 ? [docSha256] : []), ...(JSON.stringify(terms).match(/\b[0-9a-f]{64}\b/g) ?? [])]);
  const ofDoc = db.prepare("SELECT id FROM ap_invoices WHERE doc_sha256 = ?"), ofAgreement = db.prepare("SELECT subject AS id FROM audit_log WHERE event = 'ap.negotiated' AND json_extract(payload_json, '$.agreement_sha256') = ?");
  const todo = [...[...docs].flatMap((d) => ofDoc.all(d) as { id: string }[]), ...(typeof agreement === "string" ? ofAgreement.all(agreement) as { id: string }[] : [])].map((x) => x.id), seen = new Set<string>();
  const row = db.prepare("SELECT vendor, doc_sha256 FROM ap_invoices WHERE id = ?"), named = db.prepare("SELECT id FROM ap_invoices WHERE vendor = ? AND invoice_no = ?");
  const before = db.prepare("SELECT json_extract(payload_json, '$.original_invoice_id') AS id, json_extract(payload_json, '$.original_invoice_no') AS no FROM audit_log WHERE event = 'ap.negotiated' AND subject = ?");
  for (let id = todo.pop(); id !== undefined; id = todo.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const inv = row.get(id) as { vendor: string; doc_sha256: string } | undefined;
    if (!inv) continue;
    if (madeForOffer(db, inv.doc_sha256)) return said;
    for (const b of before.all(id) as { id: string | null; no: string | null }[]) todo.push(...(b.id ? [b.id] : []), ...(b.no ? (named.all(inv.vendor, b.no) as { id: string }[]).map((x) => x.id) : []));
  }
  return null;
}
