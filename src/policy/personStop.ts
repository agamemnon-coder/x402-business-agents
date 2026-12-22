// "Stop all payments", set by a person (22 Dec 2026; docs/security/person-stop.md). A signed-in person who may sign, or
// an owner, stops every payment at once, with their session alone and also before anyone has a signing key. It is a
// second stop beside the CFO's emergency stop (the policy setting "freeze", src/policy/emergencyStop.ts), which stays
// signed-only: this one never reads, sets or clears it, nor the alarm pause (./alarmPause.ts).
//
//   - Asked wherever the emergency stop is asked: src/policy/rules.ts halt() answers all three.
//   - One at a time: stopping while one stands is that same stop.
//   - No end of its own. It ends only on a policy change of PERSON_STOP_KEY to "off", signed with an approval passkey
//     over its exact terms: their `from` is this stop's id and time (personStopRef), so a signature for one stop never
//     lifts another, and the execution guard uses it once. A session, an API key, an agent or a typed hash lifts nothing
//     (personStopLiftRefusal).
//   - Lifting pays nothing by itself: what waited goes through every check again, its own expiry first.
//   - Kept outside the engine too (cloud/src/engine/stopsKept.ts), so a ledger restored to an earlier point stands
//     stopped (keepPersonStop).
//
// The accepted risk (docs/decisions.md D37): a stolen session can stop a company's payments, never start them. Every
// owner is told who stopped. Rows in the audit log only: person_stop.set, .kept, .lifted.
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { Rule } from "./rules.js";

/** The policy key of a lift (to "off" only); its value while a stop stands is personStopRef. */
export const PERSON_STOP_KEY = "person_stop";
export const PERSON_STOP_EVENTS = { set: "person_stop.set", kept: "person_stop.kept", lifted: "person_stop.lifted" } as const;

/** Policy proposals may only lift it; never listed with the editable rules. */
export const PERSON_STOP_RULE: Rule = {
  key: PERSON_STOP_KEY, label: "All payments stopped by a person (started again only with an approval passkey)",
  unit: "", kind: "choice", choices: ["off"], fallback: "off",
};

export interface PersonStop {
  /** Random, so a ledger restored to an earlier point never gives a later stop an old stop's id. */
  id: string;
  at: string;
  /** Who: the name shown to the company's own people, and the cloud's id of that person. */
  by: string;
  by_id: string | null;
}

const ID = /^ps-[0-9a-f]{32}$/;
type Row = { ts: string; subject: string | null; payload_json: string };
const hasLog = (db: DB): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'").get();

function stopOf(r: Row): PersonStop {
  const p = ((): Record<string, unknown> => { try { return JSON.parse(r.payload_json) as Record<string, unknown>; } catch { return {}; } })();
  return { id: r.subject ?? "", at: typeof p.at === "string" ? p.at : r.ts, by: typeof p.by === "string" ? p.by : "", by_id: typeof p.by_id === "string" ? p.by_id : null };
}

/** The stop standing now, or null: the newest one set (or put back) that no lift names. Reads only. */
export function standingPersonStop(db: DB): PersonStop | null {
  if (!hasLog(db)) return null;
  const r = db.prepare(`SELECT ts, subject, payload_json FROM audit_log a WHERE a.event IN (?, ?)
    AND NOT EXISTS (SELECT 1 FROM audit_log l WHERE l.event = ? AND l.subject = a.subject) ORDER BY a.seq DESC LIMIT 1`)
    .get(PERSON_STOP_EVENTS.set, PERSON_STOP_EVENTS.kept, PERSON_STOP_EVENTS.lifted) as Row | undefined;
  return r ? stopOf(r) : null;
}

/** What a lift signs: exactly this stop, by its id and its time. */
export const personStopRef = (s: PersonStop): string => `${s.id}@${s.at}`;

/** Why nothing is paid while it stands, as every asker says it. No name: some askers answer outside the company. */
export const personStopWords = (s: PersonStop): string =>
  `stopped_by_person: a person of the company stopped every payment on ${s.at}; nothing is paid until it is started again with an approval passkey`;

/** Whether the ledger holds this stop's lift. */
export const personStopLifted = (db: DB, id: string): boolean =>
  hasLog(db) && !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(PERSON_STOP_EVENTS.lifted, id);

/** Stops every payment, at once. While one stands, that one is the answer and nothing is written. */
export function setPersonStop(db: DB, a: { id: string; by: string; by_id: string | null }, now = new Date()): { stop: PersonStop; already: boolean } {
  if (!ID.test(a.id)) throw new Error("not a stop's id");
  return db.transaction(() => {
    const standing = standingPersonStop(db);
    if (standing) return { stop: standing, already: true };
    const stop: PersonStop = { id: a.id, at: now.toISOString(), by: a.by.slice(0, 100), by_id: a.by_id?.slice(0, 200) ?? null };
    audit(db, "human", PERSON_STOP_EVENTS.set, stop.id, { at: stop.at, by: stop.by, by_id: stop.by_id, method: "session", ends: "only on a policy change signed with an approval passkey" }, now);
    return { stop, already: false };
  }).immediate();
}

/** Puts back a stop kept outside that this ledger does not know (it was restored to an earlier point). True when it did. */
export function keepPersonStop(db: DB, s: PersonStop, now = new Date()): boolean {
  if (!ID.test(s.id)) return false;
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM audit_log WHERE subject = ? AND event IN (?, ?, ?) LIMIT 1").get(s.id, PERSON_STOP_EVENTS.set, PERSON_STOP_EVENTS.kept, PERSON_STOP_EVENTS.lifted)) return false;
    audit(db, "system", PERSON_STOP_EVENTS.kept, s.id, { at: s.at, by: s.by, by_id: s.by_id, why: "set before this ledger was restored to an earlier point" }, now);
    return true;
  }).immediate();
}

/** Why this policy change may not lift the stop, or null: only one approved with an approval passkey. */
export function personStopLiftRefusal(db: DB, proposalId: string, changes: readonly { key: string }[]): string | null {
  if (!changes.some((c) => c.key === PERSON_STOP_KEY)) return null;
  const a = db.prepare("SELECT method FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { method: string } | undefined;
  return a?.method === "passkey" ? null : `${proposalId} starts payments again: only an approval passkey approves that, never a session, a typed hash, code, an agent or a model`;
}

/** Lifts exactly the stop the signed change names, inside that change's transaction (src/executors/policyChange.ts). */
export function liftPersonStop(db: DB, l: { ref: string; proposal_id: string }, now = new Date()): void {
  const refused = personStopLiftRefusal(db, l.proposal_id, [{ key: PERSON_STOP_KEY }]);
  if (refused) throw new Error(refused);
  const s = standingPersonStop(db);
  if (!s || personStopRef(s) !== l.ref) throw new Error(`${l.proposal_id} was signed for another stop: nothing is lifted`);
  const approver = (db.prepare("SELECT approver FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(l.proposal_id) as { approver: string } | undefined)?.approver ?? null;
  audit(db, "human", PERSON_STOP_EVENTS.lifted, s.id, { stopped_at: s.at, proposal_id: l.proposal_id, approver, method: "passkey" }, now);
}

/**
 * What a stop does not reach, and what it holds: payouts already handed to the bank (never called back), files made for
 * the company's own bank (Purser cannot know whether they were uploaded), and approved payments not sent yet.
 */
export function stopReach(db: DB): { sent: number; files: number; waiting: number } {
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return {
    sent: n("SELECT COUNT(*) AS n FROM transfers WHERE status NOT IN ('PAID', 'FILED', 'FAILED', 'CANCELLED')"),
    files: n("SELECT COUNT(*) AS n FROM transfers WHERE status = 'FILED'"),
    waiting: n("SELECT COUNT(*) AS n FROM proposals WHERE status = 'APPROVED' AND kind IN ('invoice_payment', 'supplier_payment', 'bank_file_payment')"),
  };
}
