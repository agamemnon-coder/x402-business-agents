// A bill of which a person refused a payment is never paid by code alone (24 December): whoever asks, a person signs the
// next one. Asked by approveWithinLimit (./approvals.ts), so it holds for the inbox, the ERP's bills and any other caller,
// also where the bill itself never heard of the refusal. A refusal is a rejection, or a signed payment a
// person cancelled, closed after its execution was blocked (closeBlocked) or rejected on the hub (src/hub/consult.ts),
// which leaves a failed one as it was and only writes the answer down: that counts whatever becomes of it later. Taking its line out of a batch before signing
// (src/policy/batch.ts) counts the same, so does a signed payment that ended before an older copy of the ledger was put back (./sendBack.ts sendBackEnded: that copy does not know who ended it), so does cancelling a batch before it is signed, and a no to a batch is one to each of its lines: the person decides that one, code never pays it alone afterwards.

//
// That no also outlives an older copy of the ledger put back, when that copy does not hold it (27 December): the hash of each
// refused bill's number is kept outside the ledger (refusedBills; cloud/src/engine/approvalsKept.ts, src/ops/endedKept.ts),
// and one the copy lacks is written into it when it opens (refusedElsewhere). By number alone, however it is written: no
// supplier's name leaves the ledger, so there another supplier's bill with the same number waits for a person as well.

import { createHash } from "node:crypto";
import { partyOf } from "../agents/euroBill.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { invoiceKeyLoose, ledgerParts, negotiatedOriginal, sameBill } from "../lib/invoiceKey.js";

interface Bill { invoice_no?: unknown; vendor?: unknown; negotiation?: unknown }
const text = (x: unknown): string | null => (typeof x === "string" && x ? x : null);

/** Every payment a person refused, with its bill. */
const REFUSED_SQL = `WITH refused(id) AS (
      SELECT proposal_id FROM proposals WHERE status = 'REJECTED'
      UNION SELECT a.subject FROM audit_log a JOIN proposals p ON p.proposal_id = a.subject
        WHERE a.event IN ('proposal.superseded', 'proposal.cancelled', 'proposal.needs_reapproval', 'hub.consulted') AND ((p.status = 'SUPERSEDED' AND a.event = 'proposal.superseded' AND (json_extract(a.payload_json, '$.reason') LIKE 'taken out of batch %' OR json_extract(a.payload_json, '$.refused_by_person') = 1))
        OR (p.status = 'NEEDS_REAPPROVAL' AND a.event = 'proposal.cancelled' AND NOT (json_extract(a.payload_json, '$.by') = 'purser' AND json_extract(a.payload_json, '$.how') LIKE 'erp master:%'))
        OR (p.status = 'NEEDS_REAPPROVAL' AND a.event = 'proposal.needs_reapproval' AND (json_extract(a.payload_json, '$.refused_by_person') = 1 OR json_extract(a.payload_json, '$.ended_before_restore') = 1
          OR json_extract(a.payload_json, '$.stopped') LIKE 'closed by %' OR json_extract(a.payload_json, '$.by') = 'hub'))
        OR (a.event = 'hub.consulted' AND json_extract(a.payload_json, '$.outcome') = 'reject')))
    SELECT proposal_id, status, json_extract(terms_json, '$.invoice_no') AS no, json_extract(terms_json, '$.vendor') AS vendor, json_extract(terms_json, '$.negotiation.original_invoice_no') AS original
    FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment', 'bank_file_payment')
      AND (proposal_id IN (SELECT id FROM refused) OR proposal_id IN (SELECT proposal_id FROM batch_lines WHERE batch_id IN (SELECT id FROM refused)))`;

/** The payment of the bill these terms pay that a person refused, or took out of a batch (SUPERSEDED), or null. A cancellation Purser made itself (src/erp/master.ts) is none. */
export function refusedBefore(db: DB, t: Bill): { proposal_id: string; status: string } | null {
  const no = text(t.invoice_no);
  if (!no) return null;
  const party = (n: string, vendor: string | null) => ({ ...partyOf(db, n), ...(vendor ? { vendor } : {}) });
  const mine = { no, party: party(no, text(t.vendor)), original: text((t.negotiation as { original_invoice_no?: unknown } | null | undefined)?.original_invoice_no) ?? negotiatedOriginal(db, no) };
  const here = (db.prepare(REFUSED_SQL)
    .all() as { proposal_id: string; status: string; no: string | null; vendor: string | null; original: string | null }[])
    .find((r) => r.no !== null && sameBill({ no: r.no, party: party(r.no, r.vendor), original: r.original }, mine));
  if (here) return here;
  const hashes = [mine.no, mine.original].filter((x): x is string => !!x).map(refusedBillSha);
  return db.prepare(`SELECT 1 FROM audit_log WHERE event = '${REFUSED_ELSEWHERE}' AND subject IN (?, ?) LIMIT 1`).get(hashes[0], hashes[1] ?? hashes[0])
    ? { proposal_id: "on record outside this copy", status: "REFUSED" } : null;
}

export const REFUSED_ELSEWHERE = "bill.refused_before_restore";
const refusedBillSha = (no: string): string => createHash("sha256").update(`purser/refused-bill/v1\n${invoiceKeyLoose(ledgerParts(no).no)}`).digest("hex");

/**
 * The hash of every bill of which this ledger holds a person's no: a payment of it refused, the bill itself rejected, or
 * closed as paid another way (`ever`: also one opened again since; this ledger knows of that no, and of its end).
 */
export function refusedBills(db: DB, ever = false): string[] {
  const rows = [
    ...db.prepare(REFUSED_SQL).all(),
    ...db.prepare("SELECT invoice_no AS no, NULL AS original FROM ap_invoices WHERE status = 'rejected'").all(),
    ...db.prepare(`SELECT invoice_no AS no, original_no AS original FROM ap_paid_elsewhere${ever ? "" : " WHERE reopened_at IS NULL"}`).all(),
  ] as { no: string | null; original: string | null }[];
  return [...new Set(rows.flatMap((r) => [r.no, r.original]).filter((x): x is string => !!x).map(refusedBillSha))].sort();
}

/** A ledger that opens: each kept no it does not hold itself is written into it, once. Answers how many. */
export function refusedElsewhere(db: DB, kept: Iterable<string>, now: Date): number {
  const held = new Set([...refusedBills(db, true), ...(db.prepare(`SELECT subject AS s FROM audit_log WHERE event = '${REFUSED_ELSEWHERE}'`).all() as { s: string }[]).map((r) => r.s)]);
  const missing = [...new Set(kept)].filter((h) => !held.has(h)).sort();
  if (missing.length) db.transaction(() => { for (const h of missing) audit(db, "system", REFUSED_ELSEWHERE, h, { why: "a person said no to this bill after this copy of the ledger was made" }, now); }).immediate();
  return missing.length;
}
