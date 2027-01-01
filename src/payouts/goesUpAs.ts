// What a payout goes up to the cloud as (src/cloudsync/client.ts). The pages there say "nothing of it is out" of a payout that reads
// cancelled or failed, so a closed one goes up as that only when the record PROVES that the bank does not have it. Everything else goes up as
// "conflict": the ledger closed it, and the money may have left all the same (31 Dec 2026).
//
// The proof is one of two, and the first goes before the second whatever came first:
//   1. the bank's newest word on its request id (a transfer it holds, a look-up that found nothing twice, its refusal at create): it says that
//      the bank has nothing live under it. A word that it does have something ends every other proof, also one that Purser wrote down later: a
//      batch that Purser deleted after it had read that word closes the payout, and says nothing of that transfer;
//   2. no word of the bank at all, and how it was closed says that it was never sent, or never can be (NEVER_THERE).
import type { DB } from "../db/open.js";
import { FILE_GIVEN_BACK } from "../lib/ownBankWords.js";
import { refusedThere } from "./atBank.js";
import { everInUnknownBatch, notedBatches } from "./openBatches.js";

export interface PayoutRow { request_id: string; transfer_id: string | null; status: string; method: string | null; failure_type: string | null; failure_reason: string | null }

/** A transfer, a batch or an item that ended at the bank with nothing paid. */
const ENDED = new Set(["FAILED", "CANCELLED"]), over = (s: unknown): boolean => ENDED.has(String(s));
/** How a payout without a transfer was closed, where that itself says the bank never had it or never books it: held or refused before it was sent, not found twice, its draft deleted, its item refused, its file never uploaded. */
const NEVER_THERE = new Set(["held_by_purser", "closed_unsent", "READ_BACK_DIFFERS", "BOOKING_FAILED", "VALIDATION_FAILED", "file_thrown_away", FILE_GIVEN_BACK]);

interface Word { seq: number; live: boolean; /** Of a transfer that the row does not have: also a payout that is not closed goes up as "conflict". */ odd: boolean; subject: string | null; /** The subject is the bank's own id of it. */ transfer: boolean; ts: string }
type Payload = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** The rows of the log that name a payout by its request id, with what the bank was found to have under it. null: it has something, and the row does not say in which state. */
const NAMES: Readonly<Record<string, (p: Payload) => [request: unknown, status: unknown, odd?: true] | null>> = {
  "transfer.row_conflict": (p) => [p.request_id, p.status ?? null, true],
  "transfer.found_after_close": (p) => [p.request_id, p.status ?? null, true],
  "bank_statement.after_thrown_away": (p) => [p.request_id, null, true],
  "transfer.ledger_behind": (p) => [p.later, p.status ?? null],
  "transfer.sent_before_restore": (p) => [p.request_id, null],
  "transfer.adopt_refused": (p) => (p.airwallex_transfer && typeof p.airwallex_transfer === "object" ? [p.request_id, (p.airwallex_transfer as Payload).status ?? null] : null),
  "transfer.left_open": (p) => (text(p.status) ? [p.request_id, p.status] : null),
};
/** The bank was asked, and has nothing under this request id. */
const NOTHING_THERE = "('transfer.never_sent', 'transfer.closed_unsent', 'transfer.refused')";

/** A payout of a bill that the bank was found to have and this ledger has no row for (./requestId.ts recordLedgerBehind). */
export interface UnknownPayout { request_id: string; approval_sha256: string; status: "CONFLICT" | "FAILED"; at_bank: string; at: string }

export interface GoesUp { /** The status this payout goes up with. */ as(row: PayoutRow): string; /** The bank's own id of a transfer found under it that its row does not have. */ found(requestId: string): string | null; unknown: UnknownPayout[] }

/** Read once for a whole push. */
export function goesUpAs(db: DB): GoesUp {
  const has = (table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  const words = new Map<string, Word>(), behind = new Map<string, string>(), found = new Map<string, { sha: string; status: string }>();
  // What another batch at the bank was found to hold and is not over, by the same reading as the one that stops the sending (./openBatches.ts). Under a
  // later id of the bill too: the row is the payment's own, so its payout is as certain as that one.
  const inBatch = new Set<string>(), laterOf = new Map<string, Set<string>>();
  for (const n of notedBatches(db)) { inBatch.add(n.requestId); if (n.of !== n.requestId) laterOf.set(n.of, (laterOf.get(n.of) ?? new Set()).add(n.requestId)); }
  for (const r of db.prepare(`SELECT seq, ts, event, subject, payload_json FROM audit_log WHERE event IN (${Object.keys(NAMES).map(() => "?").join(", ")}) ORDER BY seq`).all(...Object.keys(NAMES)) as { seq: number; ts: string; event: string; subject: string | null; payload_json: string }[]) {
    const p = JSON.parse(r.payload_json) as Payload, said = NAMES[r.event]!(p), id = said && text(said[0]);
    if (!said || !id) continue;
    words.set(id, { seq: r.seq, live: !over(said[1]), odd: said[2] === true, transfer: ["transfer.row_conflict", "transfer.found_after_close"].includes(r.event), subject: r.subject, ts: r.ts });
    if (r.event === "transfer.ledger_behind") { found.set(id, { sha: String(p.approval_sha256), status: String(said[1]) }); const on = text(p.request_id); if (on && on !== id) behind.set(on, id); }
  }
  const rowOf = db.prepare("SELECT request_id, transfer_id, status, method, failure_type, failure_reason FROM transfers WHERE request_id = ?");
  const nothing = db.prepare(`SELECT MAX(seq) AS seq FROM audit_log WHERE event IN ${NOTHING_THERE} AND subject = ?`), read = db.prepare("SELECT seq, payload_json FROM audit_log WHERE event IN ('transfer.status', 'transfer.returned_after_paid') AND subject = ? ORDER BY seq DESC LIMIT 1");
  /** The newest word on it says that the bank has something live. A later answer that it has nothing, or that this transfer ended, takes that back. */
  const live = (id: string, transfer: string | null): boolean => {
    const w = words.get(id); if (!w?.live) return false;
    if ((nothing.get(id) as { seq: number | null }).seq! > w.seq) return false;
    for (const t of new Set([transfer, w.subject])) { const r = t && read.get(t) as { seq: number; payload_json: string } | undefined; if (r && r.seq > w.seq && over((JSON.parse(r.payload_json) as Payload).status)) return false; }
    return true;
  };
  const deadBatch = has("awx_batches") && has("batch_lines") ? db.prepare(`SELECT 1 FROM awx_batches a JOIN batch_lines l ON l.batch_id = a.batch_id JOIN proposals p ON p.proposal_id = l.proposal_id
    WHERE json_extract(p.terms_json, '$.transfer_request_id') = ? AND a.status IN ('CANCELLED', 'FAILED', 'REFUSED') LIMIT 1`) : null;
  const neverThere = (r: PayoutRow): boolean => r.transfer_id !== null // closed with a transfer: by the bank's own answer about it
    || NEVER_THERE.has(r.failure_type ?? "") || / ?refused by Airwallex at create: /.test(r.failure_reason ?? "")
    || r.method === "BANK_FILE" && r.status === "FAILED" // no file was made of it (./bankFile.ts)
    || !!deadBatch?.get(r.request_id);
  const as = (r: PayoutRow, seen: ReadonlySet<string> = new Set()): string => {
    // Closed, or rejected in Airwallex's own approval workflow, reads as not paid: not while another batch there holds the line too. A batch holds no
    // transfer until it is approved there, so nothing that is found under the id takes that back, also not a transfer that ended: only the batch's own end does.
    if ((over(r.status) || refusedThere(r.status)) && [r.request_id, ...(laterOf.get(r.request_id) ?? [])].some((id) => inBatch.has(id))) return "CONFLICT";
    if (!over(r.status)) return r.status !== "PAID" && words.get(r.request_id)?.odd && live(r.request_id, r.transfer_id) ? "CONFLICT" : r.status;
    if (live(r.request_id, r.transfer_id) || !words.has(r.request_id) && !neverThere(r)) return "CONFLICT";
    // Named as the attempt after which the bank holds a later one: that one is this bill's payment, so it is as certain as that.
    const next = behind.get(r.request_id); if (!next || seen.has(next)) return r.status;
    const row = rowOf.get(next) as PayoutRow | undefined;
    return over(row ? as(row, new Set([...seen, r.request_id])) : live(next, null) ? "CONFLICT" : "FAILED") ? r.status : "CONFLICT";
  };
  const unknown = [...found].flatMap(([id, f]): UnknownPayout[] => (rowOf.get(id) ? [] : [{ request_id: id, approval_sha256: f.sha, status: live(id, null) ? "CONFLICT" : "FAILED", at_bank: f.status, at: words.get(id)!.ts }]));
  // And a payment that a batch there holds which this ledger does not know, and that has no payout here to say it of: also once a person closed its bill
  // as paid another way. Under the payment's own id, so that its own payout takes this one's place where it gets one.
  const shaOf = db.prepare("SELECT terms_sha256 AS sha FROM proposals WHERE proposal_id = ?");
  for (const n of everInUnknownBatch(db)) {
    const sha = (shaOf.get(n.proposalId) as { sha: string } | undefined)?.sha, have = unknown.find((u) => u.request_id === n.of);
    if (have) { if (n.open) have.status = "CONFLICT"; } else if (sha && !rowOf.get(n.of)) unknown.push({ request_id: n.of, approval_sha256: sha, status: n.open ? "CONFLICT" : "FAILED", at_bank: n.status, at: n.at });
  }
  return { as: (r) => as(r), found: (id) => { const w = words.get(id); return w?.transfer ? w.subject : null; }, unknown };
}
