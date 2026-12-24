// What the CFO's passkey signed for one policy key (4 Dec review, M1 and L1): read from the audit log's `policy.changed`
// rows (hash-chained and checkpointed), each counted only when the policy change behind it ran and stands on a passkey
// signature that verifies now, over its exact terms, with a sealed passkey's pinned key. A settings row, or a
// `policy.changed` row, written straight into the database counts for nothing here: whoever writes the ledger cannot
// switch on what loosens (the PIN fallback) or switch off what tightens (the post-quantum requirement). Nor by writing an
// old signed change into the log again (24 Dec): a change runs once, so its signature stands behind its first row only.
//
// Reads only; no import of the approval guard (src/policy/signedApproval.ts), which reads the post-quantum requirement
// itself: the policy change was held to the whole guard when it ran, and its signature is verified here again.

import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { DB } from "../db/open.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { sealRefusal } from "../passkey/seal.js";
import { verifyStoredSignature } from "../passkey/storedSignature.js";

/** One `policy.changed` row of a key, in audit order: the value, and whether a verified passkey signature stands behind it. */
export interface PolicyChangeRecord { seq: number; ts: string; to: string; proposal_id: string | null; signed: boolean }

/** Whether the executed policy change `proposalId` set `key` to `to` and stands on a passkey signature that verifies now. */
export function signedPolicyChange(db: DB, proposalId: string, key: string, to: string): boolean {
  try {
    const p = db.prepare("SELECT kind, terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string; terms_sha256: string; status: string } | undefined;
    if (!p || p.status !== "EXECUTED") return false;
    const terms = JSON.parse(p.terms_json) as Terms & { kind?: unknown; changes?: { key?: unknown; to?: unknown }[] };
    if (terms.kind !== "policy_change" || termsHash(terms) !== p.terms_sha256) return false;
    if (!Array.isArray(terms.changes) || !terms.changes.some((c) => c.key === key && c.to === to)) return false;
    const a = db.prepare("SELECT method FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { method: string } | undefined;
    if (a?.method !== "passkey") return false;
    const rows = db.prepare("SELECT credential_id, assertion_json FROM passkey_assertions WHERE proposal_id = ? AND terms_sha256 = ? AND outcome = 'APPROVED'").all(proposalId, p.terms_sha256) as { credential_id: string; assertion_json: string }[];
    return rows.some((r) => {
      const pk = db.prepare("SELECT credential_id, public_key, rp_id, origin, label, enrolled_at FROM passkeys WHERE credential_id = ?").get(r.credential_id) as
        { credential_id: string; public_key: string; rp_id: string; origin: string; label: string; enrolled_at: string } | undefined;
      if (!pk || sealRefusal(db, pk)) return false;
      let response: AuthenticationResponseJSON;
      try { response = JSON.parse(r.assertion_json) as AuthenticationResponseJSON; } catch { return false; }
      return verifyStoredSignature(response, p.terms_sha256, pk).ok;
    });
  } catch {
    return false;
  }
}

/**
 * Every `policy.changed` row of `key`, in audit order, each with whether it stands on a verified signature. A policy
 * change runs once, so its signature stands behind the first row it verifies for: any later row that names the same
 * change is an unsigned one, however true a copy it is.
 */
export function policyChangeRecords(db: DB, key: string): PolicyChangeRecord[] {
  let rows: { seq: number; ts: string; payload_json: string }[];
  try {
    rows = db.prepare("SELECT seq, ts, payload_json FROM audit_log WHERE event = 'policy.changed' AND subject = ? ORDER BY seq").all(key) as typeof rows;
  } catch {
    return [];
  }
  const out: PolicyChangeRecord[] = [];
  const ran = new Set<string>();
  for (const r of rows) {
    let pl: { key?: unknown; to?: unknown; proposal_id?: unknown };
    try { pl = JSON.parse(r.payload_json) as typeof pl; } catch { continue; }
    if (pl.key !== key || typeof pl.to !== "string") continue;
    const pid = typeof pl.proposal_id === "string" ? pl.proposal_id : null;
    const signed = pid !== null && !ran.has(pid) && signedPolicyChange(db, pid, key, pl.to);
    if (signed) ran.add(pid);
    out.push({ seq: r.seq, ts: r.ts, to: pl.to, proposal_id: pid, signed });
  }
  return out;
}

/** The value of `key` as the CFO's last verified signed change set it, or null when no signed change of it verifies. */
export function signedPolicyValue(db: DB, key: string): string | null {
  const signed = policyChangeRecords(db, key).filter((r) => r.signed);
  return signed.length ? signed[signed.length - 1]!.to : null;
}
