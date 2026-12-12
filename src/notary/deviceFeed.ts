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
export const AttestInput = z.strictObject({ nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/), evidence: z.unknown() });
const Device = z.string().regex(/^[a-z0-9-]{1,64}$/);

const policyOf = (db: DB, device: string): DevicePolicy | null => {
  db.exec(TABLES);
  const r = db.prepare("SELECT policy_json FROM notary_device_policies WHERE device = ?").get(device) as { policy_json: string } | undefined;
  return r ? DevicePolicy.parse(JSON.parse(r.policy_json)) : null;
};

/**
 * Step 1: pin a laptop's device policy and the notary key on it. Refused: another policy for the device, or the key
 * elsewhere; and a laptop reported lost (P07-020), under its own name or under another one with the same TPM
 * attestation key (AK Name): re-enrolling a lost laptop is not one owner's call. Until the dual-authorised
 * re-enrolment exists (docs/security/purser-os-hardening.md, 10), a lost laptop is enrolled again only after its TPM
 * was cleared (a new AK) and under a new device name, and never when its policy pins the same EK (P05-033).
 */
export function registerNotaryDevice(db: DB, input: unknown, now: Date): { device: string; key_id: string; policy_id: string } {
  const r = RegisterDevice.parse(input);
  const id = policyId(r.policy);
  return db.transaction(() => {
    db.exec(TABLES);
    const lost = deviceLostRefusal(db, r.policy.device);
    if (lost) throw new Error(`${lost}; a lost laptop is not enrolled again under its name`);
    for (const row of db.prepare("SELECT device, policy_json FROM notary_device_policies").all() as { device: string; policy_json: string }[]) {
      if (row.device === r.policy.device || !deviceLostRefusal(db, row.device)) continue;
      const pinned = DevicePolicy.safeParse(JSON.parse(row.policy_json));
      // P05-033: a cleared TPM has a new AK but the same EK; the EK names the chip.
      if (pinned.success && r.policy.ek_name && pinned.data.ek_name === r.policy.ek_name) throw new Error(`this TPM (its EK) is ${row.device}'s, which was reported lost: a lost laptop is not enrolled again, even after its TPM was cleared`);
      if (pinned.success && pinned.data.ak_name === r.policy.ak_name) throw new Error(`this TPM attestation key is ${row.device}'s, which was reported lost: a lost laptop is not enrolled again under another name (clear its TPM first, then enrol it as a new device)`);
    }
    const had = db.prepare("SELECT policy_id FROM notary_device_policies WHERE device = ?").get(r.policy.device) as { policy_id: string } | undefined;
    // P05-033: a new laptop is pinned with its EK (enrolledPolicy writes it from enrolChallenge); a policy pinned before
    // ek_name existed may be sent again unchanged, nothing more.
    if (!had && !r.policy.ek_name) throw new Error(`${r.policy.device}'s policy pins no EK (ek_name): enrol it with enrolledPolicy, so a re-enrolment and a lost laptop's cleared TPM can be told by its chip`);
    if (had && had.policy_id !== id) throw new Error(`${r.policy.device} already has another attestation policy pinned (${had.policy_id}): a device's policy is pinned once`);
    let elsewhere: { device: string } | undefined;
    try { elsewhere = db.prepare("SELECT device FROM notary_device_keys WHERE key_id = ?").get(r.key_id) as { device: string } | undefined; } catch { elsewhere = undefined; }
    if (elsewhere && elsewhere.device !== r.policy.device) throw new Error(`notary key ${r.key_id.slice(0, 16)} is already pinned to ${elsewhere.device}`);
    if (!had) db.prepare("INSERT INTO notary_device_policies (device, policy_json, policy_id, registered_at) VALUES (?, ?, ?, ?)").run(r.policy.device, JSON.stringify(r.policy), id, now.toISOString());
    registerDeviceKey(db, r.key_id, r.policy.device, now);
    return { device: r.policy.device, key_id: r.key_id, policy_id: id };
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
