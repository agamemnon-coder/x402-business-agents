// Rotating an approver's post-quantum leg (docs/security/key-rotation.md): the CFO's ML-DSA leg (./pqLeg.ts) is
// replaced by a new one made on the same device, through the rotation engine (src/crypto/rotation/engine.ts):
//
//   1. startLegRotation opens a window (the same one a first leg is bound in) for the new credential;
//   2. prepareLegRotation verifies the new credential against it (an ML-DSA key exactly as RFC 9964 has it, user
//      verified, device-bound), and the engine fixes the rotation event; its algorithm is held to the floor: ML-DSA-65
//      is replaced by ML-DSA-65 or ML-DSA-87, never by ES256 and never by ML-DSA-44;
//   3. completeLegRotation takes three signatures over the rotation's own challenge, SHA-256("purser/key-rotation/v1"
//      || rotation_hash): the old leg's (it asks to be replaced), the new leg's (possession), and the hardware passkey's
//      the leg is bound to (the CFO's Face ID: the policy asks for it); the engine logs it and has it witnessed;
//   4. once witnessed, the new leg is bound to the same hardware passkey and is the one every new approval needs
//      (activeLegOf picks the newest); the old leg stays active for the policy's overlap window only, so an approval it
//      signed before the rotation still runs, and is then revoked (the engine's sweep). Nothing it signs after counts.
//
// The leg was enrolled before rotation existed: its first rotation registers it in the rotation log as adopted, naming
// its binding (the bind hash both keys signed at enrolment), as the approver-key log adopts keys it did not see enrolled.

import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import { audit } from "../audit/log.js";
import type { ClassAdapter, RotationContext, RotationResult } from "../crypto/rotation/engine.js";
import { completeRotation, prepareRotation, registerKey } from "../crypto/rotation/engine.js";
import type { KeyDescriptor, RotationEvent } from "../crypto/rotation/event.js";
import { algorithmRefusal } from "../crypto/rotation/policy.js";
import type { DB } from "../db/open.js";
import { passkeyById, spkiSha256OfCose, type EnrolmentWindow } from "./ledger.js";
import { coseAlgName, isAkpKey } from "./mlDsa.js";
import { ensurePqLegTables, legById, startPqLeg } from "./pqLeg.js";
import { uvRefusal, type PqLegRow } from "./pqLegGuard.js";
import type { MdsBlob } from "./mds.js";
import { attestationCheck, legAttestationRequired, recordAttestation } from "./pqSecurityKeyLeg.js";
import { verifyEnrolmentResponse } from "./webauthn.js";
import { logLegEnrolment } from "../keylog/hooks.js";
import { secureTimes } from "../time/secureClock.js";
import { revokeLegRow } from "./pqLegRevoke.js";

const ALG: Record<number, string> = { [-48]: "ml-dsa-44", [-49]: "ml-dsa-65", [-50]: "ml-dsa-87" };

/** The rotation name of a COSE key's algorithm: an AKP key's ML-DSA set, or ES256 / RS256 for a classical passkey. */
function algorithmOfCose(publicKey: string): string {
  try {
    const m = isoCBOR.decodeFirst<Map<number, unknown>>(isoBase64URL.toBuffer(publicKey));
    const alg = Number(m.get(3));
    if (isAkpKey(m)) return ALG[alg] ?? "unknown";
    return alg === -7 ? "es256" : alg === -257 ? "rs256" : "unknown";
  } catch {
    return "unknown";
  }
}

const descriptorOf = (l: { credential_id: string; public_key: string; alg: number; rp_id: string; origin: string }): KeyDescriptor =>
  ({ key_id: l.credential_id, algorithm: ALG[l.alg] ?? coseAlgName(l.alg).toLowerCase(), public_key: l.public_key, rp_id: l.rp_id, origin: l.origin });

/** The engine's adapter for legs: binds the new leg once witnessed, revokes the old one when its window ends. */
export function pqLegRotationAdapter(db: DB): ClassAdapter {
  return {
    cfoCredential: (e) => legById(db, e.old.key_id)?.partner_credential_id ?? null,
    activate: (e: RotationEvent) => activateLeg(db, e),
    // The old leg at the end of its overlap: with its key-log entry (./pqLegRevoke.ts).
    revoked: (keyId) => { revokeLegRow(db, keyId, "own", new Date(), { by: "rotated out" }); },
  };
}

function activateLeg(db: DB, e: RotationEvent): void {
  ensurePqLegTables(db);
  const old = legById(db, e.old.key_id);
  if (!old || legById(db, e.new.key_id)) return;
  const cose = isoCBOR.decodeFirst<Map<number, unknown>>(isoBase64URL.toBuffer(e.new.public_key));
  const at = e.introduced_at;
  const leg: PqLegRow = {
    credential_id: e.new.key_id, partner_credential_id: old.partner_credential_id, public_key: e.new.public_key, spki_sha256: spkiSha256OfCose(e.new.public_key),
    alg: Number(cose.get(3)), aaguid: old.aaguid, counter: 0, rp_id: e.new.rp_id ?? old.rp_id, origin: e.new.origin ?? old.origin, label: old.label,
    binding_json: JSON.stringify({ rotation_id: e.rotation_id, replaces: old.credential_id }), enrolled_at: new Date(Math.max(Date.parse(at), Date.parse(old.enrolled_at) + 1)).toISOString(), status: "ACTIVE", revoked_at: null,
  };
  db.transaction(() => {
    db.prepare(`INSERT INTO pq_legs (credential_id, partner_credential_id, public_key, spki_sha256, alg, aaguid, counter, rp_id, origin, label, binding_json, enrolled_at, status)
      VALUES (@credential_id, @partner_credential_id, @public_key, @spki_sha256, @alg, @aaguid, @counter, @rp_id, @origin, @label, @binding_json, @enrolled_at, 'ACTIVE')`).run(leg);
    logLegEnrolment(db, { credential_id: leg.credential_id, public_key: leg.public_key, rp_id: leg.rp_id, origin: leg.origin, partner: leg.partner_credential_id }, new Date(at));
    audit(db, "human", "pq_leg.rotated", leg.credential_id, { partner: old.partner_credential_id, replaces: old.credential_id, alg: coseAlgName(leg.alg), rotation_id: e.rotation_id, old_until: e.overlap_until }, new Date(at));
  })();
}

/** Opens the window for the new leg of `oldLeg` (an active leg). */
export function startLegRotation(db: DB, a: { oldLeg: string; rpId: string; origin: string }, now = new Date()): { challenge: string; user_id: string } {
  const old = legById(db, a.oldLeg);
  if (!old || old.status !== "ACTIVE") throw new Error("no such active post-quantum key");
  const w = startPqLeg(db, { partner: old.partner_credential_id, rpId: a.rpId, origin: a.origin }, now);
  return { challenge: w.challenge, user_id: w.user_id };
}

/** The new leg's credential checked against the open window, and the rotation prepared. */
export async function prepareLegRotation(db: DB, c: RotationContext, a: { oldLeg: string; credential: unknown; reason?: "schedule" | "on_demand" | "compromise"; attestation?: { mds: MdsBlob } }, now = new Date()): Promise<RotationResult | { status: "REFUSED"; detail: string }> {
  ensurePqLegTables(db);
  const old = legById(db, a.oldLeg);
  if (!old || old.status !== "ACTIVE") return { status: "REFUSED", detail: "no such active post-quantum key" };
  const w = db.prepare("SELECT * FROM pq_leg_windows WHERE partner_credential_id = ? AND status = 'OPEN' ORDER BY opened_at DESC LIMIT 1").get(old.partner_credential_id) as (EnrolmentWindow & { partner_credential_id: string }) | undefined;
  if (!w || Date.parse(w.expires_at) <= secureTimes(db, now).expiry.getTime()) return { status: "REFUSED", detail: "no window is open for the new post-quantum key; start again" };
  const r = a.credential as RegistrationResponseJSON;
  if (!r || typeof r !== "object" || typeof r.id !== "string") return { status: "REFUSED", detail: "malformed credential" };
  // Where the company binds only attested security keys, the new leg is attested too (./pqSecurityKeyLeg.ts).
  const attested = a.attestation ? attestationCheck(a.attestation.mds, now) : null;
  if (!attested && legAttestationRequired(db)) return { status: "REFUSED", detail: "this company binds only an attested post-quantum security key (FIDO Metadata Service): a key with no verified attestation is refused" };
  const v = await verifyEnrolmentResponse(r, { ...w, code_sha256: "", status: "OPEN" }, attested ? { attestation: attested.check } : {});
  if (!v.ok) return { status: "REFUSED", detail: `the new key did not verify (${v.reason})` };
  // The floor, said plainly before the engine says it again: a classical key never replaces a post-quantum leg.
  const newAlg = algorithmOfCose(v.publicKey);
  const floor = algorithmRefusal("approver-pq-leg", descriptorOf(old).algorithm, newAlg, c.policies?.["approver-pq-leg"]);
  if (!floor && v.backupEligible) return { status: "REFUSED", detail: "the post-quantum leg must stay on this device (it says it can be synced)" };
  if (!floor && (passkeyById(db, v.credentialId) || legById(db, v.credentialId))) return { status: "REFUSED", detail: "this credential is already registered" };
  const reg = await registerKey(c, { cls: "approver-pq-leg", key: descriptorOf(old), adopted: `pq_legs ${old.credential_id.slice(0, 16)}, bound to passkey ${old.partner_credential_id.slice(0, 16)} at ${old.enrolled_at} (${JSON.parse(old.binding_json).bind_sha256 ?? "binding"})`, now });
  if (!reg.ok) return { status: "REFUSED", detail: reg.reason };
  const res = await prepareRotation(c, { cls: "approver-pq-leg", keyId: old.credential_id, reason: a.reason ?? "on_demand", now,
    newKey: { key_id: v.credentialId, algorithm: newAlg, public_key: v.publicKey, rp_id: w.rp_id, origin: w.origin } });
  if (res.status === "PREPARED") {
    db.prepare("UPDATE pq_leg_windows SET status = 'USED' WHERE window_id = ?").run(w.window_id);
    const proved = attested?.proved();
    if (proved) recordAttestation(db, v.credentialId, proved, now);
  }
  return res;
}

/** The three signatures over the rotation's challenge: the old leg's, the new leg's, and the bound hardware passkey's. */
export async function completeLegRotation(c: RotationContext, a: { rotationId: string; oldLeg: unknown; newLeg: unknown; passkey: unknown }, now = new Date()): Promise<RotationResult> {
  // Each leg verified its user as the company accepts it for an approval (a PIN only where allowed: ./pqLegGuard.ts).
  const r = c.db.prepare("SELECT old_key_id FROM rotations WHERE tenant_id = ? AND rotation_id = ?").get(c.tenant, a.rotationId) as { old_key_id: string } | undefined;
  const old = r ? legById(c.db, r.old_key_id) : null;
  for (const x of [a.oldLeg, a.newLeg]) {
    const uv = uvRefusal(c.db, String((x as { response?: { authenticatorData?: unknown } } | null)?.response?.authenticatorData ?? ""), old?.aaguid ?? null);
    if (uv) return { rotation_id: a.rotationId, status: "PREPARED", detail: `refused: ${uv}` };
  }
  const id = (x: unknown) => (x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string" ? (x as { id: string }).id : "");
  const pick = (x: unknown) => {
    const r = x as { id?: string; rawId?: string; type?: string; response?: { clientDataJSON?: string; authenticatorData?: string; signature?: string } } | null;
    return { id: r?.id, rawId: r?.rawId, type: r?.type, response: { clientDataJSON: r?.response?.clientDataJSON, authenticatorData: r?.response?.authenticatorData, signature: r?.response?.signature } };
  };
  return completeRotation(c, {
    rotationId: a.rotationId, now,
    proofs: { old: { kind: "webauthn", assertion: pick(a.oldLeg) }, new: { kind: "webauthn", assertion: pick(a.newLeg) } },
    cfo: { credential_id: id(a.passkey), assertion: pick(a.passkey) },
  });
}
