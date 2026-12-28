// Recovering a lost post-quantum leg (4 Dec review, M1). Once the company requires hybrid approvals, a passkey approves
// nothing without its bound leg, and a new leg binds only with an active leg's signature (vouch, ./pqLeg.ts). A leg on a
// lost or broken device cannot vouch, nor be removed with its own signature; with every leg gone, nothing could vouch at
// all. This is the way back, and it never lifts the requirement (only a CFO-signed policy change does):
//
//   1. a person asks for a recovery of one passkey's leg (requestLegRecovery): a fresh nonce, good for a day;
//   2. two different people confirm it, each with an active, sealed approval passkey of their own, signing
//      SHA-256("purser/pq-leg-recovery/v1" ‖ id ‖ passkey ‖ nonce). Who is a person: two confirmations are one person
//      when their passkeys share an account (Purser Cloud's engine_passkey_people, the signed-in user's id: one
//      person's two keys, however labelled) OR a name as the four-eyes code reads it (src/lib/personName.ts
//      samePerson; a runner has no accounts), as src/policy/samePeople.ts sameSigner. In Purser Cloud the routes (cloud/src/engine/routes.ts,
//      /v1/engine/passkey/pq/recovery...) take a signed-in owner after a fresh passkey assertion, and a confirmation
//      only with the caller's own passkey; on a runner, the CLI;
//   3. a cooling-off of RECOVERY_COOLING_MS starts at the second confirmation, on the secure clock's waiting time (a
//      clock set forward does not end it early); any person can cancel it meanwhile (cancelLegRecovery), and every step
//      is in the audit log for the owners to see;
//      One person alone (26 Dec 2026): where nobody else could confirm (no other person holds an active, sealed approval
//      key, nor held one in the last 72 hours), a person's own passkey starts the same cooling-off for their own passkey's
//      leg, or a company of one would never pay a large bill again. Only Purser Cloud offers it (`alone`), after it saw
//      that every owner and CFO can be told; each of them can stop it, and until it is over nothing binds. So whoever
//      holds only the passkey pays nothing large at once. A key still in its own cooling-off confirms nothing, here or above;
//      nor does one of a model reported unsafe (./modelStatus.ts): its person is not somebody else who could confirm, and
//      what it confirmed counts no more once its model is reported, so that wait is over and is asked for anew;
//   4. after it, for RECOVERY_USE_MS, that passkey's next leg binds without a vouch (./pqLeg.ts completeLegBinding),
//      once: the passkey's old legs are revoked as it binds, and the recovery is used.
//
// The passkey still signs the new binding with Face ID, and the new leg signs it too: a recovery replaces the vouch, not
// the binding. Nothing here writes the policy, the settings or pq_policy.

import { createHash } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import { secureRandomHex } from "../crypto/random.js";
import type { DB } from "../db/open.js";
import { keyLogLegBindRefusal, keyLogRefusal } from "../keylog/log.js";
import { personName, samePerson } from "../lib/personName.js";
import { secureTimes } from "../time/secureClock.js";
import { passkeyById, type PasskeyRow } from "./ledger.js";
import { stoppedModelRefusal } from "./modelStatus.js";
import { sealRefusal } from "./seal.js";
import { assertionSha256 } from "./webauthn.js";
import { verifyStoredSignature } from "./storedSignature.js";

export const RECOVERY_TAG = "purser/pq-leg-recovery/v1";
/** How long a recovery cools off after its second confirmation. */
export const RECOVERY_COOLING_MS = 72 * 3_600_000;
/** How long, after the cooling-off, the recovery may be used. */
export const RECOVERY_USE_MS = 7 * 24 * 3_600_000;
/** How long a requested recovery waits for its two confirmations. */
export const RECOVERY_CONFIRM_MS = 24 * 3_600_000;

export const PQ_LEG_RECOVERY_TABLES = `
CREATE TABLE IF NOT EXISTS pq_leg_recoveries (
  recovery_id TEXT PRIMARY KEY,
  partner_credential_id TEXT NOT NULL,
  nonce TEXT NOT NULL,
  reason TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  confirm_by TEXT NOT NULL,
  confirmations_json TEXT NOT NULL DEFAULT '[]',
  not_before TEXT,
  use_until TEXT,
  status TEXT NOT NULL CHECK (status IN ('REQUESTED', 'COOLING', 'USED', 'CANCELLED'))
);`;
export function ensureLegRecoveryTables(db: DB): void { db.exec(PQ_LEG_RECOVERY_TABLES); }

export interface LegRecoveryRow { recovery_id: string; partner_credential_id: string; nonce: string; reason: string; requested_by: string; requested_at: string; confirm_by: string; confirmations_json: string; not_before: string | null; use_until: string | null; status: "REQUESTED" | "COOLING" | "USED" | "CANCELLED" }

/** What each confirming person's passkey signs (base64url, as the WebAuthn challenge). */
export function recoveryChallenge(recoveryId: string, partner: string, nonceHex: string): string {
  return createHash("sha256").update(RECOVERY_TAG).update(`\n${recoveryId}\n${partner}\n`).update(Buffer.from(nonceHex, "hex")).digest("base64url");
}

const RequestSchema = z.object({ partner: z.string().regex(/^[A-Za-z0-9_-]{8,1024}$/), by: z.string().trim().min(2).max(120), reason: z.string().trim().min(10).max(500) });
const AssertionSchema = z.object({
  id: z.string().min(1).max(1024), rawId: z.string().min(1).max(1024), type: z.literal("public-key"),
  response: z.object({ clientDataJSON: z.string().max(8192), authenticatorData: z.string().max(8192), signature: z.string().max(8192), userHandle: z.string().max(1024).optional() }),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().optional(),
});
const ConfirmSchema = z.object({ recoveryId: z.string().regex(/^R-[0-9a-f]{16}$/), response: AssertionSchema });

/**
 * Who a passkey's person is, for "two different people": the account it belongs to where the ledger records one (Purser
 * Cloud's engine_passkey_people: a user id, stronger than any label), else its label as four eyes reads a name.
 */
export function recoveryPersonOf(db: DB, pk: { credential_id: string; label: string }): { who: string; name: string } {
  const name = personName(pk.label);
  let account: string | undefined;
  try { account = (db.prepare("SELECT person FROM engine_passkey_people WHERE credential_id = ?").get(pk.credential_id) as { person: string } | undefined)?.person; } catch { /* a runner: no accounts */ }
  return { who: account ? `account:${account}` : `name:${name}`, name };
}
/**
 * Whether two confirmations are one person: the same account, or the same name as four eyes reads it. Either is enough
 * (src/policy/samePeople.ts sameSigner): two accounts under one display name are one person, never two.
 */
const sameWho = (a: { who?: string; person: string }, b: { who: string; name: string }): boolean =>
  (a.who !== undefined && a.who === b.who) || samePerson(a.person, b.name);

interface Confirmation { person: string; who?: string; credential_id: string; assertion_sha256: string; /** Nobody else could confirm it: this one signature started the wait. */ alone?: true }
/** The host's word for one person alone: null, or why not (nobody could be told). Left out: it takes two people. */
export interface AloneWord { refused: string | null }
const ALREADY_RUNS = "a recovery of a post-quantum key already runs in this company: wait for it to end, or stop it first";
/**
 * The confirmations that count now: each key still active, sealed and in the key log, and of no model reported unsafe.
 * One revoked since (a stolen device) says nothing about what its person wants (an outside reading, 24 Dec 2026), nor
 * does one whose maker's model broke: somebody else may have held it.
 */
function liveConfirmations(db: DB, json: string, now: Date): Confirmation[] {
  return (JSON.parse(json) as Confirmation[]).filter((d) => {
    const pk = passkeyById(db, d.credential_id);
    return pk?.status === "ACTIVE" && !(sealRefusal(db, pk) ?? keyLogRefusal(db, pk, { live: true, at: now.toISOString() }) ?? stoppedModelRefusal(db, pk.aaguid));
  });
}

/**
 * Whether anyone but `me` could confirm: another person with an active approval key that is sealed and in the key log,
 * or with one that was revoked less than a cooling-off ago (whoever takes a colleague's key away is not alone that same
 * day). Not one of a model reported unsafe: it confirms nothing, so waiting for its person would be waiting for nobody.
 * They are told like everyone else, and can stop it.
 */
function someoneElseSigns(db: DB, me: { who: string; name: string }, now: Date): boolean {
  const since = new Date(now.getTime() - RECOVERY_COOLING_MS).toISOString();
  const rows = db.prepare(`SELECT * FROM passkeys WHERE status = 'ACTIVE' OR credential_id IN (SELECT subject FROM audit_log WHERE event = 'passkey.revoked' AND ts > ?)`).all(since) as PasskeyRow[];
  return rows.some((pk) => {
    if (stoppedModelRefusal(db, pk.aaguid)) return false;
    if (pk.status === "ACTIVE" && (sealRefusal(db, pk) ?? keyLogRefusal(db, pk, { live: true, at: now.toISOString() }))) return false;
    const o = recoveryPersonOf(db, pk);
    return !sameWho({ who: o.who, person: o.name }, me);
  });
}
/** Until when this approval key itself cools off (Purser Cloud's engine_passkey_trust), or null; a runner has none. */
function coolsUntil(db: DB, credentialId: string, waiting: Date): string | null {
  let until: string | null | undefined;
  try { until = (db.prepare("SELECT cooling_until FROM engine_passkey_trust WHERE credential_id = ?").get(credentialId) as { cooling_until: string | null } | undefined)?.cooling_until; } catch { return null; }
  return until && !(Date.parse(until) <= waiting.getTime()) ? until : null;
}
const oneIsEnough = (live: Confirmation[]): boolean => live.length >= 2 || (live.length === 1 && live[0]!.alone === true);

/** Whether a recovery stands on keys revoked or of a model reported unsafe since, so that it never binds anything: its passkey, or too few of those that confirmed it. */
const keysAreGone = (db: DB, r: LegRecoveryRow): boolean => {
  const stands = (id: string) => { const pk = passkeyById(db, id); return pk?.status === "ACTIVE" && !stoppedModelRefusal(db, pk.aaguid); };
  return !stands(r.partner_credential_id) || !oneIsEnough((JSON.parse(r.confirmations_json) as Confirmation[]).filter((d) => stands(d.credential_id)));
};

/**
 * Why no post-quantum key could be bound to this passkey after the wait, or null (./pqLeg.ts legPartnerRefusal says it
 * again at the binding): said when it is asked for, with the way that works, never 72 hours later.
 */
function partnerRefusal(db: DB, pk: PasskeyRow, now: Date): string | null {
  if (stoppedModelRefusal(db, pk.aaguid)) return "this approval key is of a kind reported unsafe, so it takes no new post-quantum key: first get a new approval key (Settings says how), and ask for this again once that one approves";
  const at = new Date(now.getTime() + RECOVERY_COOLING_MS).toISOString();
  return !keyLogRefusal(db, pk, { live: true, at }) && keyLogLegBindRefusal(db, pk, at) ? "no other approval key confirmed this one, so it takes no new post-quantum key: first add another approval key, and confirm it with this one; ask for this again once that one approves" : null;
}

const rowOf = (db: DB, id: string): LegRecoveryRow | undefined => db.prepare("SELECT * FROM pq_leg_recoveries WHERE recovery_id = ?").get(id) as LegRecoveryRow | undefined;

/** Step 1: a person asks to recover the leg of passkey `partner` (an active approval passkey). */
export function requestLegRecovery(db: DB, input: unknown, actor: Actor, now = new Date(), o: { alone?: AloneWord } = {}): { recovery_id: string; challenge: string; confirm_by: string } {
  if (actor !== "human") throw new Error("only a person asks to recover a post-quantum key; an agent or a tool never does");
  const r = RequestSchema.parse(input);
  ensureLegRecoveryTables(db);
  const pk = passkeyById(db, r.partner);
  if (!pk || pk.status !== "ACTIVE") throw new Error("a recovery is for the post-quantum key of an active approval passkey");
  const never = partnerRefusal(db, pk, now);
  if (never) throw new Error(never);
  // Said before anything is asked: one person alone, and nobody could be told.
  if (o.alone?.refused && !someoneElseSigns(db, recoveryPersonOf(db, pk), now)) throw new Error(o.alone.refused);
  const t = secureTimes(db, now).expiry;
  const row = { recovery_id: `R-${secureRandomHex(8)}`, nonce: secureRandomHex(32), confirm_by: new Date(t.getTime() + RECOVERY_CONFIRM_MS).toISOString() };
  db.transaction(() => {
    // One wait at a time in a company, so nobody who looks sees one and misses another; a request of this key that no wait
    // follows from yet makes room for the new one.
    for (const w of db.prepare("SELECT * FROM pq_leg_recoveries WHERE status = 'COOLING' AND use_until > ?").all(t.toISOString()) as LegRecoveryRow[]) {
      if (!keysAreGone(db, w)) throw new Error(ALREADY_RUNS);
      // One that can bind nothing any more (a new phone since: its passkey, or the one that confirmed it, was revoked) is
      // shown to nobody (openLegRecovery), so nobody could stop it: it makes room too, or its person waits ten days.
      db.prepare("UPDATE pq_leg_recoveries SET status = 'CANCELLED' WHERE recovery_id = ?").run(w.recovery_id);
      audit(db, "system", "pq_leg.recovery_cancelled", w.recovery_id, { by: "Purser: an approval key it stood on was revoked or is of a kind reported unsafe" }, now);
    }
    db.prepare("UPDATE pq_leg_recoveries SET status = 'CANCELLED' WHERE partner_credential_id = ? AND status = 'REQUESTED'").run(r.partner);
    db.prepare("INSERT INTO pq_leg_recoveries (recovery_id, partner_credential_id, nonce, reason, requested_by, requested_at, confirm_by, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'REQUESTED')")
      .run(row.recovery_id, r.partner, row.nonce, r.reason, personName(r.by), t.toISOString(), row.confirm_by);
    audit(db, "human", "pq_leg.recovery_requested", row.recovery_id, { partner: r.partner, by: personName(r.by), reason: r.reason, confirm_by: row.confirm_by }, now);
  }).immediate();
  return { recovery_id: row.recovery_id, challenge: recoveryChallenge(row.recovery_id, r.partner, row.nonce), confirm_by: row.confirm_by };
}

/**
 * Step 2: one person's confirmation, with their own active, sealed approval passkey (as the company's key log holds it,
 * where it is on). The second different person starts the cooling-off. Refused and recorded otherwise.
 */
export function confirmLegRecovery(db: DB, input: unknown, actor: Actor, now = new Date(), o: { alone?: AloneWord } = {}): { recovery_id: string; confirmed_by: string[]; not_before: string | null; alone?: true } {
  if (actor !== "human") throw new Error("only a person confirms a recovery of a post-quantum key");
  const c = ConfirmSchema.parse(input);
  ensureLegRecoveryTables(db);
  const response = c.response as unknown as AuthenticationResponseJSON;
  const out = db.transaction((): { recovery_id: string; confirmed_by: string[]; not_before: string | null; alone?: true } | { refused: string } => {
    const r = rowOf(db, c.recoveryId);
    if (!r) throw new Error(`no recovery ${c.recoveryId}`);
    if (r.status !== "REQUESTED") throw new Error(`the recovery ${r.recovery_id} is ${r.status.toLowerCase()}; it takes no confirmation`);
    const t = secureTimes(db, now);
    if (t.expiry.getTime() >= Date.parse(r.confirm_by)) return { refused: `the recovery ${r.recovery_id} was not confirmed by ${r.confirm_by}; ask again` };
    const pk = passkeyById(db, response.id);
    if (!pk || pk.status !== "ACTIVE") return { refused: "the confirming credential is not an active approval passkey" };
    // Nor one of a model reported unsafe (./modelStatus.ts).
    const why = sealRefusal(db, pk) ?? keyLogRefusal(db, pk, { live: true, at: now.toISOString() }) ?? stoppedModelRefusal(db, pk.aaguid);
    if (why) return { refused: why };
    // A key that approves nothing yet confirms nothing either (26 Dec 2026): whoever holds one passkey could add a second
    // person and an approval key for them, and be two people the same minute.
    const cools = coolsUntil(db, pk.credential_id, t.waiting);
    if (cools) return { refused: `this approval key is itself in its waiting time until ${cools}: it confirms nothing before that` };
    const v = verifyStoredSignature(response, r.nonce, pk, { exact: recoveryChallenge(r.recovery_id, r.partner_credential_id, r.nonce) });
    if (!v.ok) return { refused: v.reason };
    const me = recoveryPersonOf(db, pk);
    const person = me.name;
    const done = liveConfirmations(db, r.confirmations_json, now);
    const prior = done.find((d) => sameWho(d, me));
    if (prior) return { refused: `${prior.person} already confirmed this recovery: it takes two different people (${prior.credential_id === pk.credential_id ? "the same key again" : "another key of the same person counts once"})` };
    // One person alone, where the host offers it and nobody else could confirm: for their own passkey's leg only.
    const alone = o.alone !== undefined && !done.length && !someoneElseSigns(db, me, now);
    if (alone) {
      const own = passkeyById(db, r.partner_credential_id);
      if (o.alone!.refused) return { refused: o.alone!.refused };
      if (!own || own.status !== "ACTIVE" || !sameWho({ who: me.who, person: me.name }, recoveryPersonOf(db, own))) return { refused: "one person alone recovers only the post-quantum key of their own approval passkey" };
    }
    const next: Confirmation[] = [...done, { person, who: me.who, credential_id: pk.credential_id, assertion_sha256: assertionSha256(response), ...(alone ? { alone: true as const } : {}) }];
    let notBefore: string | null = null, useUntil: string | null = null;
    if (oneIsEnough(next)) {
      notBefore = new Date(t.expiry.getTime() + RECOVERY_COOLING_MS).toISOString();
      useUntil = new Date(Date.parse(notBefore) + RECOVERY_USE_MS).toISOString();
    }
    db.prepare("UPDATE pq_leg_recoveries SET confirmations_json = ?, not_before = ?, use_until = ?, status = ? WHERE recovery_id = ? AND status = 'REQUESTED'")
      .run(JSON.stringify(next), notBefore, useUntil, notBefore ? "COOLING" : "REQUESTED", r.recovery_id);
    audit(db, "human", "pq_leg.recovery_confirmed", r.recovery_id, { partner: r.partner_credential_id, by: person, confirmations: next.length, not_before: notBefore, ...(alone ? { alone: true } : {}) }, now);
    return { recovery_id: r.recovery_id, confirmed_by: next.map((d) => d.person), not_before: notBefore, ...(alone ? { alone: true as const } : {}) };
  }).immediate();
  if ("refused" in out) {
    audit(db, "system", "pq_leg.recovery_refused", c.recoveryId, { reason: out.refused.slice(0, 300) }, now);
    throw new Error(`the recovery is not confirmed: ${out.refused}`);
  }
  return out;
}

/** Any person cancels a recovery that is not used yet (the owners saw one they did not ask for). */
export function cancelLegRecovery(db: DB, recoveryId: string, a: { by: string }, actor: Actor, now = new Date()): void {
  if (actor !== "human") throw new Error("only a person cancels a recovery of a post-quantum key");
  ensureLegRecoveryTables(db);
  db.transaction(() => {
    const u = db.prepare("UPDATE pq_leg_recoveries SET status = 'CANCELLED' WHERE recovery_id = ? AND status IN ('REQUESTED', 'COOLING')").run(recoveryId);
    if (u.changes !== 1) throw new Error(`the recovery ${recoveryId} is not waiting; nothing is cancelled`);
    audit(db, "human", "pq_leg.recovery_cancelled", recoveryId, { by: personName(a.by) }, now);
  }).immediate();
}

/**
 * The recovery that lets passkey `partner` bind a leg without a vouch now, or null: confirmed by two people (or the one
 * there is) whose keys are live now, cooled off on the secure clock's waiting time, not past its use window, not used or cancelled.
 */
export function usableLegRecovery(db: DB, partner: string, now: Date): LegRecoveryRow | null {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_leg_recoveries'").get() === undefined) return null;
  const t = secureTimes(db, now);
  const rows = db.prepare("SELECT * FROM pq_leg_recoveries WHERE partner_credential_id = ? AND status = 'COOLING' ORDER BY requested_at DESC").all(partner) as LegRecoveryRow[];
  return rows.find((r) => {
    if (!r.not_before || !r.use_until) return false;
    if (!oneIsEnough(liveConfirmations(db, r.confirmations_json, now))) return false;
    return t.waiting.getTime() >= Date.parse(r.not_before) && t.expiry.getTime() < Date.parse(r.use_until);
  }) ?? null;
}

export interface OpenRecovery { recovery_id: string; partner_credential_id: string; confirmed_by: string[]; not_before: string; use_until: string; /** A new key may be bound now. */ ready: boolean }
/** The recovery whose wait runs or is over, not used yet: for the page, so its person knows until when, and the others can stop it. */
export function openLegRecovery(db: DB, now: Date): OpenRecovery | null {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_leg_recoveries'").get() === undefined) return null;
  const t = secureTimes(db, now).expiry.getTime();
  const r = (db.prepare("SELECT * FROM pq_leg_recoveries WHERE status = 'COOLING' ORDER BY requested_at DESC, recovery_id").all() as LegRecoveryRow[])
    .find((x) => x.not_before && x.use_until && t < Date.parse(x.use_until) && !keysAreGone(db, x) && oneIsEnough(liveConfirmations(db, x.confirmations_json, now)));
  return r ? { recovery_id: r.recovery_id, partner_credential_id: r.partner_credential_id, confirmed_by: (JSON.parse(r.confirmations_json) as Confirmation[]).map((d) => d.person), not_before: r.not_before!, use_until: r.use_until!,
    ready: usableLegRecovery(db, r.partner_credential_id, now)?.recovery_id === r.recovery_id } : null;
}

/** The recoveries that ended, stopped or used: Purser Cloud keeps their ids outside the ledger (cloud/src/keylog/revocations.ts). */
export function endedLegRecoveries(db: DB): string[] {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_leg_recoveries'").get() === undefined) return [];
  return (db.prepare("SELECT recovery_id FROM pq_leg_recoveries WHERE status IN ('USED', 'CANCELLED') ORDER BY recovery_id").all() as { recovery_id: string }[]).map((r) => r.recovery_id);
}

/** Ends again, in a ledger put back in time, each of these that waits in it: whoever stopped one is not asked twice. */
export function endLegRecoveriesAgain(db: DB, ids: readonly string[], why: string, now: Date): void {
  const mine = ids.filter((id) => id.startsWith("R-"));
  if (!mine.length || db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_leg_recoveries'").get() === undefined) return;
  for (const id of mine) if (db.prepare("UPDATE pq_leg_recoveries SET status = 'CANCELLED' WHERE recovery_id = ? AND status IN ('REQUESTED', 'COOLING')").run(id).changes === 1) audit(db, "system", "pq_leg.recovery_cancelled", id, { by: why }, now);
}

/** Marks a recovery used (inside the binding's transaction). */
export function useLegRecovery(db: DB, recoveryId: string, legId: string, now: Date): void {
  const u = db.prepare("UPDATE pq_leg_recoveries SET status = 'USED' WHERE recovery_id = ? AND status = 'COOLING'").run(recoveryId);
  if (u.changes !== 1) throw new Error(`the recovery ${recoveryId} was used meanwhile`);
  audit(db, "human", "pq_leg.recovered", recoveryId, { leg: legId }, now);
}
