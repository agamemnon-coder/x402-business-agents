// The attestation feed (docs/security/purser-os-hardening.md, 7): the engine's own record of which notary keys live on
// a Purser OS laptop (N2) and whether that laptop's latest attestation passed, so the payment guard's device rule
// (./guard.ts countedQuorum) fires in production. Until a key is registered here, its co-signatures count as before;
// once registered, they count only while its laptop's latest attestation, checked HERE, passed within the policy's
// max age, and never after the laptop was reported lost (by any report: from then on it gets no nonce and no quote of
// it is taken).
//
//   1. register   the owner pins the laptop's device policy (purser.device-attestation-policy/v1, from its enrolment:
//                 AK Name, firmware PCRs, the blessed releases' PCR 11 policies, max age) and the N2 key that lives
//                 on it. Only tightens: a registered key counts in fewer cases than an unregistered one. A device's
//                 policy is pinned once; another policy for it, or the key on another device, is refused.
//   2. nonce      a fresh 32-byte nonce for that device, used once, valid five minutes (at most eight open).
//   3. attest     the laptop's TPM quote over that nonce (purser-attest's evidence), checked by attestDevice against
//                 the pinned policy. The nonce is spent first; a failing quote is recorded too (it only takes trust
//                 away); a passing one is recorded with the policy's max age. The evidence is data, parsed with zod.
//
// No verdict is ever taken on anyone's word: the engine checks the quote itself, so a caller can only hand in what the
// laptop's TPM signed over the engine's own nonce.

import { z } from "zod";
import type { DB } from "../db/open.js";
import { attestDevice, DevicePolicy, policyId } from "../attest/deviceAttestation.js";
import { secureRandomB64u } from "../crypto/random.js";
import { deviceLostRefusal, recordDeviceAttestation, registerDeviceKey } from "./guard.js";

export const ATTEST_NONCE_TTL_MS = 5 * 60_000;
const MAX_OPEN = 8;
const TABLES = `
CREATE TABLE IF NOT EXISTS notary_device_policies (device TEXT PRIMARY KEY, policy_json TEXT NOT NULL, policy_id TEXT NOT NULL, registered_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notary_attest_nonces (nonce TEXT PRIMARY KEY, device TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);`;

export const RegisterDevice = z.strictObject({ key_id: z.string().regex(/^[0-9a-f]{16,64}$/), policy: DevicePolicy });
type RegisterDevice = z.infer<typeof RegisterDevice>;
export const AttestInput = z.strictObject({ nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/), evidence: z.unknown() });
const Device = z.string().regex(/^[a-z0-9-]{1,64}$/);

const policyOf = (db: DB, device: string): DevicePolicy | null => {
  db.exec(TABLES);
  const r = db.prepare("SELECT policy_json FROM notary_device_policies WHERE device = ?").get(device) as { policy_json: string } | undefined;
  return r ? DevicePolicy.parse(JSON.parse(r.policy_json)) : null;
};

/** A lost laptop's TPM, by the policy pinned for it: its AK Name and (when the policy has it) its EK Name. */
function lostTpms(db: DB): { device: string; ak_name: string; ek_name: string | null }[] {
  const out: { device: string; ak_name: string; ek_name: string | null }[] = [];
  for (const row of db.prepare("SELECT device, policy_json FROM notary_device_policies").all() as { device: string; policy_json: string }[]) {
    if (!deviceLostRefusal(db, row.device)) continue;
    const pinned = DevicePolicy.safeParse(JSON.parse(row.policy_json));
    if (pinned.success) out.push({ device: row.device, ak_name: pinned.data.ak_name, ek_name: pinned.data.ek_name ?? null });
  }
  return out;
}

/**
 * Every rule of pinning a policy, checked in the caller's transaction; `reenrolment` is a dual-authorised re-enrolment
 * (two different people), the only thing that lets a lost laptop's TPM (its EK) be pinned again, with a new AK.
 * Answers the lost laptop whose TPM this is, or null.
 */
function checkPin(db: DB, r: RegisterDevice, o: { reenrolment: boolean }): { lostDevice: string | null; had: { policy_id: string } | undefined } {
  db.exec(TABLES);
  const lost = deviceLostRefusal(db, r.policy.device);
  if (lost) throw new Error(`${lost}; a lost laptop is not enrolled again under its name`);
  const id = policyId(r.policy);
  const had = db.prepare("SELECT policy_id FROM notary_device_policies WHERE device = ?").get(r.policy.device) as { policy_id: string } | undefined;
  if (had && had.policy_id !== id) throw new Error(`${r.policy.device} already has another attestation policy pinned (${had.policy_id}): a device's policy is pinned once`);
  // A new pin names the TPM itself (its EK), so a lost laptop that comes back with a new AK is still recognised.
  if (!had && !r.policy.ek_name) throw new Error(`${r.policy.device}'s policy pins no EK (ek_name): enrol it with enrolledPolicy, so a re-enrolment and a lost laptop's cleared TPM can be told by its chip`);
  let lostDevice: string | null = null;
  for (const t of lostTpms(db)) {
    // A lost laptop's AK is never trusted again, by anyone: whoever held the laptop may have used it.
    if (t.ak_name === r.policy.ak_name) throw new Error(`this TPM attestation key is ${t.device}'s, which was reported lost: a lost laptop is not enrolled again under another name (clear its TPM first, then enrol it as a new device)`);
    if (t.ek_name !== null && t.ek_name === r.policy.ek_name) lostDevice = t.device;
  }
  if (lostDevice && !o.reenrolment) throw new Error(`this TPM (its EK) is ${lostDevice}'s, which was reported lost: re-enrolling it takes two people (POST /v1/engine/notary/devices/reenrolments, then a second person confirms), never one owner alone`);
  let elsewhere: { device: string } | undefined;
  try { elsewhere = db.prepare("SELECT device FROM notary_device_keys WHERE key_id = ?").get(r.key_id) as { device: string } | undefined; } catch { elsewhere = undefined; }
  if (elsewhere && elsewhere.device !== r.policy.device) throw new Error(`notary key ${r.key_id.slice(0, 16)} is already pinned to ${elsewhere.device}`);
  // One TPM is one device (review, 12 Dec): an EK already pinned to another laptop that is not lost is refused.
  if (!had && r.policy.ek_name) {
    for (const row of db.prepare("SELECT device, policy_json FROM notary_device_policies WHERE device <> ?").all(r.policy.device) as { device: string; policy_json: string }[]) {
      if (deviceLostRefusal(db, row.device)) continue;
      const pinned = DevicePolicy.safeParse(JSON.parse(row.policy_json));
      if (pinned.success && pinned.data.ek_name === r.policy.ek_name) throw new Error(`this TPM (its EK) is already pinned as ${row.device}: one laptop is one device`);
    }
  }
  return { lostDevice, had };
}

function pin(db: DB, r: RegisterDevice, now: Date, o: { reenrolment: boolean }): { device: string; key_id: string; policy_id: string } {
  const { had } = checkPin(db, r, o);
  const id = policyId(r.policy);
  if (!had) db.prepare("INSERT INTO notary_device_policies (device, policy_json, policy_id, registered_at) VALUES (?, ?, ?, ?)").run(r.policy.device, JSON.stringify(r.policy), id, now.toISOString());
  registerDeviceKey(db, r.key_id, r.policy.device, now);
  return { device: r.policy.device, key_id: r.key_id, policy_id: id };
}

/**
 * Step 1: pin a laptop's device policy and the notary key on it. Refused: another policy for the device, or the key
 * elsewhere; a new policy that names no EK; and a laptop reported lost (P07-020): under its own name, under another
 * name with the same TPM attestation key (AK Name), or with the same TPM (EK Name) and a new AK. The last one is the
 * only one that can be enrolled again, and only by two people (requestReenrolment, then confirmReenrolment).
 */
export function registerNotaryDevice(db: DB, input: unknown, now: Date): { device: string; key_id: string; policy_id: string } {
  const r = RegisterDevice.parse(input);
  return db.transaction(() => pin(db, r, now, { reenrolment: false }))();
}

// ---- Dual-authorised re-enrolment of a lost laptop's TPM (P07-020) ----------------------------------------------
//
// A laptop reported lost that comes back (found, or repaired) is enrolled again only after its TPM was cleared
// (purser-lost-wipe, or the owner's TPM2_Clear: a new AK) and under a new device name. Its EK stays the same, so the
// engine recognises it, and pinning it takes two different people: an owner asks (requestReenrolment), and another
// person, an owner or the CFO, each signed in with their own passkey (the Cloud route checks that), confirms within a
// day (confirmReenrolment). Another account under the same display name counts as the same person. Any owner may
// cancel one that is waiting. The lost laptop's own name and its old AK are refused for good, with or without two people.

export const REENROL_TTL_MS = 24 * 3_600_000;
const MAX_OPEN_REENROL = 4;
const REENROL_TABLE = "CREATE TABLE IF NOT EXISTS notary_reenrolments (id TEXT PRIMARY KEY, device TEXT NOT NULL, key_id TEXT NOT NULL, policy_json TEXT NOT NULL, lost_device TEXT NOT NULL, requested_by TEXT NOT NULL, requested_name TEXT NOT NULL, requested_at TEXT NOT NULL, expires_at TEXT NOT NULL, confirmed_by TEXT, confirmed_at TEXT, cancelled_by TEXT, cancelled_at TEXT)";
export const ReenrolmentId = z.string().regex(/^r[A-Za-z0-9_-]{22}$/);
/** Who acts: the Cloud's person id and their display name (two accounts under one name are one person). */
export const ReenrolPerson = z.strictObject({ person: z.string().min(1).max(128), name: z.string().min(1).max(200) });
export type ReenrolPerson = z.infer<typeof ReenrolPerson>;
const samePerson = (a: { person: string; name: string }, b: { person: string; name: string }) => a.person === b.person || a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

/** An owner asks to re-enrol a lost laptop's TPM with a new AK under a new name; nothing is pinned yet. */
export function requestReenrolment(db: DB, input: unknown, by: ReenrolPerson, now: Date): { reenrolment_id: string; device: string; lost_device: string; expires_at: string } {
  const r = RegisterDevice.parse(input);
  const who = ReenrolPerson.parse(by);
  return db.transaction(() => {
    db.exec(REENROL_TABLE);
    const { lostDevice, had } = checkPin(db, r, { reenrolment: true });
    if (!lostDevice) throw new Error("this TPM is no lost laptop's: pin it with POST /v1/engine/notary/devices");
    if (had) throw new Error(`${r.policy.device} is pinned already: a re-enrolled laptop takes a new device name`);
    const iso = now.toISOString();
    const open = (db.prepare("SELECT COUNT(*) AS n FROM notary_reenrolments WHERE confirmed_at IS NULL AND cancelled_at IS NULL AND expires_at > ?").get(iso) as { n: number }).n;
    if (open >= MAX_OPEN_REENROL) throw new Error(`${open} re-enrolments are waiting: confirm or cancel one first`);
    // One waiting re-enrolment per lost laptop (review, 12 Dec): a second is refused until the first is confirmed,
    // cancelled or expired, so two people cannot be asked to confirm two different policies for one laptop.
    if (db.prepare("SELECT 1 FROM notary_reenrolments WHERE lost_device = ? AND confirmed_at IS NULL AND cancelled_at IS NULL AND expires_at > ?").get(lostDevice, iso)) throw new Error(`a re-enrolment of ${lostDevice} is waiting already: confirm or cancel it first`);
    const id = `r${secureRandomB64u(16)}`;
    const expires = new Date(now.getTime() + REENROL_TTL_MS).toISOString();
    db.prepare("INSERT INTO notary_reenrolments (id, device, key_id, policy_json, lost_device, requested_by, requested_name, requested_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, r.policy.device, r.key_id, JSON.stringify(r.policy), lostDevice, who.person, who.name, iso, expires);
    return { reenrolment_id: id, device: r.policy.device, lost_device: lostDevice, expires_at: expires };
  })();
}

type ReenrolRow = { id: string; device: string; key_id: string; policy_json: string; lost_device: string; requested_by: string; requested_name: string; expires_at: string; confirmed_at: string | null; cancelled_at: string | null };
const waiting = (db: DB, id: string, now: Date): ReenrolRow => {
  db.exec(REENROL_TABLE);
  const row = db.prepare("SELECT * FROM notary_reenrolments WHERE id = ?").get(ReenrolmentId.parse(id)) as ReenrolRow | undefined;
  if (!row || row.confirmed_at || row.cancelled_at || !(row.expires_at > now.toISOString())) throw new Error("no such re-enrolment waiting (unknown, confirmed, cancelled or expired)");
  return row;
};

/**
 * The second person confirms: another account and another name than the one who asked. Every rule of pinning is
 * checked again now (a laptop reported lost since, a key pinned elsewhere since), and the pin and the confirmation are
 * one transaction: confirmed once, or not at all.
 */
export function confirmReenrolment(db: DB, id: string, by: ReenrolPerson, now: Date, o: { owners?: readonly string[] } = {}): { device: string; key_id: string; policy_id: string; lost_device: string; requested_by: string; confirmed_by: string } {
  const who = ReenrolPerson.parse(by);
  return db.transaction(() => {
    const row = waiting(db, id, now);
    if (samePerson(who, { person: row.requested_by, name: row.requested_name })) throw new Error("the person who asked cannot confirm: a lost laptop is re-enrolled by two different people");
    // The one who asked must still be an owner now (review, 12 Dec): an owner removed since cannot have a re-enrolment
    // confirmed. The Cloud hands in the company's current owners; without that list nothing is confirmed.
    if (!o.owners || !o.owners.includes(row.requested_by)) throw new Error("the person who asked is no longer an owner of this company: ask again");
    const r = RegisterDevice.parse({ key_id: row.key_id, policy: JSON.parse(row.policy_json) });
    const took = db.prepare("UPDATE notary_reenrolments SET confirmed_by = ?, confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL AND cancelled_at IS NULL").run(who.person, now.toISOString(), row.id).changes;
    if (took !== 1) throw new Error("no such re-enrolment waiting (unknown, confirmed, cancelled or expired)");
    const out = pin(db, r, now, { reenrolment: true });
    return { ...out, lost_device: row.lost_device, requested_by: row.requested_by, confirmed_by: who.person };
  })();
}

/** Any owner cancels a re-enrolment that waits (one they did not ask for, say). */
export function cancelReenrolment(db: DB, id: string, by: ReenrolPerson, now: Date): { cancelled: string } {
  const who = ReenrolPerson.parse(by);
  return db.transaction(() => {
    const row = waiting(db, id, now);
    db.prepare("UPDATE notary_reenrolments SET cancelled_by = ?, cancelled_at = ? WHERE id = ?").run(who.person, now.toISOString(), row.id);
    return { cancelled: row.id };
  })();
}

/** Step 2: a one-time nonce for a registered device's next quote. */
export function attestationNonce(db: DB, device: string, now: Date): { nonce: string; expires_at: string } {
  const d = Device.parse(device);
  const lost = deviceLostRefusal(db, d);
  if (lost) throw new Error(lost);
  if (!policyOf(db, d)) throw new Error(`${d} has no attestation policy registered`);
  return db.transaction(() => {
    db.prepare("DELETE FROM notary_attest_nonces WHERE expires_at <= ?").run(now.toISOString());
    const open = (db.prepare("SELECT COUNT(*) AS n FROM notary_attest_nonces WHERE device = ? AND used_at IS NULL").get(d) as { n: number }).n;
    if (open >= MAX_OPEN) throw new Error(`${d} has ${open} attestation nonces open: use one, or wait five minutes`);
    const nonce = secureRandomB64u(32);
    const expires = new Date(now.getTime() + ATTEST_NONCE_TTL_MS).toISOString();
    db.prepare("INSERT INTO notary_attest_nonces (nonce, device, expires_at) VALUES (?, ?, ?)").run(nonce, d, expires);
    return { nonce, expires_at: expires };
  })();
}

/** Step 3: the laptop's quote over the engine's nonce, checked here and recorded for the guard. */
/** The refusals that mean the measured boot is not the one the policy allows: a changed or rolled-back kernel, firmware or UKI (P20-013). */
export const BOOT_CHANGE_CODES: ReadonlySet<string> = new Set(["pcr_not_allowed", "pcr11_not_blessed", "ima_mismatch"]);

export function feedAttestation(db: DB, device: string, input: unknown, now: Date): { ok: true; device: string; at: string; max_age_seconds: number } | { ok: false; device: string; reason: string; code: string } {
  const d = Device.parse(device);
  const a = AttestInput.parse(input);
  // A laptop reported lost (by any report, whatever keys it named) attests nothing: refused before anything is recorded.
  const lost = deviceLostRefusal(db, d);
  if (lost) throw new Error(lost);
  const policy = policyOf(db, d);
  if (!policy) throw new Error(`${d} has no attestation policy registered`);
  // The nonce is spent before anything is checked: one quote per nonce, whatever it says.
  const took = db.prepare("UPDATE notary_attest_nonces SET used_at = ? WHERE nonce = ? AND device = ? AND used_at IS NULL AND expires_at > ?").run(now.toISOString(), a.nonce, d, now.toISOString()).changes;
  if (took !== 1) throw new Error("this attestation answers no open nonce of this device (used, expired or another device's): nothing is recorded");
  const v = attestDevice(a.evidence, policy, new Uint8Array(Buffer.from(a.nonce, "base64url")), now);
  recordDeviceAttestation(db, { device: d, ok: v.ok, at: now.toISOString(), max_age_seconds: policy.max_age_seconds, reason: v.ok ? null : `${v.code}: ${v.reason}`.slice(0, 300) });
  return v.ok ? { ok: true, device: d, at: now.toISOString(), max_age_seconds: policy.max_age_seconds } : { ok: false, device: d, reason: v.reason.slice(0, 300), code: v.code };
}

export interface DeviceAttestationView {
  device: string; policy_id: string; registered_at: string; key_ids: string[];
  /** The latest verdict the engine recorded from the laptop's own quote, or null when it never attested. */
  latest: { ok: boolean; at: string; max_age_seconds: number; reason: string | null } | null;
  /** Whether its N2 co-signature counts now: attested and passing within the max age, and not reported lost. */
  counts_now: boolean;
  /** Why it does not count now, in words; null when it does. */
  why_not: string | null;
  reported_lost: boolean;
}

/**
 * The remote attestation view (X-591-053): every laptop whose policy is pinned, with the engine's own last verdict on
 * its TPM quote and whether its notary key counts now. Read only, from the engine's records: a verdict is never taken
 * from the laptop's word, and a device the engine cannot read says so instead of looking healthy.
 */
export function deviceAttestationView(db: DB, now: Date): DeviceAttestationView[] {
  db.exec(TABLES);
  const rows = db.prepare("SELECT device, policy_id, registered_at FROM notary_device_policies ORDER BY device").all() as { device: string; policy_id: string; registered_at: string }[];
  const tableOr = <T>(f: () => T, empty: T): T => { try { return f(); } catch (e) { if (/no such table/i.test((e as Error).message)) return empty; throw e; } };
  return rows.map((r) => {
    const keys = tableOr(() => (db.prepare("SELECT key_id FROM notary_device_keys WHERE device = ? ORDER BY key_id").all(r.device) as { key_id: string }[]).map((k) => k.key_id), [] as string[]);
    const a = tableOr(() => db.prepare("SELECT ok, attested_at, max_age_seconds, reason FROM notary_device_attestations WHERE device = ?").get(r.device) as { ok: number; attested_at: string; max_age_seconds: number; reason: string | null } | undefined, undefined);
    const lost = deviceLostRefusal(db, r.device);
    const latest = a ? { ok: a.ok === 1, at: a.attested_at, max_age_seconds: a.max_age_seconds, reason: a.reason } : null;
    const age = latest ? (now.getTime() - Date.parse(latest.at)) / 1000 : null;
    const why = lost ? lost
      : !latest ? `${r.device} has not attested: its notary key does not count`
      : !latest.ok ? `${r.device}'s last attestation failed (${(latest.reason ?? "").slice(0, 160)})`
      : !(age !== null && age >= 0 && age <= latest.max_age_seconds) ? `${r.device}'s last attestation is ${Math.round(age ?? 0)} s old, over ${latest.max_age_seconds}: it must attest again`
      : null;
    return { device: r.device, policy_id: r.policy_id, registered_at: r.registered_at, key_ids: keys, latest, counts_now: why === null, why_not: why, reported_lost: lost !== null };
  });
}
