// A second channel for large payments (4 Dec). The passkey approval proves the CFO's device signed the exact terms; it
// does not prove the CFO saw those terms, because the page that asked for the signature ran a script the relay served.
// A relay or Cloudflare account that serves a swapped script can show one payment and get the passkey to sign another.
// Above a per-company threshold (approval.second_channel_eur; empty: off), the execution guard now also asks for a
// confirmation over a channel that page does not control:
//
//   (a) device   a second registered device (Web Push today, the native app later) is woken by a push that carries
//                only an opaque reference (since 4 Dec: Web Push is ECDH P-256, RFC 8291, classical, so no amount,
//                payee or account ever travels in it; src/lib/pushPayload.ts), then fetches the signed notice of the
//                same terms and their hash over Purser's own TLS (hybrid X25519MLKEM768; signedNoticeByRef) and checks
//                it against the pinned notice key; the CFO confirms on that device with a second passkey assertion.
//                Its credential is not the one that approved: a credential that signed the approval never confirms it.
//   (b) person   a second approver (four eyes, where the company has one) confirms with their own passkey: another
//                person than every approver named, and another credential.
//
// What the confirmation signs (scheme v1): challenge = base64url(SHA-256("purser/confirm/v1" || terms_sha256 || nonce)),
// the 32 bytes of the terms hash and a fresh 32-byte nonce Purser issued for this proposal, used once and good for 15
// minutes on the secure clock (src/time/secureClock.ts). Under its own tag, so no approval or sign-in assertion is ever a
// confirmation, and no confirmation ever an approval. The execution guard (src/policy/approvals.ts beginExecution)
// re-verifies the stored assertion against the challenge it recomputes from the terms hash and nonce, with the key as
// pinned at registration, before any transfer: one cent changed after the confirmation, and it no longer matches.
//
// What this does not do: a person who holds both the CFO's phone and the second device unlocked can still confirm both.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { ed25519 } from "@noble/curves/ed25519.js";
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { toCents } from "../lib/money.js";
import { pushPayloadRefusal } from "../lib/pushPayload.js";
import { personName, samePerson } from "../lib/personName.js";
import { sameSigner, signerOf, type Signer } from "./samePeople.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { passkeyById } from "../passkey/ledger.js";
import { stoppedModelRefusal } from "../passkey/modelStatus.js";
import { enrolmentSealKey, sealOf, sealRefusal } from "../passkey/seal.js";
import { assertionSha256, verifyStoredSignature, type PinnedKey } from "../passkey/storedSignature.js";
import { secureTimes } from "../time/secureClock.js";
import { BATCH_KIND } from "./batchLines.js";
import { signedBatchOf } from "./cooldown.js";
import { fxConversionEur, payeeTotals, supplierEurCents, totalCents } from "./fourEyes.js";
import { paymentOf, PAYMENT_KINDS } from "./paymentOf.js";
import { SECOND_CHANNEL_KEY } from "./paymentControlsRule.js";
import { payoutUnderWay } from "./signedApproval.js";

export { SECOND_CHANNEL_KEY };
export const CONFIRM_TAG = "purser/confirm/v1";
export const CONFIRM_TTL_MS = 15 * 60_000;
/** How every refusal for want of a second confirmation begins. */
export const SECOND_CHANNEL_REFUSED = "second channel";

export const SECOND_CHANNEL_TABLES = `
CREATE TABLE IF NOT EXISTS second_channel_devices (
  credential_id TEXT PRIMARY KEY,
  person TEXT NOT NULL,
  label TEXT NOT NULL,
  public_key TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  push_json TEXT,
  enrolled_at TEXT NOT NULL,
  seal TEXT,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED'))
);
CREATE TABLE IF NOT EXISTS second_channel_enrolments (
  window_id TEXT PRIMARY KEY,
  open_nonce TEXT NOT NULL UNIQUE,
  device_nonce TEXT UNIQUE,
  opened_by TEXT,
  opener_credential TEXT,
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('REQUESTED', 'OPEN', 'USED'))
);
CREATE TABLE IF NOT EXISTS second_channel_challenges (
  nonce TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('device', 'person')),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'USED'))
);
CREATE TABLE IF NOT EXISTS second_channel_confirmations (
  nonce TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('device', 'person')),
  credential_id TEXT NOT NULL,
  person TEXT NOT NULL,
  assertion_sha256 TEXT NOT NULL UNIQUE,
  assertion_json TEXT NOT NULL,
  verified_at TEXT NOT NULL
);`;
export function ensureSecondChannelTables(db: DB): void { db.exec(SECOND_CHANNEL_TABLES); }

export type Channel = "device" | "person";

const HEX64 = /^[0-9a-f]{64}$/;
const setting = (db: DB, key: string): string => {
  try { return (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? ""; } catch { return ""; }
};

/** What a second channel signs for these terms and this nonce (scheme v1). */
export function confirmationChallenge(termsSha256: string, nonceHex: string): string {
  if (!HEX64.test(termsSha256) || !HEX64.test(nonceHex)) throw new Error("a terms hash and a nonce are 64 lowercase hex characters each");
  return createHash("sha256").update(CONFIRM_TAG).update(Buffer.from(termsSha256, "hex")).update(Buffer.from(nonceHex, "hex")).digest("base64url");
}

// --- which payments need it ----------------------------------------------------------------------------------------

/** One payment's value in euro cents for the threshold, or null when its terms state none (which counts as over). */
function eurCents(kind: string, t: Record<string, unknown>): number | null {
  if (kind === "fx_conversion") {
    const v = fxConversionEur(JSON.stringify(t));
    return v === null ? null : toCents(v);
  }
  return supplierEurCents(kind, t);
}

/** Whether a payment ran with a second confirmation, its own or its signed batch's. */
function confirmed(db: DB, proposalId: string): boolean {
  try { return !!db.prepare("SELECT 1 FROM second_channel_confirmations c JOIN proposals p ON p.proposal_id = c.proposal_id AND p.terms_sha256 = c.terms_sha256 WHERE c.proposal_id = ?").get(confirmedAs(db, proposalId)); } catch { return false; }
}

/** The threshold in cents, or null when the company has none (off). */
export function secondChannelThreshold(db: DB): number | null {
  const v = setting(db, SECOND_CHANNEL_KEY);
  return /^\d{1,12}\.\d{2}$/.test(v) ? toCents(v) : null;
}

/** Whether these signed terms need a second confirmation under the company's threshold (at or above it). */
export function secondChannelNeeded(db: DB, p: { kind: string; terms_json: string }, now = new Date()): boolean {
  const threshold = secondChannelThreshold(db);
  if (threshold === null) return false;
  let t: Record<string, unknown>;
  try { t = JSON.parse(p.terms_json) as Record<string, unknown>; } catch { return true; }
  // The kind the hash covers, not the column beside it.
  const kind = typeof t.kind === "string" ? t.kind : p.kind;
  // With the earlier payments to the same payee within the split window that had no second confirmation (24 Dec 2026);
  // not for one whose payout may be out: they were counted before it was sent, and it is looked up now.
  if (!(typeof t.proposal_id === "string" && payoutUnderWay(db, t.proposal_id, { mine: true })) && payeeTotals(db, { kind, terms_json: p.terms_json }, now, (r) => confirmed(db, r.proposal_id)).some((x) => { const sum = totalCents(x); return x.earlier.length > 0 && (sum === null || sum >= threshold); })) return true;
  if (kind === BATCH_KIND) {
    const lines = Array.isArray(t.lines) ? (t.lines as { kind?: unknown; terms?: Record<string, unknown> }[]) : [];
    let sum = 0;
    for (const l of lines) {
      const c = eurCents(String(l.kind), l.terms ?? {});
      if (c === null) return true;
      sum += c;
    }
    return sum >= threshold;
  }
  if (kind === "mcp_firewall_call" && t.action !== "money_out") return false;
  if (!PAYMENT_KINDS.has(kind) && kind !== "fx_conversion") return false;
  const c = eurCents(kind, kind === "fx_conversion" ? t : (paymentOf(kind, t) ?? t));
  return c === null || c >= threshold;
}

// --- the second device ---------------------------------------------------------------------------------------------

const AssertionSchema = z.object({
  id: z.string().min(1).max(1024), rawId: z.string().min(1).max(1024), type: z.literal("public-key"),
  response: z.object({ clientDataJSON: z.string().max(8192), authenticatorData: z.string().max(8192), signature: z.string().max(8192), userHandle: z.string().max(1024).optional() }),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().optional(),
});
const PushSchema = z.object({ endpoint: z.string().url().startsWith("https://").max(1024), keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{20,24}$/) }) });
const DeviceSchema = z.object({
  windowId: z.string().regex(/^W-[0-9a-f]{16}$/),
  credentialId: z.string().regex(/^[A-Za-z0-9_-]{16,1024}$/),
  person: z.string().min(1).max(120),
  label: z.string().min(1).max(120),
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{40,4096}$/),
  rpId: z.string().min(1).max(253),
  origin: z.string().url().startsWith("https://"),
  push: PushSchema.nullable(),
  /** The new device's assertion over the window's enrolment challenge, with the key registered here (L3). */
  response: AssertionSchema,
});

interface DeviceRow { credential_id: string; person: string; label: string; public_key: string; rp_id: string; origin: string; push_json: string | null; enrolled_at: string; seal: string | null; status: string }
const sealFields = (d: Pick<DeviceRow, "credential_id" | "public_key" | "rp_id" | "origin" | "label" | "enrolled_at">) => ({ credential_id: d.credential_id, public_key: d.public_key, rp_id: d.rp_id, origin: d.origin, label: `second-channel:${d.label}`, enrolled_at: d.enrolled_at });

// --- enrolling a second device (4 Dec review, L3) -----------------------------------------------------------------
//
// A second device is only as good as the way it got in: one written in with a raw public key would let whoever can call
// the registration (or write its input) add a confirming key of their own. So it is enrolled in a short window:
//   1. a person asks for a window (requestSecondDeviceWindow): a fresh nonce, good for ENROL_TTL_MS on the secure clock;
//   2. the CFO's passkey opens it (openSecondDeviceWindow): an active, sealed passkey signs
//      SHA-256("purser/second-device/open/v1" || nonce); the window is then the signer's, with a second fresh nonce;
//   3. the new device proves it holds its key (registerSecondDevice): it signs
//      SHA-256("purser/second-device/enrol/v1" || that nonce) with the key it registers, verified with that very key.
// Each window enrols one device, for the person whose passkey opened it, and is then used. Under their own tags, so no
// approval, confirmation or sign-in assertion ever opens a window or enrols a device. Sealed as before when a seal key
// is configured.

export const ENROL_OPEN_TAG = "purser/second-device/open/v1";
export const ENROL_DEVICE_TAG = "purser/second-device/enrol/v1";
export const ENROL_TTL_MS = 15 * 60_000;

/** What the CFO's passkey signs to open a window, and what the new device signs to enrol in it. */
export function enrolmentChallenge(tag: typeof ENROL_OPEN_TAG | typeof ENROL_DEVICE_TAG, nonceHex: string): string {
  if (!HEX64.test(nonceHex)) throw new Error("a nonce is 64 lowercase hex characters");
  return createHash("sha256").update(tag).update(Buffer.from(nonceHex, "hex")).digest("base64url");
}

interface EnrolmentRow { window_id: string; open_nonce: string; device_nonce: string | null; opened_by: string | null; opener_credential: string | null; requested_at: string; expires_at: string; status: string }

function liveWindow(db: DB, windowId: string, want: "REQUESTED" | "OPEN", now: Date): EnrolmentRow {
  const w = db.prepare("SELECT * FROM second_channel_enrolments WHERE window_id = ?").get(windowId) as EnrolmentRow | undefined;
  if (!w) throw new Error(`no second-device enrolment window ${windowId}`);
  if (w.status !== want) throw new Error(`the enrolment window ${windowId} is ${w.status.toLowerCase()}${want === "OPEN" && w.status === "REQUESTED" ? ": the CFO's passkey has not opened it" : ""}; a window enrols one device, once`);
  if (secureTimes(db, now).expiry.getTime() >= Date.parse(w.expires_at)) throw new Error(`the enrolment window ${windowId} expired at ${w.expires_at}; ask for a new one`);
  return w;
}

/** Step 1: a person asks for a window. Answers what the CFO's passkey must sign to open it. */
export function requestSecondDeviceWindow(db: DB, actor: Actor, now = new Date(), nonce: Buffer = randomBytes(32)): { window_id: string; challenge: string; expires_at: string } {
  if (actor !== "human") throw new Error("only a person asks to enrol a second device; an agent or a tool never does");
  ensureSecondChannelTables(db);
  const n = nonce.toString("hex");
  const t = secureTimes(db, now).expiry;
  const w = { window_id: `W-${randomBytes(8).toString("hex")}`, expires_at: new Date(t.getTime() + ENROL_TTL_MS).toISOString() };
  db.transaction(() => {
    db.prepare("INSERT INTO second_channel_enrolments (window_id, open_nonce, requested_at, expires_at, status) VALUES (?, ?, ?, ?, 'REQUESTED')").run(w.window_id, n, t.toISOString(), w.expires_at);
    audit(db, "human", "second_channel.enrolment_requested", w.window_id, { expires_at: w.expires_at }, now);
  }).immediate();
  return { ...w, challenge: enrolmentChallenge(ENROL_OPEN_TAG, n) };
}

const OpenSchema = z.object({ windowId: z.string().regex(/^W-[0-9a-f]{16}$/), response: AssertionSchema });

/**
 * Step 2: the CFO's passkey opens the window: an active passkey, sealed when sealing is on, signs the window's open
 * challenge. Answers what the new device must sign to enrol in it. Refused and recorded otherwise.
 */
export function openSecondDeviceWindow(db: DB, input: unknown, actor: Actor, now = new Date(), nonce: Buffer = randomBytes(32)): { window_id: string; challenge: string; opened_by: string; expires_at: string } {
  if (actor !== "human") throw new Error("only a person's passkey opens a second-device enrolment window");
  ensureSecondChannelTables(db);
  const o = OpenSchema.parse(input);
  const response = o.response as unknown as AuthenticationResponseJSON;
  const out = db.transaction((): { window_id: string; challenge: string; opened_by: string; expires_at: string } | { refused: string } => {
    const w = liveWindow(db, o.windowId, "REQUESTED", now);
    const pk = passkeyById(db, response.id);
    if (!pk || pk.status !== "ACTIVE") return { refused: "the signing credential is not an active passkey that approves payments" };
    const sealed = sealRefusal(db, pk);
    if (sealed) return { refused: sealed };
    // A key of a model reported unsafe lets no other device in (src/passkey/modelStatus.ts).
    const unsafe = stoppedModelRefusal(db, pk.aaguid);
    if (unsafe) return { refused: unsafe };
    const v = verifyStoredSignature(response, w.open_nonce, { credential_id: pk.credential_id, public_key: pk.public_key, rp_id: pk.rp_id, origin: pk.origin }, { exact: enrolmentChallenge(ENROL_OPEN_TAG, w.open_nonce) });
    if (!v.ok) return { refused: v.reason };
    const person = personName(pk.label);
    const n = nonce.toString("hex");
    const u = db.prepare("UPDATE second_channel_enrolments SET status = 'OPEN', device_nonce = ?, opened_by = ?, opener_credential = ? WHERE window_id = ? AND status = 'REQUESTED'").run(n, person, pk.credential_id, w.window_id);
    if (u.changes !== 1) throw new Error(`the enrolment window ${w.window_id} was opened meanwhile`);
    audit(db, "human", "second_channel.enrolment_opened", w.window_id, { opened_by: person, credential: pk.credential_id.slice(0, 16), assertion_sha256: assertionSha256(response), expires_at: w.expires_at }, now);
    return { window_id: w.window_id, challenge: enrolmentChallenge(ENROL_DEVICE_TAG, n), opened_by: person, expires_at: w.expires_at };
  }).immediate();
  if ("refused" in out) {
    audit(db, "system", "second_channel.enrolment_refused", o.windowId, { step: "open", reason: out.refused.slice(0, 300) }, now);
    throw new Error(`the enrolment window is not opened: ${out.refused}`);
  }
  return out;
}

/**
 * Step 3: registers a second device's passkey and its Web Push subscription in a window the CFO's passkey opened. Only
 * a person does this; the device is that person's; the credential is no passkey or security key the ledger already holds
 * (a key that approves never also confirms); and the device signs the window's enrolment challenge with the very key it
 * registers. Sealed like a passkey (src/passkey/seal.ts) when a seal key is configured. The window is then used.
 */
export function registerSecondDevice(db: DB, input: unknown, actor: Actor, now = new Date()): DeviceRow {
  if (actor !== "human") throw new Error("only a person registers a second device; an agent or a tool never does");
  const d = DeviceSchema.parse(input);
  ensureSecondChannelTables(db);
  if (passkeyById(db, d.credentialId)) throw new Error("this credential is a passkey that approves payments; a second device confirms with a credential of its own");
  try {
    if (db.prepare("SELECT 1 FROM security_keys WHERE credential_id = ?").get(d.credentialId)) throw new Error("this credential is a security key that approves payments; a second device confirms with a credential of its own");
  } catch (e) { if ((e as Error).message.startsWith("this credential")) throw e; }
  const row: DeviceRow = { credential_id: d.credentialId, person: personName(d.person), label: d.label, public_key: d.publicKey, rp_id: d.rpId, origin: d.origin, push_json: d.push ? JSON.stringify(d.push) : null, enrolled_at: now.toISOString(), seal: null, status: "ACTIVE" };
  const key = enrolmentSealKey();
  if (key) row.seal = sealOf(key, sealFields(row));
  const response = d.response as unknown as AuthenticationResponseJSON;
  const out = db.transaction((): DeviceRow | { refused: string } => {
    const w = liveWindow(db, d.windowId, "OPEN", now);
    if (!w.opened_by || !w.device_nonce) throw new Error(`the enrolment window ${w.window_id} is not open`);
    // The key that opened the window may have been stopped since (src/passkey/modelStatus.ts).
    const unsafe = w.opener_credential ? stoppedModelRefusal(db, passkeyById(db, w.opener_credential)?.aaguid) : null;
    if (unsafe) return { refused: `the key that opened the window lets no device in any more: ${unsafe}` };
    if (row.person !== w.opened_by) return { refused: `the window was opened by ${w.opened_by}'s passkey, for ${w.opened_by}'s own second device, not ${row.person}'s` };
    const v = verifyStoredSignature(response, w.device_nonce, { credential_id: row.credential_id, public_key: row.public_key, rp_id: row.rp_id, origin: row.origin }, { exact: enrolmentChallenge(ENROL_DEVICE_TAG, w.device_nonce) });
    if (!v.ok) return { refused: `the new device did not sign the window's challenge with the key it registers: ${v.reason}` };
    const used = db.prepare("UPDATE second_channel_enrolments SET status = 'USED' WHERE window_id = ? AND status = 'OPEN'").run(w.window_id);
    if (used.changes !== 1) throw new Error(`the enrolment window ${w.window_id} was used meanwhile`);
    db.prepare("INSERT INTO second_channel_devices (credential_id, person, label, public_key, rp_id, origin, push_json, enrolled_at, seal, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')")
      .run(row.credential_id, row.person, row.label, row.public_key, row.rp_id, row.origin, row.push_json, row.enrolled_at, row.seal);
    audit(db, "human", "second_channel.device_registered", row.credential_id.slice(0, 16), { person: row.person, label: row.label, push: row.push_json !== null, window_id: w.window_id, opened_by: w.opened_by, sealed: row.seal !== null }, now);
    return row;
  }).immediate();
  if ("refused" in out) {
    audit(db, "system", "second_channel.enrolment_refused", d.windowId, { step: "register", reason: out.refused.slice(0, 300) }, now);
    throw new Error(`the second device is not registered: ${out.refused}`);
  }
  return out;
}

export function revokeSecondDevice(db: DB, credentialId: string, actor: Actor, now = new Date()): void {
  if (actor !== "human") throw new Error("only a person revokes a second device");
  ensureSecondChannelTables(db);
  db.transaction(() => {
    db.prepare("UPDATE second_channel_devices SET status = 'REVOKED' WHERE credential_id = ?").run(credentialId);
    audit(db, "human", "second_channel.device_revoked", credentialId.slice(0, 16), {}, now);
  }).immediate();
}

/** A device row that may confirm: active (when `live`), and sealed when sealing is on. */
function deviceKey(db: DB, credentialId: string, live: boolean): (PinnedKey & { person: string }) | string {
  ensureSecondChannelTables(db);
  const d = db.prepare("SELECT * FROM second_channel_devices WHERE credential_id = ?").get(credentialId) as DeviceRow | undefined;
  if (!d) return "the confirming credential is not a registered second device";
  if (live && d.status !== "ACTIVE") return "the second device that confirmed was revoked before the payment began";
  const key = enrolmentSealKey();
  if (key && d.seal !== sealOf(key, sealFields(d))) return "the second device's registration seal is missing or does not match";
  return { credential_id: d.credential_id, public_key: d.public_key, rp_id: d.rp_id, origin: d.origin, person: d.person };
}

// --- who already signed --------------------------------------------------------------------------------------------

/**
 * Every credential that signed this proposal's approval (passkeys and security keys), and the people who approved it:
 * each approving passkey with its account where the ledger records one (./samePeople.ts), and each name on the approval
 * that no such passkey stands for, with no account (so the name rule applies to it).
 */
function approvalSigners(db: DB, proposalId: string): { credentials: Set<string>; people: Signer[] } {
  const credentials = new Set<string>();
  for (const table of ["passkey_assertions", "security_key_assertions", "second_factors"]) {
    try {
      for (const r of db.prepare(`SELECT credential_id FROM ${table} WHERE proposal_id = ?`).all(proposalId) as { credential_id: string }[]) credentials.add(r.credential_id);
    } catch { /* no such table here */ }
  }
  const people: Signer[] = [];
  const keys: { credential_id: string; label: string }[] = [];
  try {
    for (const r of db.prepare("SELECT credential_id FROM passkey_assertions WHERE proposal_id = ?").all(proposalId) as { credential_id: string }[]) {
      const pk = passkeyById(db, r.credential_id);
      if (pk) keys.push({ credential_id: pk.credential_id, label: pk.label });
    }
  } catch { /* no such table here */ }
  try {
    for (const r of db.prepare("SELECT credential_id, person FROM cosignatures WHERE proposal_id = ?").all(proposalId) as { credential_id: string; person: string }[]) keys.push({ credential_id: r.credential_id, label: r.person });
  } catch { /* no cosignatures here */ }
  for (const k of keys) people.push(signerOf(db, k.credential_id, k.label));
  const a = db.prepare("SELECT approver FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { approver: string } | undefined;
  const names = (a?.approver ?? "").split(" + ").filter(Boolean).map((x) => personName(x));
  try {
    for (const r of db.prepare("SELECT approver FROM cosignatures WHERE proposal_id = ?").all(proposalId) as { approver: string }[]) names.push(personName(r.approver));
  } catch { /* no cosignatures here */ }
  // A name a signing key of that name stands for is that key's person (its account, where it has one); any other name
  // is kept with no account, so a confirmer of that name is refused.
  for (const n of names) if (!people.some((x) => samePerson(x.name, n))) people.push({ name: n, account: null });
  return { credentials, people };
}

/** The proposal whose confirmation counts for this one: a line of a signed batch is confirmed with its batch. */
const confirmedAs = (db: DB, proposalId: string): string => signedBatchOf(db, proposalId) ?? proposalId;

// --- opening a challenge and the signed notice ---------------------------------------------------------------------

export interface OpenedChallenge { proposal_id: string; terms_sha256: string; nonce: string; challenge: string; channel: Channel; expires_at: string }

/** A fresh nonce for an approved proposal that needs a second confirmation; each one is used once. */
export function openSecondChannel(db: DB, proposalId: string, channel: Channel, now = new Date(), nonce: Buffer = randomBytes(32)): OpenedChallenge {
  ensureSecondChannelTables(db);
  const p = db.prepare("SELECT proposal_id, kind, terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(proposalId) as { proposal_id: string; kind: string; terms_json: string; terms_sha256: string; status: string } | undefined;
  if (!p) throw new Error(`no proposal ${proposalId}`);
  if (p.status !== "APPROVED") throw new Error(`${proposalId} is ${p.status}; a second confirmation is asked for an approved payment`);
  if (!secondChannelNeeded(db, p)) throw new Error(`${proposalId} is below the company's threshold for a second confirmation`);
  const n = nonce.toString("hex");
  const t = secureTimes(db, now);
  const expires = new Date(t.expiry.getTime() + CONFIRM_TTL_MS).toISOString();
  db.transaction(() => {
    db.prepare("INSERT INTO second_channel_challenges (nonce, proposal_id, terms_sha256, channel, issued_at, expires_at, status) VALUES (?, ?, ?, ?, ?, ?, 'OPEN')")
      .run(n, proposalId, p.terms_sha256, channel, t.expiry.toISOString(), expires);
    audit(db, "system", "second_channel.opened", proposalId, { terms_sha256: p.terms_sha256, channel, expires_at: expires }, now);
  }).immediate();
  return { proposal_id: proposalId, terms_sha256: p.terms_sha256, nonce: n, challenge: confirmationChallenge(p.terms_sha256, n), channel, expires_at: expires };
}

export interface Notice { scheme: "purser/second-channel-notice/v1"; proposal_id: string; terms_sha256: string; nonce: string; expires_at: string; amount: string; currency: string; payee: string; account_last4: string | null }
export interface SignedNotice { notice: Notice; key_id: string; signature: string }

/** The notice the second device shows, from the signed terms: the same hash the CFO's passkey signed, and the nonce. */
export function noticeOf(db: DB, c: OpenedChallenge): Notice {
  const p = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(c.proposal_id) as { terms_json: string };
  const t = JSON.parse(p.terms_json) as Record<string, unknown>;
  if (termsHash(t as Terms) !== c.terms_sha256) throw new Error(`${c.proposal_id}'s terms no longer hash to ${c.terms_sha256.slice(0, 16)}…; no notice is sent`);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const acct = (str(t.iban_last4) || str(t.account)).replace(/[^A-Za-z0-9]/g, "");
  const totals = t.kind === BATCH_KIND ? Object.entries((t.totals ?? {}) as Record<string, string>) : [];
  return {
    scheme: "purser/second-channel-notice/v1", proposal_id: c.proposal_id, terms_sha256: c.terms_sha256, nonce: c.nonce, expires_at: c.expires_at,
    amount: totals.length ? totals.map(([cur, v]) => `${cur} ${v}`).join(" + ") : str(t.amount) || str(t.buy_amount),
    currency: totals.length ? "" : str(t.currency) || str(t.buy_currency),
    payee: (str(t.beneficiary_name) || str(t.vendor) || str(t.payee) || (totals.length ? "a batch" : "the payee")).slice(0, 120),
    account_last4: acct.length >= 4 ? acct.slice(-4) : null,
  };
}

const canonical = (n: Notice): Uint8Array => new TextEncoder().encode(JSON.stringify(n, Object.keys(n).sort()));

/** Signs a notice with Purser's notice key (Ed25519, 32-byte seed); the device pins the public key and checks it. */
export function signNotice(n: Notice, seed: Uint8Array): SignedNotice {
  const pub = ed25519.getPublicKey(seed);
  return { notice: n, key_id: createHash("sha256").update(pub).digest("hex").slice(0, 16), signature: Buffer.from(ed25519.sign(canonical(n), seed)).toString("base64url") };
}

/** The device's check of a notice: the pinned key signed exactly this notice. */
export function verifyNotice(s: SignedNotice, publicKey: Uint8Array): boolean {
  try { return ed25519.verify(Buffer.from(s.signature, "base64url"), canonical(s.notice), publicKey, { zip215: false }); } catch { return false; }
}

/** How a notice reaches a device: worker/src/webPush.ts pushSender has this shape (status 201: sent). */
export type NoticeSend = (subscription: { endpoint: string; p256dh: string; auth: string }, payload: string) => Promise<number>;

/** What a wake-up push says: that a confirmation waits, and an opaque reference to fetch the notice by. Nothing else. */
export const WAKE_SCHEME = "purser/second-channel-wake/v1";
export interface Wake { type: typeof WAKE_SCHEME; title: string; body: string; ref: string }

/**
 * The opaque reference of a device challenge: SHA-256 over a tag and its nonce, 32 hex. It names the challenge to whoever
 * holds the push and reveals nothing of the nonce, the proposal or the terms; it opens the notice only while the challenge
 * is open (15 minutes), so a push recorded today and decrypted once P-256 falls points at nothing.
 */
export const noticeRef = (nonce: string): string => createHash("sha256").update("purser/second-channel-ref/v1\0").update(nonce, "utf8").digest("hex").slice(0, 32);

export function wakeOf(c: OpenedChallenge): Wake {
  return { type: WAKE_SCHEME, title: "A payment waits for your second confirmation", body: "Open Purser on this device to see the exact terms and confirm with your passkey.", ref: noticeRef(c.nonce) };
}

/**
 * The signed notice for an open device challenge, by the reference its wake-up push carried: what the second device
 * fetches over Purser's own TLS (hybrid X25519MLKEM768), never what a push carries. Throws for a reference that names no
 * open, unexpired device challenge (used, expired, a person's channel, or made up), and when the terms no longer hash.
 */
export function signedNoticeByRef(db: DB, ref: string, seed: Uint8Array, now = new Date()): SignedNotice {
  ensureSecondChannelTables(db);
  if (!/^[0-9a-f]{32}$/.test(ref)) throw new Error("not a notice reference");
  const want = Buffer.from(ref, "hex");
  const rows = db.prepare("SELECT nonce, proposal_id, terms_sha256, channel, expires_at FROM second_channel_challenges WHERE status = 'OPEN' AND channel = 'device'").all() as { nonce: string; proposal_id: string; terms_sha256: string; channel: Channel; expires_at: string }[];
  const row = rows.find((r) => timingSafeEqual(Buffer.from(noticeRef(r.nonce), "hex"), want));
  if (!row) throw new Error("no open second-device challenge has this reference (used, expired or unknown): no notice");
  if (Date.parse(row.expires_at) <= now.getTime()) throw new Error("this second-device challenge expired: no notice");
  const c: OpenedChallenge = { proposal_id: row.proposal_id, terms_sha256: row.terms_sha256, nonce: row.nonce, challenge: confirmationChallenge(row.terms_sha256, row.nonce), channel: row.channel, expires_at: row.expires_at };
  return signNotice(noticeOf(db, c), seed);
}

/**
 * Opens a device challenge and wakes every active second device with a push subscription: the push carries the wake-up
 * (wakeOf) and nothing of the terms, checked by pushPayloadRefusal against the notice's own amount, payee and account
 * before anything is sent (a refusal sends nothing and throws). The device then fetches the signed notice by its
 * reference (signedNoticeByRef) over Purser's TLS.
 */
export async function notifySecondDevices(db: DB, proposalId: string, deps: { send: NoticeSend; seed: Uint8Array; now?: Date }): Promise<{ challenge: OpenedChallenge; sent: number[] }> {
  const now = deps.now ?? new Date();
  const c = openSecondChannel(db, proposalId, "device", now);
  const notice = noticeOf(db, c);
  const payload = JSON.stringify(wakeOf(c));
  const refused = pushPayloadRefusal(payload, [notice.amount, notice.payee, notice.account_last4, c.terms_sha256, c.nonce, proposalId]);
  if (refused) throw new Error(`no push sent for ${proposalId}: ${refused}`);
  const devices = db.prepare("SELECT push_json FROM second_channel_devices WHERE status = 'ACTIVE' AND push_json IS NOT NULL").all() as { push_json: string }[];
  const sent: number[] = [];
  for (const d of devices) {
    const s = PushSchema.parse(JSON.parse(d.push_json));
    sent.push(await deps.send({ endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth }, payload));
  }
  return { challenge: c, sent };
}

// --- the confirmation ----------------------------------------------------------------------------------------------

const ConfirmSchema = z.object({ nonce: z.string().regex(HEX64), response: AssertionSchema });

/**
 * Why this confirmation does not count for this proposal now, or null: the checks of the guard and of confirm alike.
 * `signedAt`: when a stored one was recorded; one made before its key's model was reported unsafe stands.
 */
function confirmationProblem(db: DB, c: { proposal_id: string; terms_sha256: string; nonce: string; channel: Channel; credential_id: string; response: AuthenticationResponseJSON; signedAt?: string }, live: boolean): { problem: string } | { person: string } {
  const signers = approvalSigners(db, c.proposal_id);
  if (signers.credentials.has(c.credential_id)) return { problem: "the credential that approved the payment cannot also confirm it: the second channel is another device or another person" };
  let key: PinnedKey & { person: string };
  if (c.channel === "device") {
    const k = deviceKey(db, c.credential_id, live);
    if (typeof k === "string") return { problem: k };
    if (passkeyById(db, c.credential_id)) return { problem: "a passkey that approves payments is not a second device" };
    key = k;
  } else {
    const pk = passkeyById(db, c.credential_id);
    if (!pk) return { problem: "the confirming credential is not an enrolled passkey of a second approver" };
    if (live && pk.status !== "ACTIVE") return { problem: "the second approver's passkey was revoked before the payment began" };
    const sealed = sealRefusal(db, pk);
    if (sealed) return { problem: sealed };
    const unsafe = live ? stoppedModelRefusal(db, pk.aaguid, c.signedAt) : null;
    if (unsafe) return { problem: unsafe };
    const person = personName(pk.label);
    // Another person: neither the same account nor the same name as an approver (./samePeople.ts).
    const me = signerOf(db, pk.credential_id, pk.label);
    if (signers.people.some((x) => sameSigner(x, me))) return { problem: `${person} approved this payment${me.account !== null && signers.people.some((x) => x.account === me.account && !samePerson(x.name, person)) ? " (with another key of the same account)" : ""}; a second approver is another person (four eyes)` };
    key = { credential_id: pk.credential_id, public_key: pk.public_key, rp_id: pk.rp_id, origin: pk.origin, person };
  }
  const v = verifyStoredSignature(c.response, c.terms_sha256, key, { exact: confirmationChallenge(c.terms_sha256, c.nonce) });
  return v.ok ? { person: key.person } : { problem: v.reason };
}

/**
 * Records a second confirmation: the nonce is one Purser issued for this proposal, still open and not expired on the
 * secure clock, for the terms as they stand now; the assertion verifies over the confirmation challenge with a
 * registered second device or another approver's passkey, never a credential that approved. The nonce is then used.
 */
export function confirmSecondChannel(db: DB, input: unknown, now = new Date()): { proposal_id: string; channel: Channel; person: string } {
  ensureSecondChannelTables(db);
  const parsed = ConfirmSchema.parse(input);
  const response = parsed.response as unknown as AuthenticationResponseJSON;
  const out = db.transaction((): { proposal_id: string; channel: Channel; person: string } | { refused: string; proposal_id: string; terms_sha256: string; channel: Channel } => {
    const ch = db.prepare("SELECT * FROM second_channel_challenges WHERE nonce = ?").get(parsed.nonce) as { nonce: string; proposal_id: string; terms_sha256: string; channel: Channel; expires_at: string; status: string } | undefined;
    if (!ch) throw new Error("this confirmation answers no challenge Purser issued");
    if (ch.status !== "OPEN") throw new Error("this challenge was already used: a confirmation is never replayed");
    if (secureTimes(db, now).expiry.getTime() >= Date.parse(ch.expires_at)) throw new Error(`this challenge expired at ${ch.expires_at}; ask for a new one`);
    const p = db.prepare("SELECT terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(ch.proposal_id) as { terms_json: string; terms_sha256: string; status: string } | undefined;
    if (!p || p.status !== "APPROVED") throw new Error(`${ch.proposal_id} is not an approved payment waiting to run`);
    if (p.terms_sha256 !== ch.terms_sha256 || termsHash(JSON.parse(p.terms_json) as Terms) !== ch.terms_sha256) throw new Error(`${ch.proposal_id}'s terms changed since the challenge was issued; nothing is confirmed`);
    const sha = assertionSha256(response);
    if (db.prepare("SELECT 1 FROM second_channel_confirmations WHERE assertion_sha256 = ?").get(sha)) throw new Error("this assertion was already recorded: a confirmation is never replayed");
    const r = confirmationProblem(db, { proposal_id: ch.proposal_id, terms_sha256: ch.terms_sha256, nonce: ch.nonce, channel: ch.channel, credential_id: response.id, response }, true);
    if ("problem" in r) return { refused: r.problem, proposal_id: ch.proposal_id, terms_sha256: ch.terms_sha256, channel: ch.channel };
    const used = db.prepare("UPDATE second_channel_challenges SET status = 'USED' WHERE nonce = ? AND status = 'OPEN'").run(ch.nonce);
    if (used.changes !== 1) throw new Error("this challenge was already used: a confirmation is never replayed");
    db.prepare("INSERT INTO second_channel_confirmations (nonce, proposal_id, terms_sha256, channel, credential_id, person, assertion_sha256, assertion_json, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(ch.nonce, ch.proposal_id, ch.terms_sha256, ch.channel, response.id, r.person, sha, JSON.stringify(response), now.toISOString());
    audit(db, "human", "second_channel.confirmed", ch.proposal_id, { terms_sha256: ch.terms_sha256, channel: ch.channel, person: r.person, assertion_sha256: sha }, now);
    return { proposal_id: ch.proposal_id, channel: ch.channel, person: r.person };
  }).immediate();
  if ("refused" in out) {
    // Recorded in its own transaction, so the refusal survives the error thrown here; the challenge stays open.
    audit(db, "system", "second_channel.refused", out.proposal_id, { terms_sha256: out.terms_sha256, channel: out.channel, reason: out.refused.slice(0, 300) }, now);
    throw new Error(`second confirmation refused: ${out.refused}`);
  }
  return out;
}

/**
 * The execution guard's check (src/policy/approvals.ts): why this proposal may not begin for want of a second
 * confirmation, or null. Re-verifies the stored confirmation over the challenge recomputed from the terms hash and its
 * nonce, with the key as registered, and the rules of confirm again (another credential, another person, still active).
 */
export function secondChannelRefusal(db: DB, proposalId: string, live = true): string | null {
  const target = confirmedAs(db, proposalId);
  const p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(target) as { kind: string; terms_json: string; terms_sha256: string } | undefined;
  if (!p || !secondChannelNeeded(db, p)) return null;
  const threshold = secondChannelThreshold(db)!;
  let rows: { nonce: string; terms_sha256: string; channel: Channel; credential_id: string; assertion_sha256: string; assertion_json: string; verified_at: string }[] = [];
  try {
    rows = db.prepare("SELECT nonce, terms_sha256, channel, credential_id, assertion_sha256, assertion_json, verified_at FROM second_channel_confirmations WHERE proposal_id = ? AND terms_sha256 = ?").all(target, p.terms_sha256) as typeof rows;
  } catch { rows = []; }
  let problem: string | null = null;
  for (const r of rows) {
    let response: AuthenticationResponseJSON;
    try { response = JSON.parse(r.assertion_json) as AuthenticationResponseJSON; } catch { problem ??= "the stored confirmation cannot be read"; continue; }
    if (assertionSha256(response) !== r.assertion_sha256 || response.id !== r.credential_id) { problem ??= "the stored confirmation was changed"; continue; }
    const v = confirmationProblem(db, { proposal_id: target, terms_sha256: p.terms_sha256, nonce: r.nonce, channel: r.channel, credential_id: r.credential_id, response, signedAt: r.verified_at }, live);
    if ("person" in v) return null;
    problem ??= v.problem;
  }
  return `${SECOND_CHANNEL_REFUSED}: ${target} is at or above the company's threshold for a second confirmation (EUR ${(threshold / 100).toFixed(2)}) and ${rows.length ? `no stored confirmation verifies over its exact terms (${problem})` : "has none"}: confirm it on the second device, or by a second approver; nothing is paid before then`;
}
