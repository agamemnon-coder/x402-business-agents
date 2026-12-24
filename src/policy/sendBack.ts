// What stopped counting goes back for a new signature. An approval a person signed stands until the money moves only while
// its key counts: when the key stops (revoked, replaced, its person gone: src/engine/host.ts voidSignedBy), or when the
// company starts to require device-bound approval keys and the key is a synced one (approval.device_bound, 24 Dec 2026),
// the execution guard refuses it from then on (src/policy/signedApproval.ts). Such a proposal is closed here
// (NEEDS_REAPPROVAL, terminal, audited as proposal.needs_reapproval with the reason), so the invoice can be filed again
// and a person whose key counts signs it; left as it was, it could neither run nor be signed again until someone
// cancelled it or its terms expired. Nothing is paid here and nothing is deleted. Left alone: one that is executing (the
// money may be moving), one that FAILED with a payout that may have gone out (payoutUnderWay): the retry or the hourly
// reconciliation adopts exactly that payout; and, while its time lasts, one that FAILED with a conversion whose answer
// was lost (conversionUnderWay): closed, its invoice would be paid anew and converted a second time.
import type { DB } from "../db/open.js";
import type { Json } from "@metalntwx/metal-pay/mandates";
import { closeAsStale } from "./approvals.js";
import { DEVICE_BOUND_KEY, deviceBoundOn, deviceBoundRefusal, saysSynced } from "./deviceBound.js";
import { ensureSecondKeyTables } from "./secondKey.js";
import { conversionUnderWay } from "./payoutLock.js";
import { payoutUnderWay } from "./signedApproval.js";

/** Closes each of these that has not begun, a signed batch with its lines, in one transaction (which the caller's joins). Answers the proposals closed. */
export function sendBack(db: DB, proposalIds: Iterable<string>, detail: { error: string } & Record<string, Json>, now: Date): string[] {
  // A FAILED one whose payout may have gone out (a lost answer left its row SUBMITTING) is left alone, as one that is
  // executing is: the money may have moved, and its retry or the reconciliation adopts exactly that payout. The same for
  // one whose conversion may have been made at the bank, as src/ap/pay.ts leaves its invoice waiting.
  const mayHavePaid = (id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string } | undefined)?.status === "FAILED" && (payoutUnderWay(db, id) !== null || conversionUnderWay(db, id, now));
  return db.transaction((): string[] => {
    const closed: string[] = [];
    for (const id of [...new Set(proposalIds)].sort()) {
      if (mayHavePaid(id)) continue;
      if (closeAsStale(db, id, detail, {}, now)) closed.push(id);
      // A signed batch's lines were approved with it: they go back with it.
      const lines = (db.prepare("SELECT bl.proposal_id FROM batch_lines bl JOIN proposals l ON l.proposal_id = bl.proposal_id WHERE bl.batch_id = ? AND l.status IN ('APPROVED', 'FAILED') ORDER BY bl.position").all(id) as { proposal_id: string }[]).map((r) => r.proposal_id);
      for (const line of lines) if (!mayHavePaid(line) && closeAsStale(db, line, { ...detail, batch: id }, {}, now)) closed.push(line);
    }
    return closed;
  })();
}

/**
 * Once the company requires device-bound approval keys: every proposal that has not begun and holds a signature the
 * guard now refuses for its synced key (deviceBoundRefusal, as the guard asks it), also a first signature or first key
 * that still waits for the second. Called in the transaction that switches the setting on
 * (src/executors/policyChange.ts); with the setting off, nothing. Answers the proposals closed.
 */
export function sendBackSynced(db: DB, now: Date): string[] {
  if (!deviceBoundOn(db)) return [];
  ensureSecondKeyTables(db);
  type Row = { proposal_id: string; credential_id: string; assertion_json: string; registration_json: string | null };
  const open = (table: "passkey_assertions" | "security_key_assertions", keys: "passkeys" | "security_keys", also = "") => db.prepare(`SELECT p.proposal_id, a.credential_id, a.assertion_json, k.registration_json
    FROM proposals p JOIN ${table} a ON a.proposal_id = p.proposal_id AND a.terms_sha256 = p.terms_sha256 LEFT JOIN ${keys} k ON k.credential_id = a.credential_id
    WHERE p.status IN ('APPROVED', 'FAILED', 'PENDING_APPROVAL') ${also}`).all() as Row[];
  const synced = (r: Row): boolean => {
    let data: unknown;
    try { data = (JSON.parse(r.assertion_json) as { response?: { authenticatorData?: unknown } }).response?.authenticatorData; } catch { data = null; }
    return deviceBoundRefusal(db, r, saysSynced(data)) !== null;
  };
  const refused = [...open("passkey_assertions", "passkeys", "AND a.outcome = 'APPROVED'"), ...open("security_key_assertions", "security_keys")].filter(synced);
  const why = `the company now requires device-bound approval keys (${DEVICE_BOUND_KEY})`;
  return sendBack(db, refused.map((r) => r.proposal_id), { error: `signed by a synced passkey before it ran, and ${why}; a person with a device-bound key signs it again`, key_stopped: why }, now);
}
