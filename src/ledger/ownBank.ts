// A bill paid from the company's own bank, in the stored ledger (24 Dec 2026): once the bank's statement shows the payment
// exactly as it was signed (bankFileBooked, src/payouts/ownBankState.ts), accounts payable is debited and the company's
// own bank account credited, on the bank's own day. The ledger feed (./feed.ts) posts these lines as it posts every other:
// once per payout, refused while the signed terms do not hash to what was signed, into the first open month when the
// bank's month is closed, and reversed by an entry of its own when the line no longer stands (the money came back).
//
// Only here: the cash journal (src/accounting/gl.ts) follows Airwallex, the cards and the testnets, and T:0 and the ERPs
// are fed from that, so none of them is told of these payments.

import { accruedInboxKeys, type JournalLine } from "../accounting/gl.js";
import { AP_CHART, CHART, COST_CENTRES, OWN_BANK_ACCOUNT, VENDOR_GL } from "../config/gl.js";
import type { DB } from "../db/open.js";
import { bankFilesBooked } from "../payouts/ownBankState.js";

export function ownBankLines(db: DB): JournalLine[] {
  const booked = bankFilesBooked(db);
  if (!booked.length) return [];
  const accrued = new Set(accruedInboxKeys(db));
  const vendorOf = db.prepare("SELECT vendor FROM invoices WHERE invoice_no = ?");
  return booked.map((b): JournalLine => {
    const vendor = (vendorOf.get(b.invoice_no) as { vendor: string } | undefined)?.vendor ?? "";
    const owed = accrued.has(b.invoice_no), gl = owed ? "2100" : VENDOR_GL[vendor] ?? "6900";
    return {
      date: b.on, source: "transfer", ref: b.request_id, description: `Invoice ${b.invoice_no}, paid from your own bank`, counterparty: vendor, agent: "treasury", cost_centre: COST_CENTRES.treasury,
      gl_account: gl, gl_name: CHART[gl] ?? AP_CHART[gl] ?? "", bank_account: OWN_BANK_ACCOUNT, amount: `-${b.amount}`, currency: b.currency, proof: b.msg_id, approval: b.proposal_id,
      rule: owed ? "supplier invoice booked by the company's own bank: settles the payable booked on receipt" : "supplier invoice booked by the company's own bank",
    };
  });
}

/** The payout a feed key names when it is one of these lines, or null. */
export function ownBankRequestId(base: string): string | null {
  const [source, rid, , bank] = base.split("|");
  return source === "transfer" && bank === OWN_BANK_ACCOUNT && rid ? rid : null;
}
