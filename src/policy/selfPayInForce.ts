// Whether invoices are paid by themselves here, and by which rule (1 Jan 2027): read from the ledger every time, never
// from the setting alone. The CFO's passkey signature over the exact words of the rule (./selfPayRule.ts) is verified
// again; what came after it may only have made it stricter. A value written into the ledger by hand, a signed change
// written into the log a second time, a row that loosens without a signature, a signature of a key that was stopped
// since, a setting that says something else than the record: each of them is off. Any doubt is off.
//
// Reads only.
import type { DB } from "../db/open.js";
import { readSelfPay, SELF_PAY_KEY, selfPayLoosens, type SelfPayRule } from "./selfPayRule.js";
import { policyChangeRecords } from "./signedPolicyValue.js";

/** The audit method of a change that only made a rule stricter, written at once (./securitySettings.ts). */
export const TIGHTENED = "tightened_at_once";

export interface SelfPayInForce {
  /** The rule in force; null: off. */
  rule: SelfPayRule | null;
  /** Its words, as signed or made stricter since; "" when off. */
  value: string;
  /** When the CFO signed it, and by which change. */
  signed: { at: string; proposal_id: string } | null;
  /** Off though the ledger says a rule: it stands on no signature (any more). */
  unsigned: boolean;
}

const OFF = (unsigned: boolean): SelfPayInForce => ({ rule: null, value: "", signed: null, unsigned });

/** Every key that signed this change still signs here: the rule of a key that was stopped pays nothing by itself. */
function keyStands(db: DB, proposalId: string): boolean {
  const keys = db.prepare(`SELECT k.status FROM passkey_assertions s JOIN passkeys k ON k.credential_id = s.credential_id
    WHERE s.proposal_id = ? AND s.outcome = 'APPROVED'`).all(proposalId) as { status: string }[];
  return keys.length > 0 && keys.every((k) => k.status === "ACTIVE");
}

/** The rule as it stands now. Never throws: what cannot be read is off. */
export function selfPayInForce(db: DB): SelfPayInForce {
  let now = "";
  try {
    now = (db.prepare("SELECT value FROM settings WHERE key = ?").get(SELF_PAY_KEY) as { value: string } | undefined)?.value ?? "";
    if (now === "") return OFF(false);
    let at: SelfPayInForce["signed"] = null, value = "";
    for (const r of policyChangeRecords(db, SELF_PAY_KEY)) {
      if (r.signed && r.proposal_id && readSelfPay(r.to)) { value = r.to; at = { at: r.ts, proposal_id: r.proposal_id }; continue; }
      // Without a signature it may only be stricter than what stood, and only as Purser writes that.
      if (at && r.to !== "" && r.proposal_id === null && tightened(db, r.seq) && readSelfPay(r.to) && selfPayLoosens(SELF_PAY_KEY, value, r.to) === false) { value = r.to; continue; }
      value = ""; at = null;
    }
    const rule = value === now ? readSelfPay(value) : null;
    return rule && at && keyStands(db, at.proposal_id) ? { rule, value, signed: at, unsigned: false } : OFF(true);
  } catch { return OFF(now !== ""); }
}

const tightened = (db: DB, seq: number): boolean =>
  (db.prepare("SELECT json_extract(payload_json, '$.method') AS m FROM audit_log WHERE seq = ?").get(seq) as { m: string | null } | undefined)?.m === TIGHTENED;

/**
 * What the rule stands on, in one short mark, for the copy kept outside this ledger (cloud/src/engine/selfPayKept.ts): ""
 * when the setting is off, else the hash of the newest row about it. A ledger put back from a backup has an older one.
 */
export function selfPayMark(db: DB): string {
  const v = (db.prepare("SELECT value FROM settings WHERE key = ?").get(SELF_PAY_KEY) as { value: string } | undefined)?.value ?? "";
  if (v === "") return "";
  return (db.prepare("SELECT row_hash FROM audit_log WHERE event = 'policy.changed' AND subject = ? ORDER BY seq DESC LIMIT 1").get(SELF_PAY_KEY) as { row_hash: string } | undefined)?.row_hash ?? "by_hand";
}
