// The post-quantum leg of an approval (4 Dec): an ML-DSA-65 WebAuthn credential (COSE alg -49, RFC 9964) made by the
// Purser PQ Authenticator (pq-authenticator/, a browser extension), bound to a person's hardware passkey and never an
// approval key on its own. Owner's rule: the post-quantum passkey must be stronger than the chip passkey, never weaker.
// So, once a company has bound one:
//
//   - an approval needs BOTH signatures over the same challenge, SHA-256("purser/approve/v1" ‖ terms_sha256): the
//     hardware passkey's (ES256 today, unchanged) and its bound ML-DSA leg's. ES256 alone is refused (no downgrade);
//     ML-DSA alone is refused too (the leg is not in the passkeys table, so it approves nothing by itself);
//   - the execution guard (src/policy/signedApproval.ts) re-verifies the stored ML-DSA signature over the exact terms
//     beside the ES256 one, before any transfer;
//   - the two keys are bound to each other at enrolment: both sign one hash naming both, pqBindHash(hardware id, leg id,
//     SHA-256 of the leg's SubjectPublicKeyInfo), under the approval tag. A stolen ML-DSA key cannot be paired with
//     another passkey (its binding names this hardware key), and another ML-DSA key cannot be paired with this passkey
//     without an active leg vouching for it (vouch, below);
//   - a leg is removed only with its own signature (pqRevokeHash); the requirement itself is never lifted: it is read
//     from the audit log too, so deleting the policy row from the database does not lift it.
//
// The leg says how its user verification was done, inside the signed authenticator data (authenticator extension
// "purser-uv": "prf", the platform passkey's PRF output unwrapped the key; "pin", a local PIN did). A PIN is weaker (a
// copied browser profile can be guessed offline), so it counts only where the CFO's signed policy allows it
// (approval.pq_pin_fallback "on", src/policy/pqPolicyRule.ts; 4 Dec review, L1). Test money only.
//
// 4 Dec review, M1: the requirement is the company's policy (approval.pq_required: on for a new company, otherwise a
// CFO-signed policy change), in force from its first leg; binding a leg no longer switches it on by itself. A passkey
// that stops takes its legs with it (./pqLegRevoke.ts), every leg's binding and revocation is in the company's key log
// where it is on, and a lost leg is recovered with a cooling-off (two people, or the only one there is: ./pqLegRecovery.ts), never by lifting
// the requirement.

import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import { audit } from "../audit/log.js";
import { secureRandomB64u, secureRandomHex } from "../crypto/random.js";
import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { passkeyById, spkiSha256OfCose, type EnrolmentWindow, type PasskeyRow } from "./ledger.js";
import { coseAlgName, isAkpKey } from "./mlDsa.js";
import { pqLegWithBrowserConfirmedRefusal } from "../policy/browserConfirmed.js";
import { appEnclaveRefusal } from "./appEnclaveCheck.js";
import { APP_ENCLAVE_AAGUID, carriesPrfOutput, PURSER_KEY_CARDPUTER_AAGUID, PURSER_KEY_EMULATOR_AAGUID, PURSER_KEY_SOLO2_AAGUID, pqAsked, pqLargeAbove, pqRequired, PQ_PRF_WORKER_AAGUID, PRF_OUTPUT_SENT, PURSER_PQ_AAGUIDS, uvMethodOf, uvRefusal, type PqLegRow } from "./pqLegGuard.js";
import { assertionSha256, verifyApprovalSignature, verifyEnrolmentResponse } from "./webauthn.js";
import type { MdsBlob } from "./mds.js";
import { stoppedModelRefusal } from "./modelStatus.js";
import { attestationCheck, legAttestationRequired, recordAttestation, securityKeyLegLabel } from "./pqSecurityKeyLeg.js";
import { logLegEnrolment } from "../keylog/hooks.js";
import { keyLogLegBindRefusal, keyLogLegNotCfos } from "../keylog/log.js";
import { secureTimes } from "../time/secureClock.js";
import { pqPolicyOn } from "./pqLegGuard.js";
import { usableLegRecovery, useLegRecovery } from "./pqLegRecovery.js";
import { revokeLegRow, revokeLegsOfPasskey } from "./pqLegRevoke.js";
import { takeCounter } from "./counter.js";

/** The Purser PQ Authenticator's AAGUID (pq-authenticator/src/core/webauthn.ts; test/pq-authenticator-core.test.ts holds them equal). */
export const PQ_AUTHENTICATOR_AAGUID = PURSER_PQ_AAGUIDS[0]!;
/** What the console calls such a credential. */
export const PQ_LEG_LABEL = "post-quantum passkey (ML-DSA-65, Purser PQ Authenticator)";
/** A credential whose key the native PQ key host holds sealed in the TPM (pq-authenticator/src/core/keyHost.ts KEY_HOST_AAGUID). */
export const PQ_KEY_HOST_AAGUID = PURSER_PQ_AAGUIDS[1]!;
export const PQ_KEY_HOST_LABEL = "post-quantum passkey (ML-DSA-65, hardware-sealed (TPM), Purser PQ key host)";
export { hybridPolicyOf, pqAsked, pqLargeOffer, pqRequired, PQ_PRF_WORKER_AAGUID, type PqLegRow } from "./pqLegGuard.js";
/** What the console calls the default kind of leg (4 Dec): an ML-DSA key in the console's own worker, unlocked by the passkey's PRF. */
export const PQ_PRF_LEG_LABEL = "hybrid post-quantum approval (passkey + ML-DSA-87, unlocked by the passkey's PRF)";
/** What the console calls a passkey with no leg. */
export const CLASSICAL_LABEL = "classical (no post-quantum leg)";
/** A key Purser's iOS app made in the Secure Enclave behind biometry, bound through Apple App Attest (src/passkey/appEnclave.ts). */
export const APP_ENCLAVE_LABEL = "post-quantum passkey (ML-DSA-65, Secure Enclave, Purser app attested by Apple App Attest)";
export { APP_ENCLAVE_AAGUID, PURSER_KEY_CARDPUTER_AAGUID, PURSER_KEY_EMULATOR_AAGUID, PURSER_KEY_SOLO2_AAGUID } from "./pqLegGuard.js";
/** The Purser Key firmware on its development devices, and what the console calls them (self-asserted). */
export const PURSER_KEY_DEV_LABELS: Readonly<Record<string, string>> = {
  [PURSER_KEY_CARDPUTER_AAGUID]: "Purser Key (Cardputer, dev kit)",
  [PURSER_KEY_SOLO2_AAGUID]: "Purser Key (Solo 2 Hacker, dev)",
};
const WINDOW_MS = 10 * 60 * 1000;

/** What both keys sign to bind them: the hardware key's id, the leg's id and the SHA-256 of the leg's SPKI. */
export function pqBindHash(partnerCredentialId: string, pqCredentialId: string, pqSpkiSha256: string): string {
  return sha256Hex(`purser.pq-leg.bind/v1\n${partnerCredentialId}\n${pqCredentialId}\n${pqSpkiSha256}`);
}
/** What a leg signs to be removed. */
export function pqRevokeHash(pqCredentialId: string): string {
  return sha256Hex(`purser.pq-leg.revoke/v1\n${pqCredentialId}`);
}

export function ensurePqLegTables(db: DB): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS pq_legs (
  credential_id TEXT PRIMARY KEY,
  partner_credential_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  spki_sha256 TEXT NOT NULL,
  alg INTEGER NOT NULL,
  aaguid TEXT,
  counter INTEGER NOT NULL DEFAULT 0,
  rp_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  label TEXT NOT NULL,
  binding_json TEXT NOT NULL,
  enrolled_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED')),
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS pq_leg_windows (
  window_id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  user_id TEXT NOT NULL,
  partner_credential_id TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'USED', 'CLOSED'))
);
CREATE TABLE IF NOT EXISTS pq_leg_assertions (
  assertion_sha256 TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  partner_credential_id TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL,
  assertion_json TEXT NOT NULL,
  counter INTEGER NOT NULL,
  uv TEXT NOT NULL,
  verified_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pq_policy (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  at TEXT NOT NULL
);
-- The default kind of leg (the console's worker, PQ_PRF_WORKER_AAGUID): its ML-DSA seed, wrapped with AES-256-GCM under
-- a key only the hardware passkey's PRF output gives (src/passkey/pqClient.ts). The engine cannot unwrap it; it keeps it
-- so every device of that passkey can sign. Never the seed, never the PRF output.
CREATE TABLE IF NOT EXISTS pq_leg_wraps (
  credential_id TEXT PRIMARY KEY,
  partner_credential_id TEXT NOT NULL,
  company_id TEXT NOT NULL,
  alg INTEGER NOT NULL,
  version INTEGER NOT NULL,
  wrapped_seed TEXT NOT NULL,
  iv TEXT NOT NULL
);`);
}

export function activeLegOf(db: DB, partnerCredentialId: string): PqLegRow | null {
  ensurePqLegTables(db);
  return (db.prepare("SELECT * FROM pq_legs WHERE partner_credential_id = ? AND status = 'ACTIVE' ORDER BY enrolled_at DESC LIMIT 1").get(partnerCredentialId) as PqLegRow | undefined) ?? null;
}

export function legById(db: DB, credentialId: string): PqLegRow | null {
  ensurePqLegTables(db);
  return (db.prepare("SELECT * FROM pq_legs WHERE credential_id = ?").get(credentialId) as PqLegRow | undefined) ?? null;
}

/** Every active leg (for the console): id, the hardware key it is bound to, and its label. */
export function activeLegs(db: DB): { credential_id: string; partner_credential_id: string; label: string; alg: string; aaguid: string | null; enrolled_at: string }[] {
  ensurePqLegTables(db);
  return (db.prepare("SELECT credential_id, partner_credential_id, alg, aaguid, enrolled_at FROM pq_legs WHERE status = 'ACTIVE' ORDER BY enrolled_at").all() as { credential_id: string; partner_credential_id: string; alg: number; aaguid: string | null; enrolled_at: string }[])
    .map((r) => ({ ...r, alg: coseAlgName(r.alg), label: legLabel(r) }));
}

/** The console's name for a leg: the Purser PQ Authenticator's by its AAGUID, else the algorithm alone. */
export function legLabel(r: { alg: number; aaguid: string | null }): string {
  // Self-asserted (attestation "none"): the label says what the authenticator claims, the signed purser-uv says how it unlocked.
  if (r.alg === -49 && r.aaguid === APP_ENCLAVE_AAGUID) return APP_ENCLAVE_LABEL;
  if (r.alg === -49 && r.aaguid === PQ_KEY_HOST_AAGUID) return PQ_KEY_HOST_LABEL;
  if (r.alg === -50 && r.aaguid === PQ_KEY_HOST_AAGUID) return PQ_KEY_HOST_LABEL.replace("ML-DSA-65", "ML-DSA-87");
  if (r.aaguid === PQ_AUTHENTICATOR_AAGUID && (r.alg === -49 || r.alg === -50)) return PQ_LEG_LABEL.replace("ML-DSA-65", coseAlgName(r.alg));
  if (r.aaguid === PQ_PRF_WORKER_AAGUID && (r.alg === -49 || r.alg === -50)) return PQ_PRF_LEG_LABEL.replace("ML-DSA-87", coseAlgName(r.alg));
  if (r.aaguid === PURSER_KEY_EMULATOR_AAGUID && (r.alg === -49 || r.alg === -50)) return `post-quantum passkey (${coseAlgName(r.alg)}, Purser Key emulator: software)`;
  const dev = PURSER_KEY_DEV_LABELS[r.aaguid ?? ""];
  if (dev && (r.alg === -49 || r.alg === -50)) return `post-quantum passkey (${coseAlgName(r.alg)}, ${dev})`;
  return `post-quantum passkey (${coseAlgName(r.alg)})`;
}

/** A leg as the passkey verifiers take it. */
const pinned = (l: PqLegRow): PasskeyRow => ({ credential_id: l.credential_id, public_key: l.public_key, counter: l.counter, transports: null, rp_id: l.rp_id, origin: l.origin, label: l.label, aaguid: l.aaguid, registration_json: "{}", enrolled_at: l.enrolled_at, status: l.status });

/**
 * Why no post-quantum leg may be bound to `partner` now by the company's key log (src/keylog/log.ts), or null (also with
 * the log off): where the log is on, the passkey must be one it holds active now and as a key the CFO stands behind
 * (keyLogLegBindRefusal). A key enrolled on an operator's word (cosigned, recovery, restart) binds no leg, cooled off or
 * not: so it neither turns hybrid approvals on nor holds the vouch every later leg needs. Nor does a passkey of a model
 * reported unsafe (./modelStatus.ts): it lets no other key in.
 */
function legPartnerRefusal(db: DB, partner: PasskeyRow, now: Date): string | null {
  const unsafe = stoppedModelRefusal(db, partner.aaguid);
  if (unsafe) return unsafe;
  const why = keyLogLegBindRefusal(db, partner, now.toISOString());
  return why ? `no post-quantum key is bound to a passkey the company's key log does not hold as the CFO's and active: ${why}` : null;
}

/** Why no leg can be bound to the approval key `credentialId` now, or null: for the choice of a person's key, and the page's words. */
export function legRefusal(db: DB, credentialId: string, now: Date): string | null {
  const pk = passkeyById(db, credentialId);
  return pk ? legPartnerRefusal(db, pk, now) : "no such approval key";
}

/**
 * The algorithms a leg is made with, in order of preference, as the window advertises them (pubKeyCredParams): ML-DSA-65
 * (COSE -49, RFC 9964) first, the one a native authenticator implements (a security key, a password manager's
 * post-quantum passkey), then ML-DSA-87 (-50). Never a classical one: the leg must be post-quantum (finishPqLeg).
 * A native authenticator needs no Purser extension: it is verified as every leg is (attestation "none" or, for a
 * security key, its FIDO metadata; the UV flag; an AKP key), and where it says nothing in "purser-uv", its UV flag is its
 * user verification (src/passkey/pqLegGuard.ts uvRefusal). It must stay on its device (no BE), as every leg but the
 * console's own.
 */
export const PQ_LEG_ALGORITHMS = [-49, -50] as const;

/** Opens a window to bind a leg to the hardware passkey `partner` (an active approval key). `recovered`: a recovery is over, so no vouch is needed. */
export function startPqLeg(db: DB, a: { partner: string; rpId: string; origin: string }, now = new Date()): { challenge: string; user_id: string; exclude: string[]; vouch_keys: string[]; recovered?: true; pub_key_cred_params: { type: "public-key"; alg: number }[] } {
  ensurePqLegTables(db);
  const pk = passkeyById(db, a.partner);
  if (!pk || pk.status !== "ACTIVE") throw new Error("bind the post-quantum key to an active approval passkey of yours (add your passkey first)");
  const logged = legPartnerRefusal(db, pk, now);
  if (logged) throw new Error(logged);
  if (isAkpKeyB64(pk.public_key)) throw new Error("this approval key is already post-quantum (ML-DSA): it needs no second leg");
  db.prepare("UPDATE pq_leg_windows SET status = 'CLOSED' WHERE status = 'OPEN' AND partner_credential_id = ?").run(a.partner);
  // On the secure clock, as every other window (4 Dec review): a clock set back does not keep a window open longer.
  const at = secureTimes(db, now).expiry;
  const w = { window_id: `Q-${secureRandomHex(4)}`, challenge: secureRandomB64u(32), user_id: secureRandomB64u(16), partner_credential_id: a.partner, rp_id: a.rpId, origin: a.origin, opened_at: at.toISOString(), expires_at: new Date(at.getTime() + WINDOW_MS).toISOString() };
  db.prepare("INSERT INTO pq_leg_windows (window_id, challenge, user_id, partner_credential_id, rp_id, origin, opened_at, expires_at, status) VALUES (@window_id, @challenge, @user_id, @partner_credential_id, @rp_id, @origin, @opened_at, @expires_at, 'OPEN')").run(w);
  // Only the legs: an authenticator that also holds the passkey (a security key with both algorithms) may make the leg.
  const exclude = (db.prepare("SELECT credential_id FROM pq_legs WHERE status = 'ACTIVE'").all() as { credential_id: string }[]).map((r) => r.credential_id);
  const notCfos = keyLogLegNotCfos(db);
  const vouch = (db.prepare("SELECT credential_id, partner_credential_id FROM pq_legs WHERE status = 'ACTIVE' ORDER BY enrolled_at").all() as { credential_id: string; partner_credential_id: string }[])
    .filter((r) => !notCfos?.(r.credential_id, r.partner_credential_id)).map((r) => r.credential_id);
  return { challenge: w.challenge, user_id: w.user_id, exclude, vouch_keys: vouch, ...(usableLegRecovery(db, a.partner, now) ? { recovered: true as const } : {}), pub_key_cred_params: PQ_LEG_ALGORITHMS.map((alg) => ({ type: "public-key" as const, alg })) };
}

function isAkpKeyB64(publicKey: string): boolean {
  try {
    return isAkpKey(isoCBOR.decodeFirst<Map<number, unknown>>(isoBase64URL.toBuffer(publicKey)));
  } catch {
    return false;
  }
}

export type PqLegFinished = { ok: true; credential_id: string; partner_credential_id: string; label: string; replaced: string | null } | { ok: false; reason: string };

/**
 * Binds the new leg: its registration verifies against the open window (attestation "none", user verified, an ML-DSA
 * key exactly as RFC 9964 has it); the hardware key and the new leg both sign pqBindHash(hardware, leg, SPKI hash);
 * and while any leg is active in the company, an active leg also signs that hash (vouch): a stolen or new hardware key
 * alone cannot swap in a post-quantum key of its own. A leg the same hardware key had is replaced only when that very
 * leg vouches (its own signature removes it).
 */
export async function finishPqLeg(db: DB, a: { partner: string; credential: unknown; partner_binding: unknown; pq_binding: unknown; vouch?: unknown; wrap?: unknown; attestation?: { mds: MdsBlob } }, now = new Date()): Promise<PqLegFinished> {
  ensurePqLegTables(db);
  const w = openLegWindow(db, a.partner, now);
  if (!w) return { ok: false, reason: "no post-quantum key binding is open; start again" };
  const partner = passkeyById(db, a.partner);
  if (!partner || partner.status !== "ACTIVE") return { ok: false, reason: "the approval passkey to bind to is not active" };
  const r = a.credential as RegistrationResponseJSON;
  if (!r || typeof r !== "object" || typeof r.id !== "string") return { ok: false, reason: "malformed credential" };
  if ([a.credential, a.partner_binding, a.pq_binding, a.vouch].some(carriesPrfOutput)) return { ok: false, reason: PRF_OUTPUT_SENT };
  // A hardware security key (leg kind "security-key", ./pqSecurityKeyLeg.ts): its attestation checked against the FIDO
  // Metadata Service. Where the company requires attestation, a leg without one is refused.
  const attested = a.attestation ? attestationCheck(a.attestation.mds, now) : null;
  if (!attested && legAttestationRequired(db)) return { ok: false, reason: "this company binds only an attested post-quantum security key (FIDO Metadata Service): a key with no verified attestation is refused" };
  if (attested && r.authenticatorAttachment !== "cross-platform") return { ok: false, reason: "a post-quantum security key is one you plug in or hold to the phone (USB or NFC), not a platform authenticator" };
  const v = await verifyEnrolmentResponse(r, { ...w, code_sha256: "", status: "OPEN" }, attested ? { attestation: attested.check } : {});
  if (!v.ok) return { ok: false, reason: `the post-quantum key did not verify (${v.reason})` };
  if (!isAkpKeyB64(v.publicKey)) return { ok: false, reason: "the second leg must be a post-quantum (ML-DSA) key: this one is not" };
  const proved = attested?.proved() ?? null;
  if (attested && !proved) return { ok: false, reason: "the security key's attestation was not checked" };
  // The console's worker leg (PQ_PRF_WORKER_AAGUID) is on every device of its passkey by design: its seed is wrapped
  // under the passkey's PRF output and kept here, so it can be no more synced than the passkey itself. It must come
  // with that wrapped seed, for this passkey and this company, and say it unlocked with the PRF. Any other leg must
  // stay on its device, as before.
  const prfWorker = v.aaguid === PQ_PRF_WORKER_AAGUID;
  const wrap = prfWorker ? wrapOf(a.wrap, a.partner, pqCompanyId(db, now)) : null;
  if (prfWorker && typeof wrap === "string") return { ok: false, reason: wrap };
  if (prfWorker && uvMethodOf(authDataOf(a.pq_binding)) !== "prf") return { ok: false, reason: "the console's post-quantum key says it unlocks with the passkey's PRF (purser-uv prf); this binding does not" };
  if (!prfWorker && a.wrap !== undefined) return { ok: false, reason: "a wrapped seed is kept only for the console's own post-quantum key" };
  if (v.backupEligible && !prfWorker) return { ok: false, reason: "the post-quantum leg must stay on this device (it says it can be synced)" };
  // Its AAGUID is self-asserted here (attestation "none"): the app's kind is bound only through App Attest.
  if (v.aaguid === APP_ENCLAVE_AAGUID) return { ok: false, reason: "a key of Purser's iOS app is bound only through Apple App Attest (src/passkey/appEnclave.ts), not as a WebAuthn credential" };
  if (passkeyById(db, v.credentialId) || legById(db, v.credentialId)) return { ok: false, reason: "this credential is already registered" };
  // The browser's payment dialog cannot carry a leg's signature: not while the company requires it (src/policy/browserConfirmed.ts).
  const spcFirst = pqLegWithBrowserConfirmedRefusal(db);
  if (spcFirst) return { ok: false, reason: spcFirst };
  const spki = spkiSha256OfCose(v.publicKey);
  const leg: PqLegRow = { credential_id: v.credentialId, partner_credential_id: a.partner, public_key: v.publicKey, spki_sha256: spki, alg: algOf(v.publicKey), aaguid: v.aaguid, counter: v.counter,
    rp_id: w.rp_id, origin: w.origin, label: partner.label, binding_json: "{}", enrolled_at: now.toISOString(), status: "ACTIVE", revoked_at: null };
  // The worker leg's wrapped seed is stored with it, in the same transaction (completeLegBinding's alsoStore).
  // A security key's verified attestation is recorded with it, in the same transaction.
  const storeWrap = wrap && typeof wrap !== "string" ? () => {
    db.prepare("INSERT INTO pq_leg_wraps (credential_id, partner_credential_id, company_id, alg, version, wrapped_seed, iv) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(leg.credential_id, a.partner, wrap.company_id, leg.alg, wrap.version, wrap.wrapped_seed, wrap.iv);
  } : null;
  const alsoStore = storeWrap || proved ? () => { storeWrap?.(); if (proved) recordAttestation(db, leg.credential_id, proved, now); } : undefined;
  const keyed = proved ? { label: securityKeyLegLabel(coseAlgName(leg.alg), proved), auditExtra: { kind: "security-key", mds_no: proved.mdsNo, attestation_root_sha256: proved.rootSha256 } } : {};
  return completeLegBinding(db, { window: w, partner, leg, partner_binding: a.partner_binding, pq_binding: a.pq_binding, vouch: a.vouch, ...(alsoStore ? { alsoStore } : {}), ...keyed }, now);
}

/** The newest open binding window of `partner`, while it lasts on the secure clock (never earlier than its verified floor). */
export function openLegWindow(db: DB, partner: string, now: Date): (EnrolmentWindow & { window_id: string; partner_credential_id: string }) | null {
  ensurePqLegTables(db);
  const w = db.prepare("SELECT * FROM pq_leg_windows WHERE partner_credential_id = ? AND status = 'OPEN' ORDER BY opened_at DESC LIMIT 1").get(partner) as (EnrolmentWindow & { window_id: string; partner_credential_id: string }) | undefined;
  return w && Date.parse(w.expires_at) > secureTimes(db, now).expiry.getTime() ? w : null;
}

/**
 * The binding every kind of leg goes through once its key is known (a WebAuthn registration above, or Apple App
 * Attest in src/passkey/appEnclave.ts): the hardware key and the new leg both sign pqBindHash(hardware, leg, SPKI hash)
 * (the leg verifying its user as every approval must), an active leg vouches while one is active, and the leg is
 * stored. `alsoStore` runs inside the same transaction (the app's attested key, beside its leg).
 */
export async function completeLegBinding(
  db: DB,
  a: { window: { window_id: string }; partner: PasskeyRow; leg: PqLegRow; partner_binding: unknown; pq_binding: unknown; vouch?: unknown; alsoStore?: () => void; auditExtra?: Record<string, unknown>; label?: string },
  now: Date,
): Promise<PqLegFinished> {
  const { leg, partner } = a;
  // Every kind of leg (a WebAuthn registration, Apple App Attest): the passkey must be active in the key log now.
  const logged = legPartnerRefusal(db, partner, now);
  if (logged) return { ok: false, reason: logged };
  const bind = pqBindHash(partner.credential_id, leg.credential_id, leg.spki_sha256);
  // The hardware key signs the binding (its counter moves forward).
  const hw = await verified(a.partner_binding as AuthenticationResponseJSON, bind, partner);
  if (!hw.ok) return { ok: false, reason: `the approval passkey's signature binding the post-quantum key does not verify (${hw.reason})` };
  if (credentialIdOf(a.partner_binding) !== partner.credential_id) return { ok: false, reason: "the binding was not signed by the approval passkey named" };
  // The new leg signs the same binding, verifying its user as every approval must.
  if (credentialIdOf(a.pq_binding) !== leg.credential_id) return { ok: false, reason: "the binding was not signed by the new post-quantum key" };
  const pq = await verified(a.pq_binding as AuthenticationResponseJSON, bind, pinned(leg), leg.counter);
  if (!pq.ok) return { ok: false, reason: `the post-quantum key's signature binding it to your passkey does not verify (${pq.reason})` };
  const uv = uvRefusal(db, authDataOf(a.pq_binding), leg.aaguid);
  if (uv) return { ok: false, reason: uv };
  // While a leg is active, a new one needs an active leg's signature over the same binding (or, for a replacement, the
  // replaced leg's own).
  // A leg rotated out but still in its overlap window (src/passkey/pqLegRotation.ts) is not a current leg: it vouches
  // for nothing and is replaced by nothing; only each passkey's newest active leg counts here.
  // A leg the key log positively shows bound to a key enrolled on an operator's word (one bound before such keys were
  // refused a leg) is no current leg here either: it vouches for nothing and gates no one's leg (keyLogLegNotCfos).
  const notCfos = keyLogLegNotCfos(db);
  const active = (db.prepare("SELECT * FROM pq_legs WHERE status = 'ACTIVE'").all() as PqLegRow[])
    .filter((l) => activeLegOf(db, l.partner_credential_id)?.credential_id === l.credential_id && !notCfos?.(l.credential_id, l.partner_credential_id));
  const own = active.find((l) => l.partner_credential_id === partner.credential_id) ?? null;
  let vouchedBy: string | null = null;
  let vouchCounter = 0;
  let recovered: string | null = null;
  // 4 Dec review (M1): once the company requires the leg, a leg binds without a vouch only as its first ever; after
  // that, with every leg gone or lost, only through a recovery (a cooling-off: ./pqLegRecovery.ts).
  const required = pqRequired(db) || pqLargeAbove(db) !== null;
  if (active.length || required) {
    const id = credentialIdOf(a.vouch);
    const by = id ? active.find((l) => l.credential_id === id) : undefined;
    const recovery = by ? null : usableLegRecovery(db, partner.credential_id, now);
    if (!by && !recovery) {
      const words = own ? "this passkey already has a post-quantum key: it is replaced only with that key's own signature (vouch)"
        : active.length ? "a post-quantum key is already active in this company: a new one needs an active post-quantum key's signature (vouch)"
        : "this company requires the post-quantum key and none is active to vouch for a new one";
      return { ok: false, reason: `${words}, or after a recovery that has waited its 72 hours` };
    }
    if (by) {
      if (own && by.credential_id !== own.credential_id) return { ok: false, reason: "this passkey's post-quantum key is replaced only with that key's own signature, not another's" };
      const vv = await verified(a.vouch as AuthenticationResponseJSON, bind, pinned(by));
      if (!vv.ok) return { ok: false, reason: `the vouching post-quantum key's signature does not verify (${vv.reason})` };
      const vuv = uvRefusal(db, authDataOf(a.vouch), by.aaguid);
      if (vuv) return { ok: false, reason: vuv };
      vouchedBy = by.credential_id;
      vouchCounter = vv.newCounter;
    } else recovered = recovery!.recovery_id;
  }
  leg.counter = pq.newCounter;
  leg.binding_json = JSON.stringify({ bind_sha256: bind, partner: a.partner_binding, pq: a.pq_binding, ...(a.vouch ? { vouch: a.vouch } : {}) });
  // Asked again at the commit, inside the write transaction: the key log may have revoked the passkey (or moved on)
  // while the signatures above were checked.
  const late = { why: null as string | null };
  db.transaction(() => {
    // So may the vouching key have been revoked, or either counter used: the writes decide (./counter.ts).
    late.why = legPartnerRefusal(db, partner, now) ?? (vouchedBy ? takeCounter(db, "pq_legs", vouchedBy, vouchCounter) : null)?.reason
      ?? takeCounter(db, "passkeys", partner.credential_id, hw.newCounter)?.reason ?? null;
    if (late.why) return;
    // The replaced leg stops, with its key-log entry; after a recovery, every leg this passkey still had (the lost one).
    if (recovered) revokeLegsOfPasskey(db, partner.credential_id, "veto", now);
    else if (own) revokeLegRow(db, own.credential_id, "own", now, { replacedInLog: true });
    db.prepare(`INSERT INTO pq_legs (credential_id, partner_credential_id, public_key, spki_sha256, alg, aaguid, counter, rp_id, origin, label, binding_json, enrolled_at, status)
      VALUES (@credential_id, @partner_credential_id, @public_key, @spki_sha256, @alg, @aaguid, @counter, @rp_id, @origin, @label, @binding_json, @enrolled_at, 'ACTIVE')`).run(leg);
    a.alsoStore?.();
    // No requirement is written here (4 Dec review, M1): the company's signed policy says whether its legs are required.
    db.prepare("UPDATE pq_leg_windows SET status = 'USED' WHERE window_id = ?").run(a.window.window_id);
    if (recovered) useLegRecovery(db, recovered, leg.credential_id, now);
    audit(db, "human", "pq_leg.enrolled", leg.credential_id, { partner: partner.credential_id, alg: coseAlgName(leg.alg), aaguid: leg.aaguid, spki_sha256: leg.spki_sha256, bind_sha256: bind, label: a.label ?? legLabel(leg), vouched_by: vouchedBy, recovered_by: recovered, replaced: own?.credential_id ?? null, requirement: pqPolicyOn(db) ? "on" : "off", ...(a.auditExtra ?? {}) }, now);
    // The company's key log (where it is on): the leg as bound, so its revocation is logged too.
    logLegEnrolment(db, { credential_id: leg.credential_id, public_key: leg.public_key, rp_id: leg.rp_id, origin: leg.origin, partner: partner.credential_id, replaces: recovered ? null : own?.credential_id ?? null }, now);
  })();
  if (late.why) return { ok: false, reason: late.why };
  return { ok: true, credential_id: leg.credential_id, partner_credential_id: partner.credential_id, label: a.label ?? legLabel(leg), replaced: own?.credential_id ?? null };
}

/** The company's id in every wrapping (made once, at random, the first time it is asked for). */
export function pqCompanyId(db: DB, now = new Date()): string {
  ensurePqLegTables(db);
  db.prepare("INSERT OR IGNORE INTO pq_policy (key, value, at) VALUES ('company_id', ?, ?)").run(`co_${secureRandomB64u(16)}`, now.toISOString());
  return (db.prepare("SELECT value FROM pq_policy WHERE key = 'company_id'").get() as { value: string }).value;
}

const B64U = /^[A-Za-z0-9_-]+$/;
/** The wrapped seed a worker leg comes with, checked for its shape, its passkey and its company; or why not. */
function wrapOf(w: unknown, partner: string, company: string): { company_id: string; version: number; wrapped_seed: string; iv: string } | string {
  const o = w as { company_id?: unknown; partner_credential_id?: unknown; version?: unknown; wrapped_seed?: unknown; iv?: unknown } | null;
  if (!o || typeof o !== "object") return "the console's post-quantum key comes with its seed wrapped under the passkey's PRF (wrap); none was sent";
  if (o.version !== 1 || typeof o.wrapped_seed !== "string" || typeof o.iv !== "string" || !B64U.test(o.wrapped_seed) || !B64U.test(o.iv)) return "the wrapped seed is not version 1 base64url";
  if (isoBase64URL.toBuffer(o.wrapped_seed).length !== 48 || isoBase64URL.toBuffer(o.iv).length !== 12) return "the wrapped seed is not a 32-byte seed under AES-256-GCM with a 96-bit IV";
  if (o.partner_credential_id !== partner || o.company_id !== company) return "the wrapped seed is for another passkey or another company";
  return { company_id: company, version: 1, wrapped_seed: o.wrapped_seed, iv: o.iv };
}

/**
 * What the page needs to sign with a worker leg of these passkeys: the leg's id and the wrapped seed, which only that
 * passkey's PRF output opens. Never a seed: the engine has none.
 */
export function legWraps(db: DB, partnerIds: string[], now = new Date()): { company_id: string; legs: { credential_id: string; partner_credential_id: string; company_id: string; alg: number; version: number; wrapped_seed: string; iv: string }[] } {
  const company = pqCompanyId(db, now);
  const legs = partnerIds.map((p) => activeLegOf(db, p)).filter((l): l is PqLegRow => !!l && l.aaguid === PQ_PRF_WORKER_AAGUID)
    .map((l) => db.prepare("SELECT credential_id, partner_credential_id, company_id, alg, version, wrapped_seed, iv FROM pq_leg_wraps WHERE credential_id = ?").get(l.credential_id) as
      { credential_id: string; partner_credential_id: string; company_id: string; alg: number; version: number; wrapped_seed: string; iv: string } | undefined)
    .filter((w): w is NonNullable<typeof w> => !!w);
  return { company_id: company, legs };
}

function algOf(publicKey: string): number {
  const m = isoCBOR.decodeFirst<Map<number, unknown>>(isoBase64URL.toBuffer(publicKey));
  return Number(m.get(3));
}

/** A signature check that never throws: a malformed assertion (from a request body) is refused with its reason. */
async function verified(response: AuthenticationResponseJSON, sha: string, pk: PasskeyRow, counter = pk.counter): ReturnType<typeof verifyApprovalSignature> {
  if (!response || typeof response !== "object" || !response.response || typeof response.response !== "object") return { ok: false, reason: "no signature was sent (a WebAuthn assertion)" };
  try { return await verifyApprovalSignature(response, sha, pk, counter); } catch (e) { return { ok: false, reason: (e instanceof Error ? e.message : String(e)).slice(0, 200) }; }
}

const authDataOf = (c: unknown): string => String((c as { response?: { authenticatorData?: unknown } } | null)?.response?.authenticatorData ?? "");
const credentialIdOf = (c: unknown): string | null => (c && typeof c === "object" && typeof (c as { id?: unknown }).id === "string" ? (c as { id: string }).id : null);

/**
 * At an approval: when the company requires the leg, the hardware key `keyId` must have an active leg, and `pq` must be
 * that leg's signature over the same terms (its user verified as the company accepts). Answers what to store, or why not.
 * Nothing is written here: recordPqAssertion stores it once the hardware key's approval is in. `again`: checked once
 * more at the pay step (the counter it carries was recorded at the approval). `proposal`: what is approved, so a payment
 * above approval.pq_large_eur is asked for the leg where the company does not require it on every approval.
 */
export async function checkPqLeg(db: DB, a: { keyId: string | null; termsSha256: string; pq: unknown; again?: boolean; proposal?: { kind: string; terms_json: string } | null; now?: Date }): Promise<{ ok: true; leg: PqLegRow | null; counter: number } | { ok: false; reason: string }> {
  const asked = pqAsked(db, a.proposal ?? null, a.now);
  const why = asked === "large" ? `a payment above EUR ${pqLargeAbove(db)} (or a change of that rule) needs the post-quantum signature beside the passkey` : null;
  if (asked === null) {
    if (a.pq === undefined || a.pq === null) return { ok: true, leg: null, counter: 0 };
    // Not required (the company's policy is off), but this passkey has a leg and it signed: checked as when required.
    if (!(a.keyId && activeLegOf(db, a.keyId))) return { ok: false, reason: "a post-quantum signature was sent, but no post-quantum key is bound to this passkey" };
  }
  if (a.keyId && legById(db, a.keyId)) return { ok: false, reason: "the post-quantum key alone approves nothing: it signs beside your passkey (Face ID), never instead of it" };
  const leg = a.keyId ? activeLegOf(db, a.keyId) : null;
  if (!leg) return { ok: false, reason: `${why ?? "this company requires the post-quantum signature beside the passkey"}, and this passkey has no post-quantum key bound: bind one with the Purser PQ Authenticator` };
  if (a.pq === undefined || a.pq === null) return { ok: false, reason: why ? `${why}, and the post-quantum one is missing` : "this company requires two signatures over the terms: your passkey's and your post-quantum key's (Purser PQ Authenticator); the post-quantum one is missing" };
  if (credentialIdOf(a.pq) !== leg.credential_id) return { ok: false, reason: "the post-quantum signature is not by the key bound to this passkey" };
  // `again`: the signature stored at the approval, sent once more to pay (its counter is already recorded).
  const v = await verified(a.pq as AuthenticationResponseJSON, a.termsSha256, pinned(leg), a.again ? 0 : leg.counter);
  if (!v.ok) return { ok: false, reason: `the post-quantum signature does not verify over these terms (${v.reason})` };
  const uv = uvRefusal(db, authDataOf(a.pq), leg.aaguid);
  if (uv) return { ok: false, reason: uv };
  // A leg of Purser's iOS app (its kind, by AAGUID): Apple App Attest also vouches, over the same client data, that the
  // genuine app asked, and its counter is the leg's (src/passkey/appEnclaveCheck.ts).
  if (leg.aaguid === APP_ENCLAVE_AAGUID) {
    const app = appEnclaveRefusal(db, { leg, pq: a.pq, legCounter: v.newCounter, again: a.again === true });
    if (app) return { ok: false, reason: app };
  }
  return { ok: true, leg, counter: v.newCounter };
}

const hasLegTables = (db: DB): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_legs'").get() !== undefined;

/**
 * The stored post-quantum leg signatures over these terms, of the legs bound to the passkeys `partners` (credential ids):
 * what a notary is sent beside each passkey's own signature (PAP-1 section 9.3). Reads without creating anything.
 */
export function legAssertionsFor(db: DB, proposalId: string, termsSha256: string, partners: readonly string[]): unknown[] {
  if (!hasLegTables(db) || partners.length === 0) return [];
  const rows = db.prepare("SELECT partner_credential_id, assertion_json FROM pq_leg_assertions WHERE proposal_id = ? AND terms_sha256 = ? ORDER BY verified_at").all(proposalId, termsSha256) as { partner_credential_id: string; assertion_json: string }[];
  const out = new Map<string, unknown>();
  for (const r of rows) if (partners.includes(r.partner_credential_id) && !out.has(r.partner_credential_id)) out.set(r.partner_credential_id, JSON.parse(r.assertion_json) as unknown);
  return [...out.values()];
}

/** The active leg bound to a passkey, or null; reads without creating anything (what the notary enrolment pins). */
export function activeLegIfAny(db: DB, partnerCredentialId: string): PqLegRow | null {
  return hasLegTables(db) ? activeLegOf(db, partnerCredentialId) : null;
}

/** Stores the leg's verified signature beside the approval (the execution guard reads it), and moves its counter. */
export function recordPqAssertion(db: DB, a: { proposalId: string; termsSha256: string; leg: PqLegRow; pq: unknown; counter: number }, now = new Date()): void {
  ensurePqLegTables(db);
  const r = a.pq as AuthenticationResponseJSON;
  db.transaction(() => {
    const stored = db.prepare("INSERT OR IGNORE INTO pq_leg_assertions (assertion_sha256, proposal_id, credential_id, partner_credential_id, terms_sha256, assertion_json, counter, uv, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(assertionSha256(r), a.proposalId, a.leg.credential_id, a.leg.partner_credential_id, a.termsSha256, JSON.stringify(r), a.counter, uvMethodOf(r.response.authenticatorData) ?? "", now.toISOString());
    // The write decides (./counter.ts): a leg revoked, or its counter used, while the signatures were checked undoes the
    // approval this runs in. The same signature stored before has moved the counter already.
    const stopped = stored.changes === 1 ? takeCounter(db, "pq_legs", a.leg.credential_id, a.counter) : null;
    if (stopped) throw new Error(`the post-quantum signature does not count (${stopped.code === "revoked_passkey" ? "its key was revoked" : stopped.reason})`);
    audit(db, "human", "pq_leg.signed", a.proposalId, { leg: a.leg.credential_id.slice(0, 12), partner: a.leg.partner_credential_id.slice(0, 12), terms_sha256: a.termsSha256 }, now);
  })();
}

/** Removes a leg with its own signature over pqRevokeHash(id). The requirement stays: the passkey approves nothing until a new leg is bound. */
export async function revokePqLeg(db: DB, a: { credential_id: string; assertion: unknown }, now = new Date()): Promise<{ ok: true; revoked: string } | { ok: false; reason: string }> {
  const leg = legById(db, a.credential_id);
  if (!leg || leg.status !== "ACTIVE") return { ok: false, reason: "no such active post-quantum key" };
  if (credentialIdOf(a.assertion) !== leg.credential_id) return { ok: false, reason: "a post-quantum key is removed only with its own signature" };
  const v = await verified(a.assertion as AuthenticationResponseJSON, pqRevokeHash(leg.credential_id), pinned(leg));
  if (!v.ok) return { ok: false, reason: `the post-quantum key's signature removing it does not verify (${v.reason})` };
  const uv = uvRefusal(db, authDataOf(a.assertion), leg.aaguid);
  if (uv) return { ok: false, reason: uv };
  return db.transaction((): { ok: true; revoked: string } | { ok: false; reason: string } => {
    const stopped = takeCounter(db, "pq_legs", leg.credential_id, v.newCounter);
    if (stopped) return { ok: false, reason: stopped.code === "revoked_passkey" ? "no such active post-quantum key" : `the post-quantum key's signature removing it does not verify (${stopped.reason})` };
    revokeLegRow(db, leg.credential_id, "own", now, { by: "its own signature", audited: { actor: "human", payload: { partner: leg.partner_credential_id, how: "its own signature" } } });
    return { ok: true, revoked: leg.credential_id };
  })();
}
