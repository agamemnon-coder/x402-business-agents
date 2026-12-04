// The execution guard's half of the post-quantum leg (src/passkey/pqLeg.ts): whether the company requires it, how a
// leg verified its user, and the re-check of a stored ML-DSA signature over the exact terms before any transfer. Kept
// apart from pqLeg.ts so the guard (src/policy/signedApproval.ts) imports no enrolment code (and no import cycle).

import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { isoBase64URL, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import type { DB } from "../db/open.js";
import { verifyStoredSignature } from "./storedSignature.js";

/** The authenticator extension in the signed authenticator data that says how the leg verified its user. */
export const UV_EXTENSION = "purser-uv";

export interface PqLegRow {
  credential_id: string;
  partner_credential_id: string;
  public_key: string;
  spki_sha256: string;
  alg: number;
  aaguid: string | null;
  counter: number;
  rp_id: string;
  origin: string;
  label: string;
  binding_json: string;
  enrolled_at: string;
  status: "ACTIVE" | "REVOKED";
  revoked_at: string | null;
}

/**
 * Whether this company requires the post-quantum leg: since its first leg was bound. Read from the policy row and from
 * the audit log (a hash-chained, checkpointed record), so deleting the row lifts nothing.
 */
export function pqRequired(db: DB): boolean {
  // Read without creating anything: a ledger that never bound a leg keeps its schema as it is.
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_policy'").get() !== undefined;
  if (has && db.prepare("SELECT 1 FROM pq_policy WHERE key = 'required_since'").get()) return true;
  try {
    return db.prepare("SELECT 1 FROM audit_log WHERE event = 'pq_leg.enrolled' LIMIT 1").get() !== undefined;
  } catch {
    return false;
  }
}

/** Whether a leg verified by PIN counts in this company (default: no). */
export function pinFallbackAllowed(db: DB): boolean {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_policy'").get() === undefined) return false;
  return (db.prepare("SELECT value FROM pq_policy WHERE key = 'pin_fallback'").get() as { value: string } | undefined)?.value === "allowed";
}

/** How the leg verified its user, from the signed authenticator data: "prf", "pin" or null (not said). */
export function uvMethodOf(authenticatorData: string): string | null {
  try {
    const a = parseAuthenticatorData(isoBase64URL.toBuffer(authenticatorData));
    const v = (a.extensionsData as Record<string, unknown> | undefined)?.[UV_EXTENSION];
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

/**
 * The Purser Key emulator (hardware/purser-key/firmware/purser-key-emulator): the Purser Key's firmware run as software,
 * so its credentials are software keys. It signs both legs (ES256 and ML-DSA) and says how it verified (purser-uv: "pin").
 * The device itself gets its own AAGUID when it exists, so a server can tell the two apart.
 */
export const PURSER_KEY_EMULATOR_AAGUID = "6c1a7e4d-2f83-4b95-a0d7-5e9c3b18f2a6";
/**
 * The Purser Key firmware on an M5Stack Cardputer (ESP32-S3, screen and keyboard): a development kit, keys in
 * encrypted flash without a secure element. Reserved: the port is not built yet (docs/security/purser-key.md).
 */
export const PURSER_KEY_CARDPUTER_AAGUID = "6b025f82-4b65-42c3-9780-775578eaf1e6";
/**
 * The Purser Key app on a SoloKeys Solo 2 Hacker (LPC55S69): no screen, so the host shows the terms and the device
 * does not hold "what you see is what you sign" (hardware/purser-key/firmware/targets/solo2).
 */
export const PURSER_KEY_SOLO2_AAGUID = "b7e32be4-9f7b-4120-affa-7eb8bafd3f2a";
/**
 * The AAGUIDs of Purser's own authenticators: the software PQ Authenticator, the native PQ key host, the Purser Key
 * emulator, and the Purser Key firmware on its two development devices. Each must say how it unlocked (purser-uv);
 * none gets a path of its own. All are self-asserted (attestation "none"): an AAGUID labels a leg, it proves nothing.
 */
export const PURSER_PQ_AAGUIDS: readonly string[] = [
  "8f5c3a61-4d2e-4b7a-9c3e-2a6d5f1b0e47",
  "3b9e0c27-7f41-4d58-a2c6-91e4d7b0f5a3",
  PURSER_KEY_EMULATOR_AAGUID,
  PURSER_KEY_CARDPUTER_AAGUID,
  PURSER_KEY_SOLO2_AAGUID,
];

/**
 * Why this leg's user verification does not count here, or null. Purser's own authenticator (its AAGUID) must say how
 * it unlocked (purser-uv); another ML-DSA authenticator (a security key, a password manager, Chrome's) verified the
 * person by its own means, which the UV flag (checked by the verifiers) states, as for any passkey.
 */
export function uvRefusal(db: DB, authenticatorData: string, aaguid: string | null): string | null {
  const uv = uvMethodOf(authenticatorData);
  if (uv === null && !PURSER_PQ_AAGUIDS.includes(aaguid ?? "")) return null;
  // prf: the platform passkey's PRF output unwrapped the key; tpm: the native PQ key host's TPM-enforced PIN (with the
  // TPM's dictionary-attack lockout) released a TPM-sealed key. Both are enforced by hardware; a software PIN is not.
  if (uv === "prf" || uv === "tpm") return null;
  if (uv === "pin") return pinFallbackAllowed(db) ? null : "the post-quantum key was unlocked with a PIN, which this company does not accept (a PIN is weaker than the platform passkey's PRF): unlock it with Face ID, Touch ID or Windows Hello";
  return "the post-quantum key does not say how it verified you (authenticator extension purser-uv)";
}

/**
 * The execution guard's post-quantum half: when the company requires the leg, every hardware key whose signature is
 * stored for these terms must have a stored signature of its bound leg over the very same terms that verifies now
 * (synchronously, @noble/post-quantum), by a leg that is still active while nothing has run (`live`). A line of a
 * signed batch is held to its batch's. Null: nothing missing.
 */
export function pqLegRefusal(db: DB, proposalId: string, termsSha256: string, live: boolean): string | null {
  if (!pqRequired(db)) return null;
  let signers = (db.prepare("SELECT DISTINCT credential_id FROM passkey_assertions WHERE proposal_id = ? AND terms_sha256 = ?").all(proposalId, termsSha256) as { credential_id: string }[]).map((r) => r.credential_id);
  let target = { proposalId, termsSha256 };
  if (!signers.length) {
    // A line of a signed batch: the batch's own signatures.
    const b = db.prepare("SELECT l.batch_id AS id, p.terms_sha256 AS sha FROM batch_lines l JOIN proposals p ON p.proposal_id = l.batch_id WHERE l.proposal_id = ? AND l.terms_sha256 = ? ORDER BY l.batch_id DESC LIMIT 1").get(proposalId, termsSha256) as { id: string; sha: string } | undefined;
    if (b) {
      target = { proposalId: b.id, termsSha256: b.sha };
      signers = (db.prepare("SELECT DISTINCT credential_id FROM passkey_assertions WHERE proposal_id = ? AND terms_sha256 = ?").all(b.id, b.sha) as { credential_id: string }[]).map((r) => r.credential_id);
    }
  }
  if (!signers.length) return `${proposalId}: this company requires the post-quantum signature beside the passkey, and no passkey signature is stored for its terms`;
  for (const partner of signers) {
    const rows = db.prepare("SELECT a.assertion_json, l.* FROM pq_leg_assertions a JOIN pq_legs l ON l.credential_id = a.credential_id WHERE a.proposal_id = ? AND a.terms_sha256 = ? AND a.partner_credential_id = ? AND l.partner_credential_id = ?")
      .all(target.proposalId, target.termsSha256, partner, partner) as (PqLegRow & { assertion_json: string })[];
    let why = `no post-quantum signature of the key bound to passkey ${partner.slice(0, 8)} is stored for these terms`;
    const ok = rows.some((row) => {
      if (live && row.status !== "ACTIVE") { why = "the post-quantum key that signed was removed since: nothing it signed runs before it is signed again"; return false; }
      let r: AuthenticationResponseJSON;
      try { r = JSON.parse(row.assertion_json) as AuthenticationResponseJSON; } catch { why = "the stored post-quantum signature cannot be read"; return false; }
      const v = verifyStoredSignature(r, target.termsSha256, row);
      if (!v.ok) { why = `the stored post-quantum signature does not verify over the exact terms (${v.reason})`; return false; }
      const uv = uvRefusal(db, String(r?.response?.authenticatorData ?? ""), row.aaguid);
      if (uv) { why = uv; return false; }
      return true;
    });
    if (!ok) return `${proposalId}: approved by passkey, but ${why}`;
  }
  return null;
}
