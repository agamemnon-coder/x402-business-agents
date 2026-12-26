// A negotiation's agreed invoice, on the company's own audit log from before it is filed until it has taken the original's
// place (src/engine/host.ts agreed). The two are one bill:
//   - while it is open neither may be planned for payment (src/ap/pay.ts preparePayment); the engine's next payment action
//     finishes it or takes it back (host.ts settleAgreed);
//   - the document made for it is payable only as the invoice on record as agreed (ap.negotiated), whatever is read from it
//     and whenever: known by its SHA-256, never by the supplier or number a reader gave back.
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";

const STARTED = "ap.agreed_started", ENDED = "ap.agreed_ended";
/** What was agreed, the facts to record it with, and the document made for it; the account by its hash. */
export interface AgreedStart<F> { doc_sha256: string; vendor: string; invoice_no: string; total: string; iban_sha256: string; facts: F & { original_id?: string | null; original_invoice_no: string; agreement_sha256: string } }

const subjectOf = (x: AgreedStart<unknown>): string => x.facts.original_id ?? x.facts.original_invoice_no;
export const startAgreed = (db: DB, x: AgreedStart<object>, now: Date): void => { audit(db, "human", STARTED, subjectOf(x), { ...x }, now); };
/** Given up: the agreed invoice does not exist or was taken back, and the original stands as it was. */
export const endAgreed = (db: DB, x: AgreedStart<object>, why: string, now: Date): void => { audit(db, "human", ENDED, subjectOf(x), { doc_sha256: x.doc_sha256, why: why.slice(0, 300) }, now); };

/** The ones begun and neither recorded (ap.negotiated) nor given up since. */
export function openAgreed<F extends object>(db: DB): AgreedStart<F>[] {
  return (db.prepare(`SELECT s.payload_json AS j FROM audit_log s WHERE s.event = '${STARTED}'
    AND NOT EXISTS (SELECT 1 FROM audit_log e WHERE e.event = '${ENDED}' AND e.seq > s.seq AND json_extract(e.payload_json, '$.doc_sha256') = json_extract(s.payload_json, '$.doc_sha256'))
    AND NOT EXISTS (SELECT 1 FROM audit_log n WHERE n.event = 'ap.negotiated' AND n.seq > s.seq AND json_extract(n.payload_json, '$.agreement_sha256') = json_extract(s.payload_json, '$.facts.agreement_sha256'))
    ORDER BY s.seq`).all() as { j: string }[]).map((r) => JSON.parse(r.j) as AgreedStart<F>);
}
export const recordedAsAgreed = (db: DB, invoiceId: string): boolean => !!db.prepare("SELECT 1 FROM audit_log WHERE event = 'ap.negotiated' AND subject = ? LIMIT 1").get(invoiceId);
/** Why this invoice may not be planned for payment now, or null. */
export function agreedHold(db: DB, inv: { id: string; doc_sha256: string }): string | null {
  const x = openAgreed(db).find((e) => e.facts.original_id === inv.id || e.doc_sha256 === inv.doc_sha256);
  if (x) return `${inv.id}: negotiated terms on ${x.facts.original_invoice_no} were agreed and are not finished: one bill is paid once, so neither invoice is paid until they are`;
  return db.prepare(`SELECT 1 FROM audit_log WHERE event = '${STARTED}' AND json_extract(payload_json, '$.doc_sha256') = ? LIMIT 1`).get(inv.doc_sha256) && !recordedAsAgreed(db, inv.id)
    ? `${inv.id} was made for negotiated terms that were not finished: the invoice it was to replace stands, and this one is never paid` : null;
}
