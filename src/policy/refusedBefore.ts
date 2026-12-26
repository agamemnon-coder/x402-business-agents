// A bill of which a person refused a payment is never paid by code alone (24 December): whoever asks, a person signs the
// next one. Asked by approveWithinLimit (./approvals.ts), so it holds for the inbox, the ERP's bills and any other caller,
// also where the bill itself never heard of the refusal. A refusal is a rejection, or a signed payment a
// person cancelled, closed after its execution was blocked (closeBlocked) or rejected on the hub (src/hub/consult.ts),
// which leaves a failed one as it was and only writes the answer down: that counts whatever becomes of it later. Taking its line out of a batch before signing
// (src/policy/batch.ts) counts the same, so does a signed payment that ended before an older copy of the ledger was put back (./sendBack.ts sendBackEnded: that copy does not know who ended it), so does cancelling a batch before it is signed, and a no to a batch is one to each of its lines: the person decides that one, code never pays it alone afterwards.

import { partyOf } from "../agents/euroBill.js";
import type { DB } from "../db/open.js";
import { negotiatedOriginal, sameBill } from "../lib/invoiceKey.js";

interface Bill { invoice_no?: unknown; vendor?: unknown; negotiation?: unknown }
const text = (x: unknown): string | null => (typeof x === "string" && x ? x : null);

/** The payment of the bill these terms pay that a person refused, or took out of a batch (SUPERSEDED), or null. A cancellation Purser made itself (src/erp/master.ts) is none. */
export function refusedBefore(db: DB, t: Bill): { proposal_id: string; status: string } | null {
  const no = text(t.invoice_no);
  if (!no) return null;
  const party = (n: string, vendor: string | null) => ({ ...partyOf(db, n), ...(vendor ? { vendor } : {}) });
  const mine = { no, party: party(no, text(t.vendor)), original: text((t.negotiation as { original_invoice_no?: unknown } | null | undefined)?.original_invoice_no) ?? negotiatedOriginal(db, no) };
  return (db.prepare(`WITH refused(id) AS (
      SELECT proposal_id FROM proposals WHERE status = 'REJECTED'
      UNION SELECT a.subject FROM audit_log a JOIN proposals p ON p.proposal_id = a.subject
        WHERE a.event IN ('proposal.superseded', 'proposal.cancelled', 'proposal.needs_reapproval', 'hub.consulted') AND ((p.status = 'SUPERSEDED' AND a.event = 'proposal.superseded' AND (json_extract(a.payload_json, '$.reason') LIKE 'taken out of batch %' OR json_extract(a.payload_json, '$.refused_by_person') = 1))
        OR (p.status = 'NEEDS_REAPPROVAL' AND a.event = 'proposal.cancelled' AND NOT (json_extract(a.payload_json, '$.by') = 'purser' AND json_extract(a.payload_json, '$.how') LIKE 'erp master:%'))
        OR (p.status = 'NEEDS_REAPPROVAL' AND a.event = 'proposal.needs_reapproval' AND (json_extract(a.payload_json, '$.refused_by_person') = 1 OR json_extract(a.payload_json, '$.ended_before_restore') = 1
          OR json_extract(a.payload_json, '$.stopped') LIKE 'closed by %' OR json_extract(a.payload_json, '$.by') = 'hub'))
        OR (a.event = 'hub.consulted' AND json_extract(a.payload_json, '$.outcome') = 'reject')))
    SELECT proposal_id, status, json_extract(terms_json, '$.invoice_no') AS no, json_extract(terms_json, '$.vendor') AS vendor, json_extract(terms_json, '$.negotiation.original_invoice_no') AS original
    FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment', 'bank_file_payment')
      AND (proposal_id IN (SELECT id FROM refused) OR proposal_id IN (SELECT proposal_id FROM batch_lines WHERE batch_id IN (SELECT id FROM refused)))`)
    .all() as { proposal_id: string; status: string; no: string | null; vendor: string | null; original: string | null }[])
    .find((r) => r.no !== null && sameBill({ no: r.no, party: party(r.no, r.vendor), original: r.original }, mine)) ?? null;
}
