// The hardware security key as a post-quantum leg kind (docs/security/post-quantum.md, "Hardware security keys"): a
// FIDO2 key that makes an ML-DSA credential (COSE AKP, alg -48/-49/-50, RFC 9964) and attests it, bound to the CFO's
// hardware passkey exactly as every leg is (./pqLeg.ts). What the software leg (the Purser PQ Authenticator, attestation
// "none", its AAGUID self-asserted) cannot say, this one proves: which model made the key, from the FIDO Metadata
// Service (./mds.ts) and the key's packed attestation (./attestation.ts).
//
//   kind "security-key"   cross-platform (USB or NFC), attestation verified against MDS: chain to a root the MDS entry
//                         lists, status not revoked or compromised. Its row in pq_leg_attestations says which model, which
//                         MDS BLOB number, which root, and the chain's certificates' hashes.
//   attestation policy    pq_policy "attestation" = "required": from then on a leg is bound only with a verified
//                         attestation (a key with none is refused). Set by requireLegAttestation, audited; it only
//                         tightens (read from the audit log too); it is meant to become a signed policy change.
//   revalidation          revalidateLegs(db, a newer BLOB): a leg whose model's MDS status became revoked or compromised
//                         is revoked (the passkey then approves nothing until a new leg is bound: the requirement stays).
//   refresh               refreshMds(db, BLOB, CRLs): a new BLOB is verified with its CAs' CRLs required, never older
//                         than the last one applied (a replayed BLOB would hide a revocation), recorded, and applied
//                         with revalidateLegs; a status change that revokes a leg is audited as an alarm
//                         (mds.status_changed). `npm run mds:refresh` runs it (P08-007, 12 Dec 2026).
//
// Ready for when keys ship. On 4 December 2026 Yubico's ML-DSA YubiKey is a public beta, "not production use"
// (yubico.com/pqc-beta-program); the FIDO Metadata Service BLOB no 305 lists one model whose getInfo includes -49
// (CanoKey Canary, NOT_FIDO_CERTIFIED). No physical key was tested here. The code path is exercised with Chrome's own
// virtual authenticator as a USB key, which makes ML-DSA credentials with packed attestation
// (test/browser/pq-security-key.check.ts), and offline with a software key that attests the same way
// (test/pq-security-key-leg.test.ts).

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { verifyPackedAttestation, type VerifiedAttestation } from "./attestation.js";
import { mdsEntry, statusRefusal, verifyMdsBlob, type MdsBlob } from "./mds.js";
import type { AttestationCheck } from "./webauthn.js";
import { revokeLegRow } from "./pqLegRevoke.js";

export const SECURITY_KEY_LEG = "security-key" as const;

export function ensureAttestationTables(db: DB): void {
  db.exec(`CREATE TABLE IF NOT EXISTS pq_leg_attestations (
    credential_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind = 'security-key'), aaguid TEXT NOT NULL, description TEXT,
    mds_no INTEGER NOT NULL, root_sha256 TEXT NOT NULL, chain_json TEXT NOT NULL, statuses_json TEXT NOT NULL, verified_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS pq_policy (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL);`);
}

/** Whether this company binds only attested legs. Read from the policy row and the audit log (deleting the row lifts nothing). */
export function legAttestationRequired(db: DB): boolean {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_policy'").get() !== undefined;
  if (has && (db.prepare("SELECT value FROM pq_policy WHERE key = 'attestation'").get() as { value: string } | undefined)?.value === "required") return true;
  try { return db.prepare("SELECT 1 FROM audit_log WHERE event = 'pq_leg.attestation_required' LIMIT 1").get() !== undefined; } catch { return false; }
}

/** From now on a leg is bound only with a verified attestation. Never lifted here. */
export function requireLegAttestation(db: DB, by: string, now = new Date()): void {
  ensureAttestationTables(db);
  db.transaction(() => {
    db.prepare("INSERT INTO pq_policy (key, value, at) VALUES ('attestation', 'required', ?) ON CONFLICT (key) DO UPDATE SET value = 'required', at = excluded.at").run(now.toISOString());
    audit(db, "human", "pq_leg.attestation_required", null, { by: by.slice(0, 80) }, now);
  })();
}

/**
 * The attestation check a leg's enrolment runs (webauthn.ts AttestationCheck), and where it keeps what it proved. The
 * MDS BLOB must already be verified (./mds.ts verifyMdsBlob, against the pinned root).
 */
export function attestationCheck(mds: MdsBlob, now: Date): { check: AttestationCheck; proved: () => VerifiedAttestation | null } {
  let proved: VerifiedAttestation | null = null;
  return {
    check: (x) => {
      const v = verifyPackedAttestation(x, mds, now);
      if (!v.ok) return v.reason;
      proved = v.att;
      return null;
    },
    proved: () => proved,
  };
}

/** Stores what the attestation proved (in the enrolment's transaction). */
export function recordAttestation(db: DB, credentialId: string, att: VerifiedAttestation, now: Date): void {
  ensureAttestationTables(db);
  db.prepare("INSERT INTO pq_leg_attestations (credential_id, kind, aaguid, description, mds_no, root_sha256, chain_json, statuses_json, verified_at) VALUES (?, 'security-key', ?, ?, ?, ?, ?, ?, ?)")
    .run(credentialId, att.aaguid, att.description, att.mdsNo, att.rootSha256, JSON.stringify(att.chainSha256), JSON.stringify(att.statuses), now.toISOString());
}

export function attestationOf(db: DB, credentialId: string): (VerifiedAttestation & { kind: typeof SECURITY_KEY_LEG }) | null {
  ensureAttestationTables(db);
  const r = db.prepare("SELECT * FROM pq_leg_attestations WHERE credential_id = ?").get(credentialId) as { aaguid: string; description: string | null; mds_no: number; root_sha256: string; chain_json: string; statuses_json: string } | undefined;
  return r ? { kind: SECURITY_KEY_LEG, aaguid: r.aaguid, description: r.description, mdsNo: r.mds_no, rootSha256: r.root_sha256, chainSha256: JSON.parse(r.chain_json) as string[], statuses: JSON.parse(r.statuses_json) as string[] } : null;
}

/** The console's name for an attested leg. */
export const securityKeyLegLabel = (alg: string, a: { description: string | null }): string => `post-quantum security key (${alg}, ${a.description ?? "model in the FIDO Metadata Service"}, attested)`;

/**
 * Checks every active attested leg against a newer MDS BLOB: a model now reported revoked or compromised, or gone from
 * the BLOB, has its legs revoked (audited). Returns the legs revoked.
 */
export function revalidateLegs(db: DB, mds: MdsBlob, now = new Date()): string[] {
  ensureAttestationTables(db);
  const rows = db.prepare("SELECT a.credential_id, a.aaguid FROM pq_leg_attestations a JOIN pq_legs l ON l.credential_id = a.credential_id WHERE l.status = 'ACTIVE'").all() as { credential_id: string; aaguid: string }[];
  const out: string[] = [];
  for (const r of rows) {
    const e = mdsEntry(mds, r.aaguid);
    const why = e ? statusRefusal(e) : `AAGUID ${r.aaguid} is no longer in the FIDO Metadata Service (BLOB no ${mds.no})`;
    if (!why) continue;
    db.transaction(() => {
      revokeLegRow(db, r.credential_id, "veto", now, { by: `FIDO MDS BLOB no ${mds.no}`, audited: { actor: "system", payload: { how: "the FIDO Metadata Service", reason: why.slice(0, 300), mds_no: mds.no } } });
    })();
    out.push(r.credential_id);
  }
  return out;
}

/** What refreshMds did: the BLOB applied and the legs it revoked. */
export interface MdsRefresh { no: number; nextUpdate: string; previous: number | null; revoked: string[] }

/**
 * Applies a newly fetched MDS BLOB (P08-007): verified against the pinned roots with its signing chain's CRLs required,
 * refused when its number is below the last BLOB applied (a replayed older BLOB would undo a revocation), recorded as the
 * company's current BLOB, then revalidateLegs. A leg revoked by a status change raises mds.status_changed (audited, for
 * the owner's alerts). Throws MdsError (from verifyMdsBlob) or Error with the reason; nothing is recorded on a refusal.
 */
export function refreshMds(db: DB, a: { jws: string; crls: readonly Uint8Array[]; roots?: readonly string[]; now: Date }): MdsRefresh {
  const blob = verifyMdsBlob(a.jws, { ...(a.roots ? { roots: a.roots } : {}), now: a.now, crls: a.crls, requireCrls: true });
  ensureAttestationTables(db);
  const had = db.prepare("SELECT value FROM pq_policy WHERE key = 'mds_no'").get() as { value: string } | undefined;
  const previous = had ? Number(had.value) : null;
  if (previous !== null && blob.no < previous) throw new Error(`MDS BLOB no ${blob.no} is older than no ${previous}, already applied: refused (a replayed BLOB could hide a revocation)`);
  // One transaction: the BLOB number, the revocations and the audit land together or not at all.
  const revoked = db.transaction((): string[] => {
    db.prepare("INSERT INTO pq_policy (key, value, at) VALUES ('mds_no', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at").run(String(blob.no), a.now.toISOString());
    const r = revalidateLegs(db, blob, a.now);
    if (r.length) audit(db, "system", "mds.status_changed", null, { mds_no: blob.no, legs_revoked: r.length, credential_ids: r.map((c) => c.slice(0, 16)) }, a.now);
    return r;
  })();
  return { no: blob.no, nextUpdate: blob.nextUpdate, previous, revoked };
}
