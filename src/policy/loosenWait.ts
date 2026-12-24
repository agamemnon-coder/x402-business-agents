// What one person loosens waits a day, or for a second person (24 Dec 2026). Where a company has another owner or CFO
// with a passkey, a policy change that makes a rule less strict carries its waiting time inside the terms the CFO signs
// (`wait`), so the hash covers it: signed, it starts at `not_before` and the old rule holds until then. It starts at once
// when two people stand behind it: another person than the signer asked for it, two people signed it, or a second person
// confirmed it afterwards with their own passkey. Any other owner or CFO can stop it while it waits.
// Someone who decides here for less than a day before the change was asked for is no second person: one owner could have
// added that account, or that key, a moment ago. The Cloud says it of who asks and who confirms (cloud/src/deciders.ts
// noSecond, which asks it of both), and this file of the approval keys that sign: a key of less than a day signs for
// nobody who counts, neither as one of two signatures nor as the one another person confirms.
//
// Not for a tightening, and not for lifting a stop (the emergency stop, a person's stop, the alarm pause, an agent's
// pause or stop, Sentinel Guard's holds): what stands still may start again without a day's delay. Terms without `wait`
// are as they always were; which company needs one is the caller's to say (src/engine/host.ts, from the Cloud's people),
// because a ledger does not know who else could look.
//
// The confirmation and the stop are rows of the hash-chained audit log, bound to the terms' hash. The confirming passkey
// is a Cloud sign-in passkey, so the Cloud checks its signature (cloud/src/looseningWait.ts) and hands the whole assertion
// here to be kept: this ledger does not hold that person's public key.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { personName, samePerson } from "../lib/personName.js";
import { ALARM_PAUSE_KEY } from "./alarmPause.js";
import { STOP_KEY } from "./emergencyStop.js";
import { loosens } from "./loosens.js";
import { LOOSEN_LATE_MS, LOOSEN_WAIT_MS } from "../lib/loosenWaitTime.js";
import { PERSON_STOP_KEY } from "./personStop.js";
import { accountOf, countPeople, sameSigner, type Signer } from "./samePeople.js";

export const WAIT_CONFIRMED = "policy_wait.confirmed";
export const WAIT_STOPPED = "policy_wait.stopped";

/** What the signed terms say of the wait. A type, not an interface: it sits in terms, whose values are Json. */
export type LoosenWait = {
  /** ISO, whole seconds: by one person alone it is not carried out before this. */
  not_before: string;
  /** ISO, whole seconds: signed by then, or asked for again (the terms themselves outlive the wait). */
  sign_by: string;
  /** The signed-in person who asked, when one did who may count as the second person: their name, and the Cloud's id for them. */
  asked_by?: string;
  asked_by_id?: string;
};

/** Who asked for a change in a company where someone else could look at it: a signed-in person, or "nobody" who may count as the second one (an agent, or someone who decides here for less than a day). */
export type AskedWait = { by: string; by_id: string } | "nobody";

type Change = { key: string; from: string; to: string };
const LIFTS = new Set<string>([STOP_KEY, PERSON_STOP_KEY, ALARM_PAUSE_KEY]);
const liftsAStop = (key: string): boolean => LIFTS.has(key) || /^(?:pause|stop|guard)\./.test(key);

/** The changes that make a rule less strict, a lifted stop not among them. */
export const waitingChanges = <T extends Change>(changes: readonly T[]): T[] => changes.filter((c) => !liftsAStop(c.key) && loosens(c));

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** The wait of a loosening asked for at `now`, to be signed within `signMs`. */
export function newWait(now: Date, signMs: number, asker?: { by: string; by_id: string }): LoosenWait {
  return { not_before: iso(now.getTime() + LOOSEN_WAIT_MS), sign_by: iso(now.getTime() + signMs), ...(asker ? { asked_by: personName(asker.by).slice(0, 120), asked_by_id: asker.by_id } : {}) };
}
/** When terms with this wait run out. */
export const waitExpiry = (w: LoosenWait): string => iso(Date.parse(w.not_before) + LOOSEN_LATE_MS);

const waitIn = (termsJson: string): { wait: LoosenWait | null; changes: Change[] } => {
  const t = JSON.parse(termsJson) as { kind?: unknown; wait?: LoosenWait; changes?: Change[] };
  return { wait: t.kind === "policy_change" && t.wait && typeof t.wait === "object" ? t.wait : null, changes: Array.isArray(t.changes) ? t.changes : [] };
};

/** Whether an unsigned loosening's time to sign is over, though its terms run on. An unreadable moment is over. */
export function pastSignBy(p: { kind: string; terms_json: string }, now: Date): boolean {
  if (p.kind !== "policy_change") return false;
  let w: LoosenWait | null;
  try { w = waitIn(p.terms_json).wait; } catch { return true; }
  return w !== null && !(Date.parse(String(w.sign_by)) > now.getTime());
}

export interface PolicyWait {
  proposal_id: string; terms_sha256: string; changes: Change[];
  not_before: string; expires_at: string;
  signed_by: string; signed_by_id: string | null; signed_at: string;
  /** Why it need not wait: another person asked, two people signed, or a second one confirmed. */
  second: "asked" | "signed" | "confirmed" | null;
  /** The approval key that signed was not here a day before the change was asked for: whoever holds it may be the one who wants to confirm it. */
  signer_new: boolean;
}

/** An approved loosening with a wait in its signed terms, whether or not that is over; null for anything else. */
export function policyWaitOf(db: DB, proposalId: string): PolicyWait | null {
  const p = db.prepare(`SELECT p.proposal_id, p.kind, p.status, p.terms_json, p.terms_sha256, p.expires_at, a.approver, a.created_at AS signed_at,
      (SELECT credential_id FROM passkey_assertions s WHERE s.proposal_id = p.proposal_id AND s.terms_sha256 = p.terms_sha256 AND s.outcome = 'APPROVED' ORDER BY s.verified_at DESC LIMIT 1) AS credential_id
    FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id AND a.decision = 'APPROVED' WHERE p.proposal_id = ? AND p.kind = 'policy_change'`).get(proposalId) as
    { proposal_id: string; status: string; terms_json: string; terms_sha256: string; expires_at: string; approver: string; signed_at: string; credential_id: string | null } | undefined;
  if (!p || p.status !== "APPROVED") return null;
  const { wait, changes } = waitIn(p.terms_json);
  if (!wait) return null;
  const signer = p.credential_id ? accountOf(db, p.credential_id) : null;
  return { proposal_id: p.proposal_id, terms_sha256: p.terms_sha256, changes, not_before: String(wait.not_before), expires_at: p.expires_at,
    signed_by: personName(p.approver), signed_by_id: signer, signed_at: p.signed_at, second: secondPerson(db, p.proposal_id, p.terms_sha256, wait, { name: personName(p.approver), account: signer, key: p.credential_id }),
    signer_new: !oldKey(db, p.credential_id, wait) };
}

/** Whether this approval key was here a day before the change was asked for. One the ledger does not date was not. */
function oldKey(db: DB, credentialId: string | null, wait: LoosenWait): boolean {
  if (credentialId === null) return false;
  let at: string | undefined;
  for (const table of ["passkeys", "security_keys"]) {
    try { at ??= (db.prepare(`SELECT enrolled_at AS at FROM ${table} WHERE credential_id = ?`).get(credentialId) as { at: string } | undefined)?.at; } catch { /* no such table: no key of that kind was ever registered */ }
  }
  return Date.parse(String(at)) <= Date.parse(wait.not_before) - 2 * LOOSEN_WAIT_MS;
}

function secondPerson(db: DB, proposalId: string, sha: string, wait: LoosenWait, signer: Signer & { key: string | null }): PolicyWait["second"] {
  // Two different people as four eyes counts them (./samePeople.ts): by account and by name. A signer whose account nobody knows is no proof of a second person.
  if (signer.account !== null && oldKey(db, signer.key, wait) && wait.asked_by && wait.asked_by_id && !sameSigner({ name: wait.asked_by, account: wait.asked_by_id }, signer)) return "asked";
  const signed = db.prepare("SELECT credential_id, person FROM cosignatures WHERE proposal_id = ? AND terms_sha256 = ?").all(proposalId, sha) as { credential_id: string; person: string }[];
  if (countPeople(signed.filter((s) => oldKey(db, s.credential_id, wait)).map((s) => ({ name: s.person, account: accountOf(db, s.credential_id) }))) > 1) return "signed";
  const said = db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ?").all(WAIT_CONFIRMED, proposalId) as { payload_json: string }[];
  return said.some((r) => (JSON.parse(r.payload_json) as { terms_sha256?: unknown }).terms_sha256 === sha) ? "confirmed" : null;
}

/** Why this approved loosening does not start at `now`, or null: it may (or it has no wait). */
export function policyWaitRefusal(db: DB, proposalId: string, now: Date): string | null {
  const w = policyWaitOf(db, proposalId);
  if (!w || w.second || now.getTime() >= Date.parse(w.not_before)) return null;
  return `${proposalId} makes a rule less strict and one person signed it: it starts at ${w.not_before}, or when another owner or CFO confirms it with their own passkey; the old rule holds until then`;
}

/** Every signed loosening that still waits. */
export function openPolicyWaits(db: DB, now: Date): PolicyWait[] {
  return (db.prepare("SELECT proposal_id FROM proposals WHERE kind = 'policy_change' AND status = 'APPROVED' ORDER BY created_at, proposal_id").all() as { proposal_id: string }[])
    .flatMap((r) => policyWaitOf(db, r.proposal_id) ?? []).filter((w) => !w.second && now.getTime() < Date.parse(w.not_before));
}

export interface SecondPerson { by: string; by_id: string; credential_id: string; assertion: { authenticatorData: string; clientDataJSON: string; signature: string } }

/** Records a second person's confirmation of exactly these terms, or says why it is refused. The Cloud checked the signature. */
export function confirmPolicyWait(db: DB, a: SecondPerson & { proposal_id: string; terms_sha256: string }, now: Date): { ok: true } | { ok: false; reason: string } {
  return db.transaction((): { ok: true } | { ok: false; reason: string } => {
    const w = policyWaitOf(db, a.proposal_id);
    if (!w || w.second) return { ok: false, reason: `${a.proposal_id} does not wait for a second person` };
    if (w.terms_sha256 !== a.terms_sha256) return { ok: false, reason: "your passkey signed other terms than the ones that wait" };
    // Whose the signature is, by account and by name, as four eyes reads it; a signer nobody can name has no second person.
    if (w.signed_by_id === null || w.signed_by_id === a.by_id || samePerson(w.signed_by, a.by)) return { ok: false, reason: "you signed this yourself: another owner or CFO confirms it, or it starts when its waiting time is over" };
    if (w.signer_new) return { ok: false, reason: "the approval passkey that signed this was here for less than a day: nobody starts it sooner, it starts when its waiting time is over" };
    audit(db, "human", WAIT_CONFIRMED, a.proposal_id, { terms_sha256: a.terms_sha256, by: a.by.slice(0, 120), by_id: a.by_id, credential_id: a.credential_id, assertion: a.assertion }, now);
    return { ok: true };
  }).immediate();
}
