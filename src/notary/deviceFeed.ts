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

import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { DB } from "../db/open.js";
import { attestDevice, DevicePolicy, policyId, quotedPcrs, type Attestation } from "../attest/deviceAttestation.js";
import { countsWithoutLine, type RecoveryEvidence, type RecoveryEvent } from "../attest/recoveryEvidence.js";
import { checkAkAttributes, makeCredential, parsePublic } from "../attest/tpm2.js";
import { secureRandomB64u, secureRandomBytes } from "../crypto/random.js";
import { secureTimes } from "../time/secureClock.js";
import { deviceLostRefusal, recordDeviceAttestation, registerDeviceKey } from "./guard.js";

export const ATTEST_NONCE_TTL_MS = 5 * 60_000;
const MAX_OPEN = 8;
const TABLES = `
CREATE TABLE IF NOT EXISTS notary_device_policies (device TEXT PRIMARY KEY, policy_json TEXT NOT NULL, policy_id TEXT NOT NULL, registered_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notary_attest_nonces (nonce TEXT PRIMARY KEY, device TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE IF NOT EXISTS notary_attest_evidence (device TEXT PRIMARY KEY, nonce TEXT NOT NULL, at TEXT NOT NULL, ok INTEGER NOT NULL, reason TEXT, evidence_json TEXT, measured_json TEXT NOT NULL, recovery_json TEXT);
CREATE TABLE IF NOT EXISTS notary_device_recoveries (device TEXT NOT NULL, count INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT, version TEXT, seen_at TEXT NOT NULL, PRIMARY KEY (device, count));
CREATE TABLE IF NOT EXISTS notary_device_cards (device TEXT NOT NULL, sha256 TEXT NOT NULL, place TEXT, known INTEGER NOT NULL, first_at TEXT NOT NULL, last_at TEXT NOT NULL, PRIMARY KEY (device, sha256));
CREATE TABLE IF NOT EXISTS notary_withdrawn_measurements (value TEXT PRIMARY KEY, reason TEXT NOT NULL, by_person TEXT NOT NULL, at TEXT NOT NULL);`;

/** The tables, with the column a ledger from before it lacks (`cards_from`: when the first known-good cards were written down). */
function tables(db: DB): void {
  db.exec(TABLES);
  if (!(db.prepare("PRAGMA table_info(notary_device_policies)").all() as { name: string }[]).some((c) => c.name === "cards_from")) db.exec("ALTER TABLE notary_device_policies ADD COLUMN cards_from TEXT");
}

export const RegisterDevice = z.strictObject({ key_id: z.string().regex(/^[0-9a-f]{16,64}$/), policy: DevicePolicy });
type RegisterDevice = z.infer<typeof RegisterDevice>;
export const AttestInput = z.strictObject({ nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/), evidence: z.unknown() });
const Device = z.string().regex(/^[a-z0-9-]{1,64}$/);

const policyOf = (db: DB, device: string): DevicePolicy | null => {
  tables(db);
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
 * (two different people, or one after the wait), the only thing that lets a lost laptop's TPM (its EK) be pinned again, with a new AK.
 * Answers the lost laptop whose TPM this is, or null.
 */
function checkPin(db: DB, r: RegisterDevice, o: { reenrolment: boolean }): { lostDevice: string | null; had: { policy_id: string } | undefined } {
  tables(db);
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
  if (lostDevice && !o.reenrolment) throw new Error(`this TPM (its EK) is ${lostDevice}'s, which was reported lost: re-enrolling it takes two people (POST /v1/engine/notary/devices/reenrolments, then a second person confirms), never one owner alone at once`);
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
 * only one that can be enrolled again, and only by two people, or by one after a wait every owner was told of
 * (requestReenrolment, proveReenrolment, then confirmReenrolment).
 */
export function registerNotaryDevice(db: DB, input: unknown, now: Date): { device: string; key_id: string; policy_id: string } {
  const r = RegisterDevice.parse(input);
  return db.transaction(() => pin(db, r, now, { reenrolment: false }))();
}

// ---- Dual-authorised re-enrolment of a lost laptop's TPM (P07-020) ----------------------------------------------
//
// A laptop reported lost that comes back (found, or repaired) is enrolled again only after its TPM was cleared
// (purser-lost-wipe, or the owner's TPM2_Clear: a new AK) and under a new device name. Its EK stays the same, so the
// engine recognises it. Letting it back in takes, all of them:
//
//   1. the same TPM      the request carries the EK and the new AK themselves; their Names must be the ones the policy
//                        pins, the EK the lost laptop's. The engine makes a credential only that TPM can open, and only
//                        for that AK (TPM2_MakeCredential), and nobody confirms before the laptop's answer
//                        (purser-attest activate) came back right: a copied EK or an AK of another TPM stops here.
//   2. two people        an owner asks, and another person, an owner or the CFO, each signed in with their own passkey
//                        (the Cloud route checks that, and that neither account is new), confirms;
//      or a wait         the owner who asked confirms alone, but only REENROL_ALONE_MS after every owner was told of it
//                        (reenrolmentTold; not told, no way alone). Any owner may cancel one that is waiting.
//
// Another account under the same display name counts as the same person. The lost laptop's own name and its old AK are
// refused for good, with or without two people.

/** How long one person alone waits, counted from when every owner was told (as an owner recovery does: 72 hours). */
export const REENROL_ALONE_MS = 72 * 3_600_000;
/** How long a request may be confirmed: the wait, and two days to act on it. */
export const REENROL_TTL_MS = REENROL_ALONE_MS + 48 * 3_600_000;
const MAX_OPEN_REENROL = 4;
const REENROL_TABLE = "CREATE TABLE IF NOT EXISTS notary_reenrolments (id TEXT PRIMARY KEY, device TEXT NOT NULL, key_id TEXT NOT NULL, policy_json TEXT NOT NULL, lost_device TEXT NOT NULL, requested_by TEXT NOT NULL, requested_name TEXT NOT NULL, requested_at TEXT NOT NULL, expires_at TEXT NOT NULL, confirmed_by TEXT, confirmed_at TEXT, cancelled_by TEXT, cancelled_at TEXT, answer_sha256 TEXT, proved_at TEXT, alone_from TEXT)";
/** The table, with the three columns a ledger from before them lacks (a row without them is never confirmed: it has no proof). */
function reenrolTable(db: DB): void {
  db.exec(REENROL_TABLE);
  const has = new Set((db.prepare("PRAGMA table_info(notary_reenrolments)").all() as { name: string }[]).map((c) => c.name));
  for (const c of ["answer_sha256", "proved_at", "alone_from"]) if (!has.has(c)) db.exec(`ALTER TABLE notary_reenrolments ADD COLUMN ${c} TEXT`);
}
export const ReenrolmentId = z.string().regex(/^r[A-Za-z0-9_-]{22}$/);
const TpmPublicB64 = z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(2048);
/** What a request carries besides the pin: the TPM's EK and its new AK (`purser-attest enrol` prints both, base64). */
export const ReenrolDevice = RegisterDevice.extend({ ek_public: TpmPublicB64, ak_public: TpmPublicB64 }).strict();
/** Who acts: the Cloud's person id and their display name (two accounts under one name are one person). */
export const ReenrolPerson = z.strictObject({ person: z.string().min(1).max(128), name: z.string().min(1).max(200) });
export type ReenrolPerson = z.infer<typeof ReenrolPerson>;
const samePerson = (a: { person: string; name: string }, b: { person: string; name: string }) => a.person === b.person || a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
const secretHash = (secret: Uint8Array) => createHash("sha256").update("purser/reenrol-secret/v1\n").update(secret).digest("hex");

/**
 * An owner asks to re-enrol a lost laptop's TPM with a new AK under a new name; nothing is pinned yet. Answers the
 * credential for the laptop's TPM (purser-attest activate): its answer goes to proveReenrolment. The engine keeps only
 * the secret's hash.
 */
export function requestReenrolment(db: DB, input: unknown, by: ReenrolPerson, now: Date): { reenrolment_id: string; device: string; lost_device: string; expires_at: string; credential: string } {
  const { ek_public, ak_public, ...pinned } = ReenrolDevice.parse(input);
  const r = RegisterDevice.parse(pinned);
  const who = ReenrolPerson.parse(by);
  const ek = parsePublic(Buffer.from(ek_public, "base64")), ak = parsePublic(Buffer.from(ak_public, "base64"));
  if (ek.name.toString("hex") !== r.policy.ek_name) throw new Error("the EK sent is not the one the policy pins (ek_name): this is another TPM");
  if (ak.name.toString("hex") !== r.policy.ak_name) throw new Error("the AK sent is not the one the policy pins (ak_name)");
  checkAkAttributes(ak);
  const secret = secureRandomBytes(32);
  const credential = makeCredential(ek, ak.name, Buffer.from(secret)).tpm2toolsFile.toString("base64");
  return db.transaction(() => {
    reenrolTable(db);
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
    db.prepare("INSERT INTO notary_reenrolments (id, device, key_id, policy_json, lost_device, requested_by, requested_name, requested_at, expires_at, answer_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, r.policy.device, r.key_id, JSON.stringify(r.policy), lostDevice, who.person, who.name, iso, expires, secretHash(secret));
    return { reenrolment_id: id, device: r.policy.device, lost_device: lostDevice, expires_at: expires, credential };
  })();
}

type ReenrolRow = { id: string; device: string; key_id: string; policy_json: string; lost_device: string; requested_by: string; requested_name: string; requested_at: string; expires_at: string; confirmed_at: string | null; cancelled_at: string | null; answer_sha256: string | null; proved_at: string | null; alone_from: string | null };
const waiting = (db: DB, id: string, now: Date): ReenrolRow => {
  reenrolTable(db);
  const row = db.prepare("SELECT * FROM notary_reenrolments WHERE id = ?").get(ReenrolmentId.parse(id)) as ReenrolRow | undefined;
  if (!row || row.confirmed_at || row.cancelled_at || !(row.expires_at > now.toISOString())) throw new Error("no such re-enrolment waiting (unknown, confirmed, cancelled or expired)");
  return row;
};

/** Every owner was told of the request (the Cloud wrote the notice): from here the wait of one person alone runs, once. */
export function reenrolmentTold(db: DB, id: string, now: Date): { alone_from: string } {
  return db.transaction(() => {
    const row = waiting(db, id, now);
    if (row.alone_from) return { alone_from: row.alone_from };
    const from = new Date(now.getTime() + REENROL_ALONE_MS).toISOString();
    db.prepare("UPDATE notary_reenrolments SET alone_from = ? WHERE id = ? AND alone_from IS NULL").run(from, row.id);
    return { alone_from: from };
  })();
}

/** The laptop's answer to the credential (64 hex): right only from the lost laptop's own TPM, holding the new AK. */
export function proveReenrolment(db: DB, id: string, secretHex: string, now: Date): { device: string; lost_device: string; proved_at: string } {
  const answer = Buffer.from(z.string().regex(/^[0-9a-f]{64}$/).parse(secretHex), "hex");
  return db.transaction(() => {
    const row = waiting(db, id, now);
    if (!row.answer_sha256 || !timingSafeEqual(Buffer.from(secretHash(answer), "hex"), Buffer.from(row.answer_sha256, "hex"))) throw new Error("the answer is not that of the lost laptop's TPM: run purser-attest activate on that laptop with the credential of this request");
    const at = row.proved_at ?? now.toISOString();
    db.prepare("UPDATE notary_reenrolments SET proved_at = ? WHERE id = ?").run(at, row.id);
    return { device: row.device, lost_device: row.lost_device, proved_at: at };
  })();
}

/**
 * Confirmed: by a second person (another account and another name than the one who asked), or by the one who asked once
 * the wait is over. Every rule of pinning is checked again now (a laptop reported lost since, a key pinned elsewhere
 * since), and the pin and the confirmation are one transaction: confirmed once, or not at all.
 */
export function confirmReenrolment(db: DB, id: string, by: ReenrolPerson, now: Date, o: { owners?: readonly string[] } = {}): { device: string; key_id: string; policy_id: string; lost_device: string; requested_by: string; confirmed_by: string; alone: boolean } {
  const who = ReenrolPerson.parse(by);
  return db.transaction(() => {
    const row = waiting(db, id, now);
    const alone = samePerson(who, { person: row.requested_by, name: row.requested_name });
    if (alone) {
      const rule = "a lost laptop is re-enrolled by two different people";
      if (who.person !== row.requested_by) throw new Error(`the person who asked cannot confirm under another account: ${rule}`);
      if (!row.alone_from) throw new Error(`the person who asked cannot confirm: ${rule}, and the owners were not told of this one`);
      // Never later than a verified time says (src/time/secureClock.ts): a clock set forward shortens no wait.
      if (secureTimes(db, now).waiting.getTime() < Date.parse(row.alone_from)) throw new Error(`the person who asked cannot confirm yet: ${rule}; alone, you can from ${row.alone_from}`);
    }
    // The one who asked must still be an owner now (review, 12 Dec): an owner removed since cannot have a re-enrolment
    // confirmed. The Cloud hands in the company's current owners; without that list nothing is confirmed.
    if (!o.owners || !o.owners.includes(row.requested_by)) throw new Error("the person who asked is no longer an owner of this company: ask again");
    if (!row.proved_at) throw new Error("the laptop has not shown yet that it is the same TPM: run purser-attest activate on it with the credential of this request, and send its answer");
    const r = RegisterDevice.parse({ key_id: row.key_id, policy: JSON.parse(row.policy_json) });
    const took = db.prepare("UPDATE notary_reenrolments SET confirmed_by = ?, confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL AND cancelled_at IS NULL").run(who.person, now.toISOString(), row.id).changes;
    if (took !== 1) throw new Error("no such re-enrolment waiting (unknown, confirmed, cancelled or expired)");
    const out = pin(db, r, now, { reenrolment: true });
    return { ...out, lost_device: row.lost_device, requested_by: row.requested_by, confirmed_by: who.person, alone };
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

export interface ReenrolmentView { id: string; device: string; lost_device: string; requested_by: string; requested_name: string; requested_at: string; expires_at: string; /** The laptop answered with the lost laptop's TPM. */ proved: boolean; /** From when the one who asked may confirm alone; null: never (the owners were not told). */ alone_from: string | null }
/** The re-enrolments that wait now, the oldest first. */
export function waitingReenrolments(db: DB, now: Date): ReenrolmentView[] {
  reenrolTable(db);
  const rows = db.prepare("SELECT * FROM notary_reenrolments WHERE confirmed_at IS NULL AND cancelled_at IS NULL AND expires_at > ? ORDER BY requested_at, id").all(now.toISOString()) as ReenrolRow[];
  return rows.map((r) => ({ id: r.id, device: r.device, lost_device: r.lost_device, requested_by: r.requested_by, requested_name: r.requested_name, requested_at: r.requested_at, expires_at: r.expires_at, proved: r.proved_at !== null, alone_from: r.alone_from }));
}

/** Step 2: a one-time nonce for a registered device's next quote. */
export interface NonceAnswer {
  nonce: string; expires_at: string;
  /** What this engine takes with the quote. A laptop that does not know a word leaves it out; one that does never sends what was not asked for. */
  bios: true; recovery: true; boot_log: boolean; release: boolean;
  /** The PCRs its pinned policy names, as tpm2_quote takes them ("0,2,4,7,11"). */
  pcrs: string;
}
export function attestationNonce(db: DB, device: string, now: Date): NonceAnswer {
  const d = Device.parse(device);
  const lost = deviceLostRefusal(db, d);
  if (lost) throw new Error(lost);
  const policy = policyOf(db, d);
  if (!policy) throw new Error(`${d} has no attestation policy registered`);
  return db.transaction(() => {
    db.prepare("DELETE FROM notary_attest_nonces WHERE expires_at <= ?").run(now.toISOString());
    const open = (db.prepare("SELECT COUNT(*) AS n FROM notary_attest_nonces WHERE device = ? AND used_at IS NULL").get(d) as { n: number }).n;
    if (open >= MAX_OPEN) throw new Error(`${d} has ${open} attestation nonces open: use one, or wait five minutes`);
    const nonce = secureRandomB64u(32);
    const expires = new Date(now.getTime() + ATTEST_NONCE_TTL_MS).toISOString();
    db.prepare("INSERT INTO notary_attest_nonces (nonce, device, expires_at) VALUES (?, ?, ?)").run(nonce, d, expires);
    return { nonce, expires_at: expires, bios: true as const, recovery: true as const, boot_log: policy.boot_log !== undefined, release: policy.pcr11_key !== undefined, pcrs: quotedPcrs(policy).join(",") };
  })();
}

/** The refusals that mean the measured boot is not the one the policy allows: a changed or rolled-back kernel, firmware or UKI (P20-013). */
export const BOOT_CHANGE_CODES: ReadonlySet<string> = new Set(["pcr_not_allowed", "pcr11_not_blessed", "ima_mismatch"]);

/** An exception to the trust checks the laptop's TPM counted; `reason` "no_line": counted, and no line says what it was. */
export type DeviceRecovery = { count: number; reason: RecoveryEvent["reason"] | "no_line"; at: string | null; version: string | null };
/** Larger evidence in bytes (a long IMA list) is checked like any other and not kept: a row of the engine's store holds no more. */
const EVIDENCE_KEPT_MAX = 1_500_000;

const withdrawnSet = (db: DB): Set<string> => new Set((db.prepare("SELECT value FROM notary_withdrawn_measurements").all() as { value: string }[]).map((r) => r.value));

/**
 * The exceptions this record tells that the engine did not know, written down once each (P07-009). Only as far as the TPM
 * counted: the lines stand on the ESP, which anyone with the disk can write, so while the TPM does not say its count none
 * is taken over (a planted "count=900000" would lock the laptop out for good). The next quote with a count tells them.
 */
function keepRecoveries(db: DB, device: string, r: RecoveryEvidence, now: Date): DeviceRecovery[] {
  const { count: counted } = r;
  if (counted === null) return [];
  const all: DeviceRecovery[] = [...r.events.filter((e) => e.count <= counted).map((e) => ({ count: e.count, reason: e.reason, at: e.at, version: e.version })), ...countsWithoutLine(r).map((count) => ({ count, reason: "no_line" as const, at: null, version: null }))];
  const ins = db.prepare("INSERT INTO notary_device_recoveries (device, count, reason, at, version, seen_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(device, count) DO NOTHING");
  return all.sort((a, b) => a.count - b.count).filter((e) => ins.run(device, e.count, e.reason, e.at, e.version, now.toISOString()).changes === 1);
}

/** The firmware of an extra card (a network card, a dock): its hash as the TPM proved it, and where the firmware says it sits. */
export type DeviceCard = { sha256: string; place: string | null; first_at: string; last_at: string };
/** At most so many cards are kept of one laptop; more is not a laptop, and the oldest unknown ones go. */
const CARDS_KEPT = 64;

/**
 * P05-014: the cards' firmware against the first known-good state. What the first passing attestation with a boot log
 * shows is known; so is what a later passing one shows while the owner's policy pins PCR 2 (the owner allowed that
 * value). Anything else is new, and stays named as new. Answers the ones seen for the first time.
 */
function keepCards(db: DB, device: string, v: Attestation, policy: DevicePolicy, now: Date): DeviceCard[] {
  if (!v.cards) return [];
  const iso = now.toISOString(), first = (db.prepare("SELECT cards_from FROM notary_device_policies WHERE device = ?").get(device) as { cards_from: string | null }).cards_from === null;
  if (first && !v.ok) return [];
  const known = v.ok && (first || policy.pcrs[2] !== undefined) ? 1 : 0, fresh: DeviceCard[] = [];
  if (first) db.prepare("UPDATE notary_device_policies SET cards_from = ? WHERE device = ?").run(iso, device);
  for (const c of v.cards.slice(0, CARDS_KEPT)) {
    const had = db.prepare("SELECT known FROM notary_device_cards WHERE device = ? AND sha256 = ?").get(device, c.sha256) as { known: number } | undefined;
    if (had) { db.prepare("UPDATE notary_device_cards SET last_at = ?, place = COALESCE(?, place), known = MAX(known, ?) WHERE device = ? AND sha256 = ?").run(iso, c.place ?? null, known, device, c.sha256); continue; }
    db.prepare("INSERT INTO notary_device_cards (device, sha256, place, known, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?)").run(device, c.sha256, c.place ?? null, known, iso, iso);
    if (!known) fresh.push({ sha256: c.sha256, place: c.place ?? null, first_at: iso, last_at: iso });
  }
  db.prepare("DELETE FROM notary_device_cards WHERE device = ? AND known = 0 AND sha256 NOT IN (SELECT sha256 FROM notary_device_cards WHERE device = ? AND known = 0 ORDER BY last_at DESC, sha256 LIMIT ?)").run(device, device, CARDS_KEPT);
  return fresh;
}

/** Step 3: the laptop's quote over the engine's nonce, checked here and recorded for the guard. `recoveries`: the exceptions it told of for the first time. */
export function feedAttestation(db: DB, device: string, input: unknown, now: Date): { ok: true; device: string; at: string; max_age_seconds: number; recoveries: DeviceRecovery[] } | { ok: false; device: string; reason: string; code: string } {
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
  let v: Attestation = attestDevice(a.evidence, policy, new Uint8Array(Buffer.from(a.nonce, "base64url")), now, { withdrawn: withdrawnSet(db) });
  // A TPM counter only goes up: a laptop that counts fewer recoveries than it did before is not telling the truth about them.
  if (v.ok && v.recovery?.count != null) {
    const known = (db.prepare("SELECT MAX(count) AS n FROM notary_device_recoveries WHERE device = ?").get(d) as { n: number | null }).n ?? 0;
    if (v.recovery.count < known) v = { ok: false, code: "recovery_went_back", reason: `its TPM counts ${v.recovery.count} recoveries and counted ${known} before: a TPM counter only goes up` };
  }
  const text = JSON.stringify(a.evidence);
  // Together or not at all: a recovery written down without its verdict would never be told to anyone.
  const recoveries = db.transaction(() => {
    const told = v.ok && v.recovery ? keepRecoveries(db, d, v.recovery, now) : [];
    const cards = keepCards(db, d, v, policy, now);
    if (!v.ok && v.cards) v = { ...v, reason: cards.length ? `${v.reason}; new since it was last good: the firmware of ${cards.length} card(s) (${cards.slice(0, 3).map((c) => `${c.sha256.slice(0, 12)}${c.place ? ` at ${c.place}` : ""}`).join(", ")})` : v.reason };
    db.prepare("INSERT INTO notary_attest_evidence (device, nonce, at, ok, reason, evidence_json, measured_json, recovery_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(device) DO UPDATE SET nonce = excluded.nonce, at = excluded.at, ok = excluded.ok, reason = excluded.reason, evidence_json = excluded.evidence_json, measured_json = excluded.measured_json, recovery_json = excluded.recovery_json")
      .run(d, a.nonce, now.toISOString(), v.ok ? 1 : 0, v.ok ? null : v.reason.slice(0, 300), Buffer.byteLength(text) <= EVIDENCE_KEPT_MAX ? text : null, JSON.stringify(v.ok ? v.measured : []), v.ok && v.recovery ? JSON.stringify(v.recovery) : null);
    recordDeviceAttestation(db, { device: d, ok: v.ok, at: now.toISOString(), max_age_seconds: policy.max_age_seconds, reason: v.ok ? null : `${v.code}: ${v.reason}`.slice(0, 300) });
    return told;
  })();
  return v.ok ? { ok: true, device: d, at: now.toISOString(), max_age_seconds: policy.max_age_seconds, recoveries } : { ok: false, device: d, reason: v.reason.slice(0, 300), code: v.code };
}

/** A measurement an owner takes back: a release (its PCR 11 policy digest), a firmware value or a boot application. */
export const WithdrawMeasurement = z.strictObject({ value: z.string().regex(/^[0-9a-f]{64}$/), reason: z.string().trim().min(3).max(300) });

/**
 * P05-033, revocation of a reference value: from now on no laptop that measured `value` attests, whatever its policy or
 * the release key says, and one whose last passing quote had it stops counting at once. It only takes trust away and is
 * never undone here: a release that was withdrawn is updated, not brought back. Answers the laptops it stopped.
 */
export function withdrawMeasurement(db: DB, input: unknown, by: string, now: Date): { value: string; stopped: string[] } {
  const w = WithdrawMeasurement.parse(input);
  return db.transaction(() => {
    tables(db);
    db.prepare("INSERT INTO notary_withdrawn_measurements (value, reason, by_person, at) VALUES (?, ?, ?, ?) ON CONFLICT(value) DO NOTHING").run(w.value, w.reason, by, now.toISOString());
    const stopped: string[] = [];
    for (const r of db.prepare("SELECT device, measured_json FROM notary_attest_evidence WHERE ok = 1 ORDER BY device").all() as { device: string; measured_json: string }[]) {
      if (!z.array(z.string()).parse(JSON.parse(r.measured_json)).includes(w.value)) continue;
      const reason = `withdrawn: it runs something an owner withdrew (${w.value.slice(0, 16)}): update it`;
      db.prepare("UPDATE notary_attest_evidence SET ok = 0, reason = ? WHERE device = ?").run(reason, r.device);
      recordDeviceAttestation(db, { device: r.device, ok: false, at: now.toISOString(), max_age_seconds: policyOf(db, r.device)?.max_age_seconds ?? 60, reason });
      stopped.push(r.device);
    }
    return { value: w.value, stopped };
  })();
}

/** What the engine judged last for a laptop, whole: for a check by someone else, with another program (scripts/verify-laptop-evidence.py). */
export interface KeptEvidence { schema: "purser.laptop-evidence/v1"; device: string; at: string; nonce: string; policy: DevicePolicy; withdrawn: string[]; verdict: { ok: boolean; reason: string | null }; evidence: unknown }
export function keptEvidence(db: DB, device: string): KeptEvidence | null {
  const d = Device.parse(device), policy = policyOf(db, d);
  const r = db.prepare("SELECT nonce, at, ok, reason, evidence_json FROM notary_attest_evidence WHERE device = ?").get(d) as { nonce: string; at: string; ok: number; reason: string | null; evidence_json: string | null } | undefined;
  if (!policy || !r?.evidence_json) return null;
  return { schema: "purser.laptop-evidence/v1", device: d, at: r.at, nonce: r.nonce, policy, withdrawn: [...withdrawnSet(db)].sort(), verdict: { ok: r.ok === 1, reason: r.reason }, evidence: JSON.parse(r.evidence_json) as unknown };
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
  /** The exceptions to its trust checks (P07-009), the newest first. `told`: its last quote passed and carried the record; `count`: what its TPM counted then, null when the TPM did not say. */
  /** P05-014: the firmware of extra cards that its proof showed. `new`: not there when it was first good; null: no proof with a boot log and PCR 2 yet. */
  cards: { known: number; new: DeviceCard[] } | null;
  recovery: { told: boolean; count: number | null; events: DeviceRecovery[] };
}

/**
 * The remote attestation view (X-591-053): every laptop whose policy is pinned, with the engine's own last verdict on
 * its TPM quote and whether its notary key counts now. Read only, from the engine's records: a verdict is never taken
 * from the laptop's word, and a device the engine cannot read says so instead of looking healthy.
 */
export function deviceAttestationView(db: DB, now: Date): DeviceAttestationView[] {
  tables(db);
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
    const said = db.prepare("SELECT recovery_json FROM notary_attest_evidence WHERE device = ?").get(r.device) as { recovery_json: string | null } | undefined;
    const last = said?.recovery_json ? JSON.parse(said.recovery_json) as RecoveryEvidence : null;
    const events = db.prepare("SELECT count, reason, at, version FROM notary_device_recoveries WHERE device = ? ORDER BY count DESC LIMIT 32").all(r.device) as DeviceRecovery[];
    const from = (db.prepare("SELECT cards_from FROM notary_device_policies WHERE device = ?").get(r.device) as { cards_from: string | null }).cards_from;
    const cards = db.prepare("SELECT sha256, place, known, first_at, last_at FROM notary_device_cards WHERE device = ? ORDER BY first_at, sha256").all(r.device) as (DeviceCard & { known: number })[];
    return { cards: from === null ? null : { known: cards.filter((c) => c.known === 1).length, new: cards.filter((c) => c.known !== 1).map((c) => ({ sha256: c.sha256, place: c.place, first_at: c.first_at, last_at: c.last_at })) }, recovery: { told: last !== null, count: last?.count ?? null, events }, device: r.device, policy_id: r.policy_id, registered_at: r.registered_at, key_ids: keys, latest, counts_now: why === null, why_not: why, reported_lost: lost !== null };
  });
}
