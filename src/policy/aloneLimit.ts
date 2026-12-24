// Where the limit to pay alone comes from (security review, 20 November, finding 7). Until now the seed of a /try test
// company wrote ap.alone_eur as a plain setting (src/engine/host.ts seed, TRY_ALONE_LIMIT): the CFO never signed it, and
// any setting written into the ledger counted. Now a limit counts only when the last record of it is one of:
//   - policy.changed  from a policy_change proposal (src/executors/policyChange.ts) that sets ap.alone_eur to exactly
//                     this amount, ran (EXECUTED), and was approved with a passkey: the CFO signed it. At its
//                     first row only: a copy of an old one written again is no limit (src/lib/policyRows.ts); or
//   - policy.system_default  a /try test company's default, written by its seed and labelled as such, before any policy
//                     change of the limit: not signed by the CFO, and every record and `npm run verify` say so.
// Anything else (a setting written by hand, an unlabelled write, a removal) means no limit, and the CFO signs every
// invoice. Whether the signed change's signature itself still verifies is the execution guard's to check
// (src/policy/signedApproval.ts), before money moves; here only the record is read, cheaply, for the checks that ask.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ALONE_KEY, aloneFrom, DEFAULT_LABELS, SYSTEM_DEFAULT, SYSTEM_DEFAULT_LABEL, validLimit, type AloneRecord, type AloneRow, type AloneSource } from "../lib/aloneRule.js";
export { ALONE_KEY, SYSTEM_DEFAULT, SYSTEM_DEFAULT_LABEL, TRIAL_DEFAULT_LABEL, type AloneRecord, type AloneSource } from "../lib/aloneRule.js";

/**
 * The limit to pay alone the record puts in force just before audit row `beforeSeq` (now, when omitted), with where it
 * comes from; null when none is in force. Reads the ledger only.
 */
export function aloneLimitRecord(db: DB, beforeSeq = Number.MAX_SAFE_INTEGER): AloneRecord | null {
  const rows = db.prepare(`SELECT seq, event, payload_json FROM audit_log WHERE event IN ('policy.changed', ?, 'setting.changed') AND subject = ? AND seq < ? ORDER BY seq`)
    .all(SYSTEM_DEFAULT, ALONE_KEY, beforeSeq) as AloneRow[];
  return aloneFrom(rows, (payload) => passkeySignedChange(db, ALONE_KEY, payload));
}

/**
 * The policy change a policy.changed record of `key` comes from, when the CFO signed it with the passkey: a policy_change
 * proposal that ran (EXECUTED), whose signed terms set `key` to exactly the record's value, approved by passkey. Its id,
 * or null for anything else. Reads the ledger only (the signature itself is the execution guard's to verify), and not
 * whether that record is the change's first: a caller with a row in hand asks that too (src/lib/policyRows.ts).
 */
export function passkeySignedChange(db: DB, key: string, payload: { proposal_id?: unknown; to?: unknown }): string | null {
  if (typeof payload.proposal_id !== "string" || typeof payload.to !== "string") return null;
  const p = db.prepare("SELECT kind, status, terms_json FROM proposals WHERE proposal_id = ?").get(payload.proposal_id) as { kind: string; status: string; terms_json: string } | undefined;
  if (!p || p.kind !== "policy_change" || p.status !== "EXECUTED") return null;
  let to: unknown;
  try { to = (JSON.parse(p.terms_json) as { kind?: unknown; changes?: { key?: unknown; to?: unknown }[] }).changes?.find((c) => c.key === key)?.to; } catch { return null; }
  if (to !== payload.to) return null;
  const a = db.prepare("SELECT method FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(payload.proposal_id) as { method: string } | undefined;
  return a?.method === "passkey" ? payload.proposal_id : null;
}

/**
 * Whether policy_change `proposalId` set `key` to exactly `to`, ran (EXECUTED) and was approved with a passkey: the CFO
 * signed that value. Reads the ledger only. The rule for which legal entity an agent may pay from (src/policy/entities.ts).
 */
export function signedPolicyChange(db: DB, proposalId: string, key: string, to: string): boolean {
  return passkeySignedChange(db, key, { proposal_id: proposalId, to }) === proposalId;
}

/** The limit in force now: the record's, and only while the setting still holds that value. */
export function aloneLimitInForce(db: DB): AloneRecord | null {
  const r = aloneLimitRecord(db);
  if (!r) return null;
  const v = (db.prepare("SELECT value FROM settings WHERE key = ?").get(ALONE_KEY) as { value: string } | undefined)?.value;
  return v === r.amount ? r : null;
}

/** The source in words, for the record and verify. */
export function sourceWords(s: AloneSource): string {
  return s.kind === "signed" ? `signed by the CFO with the passkey (${s.proposal_id})` : s.label;
}

/**
 * A /try test company's default limit (its seed): written with its label, once; never over a limit the CFO signed, and
 * never again while the same default is in force. True when it was written.
 */
export function setSystemDefaultAloneLimit(db: DB, amount: string, now = new Date(), label: string = SYSTEM_DEFAULT_LABEL): boolean {
  if (!validLimit(amount)) throw new Error(`a limit to pay alone is a plain amount above zero, not ${JSON.stringify(amount)}`);
  if (!DEFAULT_LABELS.includes(label)) throw new Error("a default limit to pay alone carries one of its own labels only");
  return db.transaction((): boolean => {
    const r = aloneLimitInForce(db);
    if (r?.source.kind === "system_default" && r.amount === amount && r.source.label === label) return false;
    if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'policy.changed' AND subject = ? LIMIT 1").get(ALONE_KEY)) return false;
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(ALONE_KEY, amount, now.toISOString());
    audit(db, "system", SYSTEM_DEFAULT, ALONE_KEY, { key: ALONE_KEY, value: amount, label }, now);
    return true;
  }).immediate();
}
