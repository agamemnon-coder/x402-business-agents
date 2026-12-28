// A file for the company's own bank that was never uploaded (24 Dec 2026). Until today its bill waited for that file for
// good: the payout stays FILED, and only the bank's statement says anything of it. An owner says, with their passkey over
// the exact file (its SHA-256) and how often it was downloaded, that it was not uploaded and is thrown away. Purser cannot see that this is true, so:
//
//   - refused once any line of the bank's statement names the file, or shows an unnamed payment that may be it;
//   - the payout is closed (CANCELLED, failure_type file_thrown_away), and its file is never handed out again;
//   - nothing is paid by it: the bill is ready again, the next payment has its own request id and a new signature, and a
//     person signs it whatever the company's own limit is (src/ap/pay.ts payAlone);
//   - a statement line that names the file later is an alarm, and closes the bill to every payment (./rowConflict.ts).

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { BANK_FILE_METHOD, bankFileOf, type BankFileTerms } from "./bankFile.js";
import { maybeThisFile } from "./unmatchedLines.js";

/** The failure_type of a payout whose file was thrown away. */
export const FILE_THROWN = "file_thrown_away";
export const FILE_THROWN_EVENT = "bank_file.thrown_away";

/** Whether this payment's file was thrown away. */
export const thrownAway = (db: DB, proposalId: string): boolean =>
  !!db.prepare("SELECT 1 FROM bank_files b JOIN transfers t ON t.request_id = b.request_id WHERE b.proposal_id = ? AND t.status = 'CANCELLED' AND t.failure_type = ?").get(proposalId, FILE_THROWN);

/** Why this payment's file cannot be thrown away, or null. */
export function throwRefusal(db: DB, proposalId: string): string | null {
  const f = bankFileOf(db, proposalId);
  if (!f) return "no file was made for this payment";
  if (thrownAway(db, proposalId)) return "this file was thrown away already";
  const p = db.prepare("SELECT status, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string; terms_json: string };
  const row = db.prepare("SELECT status, method FROM transfers WHERE request_id = ?").get(f.request_id) as { status: string; method: string };
  if (p.status !== "EXECUTED" || row.status !== "FILED" || row.method !== BANK_FILE_METHOD) return "this payment is not a file that waits for your bank";
  if (db.prepare("SELECT 1 FROM bank_statement_entries WHERE proposal_id = ? OR request_id = ? LIMIT 1").get(proposalId, f.request_id)) return "your bank's statement shows this payment, so the file was uploaded: it cannot be thrown away";
  const t = JSON.parse(p.terms_json) as BankFileTerms;
  const bill = db.prepare("SELECT issue_date FROM ap_invoices WHERE proposal_id = ? LIMIT 1").get(proposalId) as { issue_date: string | null } | undefined;
  if (maybeThisFile(db, { total: t.amount, currency: "EUR", iban_sha256: t.creditor.iban_sha256, issue_date: bill?.issue_date ?? null })) return "your bank's statement shows a payment of this amount that may be this file: ask your bank first. The file cannot be thrown away";
  return null;
}

/** What an owner signs for: the file's SHA-256, and how often it was downloaded. Refused with the reason. */
export function fileToThrow(db: DB, proposalId: string): { ok: true; xml_sha256: string; downloads: number } | { ok: false; reason: string } {
  const no = throwRefusal(db, proposalId);
  if (no) return { ok: false, reason: no };
  const f = bankFileOf(db, proposalId)!;
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'bank_file.downloaded' AND subject = ?").get(f.request_id) as { n: number };
  return { ok: true, xml_sha256: f.xml_sha256, downloads: n };
}

/**
 * Throws the file away. Who may ask is the route's to check (a signed-in owner, their passkey over exactly this file and
 * reason); everything else is asked here again, in the same transaction as the write. Moves no money.
 */
export function throwAwayFile(db: DB, a: { proposal_id: string; xml_sha256: string; downloads: number; reason: string; by: string }, now = new Date()): { ok: true } | { ok: false; reason: string } {
  return db.transaction((): { ok: true } | { ok: false; reason: string } => {
    const f = fileToThrow(db, a.proposal_id);
    if (!f.ok) return f;
    if (f.xml_sha256 !== a.xml_sha256) return { ok: false, reason: "this is another file than the one that was signed for" };
    if (f.downloads !== a.downloads) return { ok: false, reason: "this file was downloaded since it was signed for: check that it was not uploaded, and confirm again" };
    const { request_id } = bankFileOf(db, a.proposal_id)!;
    const moved = db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = ?, updated_at = ? WHERE request_id = ? AND status = 'FILED' AND method = ?").run(FILE_THROWN, now.toISOString(), request_id, BANK_FILE_METHOD);
    if (moved.changes !== 1) return { ok: false, reason: "this payment is not a file that waits for your bank" };
    audit(db, "human", FILE_THROWN_EVENT, request_id, { proposal_id: a.proposal_id, xml_sha256: a.xml_sha256, downloads: f.downloads, reason: a.reason, by: a.by, moves_money: false }, now);
    return { ok: true };
  }).immediate();
}
