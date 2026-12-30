// What the executors ask last before a create at a bank (refuseIfHeld in ../../../src/executors/supplierPayment.ts and
// invoicePayment.ts, lineRefusalNow in airwallexBatch.ts), asked once more of the payment that is about to be sent. The answer of
// the audit log's copy (./auditCopy.ts) is awaited after they asked, and can take seconds: a signed payment whose window ends in
// that time is not sent. Reads the ledger only, and can only refuse.
//
// Which payment it is: the one under way (EXECUTING) whose signed terms carry the request id the rail is about to use; for a
// batch, its lines, by the batch's id at Airwallex. None found: nothing is sent, since then nobody can say what was signed.
import type { InvoicePaymentTerms } from "../../../src/agents/euroBill.js";
import { sanctionsCreateHold } from "../../../src/compliance/sanctions/gate.js";
import type { DB } from "../../../src/db/open.js";
import { fxHoldReason } from "../../../src/executors/fxConversion.js";
import { holdReason as invoiceHold } from "../../../src/executors/invoicePayment.js";
import { holdReason as supplierHold } from "../../../src/executors/supplierPayment.js";
import type { SupplierPaymentTerms } from "../../../src/payouts/plan.js";
import { allRailsTermsRefusal } from "../../../src/policy/allRails.js";
import { canaryHoldWords } from "../../../src/policy/canary.js";
import type { CreateKind } from "../../../src/policy/emergencyStop.js";
import { guardHoldRefusal } from "../../../src/policy/guardHold.js";
import { invoiceRefusal } from "../../../src/policy/letGo.js";
import { signerStopped } from "../../../src/policy/signedApproval.js";
import { submitSealRefusal, windowOver } from "../../../src/policy/submitSeal.js";

export const NOT_FOUND_WORDS = "the signed payment this belongs to was not found under way; nothing is sent";

interface Filed { proposal_id: string; kind: string; terms_json: string; terms_sha256: string }
const FILED = "SELECT p.proposal_id, p.kind, p.terms_json, p.terms_sha256 FROM";
const BY_REQUEST = `${FILED} proposals p WHERE p.status = 'EXECUTING' AND ? IN (`;
const ABOUT: Readonly<Record<CreateKind, string>> = {
  transfer: `${BY_REQUEST}json_extract(p.terms_json, '$.transfer_request_id'))`,
  conversion: `${BY_REQUEST}json_extract(p.terms_json, '$.conversion.request_id'), json_extract(p.terms_json, '$.conversion_request_id'))`,
  batch: `${FILED} awx_batches b JOIN batch_lines l ON l.batch_id = b.batch_id JOIN proposals p ON p.proposal_id = l.proposal_id WHERE b.awx_batch_id = ? ORDER BY l.position`,
};

function refusalOf(db: DB, p: Filed, at: Date): string | null {
  const id = p.proposal_id, terms = JSON.parse(p.terms_json) as SupplierPaymentTerms | InvoicePaymentTerms;
  const hold = p.kind === "supplier_payment" ? supplierHold(db, terms as SupplierPaymentTerms, at)
    : p.kind === "invoice_payment" ? invoiceHold(db, terms as InvoicePaymentTerms, at)
      : p.kind === "fx_conversion" ? fxHoldReason(db, terms as unknown as Parameters<typeof fxHoldReason>[1], at) : NOT_FOUND_WORDS;
  return submitSealRefusal(db, terms, p.terms_sha256) ?? hold ?? allRailsTermsRefusal(db, terms, at) ?? guardHoldRefusal(db, id, terms) ?? invoiceRefusal(db, id)
    ?? canaryHoldWords(db, terms) ?? sanctionsCreateHold(db, id, terms, at) ?? signerStopped(db, id) ?? windowOver(db, terms, at);
}

/** Why this create may not be sent after all, or null. Throws when something it asks cannot be read: the caller then sends nothing. */
export function askedLast(db: DB, what: CreateKind, ref: string, at: Date): string | null {
  const about = db.prepare(ABOUT[what]).all(ref) as Filed[];
  if (!about.length) return NOT_FOUND_WORDS;
  for (const p of about) {
    const why = refusalOf(db, p, at);
    if (why) return what === "batch" ? `${p.proposal_id}: ${why}` : why;
  }
  return null;
}
