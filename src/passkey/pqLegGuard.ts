// The execution guard's half of the post-quantum leg (src/passkey/pqLeg.ts): whether the company requires it, how a
// leg verified its user, and the re-check of a stored ML-DSA signature over the exact terms before any transfer. Kept
// apart from pqLeg.ts so the guard (src/policy/signedApproval.ts) imports no enrolment code (and no import cycle).

import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { isoBase64URL, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import type { DB } from "../db/open.js";
import { verifyStoredSignature } from "./storedSignature.js";

/**
 * A credential that carries the passkey's PRF output (clientExtensionResults.prf.results, which toJSON() includes,
 * WebAuthn L3 10.1.4): the key to a worker leg's wrapped seed (the hybrid post-quantum approval's default). It never
 * leaves the browser; one that does is refused, never stored.
 */
export const PRF_OUTPUT_SENT = "the credential carries the passkey's PRF output (clientExtensionResults.prf.results): that is the key to the post-quantum key and never leaves the browser; nothing was stored";
export function carriesPrfOutput(credential: unknown): boolean {
  const r = (credential as { clientExtensionResults?: { prf?: { results?: unknown } } } | null)?.clientExtensionResults;
  return !!r && typeof r === "object" && !!r.prf && typeof r.prf === "object" && r.prf.results !== undefined;
}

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
 * The AAGUIDs of Purser's own post-quantum legs, by kind; each says how it unlocked (purser-uv):
 *   pq-authenticator  the Purser PQ Authenticator browser extension (pq-authenticator/), "prf" (or "pin" where allowed)
 *   pq-key-host       its native key host, the key sealed in the TPM, "tpm"
 *   console-worker    Purser Cloud's console, the key in a Web Worker wrapped under the passkey's PRF output, "prf"
 *   app-enclave       Purser's iOS app, the key in the Secure Enclave behind biometry, "secure-enclave"; bound only
 *                     through Apple App Attest (src/passkey/appEnclave.ts), never through a WebAuthn registration
 *   purser-key-emulator  the Purser Key's firmware run as software (hardware/purser-key/firmware/purser-key-emulator), so
 *                     its credentials are software keys; it signs both legs (ES256 and ML-DSA) and says "pin". The
 *                     device itself gets its own AAGUID when it exists, so a server can tell the two apart
 * One more kind has no AAGUID of Purser's: `security-key` (src/passkey/pqSecurityKeyLeg.ts), a hardware key whose AAGUID
 * is its maker's, recognised by its verified attestation against the FIDO Metadata Service (pq_leg_attestations), not
 * by this list. legKindOf answers null for it, as for any other authenticator.
 */
export const PQ_LEG_KINDS = [
  { kind: "pq-authenticator", aaguid: "8f5c3a61-4d2e-4b7a-9c3e-2a6d5f1b0e47" },
  { kind: "pq-key-host", aaguid: "3b9e0c27-7f41-4d58-a2c6-91e4d7b0f5a3" },
  { kind: "console-worker", aaguid: "42b68eaf-284d-4e0a-a383-f0e7e8885558" },
  { kind: "app-enclave", aaguid: "d0bf99f4-c203-41ca-a9f4-e3fcb7d76f11" },
  { kind: "purser-key-emulator", aaguid: "6c1a7e4d-2f83-4b95-a0d7-5e9c3b18f2a6" },
] as const;
export type PqLegKind = (typeof PQ_LEG_KINDS)[number]["kind"];
/** Purser's legs' AAGUIDs, in PQ_LEG_KINDS' order. */
export const PURSER_PQ_AAGUIDS: readonly string[] = PQ_LEG_KINDS.map((k) => k.aaguid);
/** The app-enclave leg's AAGUID (Purser's iOS app; apps/ios/PurserApproveKit holds the same value). */
const aaguidOf = (kind: PqLegKind): string => PQ_LEG_KINDS.find((k) => k.kind === kind)!.aaguid;
export const APP_ENCLAVE_AAGUID: string = aaguidOf("app-enclave");
/** The console worker leg's AAGUID (src/passkey/pqWorker.ts). */
export const PQ_PRF_WORKER_AAGUID: string = aaguidOf("console-worker");
/** The Purser Key emulator's AAGUID (hardware/purser-key/firmware; scripts/purser-key/emulate.ts). */
export const PURSER_KEY_EMULATOR_AAGUID: string = aaguidOf("purser-key-emulator");
/** What an app-enclave leg says in purser-uv: the Secure Enclave released the key after biometry (.biometryCurrentSet). */
export const UV_SECURE_ENCLAVE = "secure-enclave";

/** A leg's kind by its AAGUID; null: another ML-DSA authenticator (a security key, a password manager). */
export function legKindOf(aaguid: string | null): PqLegKind | null {
  return PQ_LEG_KINDS.find((k) => k.aaguid === aaguid)?.kind ?? null;
}

/**
 * The company's "require hybrid approvals" (4 Dec, the owner's decision), in words for the console: on for a new
 * company (its first approval key enrolled from this version on), off for an existing one until its CFO binds a first
 * post-quantum leg; in force (pqRequired) from the first leg, and never lifted. Read only.
 */
export function hybridPolicyOf(db: DB): { on: boolean; enforced: boolean; how: string; since: string | null } {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_policy'").get() !== undefined;
  const row = (key: string) => (has ? (db.prepare("SELECT value, at FROM pq_policy WHERE key = ?").get(key) as { value: string; at: string } | undefined) : undefined);
  const enforced = pqRequired(db);
  const since = row("required_since")?.value ?? null;
  const fresh = row("require_hybrid")?.value === "on";
  return { on: fresh || enforced, enforced, since, how: enforced ? (fresh ? "on for a new company; in force since its first post-quantum leg" : "in force since the company's first post-quantum leg")
    : fresh ? "on for a new company: in force from its first post-quantum leg" : "off for an existing company until its CFO binds a post-quantum leg" };
}

/**
 * A new company (the ledger's first approval key is being enrolled): "require hybrid approvals" on. Called by
 * recordPasskey (src/passkey/ledger.ts) before it inserts the key; a ledger that had keys is left as it is. True when set.
 */
export function markNewCompanyHybrid(db: DB, now: Date): boolean {
  if (db.prepare("SELECT 1 FROM passkeys LIMIT 1").get()) return false;
  db.exec("CREATE TABLE IF NOT EXISTS pq_policy (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL)");
  return db.prepare("INSERT OR IGNORE INTO pq_policy (key, value, at) VALUES ('require_hybrid', 'on', ?)").run(now.toISOString()).changes === 1;
}

/**
 * Why this leg's user verification does not count here, or null. Purser's own authenticator (its AAGUID) must say how
 * it unlocked (purser-uv); another ML-DSA authenticator (a security key, a password manager, Chrome's) verified the
 * person by its own means, which the UV flag (checked by the verifiers) states, as for any passkey.
 */
export function uvRefusal(db: DB, authenticatorData: string, aaguid: string | null): string | null {
  const uv = uvMethodOf(authenticatorData);
  // The app-enclave leg says "secure-enclave" and nothing else; no other authenticator may say it.
  if (aaguid === APP_ENCLAVE_AAGUID) return uv === UV_SECURE_ENCLAVE ? null : "the app's post-quantum key does not say the Secure Enclave verified you with biometry (purser-uv secure-enclave)";
  if (uv === UV_SECURE_ENCLAVE) return "only Purser's app, bound through App Attest, says the Secure Enclave verified you: this key is not that app's";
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
