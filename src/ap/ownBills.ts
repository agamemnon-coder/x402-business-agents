// A sandbox company's own bills (24 Dec 2026): invoices with a real bank account, which Purser never pays and only checks
// (src/engine/host.ts blockRealIban, cloud/src/ownInvoice.ts). Each is blocked for its account alone, so nothing here stops
// the company from paying it at its own bank: what Purser says of one has to hold for the company's bills as they are now,
// not as they were when it came in.
//
// So a check of such a bill keeps, with the finding that blocks it, a hash of what it was compared with (./checks.ts
// comparedSha). The check holds while that hash is still the one of today; another copy that came in, one that was closed,
// opened again, corrected, paid or rejected changes it, and the bill is checked again (recheckOwnBills, which the engine
// runs at the end of every action). One that could not be checked again keeps the old hash: nobody is told it passed.
import type { DB } from "../db/open.js";
import { heldBills, heldThrough, type Held } from "../policy/debitHold.js";
import { DIRECT_DEBIT_SAYS } from "../policy/directDebit.js";
import { comparedSha, ledgerHistory } from "./checks.js";
import type { HistoryInvoice } from "./checkerCore.js";
import { realIbanOf } from "./holdClearance.js";
import { recheck } from "./inbox.js";
import { apInvoice, type ApInvoiceRow } from "./store.js";

/** At most this many checks for one action of the engine; the rest wait for the next one, and say meanwhile that they do. */
export const OWN_CHECKS_AT_ONCE = 24;

/** Blocked for its real account, and not closed, rejected or replaced since. */
export const isOwnBill = (inv: Pick<ApInvoiceRow, "status" | "findings">): boolean => inv.status === "blocked" && !!realIbanOf(inv.findings);

/** Whether an own bill's last check still stands: it was made against the company's bills as they are now. */
export function ownCheckStands(db: DB, inv: ApInvoiceRow, now: Date, history?: readonly HistoryInvoice[]): boolean {
  const sha = realIbanOf(inv.findings)?.compared;
  return !!sha && sha === comparedSha(db, inv, now, history);
}

/** What says that the supplier collects an own bill itself: on the bill, or on another copy of it (`of`). */
export interface OwnDebit { says: string; of?: string }
/**
 * The notice that holds an own bill until an owner releases it, or null. No execution guard ever sees such a bill (the
 * company pays it at its own bank), so what Purser says of it is all that keeps it from being paid twice. `held`: the held
 * bills, where they were read for a whole list. Undefined where the records cannot be read: that is not known, never no.
 */
export function ownDebit(db: DB, inv: Pick<ApInvoiceRow, "id" | "invoice_no" | "vendor">, held?: readonly Held[]): OwnDebit | null | undefined {
  try {
    const all = held ?? heldBills(db);
    if (all.some((h) => h.id === inv.id)) return { says: DIRECT_DEBIT_SAYS };
    const copy = heldThrough(inv, all);
    return copy ? { says: `${DIRECT_DEBIT_SAYS} Invoice ${copy.id} says so`, of: copy.id } : null;
  } catch { return undefined; }
}

/** The open own bills, the last to come in first: the later one of a pair waits on the earlier one. */
const openOwn = (db: DB): string[] =>
  (db.prepare("SELECT id FROM ap_invoices WHERE status = 'blocked' AND instr(findings_json, '\"sandbox_real_iban\"') > 0 ORDER BY received_at DESC, id DESC").all() as { id: string }[]).map((x) => x.id);

/**
 * Checks every open own bill again whose last check no longer stands, by code alone (no model is asked), until all do or
 * the count for one action is reached. `tried` remembers, for as long as the engine runs, what could not be checked against
 * the same bills before (a document that does not open), so it is not tried at every action. Returns how many it checked.
 */
export async function recheckOwnBills(db: DB, deps: { now: () => Date }, tried: Map<string, string>, max = OWN_CHECKS_AT_ONCE): Promise<number> {
  let checked = 0, history: HistoryInvoice[] | null = null;
  for (let round = 0; round < 4; round++) {
    let any = false;
    for (const id of openOwn(db)) {
      const inv = apInvoice(db, id);
      if (!inv || !isOwnBill(inv)) continue;
      const now = deps.now(), sha = comparedSha(db, inv, now, (history ??= ledgerHistory(db)));
      if (realIbanOf(inv.findings)!.compared === sha || tried.get(id) === sha) continue;
      if (checked >= max) return checked;
      checked++;
      any = true;
      // Kept as not checked while this runs, and after it unless the check itself put its hash there.
      tried.set(id, sha);
      history = null;
      try { await recheck(db, { now: deps.now, agents: false }, [id], { ownBill: true }); } catch { continue; }
      const after = apInvoice(db, id);
      if (!after || !isOwnBill(after) || ownCheckStands(db, after, deps.now())) tried.delete(id);
    }
    if (!any) break;
  }
  return checked;
}
