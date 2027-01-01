// The lines on the company's bank statement without Purser's reference that one bill could be of (../payouts/unmatchedLines.ts), by what
// became of the bill's own file. The engine's view of a bill and the copy the cloud's lists are read from say the same of it.
import type { DB } from "../db/open.js";
import { ownBankState } from "../payouts/ownBank.js";
import { unmatchedLines, type UnmatchedLine } from "../payouts/unmatchedLines.js";
import { familyFileThrown, type CopyLinks } from "./billFamily.js";
import type { ApInvoiceRow } from "./store.js";

/** None for a bill that is paid or refused. */
export function strayLines(db: DB, inv: ApInvoiceRow, links?: CopyLinks): UnmatchedLine[] {
  if (inv.status === "paid" || inv.status === "rejected" || inv.status === "paid_elsewhere") return [];
  const at = inv.proposal_id ? ownBankState(db, inv.proposal_id)?.state : undefined;
  return unmatchedLines(db, { ...inv, iban: inv.unopened ? undefined : inv.reading.iban }, { settled: at === "booked" || at === "confirmed", filed: at !== undefined || familyFileThrown(db, inv.id, links) });
}
