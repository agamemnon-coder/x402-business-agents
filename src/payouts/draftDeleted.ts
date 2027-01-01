// "This draft was deleted at the bank" (1 Jan 2027). A bill that was found in a batch at Airwallex which this ledger does not hold is not
// sent until that batch says itself that it ended (./openBatches.ts). A draft that somebody deleted there says nothing any more: Airwallex
// answers "not found", as it does for a batch of another account. So an owner may say it, and it counts only where the bank agrees at that
// moment, in all of this:
//
//   - it does not find the batch by its own id, in its own words for that (notFoundThere); a batch that it shows, in whatever state, is not deleted;
//   - the whole list of its batches, every page, does not show it;
//   - it has no transfer for any line that was noted in it;
//   - it is the account that these payments go from: it knows a payee of theirs. Another account finds no batch and no transfer either.
//
// Anything else, and no answer, refuses with the reason. It pays nothing and approves nothing: what was noted of that batch ends, for each
// of its lines, and each bill is where it was, under every rule, limit and signature. Before one of them is sent Purser looks for that batch
// again, and holds them again when it is there after all.
import { type BatchTransferRail, notFoundThere } from "../airwallex/batchTransfers.js";
import type { AirwallexRail } from "../airwallex/port.js";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { recordLookupClear } from "../policy/blocked.js";
import { DRAFT_DELETED, goneWords, listedWords, notedBatches, notedWords, saidDeleted, UNKNOWN_BATCH_OVER } from "./openBatches.js";

/** What this asks Airwallex: four reads. */
export interface DeletedReads { batches: Pick<BatchTransferRail, "getBatch" | "listBatches">; rail: Pick<AirwallexRail, "findTransferByRequestIdStrict" | "readPayee"> }

export const DRAFT_DELETED_EVENT = "ap.draft_deleted";
const NOTHING = "Nothing was changed";
const UNREAD = `Airwallex did not answer in full, so nobody can tell whether that draft is gone. ${NOTHING}; try again in a few minutes`;

/** What the bank said, and not that it did not. */
class Said extends Error {}

/** `ids`: the request ids that this bill's payments may carry. Answers how many payments it was ended for; 0: it was ended already. Throws the reason, in words for a person. */
export async function sayDraftDeleted(db: DB, reads: DeletedReads | null, a: { invoiceId: string; ids: readonly string[]; batchId: string; by: string; actor: Actor }, now: Date): Promise<number> {
  const by = a.by.trim().slice(0, 100);
  if (a.actor !== "human" || !by) throw new Error("only an owner says that a draft was deleted at the bank; an agent cannot");
  const mine = () => notedBatches(db, a.ids).some((n) => n.batchId === a.batchId), noted = () => notedBatches(db).filter((n) => n.batchId === a.batchId);
  if (!mine()) {
    if (saidDeleted(db, new Set(a.ids)).includes(a.batchId)) return 0;
    throw new Error(`no payment of this bill waits for batch ${a.batchId.slice(0, 80)}. ${NOTHING}`);
  }
  if (!reads) throw new Error(`Airwallex cannot be asked now. ${NOTHING}`);
  const there = await reads.batches.getBatch(a.batchId).catch((e: unknown) => { if (notFoundThere(e)) return null; throw new Error(UNREAD, { cause: e }); });
  if (there) throw new Error(`Airwallex still has batch ${a.batchId} (${there.status}), so it was not deleted. ${NOTHING}`);
  let list: Awaited<ReturnType<BatchTransferRail["listBatches"]>>;
  try { list = await reads.batches.listBatches(); } catch (cause) { throw new Error(UNREAD, { cause }); }
  const shown = list.find((b) => b.id === a.batchId);
  if (shown) throw new Error(`Airwallex still lists batch ${a.batchId} (${shown.status}), so it was not deleted. ${NOTHING}`);
  const payees = new Set<string>();
  try {
    for (const id of new Set(noted().map((n) => n.requestId))) {
      const t = await reads.rail.findTransferByRequestIdStrict(id);
      if (t) throw new Said(`Airwallex has a transfer (${t.status}) for a payment of that batch, so it was not only a draft. ${NOTHING}`);
    }
    for (const n of noted()) {
      const p = db.prepare("SELECT json_extract(terms_json, '$.beneficiary_id') AS b FROM proposals WHERE proposal_id = ? OR json_extract(terms_json, '$.transfer_request_id') = ?").all(n.proposalId, n.of) as { b: string | null }[];
      for (const x of p) if (x.b) payees.add(x.b);
    }
    let known = false;
    for (const id of payees) { try { await reads.rail.readPayee(id); known = true; break; } catch (e) { if ((e as { status?: unknown } | null)?.status !== 404) throw e; } }
    if (!known) throw new Said(`Airwallex finds neither that batch nor a payee of its payments: another account may be answering. ${NOTHING}`);
  } catch (e) { if (e instanceof Said) throw e; throw new Error(UNREAD, { cause: e }); }
  return db.transaction((): number => {
    const lines = noted(), ids = [...new Set(lines.map((n) => n.requestId))];
    // Said by somebody else meanwhile.
    if (!lines.length) return 0;
    audit(db, "human", DRAFT_DELETED_EVENT, a.invoiceId, { by, awx_batch_id: a.batchId, payments: ids.length, note: "the bank finds no such batch, and its whole list does not show it; nothing was sent" }, now);
    for (const id of ids) audit(db, "human", UNKNOWN_BATCH_OVER, id, { request_id: id, awx_batch_id: a.batchId, how: DRAFT_DELETED, by }, now);
    // What stopped these payments, and the batches they were signed in, ends with it: only what was said of this batch.
    const words = [listedWords, notedWords, goneWords].map((w) => ({ check: "paid_before_restore" as const, reason: w(a.batchId) })), stopped = new Set<string>();
    for (const n of lines) for (const p of db.prepare("SELECT proposal_id AS p FROM proposals WHERE proposal_id = ? OR json_extract(terms_json, '$.transfer_request_id') = ?").all(n.proposalId, n.of) as { p: string }[]) {
      stopped.add(p.p); for (const b of db.prepare("SELECT batch_id AS b FROM batch_lines WHERE proposal_id = ?").all(p.p) as { b: string }[]) stopped.add(b.b);
    }
    for (const id of stopped) recordLookupClear(db, id, words, now, { ended: true });
    return ids.length;
  }).immediate();
}
