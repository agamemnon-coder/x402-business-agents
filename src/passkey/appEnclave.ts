// The app-enclave leg (docs/security/app-enclave.md): a post-quantum leg whose ML-DSA-65 key Purser's iOS app made in
// the Secure Enclave (CryptoKit SecureEnclave.MLDSA65.PrivateKey, iOS 26 and later) behind biometry, bound to the
// person's hardware passkey like every leg (src/passkey/pqLeg.ts), and attested by Apple App Attest instead of a
// WebAuthn registration. Nothing else changes: it signs the same challenge, SHA-256("purser/approve/v1" ‖
// terms_sha256), in the same signed bytes as a WebAuthn assertion (authenticatorData ‖ SHA-256(clientDataJSON)), so
// checkPqLeg verifies it at the approval and the execution guard re-verifies it before any transfer, by its pinned key.
//
// Binding, in one request from the app (apps/ios/PurserApproveKit is the reference client, the wire format is below):
//   1. the console opens a binding window (startPqLeg): its challenge, the passkey to bind to, the RP id;
//   2. the app makes the ML-DSA key in the Secure Enclave and an App Attest key (DCAppAttestService.generateKey), and
//      asks Apple to attest the latter over SHA-256 of `client_data`, JSON naming the window's challenge, the passkey,
//      the RP id, the leg's credential id and SHA-256 of the ML-DSA public key: the attested client data binds the
//      post-quantum key to this genuine app and this window;
//   3. the server verifies the attestation (src/passkey/appAttest.ts: Apple's root, the App ID, the environment), that
//      the ML-DSA key sent is the one the client data names, then the binding every leg needs: the hardware passkey
//      and the new leg both sign pqBindHash(passkey, leg, SPKI hash), an active leg vouches while one is active.
// The ML-DSA public key is pinned then (pq_legs.public_key, its SPKI hash in the audit log); the App Attest key beside
// it (app_enclave_legs), with its counter carried as the leg's.
//
// Refused, each with its test (test/app-enclave-leg.test.ts): an attestation for another App ID, from the development
// environment where production is required, chaining to another root, over other client data, a key id that is not
// the attested key's, an App Attest key already bound to another leg, an ML-DSA key other than the one attested, and
// every refusal of the leg binding itself.

import { createHash } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { z } from "zod";
import type { DB } from "../db/open.js";
import { audit } from "../audit/log.js";
import { AppAttestError, verifyAppAttestation, type AppAttestPolicy } from "./appAttest.js";
import { appEnclaveOf, ensureAppEnclaveTables } from "./appEnclaveCheck.js";
import { passkeyById, spkiSha256OfCose } from "./ledger.js";
import { ML_DSA_COSE } from "./mlDsa.js";
import { completeLegBinding, ensurePqLegTables, legById, openLegWindow, type PqLegFinished } from "./pqLeg.js";
import { APP_ENCLAVE_AAGUID, type PqLegRow } from "./pqLegGuard.js";
import { legAttestationRequired } from "./pqSecurityKeyLeg.js";

/** The client data's tag: what an App Attest attestation over it means. */
export const APP_BIND_TAG = "purser.app-enclave.bind/v1";
/** The only algorithm the app makes (CryptoKit SecureEnclave.MLDSA65): COSE -49. */
export const APP_ENCLAVE_ALG = -49;
/** The origin an app leg's client data names: not a web origin, so no web page's signature can be an app's. */
export const appOrigin = (appId: string): string => `ios:app-id:${appId}`;
/** The leg's credential id: base64url SHA-256 of its raw FIPS 204 public key (the app computes it the same way). */
export const appLegId = (rawPublicKey: Uint8Array): string => createHash("sha256").update(rawPublicKey).digest("base64url");

/** The attested client data, as the app writes it (JSON, UTF-8; the attestation is over SHA-256 of these exact bytes). */
export const AppBindClientData = z.object({
  purser: z.literal(APP_BIND_TAG),
  challenge: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  rp_id: z.string().min(1).max(253),
  partner: z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/),
  credential_id: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  alg: z.literal(APP_ENCLAVE_ALG),
  public_key_sha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
export type AppBindClientData = z.infer<typeof AppBindClientData>;

/** What the app sends to bind (beside the two binding signatures and a vouch). */
export const AppBindRequest = z.object({
  /** DCAppAttestService's key id, base64 as it gives it. */
  key_id: z.string().max(64),
  /** The attestation object, base64url. */
  attestation: z.string().regex(/^[A-Za-z0-9_-]+$/).max(16384),
  /** The client data's exact bytes, base64url. */
  client_data: z.string().regex(/^[A-Za-z0-9_-]+$/).max(4096),
  /** The ML-DSA-65 public key (CryptoKit MLDSA65.PublicKey.rawRepresentation, FIPS 204), base64url. */
  public_key: z.string().regex(/^[A-Za-z0-9_-]+$/).max(4096),
}).strict();

/** The leg's public key as every leg's is stored: a COSE AKP key (RFC 9964), base64url. */
export function akpKeyOf(rawPublicKey: Uint8Array): string {
  return Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 7], [3, APP_ENCLAVE_ALG], [-1, rawPublicKey]]) as never)).toString("base64url");
}

/**
 * Binds an app-enclave leg to the hardware passkey `partner`: the App Attest attestation over the client data, the
 * client data over this window and this ML-DSA key, then the binding every leg needs (completeLegBinding).
 */
export async function finishAppEnclaveLeg(
  db: DB,
  a: { partner: string; app: unknown; partner_binding: unknown; pq_binding: unknown; vouch?: unknown },
  policy: AppAttestPolicy,
  now = new Date(),
): Promise<PqLegFinished> {
  ensurePqLegTables(db);
  ensureAppEnclaveTables(db);
  const w = openLegWindow(db, a.partner, now);
  if (!w) return { ok: false, reason: "no post-quantum key binding is open; start again" };
  const partner = passkeyById(db, a.partner);
  if (!partner || partner.status !== "ACTIVE") return { ok: false, reason: "the approval passkey to bind to is not active" };
  const req = AppBindRequest.safeParse(a.app);
  if (!req.success) return { ok: false, reason: "the app's binding is malformed (key_id, attestation, client_data, public_key)" };
  const clientData = Buffer.from(req.data.client_data, "base64url");
  const pub = Buffer.from(req.data.public_key, "base64url");
  if (pub.length !== ML_DSA_COSE[APP_ENCLAVE_ALG]!.publicKey) return { ok: false, reason: `the app's key is not an ML-DSA-65 public key (${ML_DSA_COSE[APP_ENCLAVE_ALG]!.publicKey} bytes, not ${pub.length})` };

  // Where the company binds only attested legs (./pqSecurityKeyLeg.ts legAttestationRequired), an app-enclave leg is
  // held to the attestation as fully as Apple's allows: the production environment, and the validation category
  // enforced (a policy that only reads it, or an attestation without it, is not enough). Only ever refuses more.
  const required = legAttestationRequired(db);
  if (required && policy.environment !== "production") return { ok: false, reason: "this company binds only attested post-quantum keys: an app-enclave key is bound only with a production App Attest attestation" };
  if (required && !(policy.validationCategories && policy.validationCategories.length > 0)) return { ok: false, reason: "this company binds only attested post-quantum keys: an app-enclave key is bound only where the App Attest validation category is enforced (the policy names the categories accepted)" };
  // Apple App Attest: the genuine app, on a genuine device, attested this exact client data.
  let attested;
  try {
    attested = verifyAppAttestation(Buffer.from(req.data.attestation, "base64url"), { keyId: req.data.key_id, clientDataHash: createHash("sha256").update(clientData).digest() }, policy, now);
  } catch (e) {
    const reason = `Apple App Attest: ${e instanceof AppAttestError ? e.message : "the attestation cannot be read"}`;
    audit(db, "system", "pq_leg.app_attest_refused", a.partner, { reason: reason.slice(0, 240) }, now);
    return { ok: false, reason };
  }
  if (required && attested.validationCategory === null) {
    audit(db, "system", "pq_leg.app_attest_refused", a.partner, { reason: "no validation category while attestation is required" }, now);
    return { ok: false, reason: "this company binds only attested post-quantum keys: the App Attest attestation carries no validation category, so it is not one Apple's checks fully cover" };
  }
  // The client data is data: parsed strictly, then held to this window and this key.
  let cd: AppBindClientData;
  try {
    const p = AppBindClientData.safeParse(JSON.parse(clientData.toString("utf8")));
    if (!p.success) return { ok: false, reason: "the attested client data is not purser.app-enclave.bind/v1" };
    cd = p.data;
  } catch {
    return { ok: false, reason: "the attested client data is not JSON" };
  }
  if (cd.challenge !== w.challenge) return { ok: false, reason: "the attested client data names another binding window's challenge" };
  if (cd.rp_id !== w.rp_id) return { ok: false, reason: `the attested client data is for ${cd.rp_id}, not ${w.rp_id}` };
  if (cd.partner !== a.partner) return { ok: false, reason: "the attested client data binds the key to another passkey" };
  if (cd.public_key_sha256 !== createHash("sha256").update(pub).digest("hex")) return { ok: false, reason: "the ML-DSA key sent is not the one the attested client data names" };
  const legId = appLegId(pub);
  if (cd.credential_id !== legId) return { ok: false, reason: "the attested client data's credential id is not SHA-256 of the key" };
  if (passkeyById(db, legId) || legById(db, legId)) return { ok: false, reason: "this credential is already registered" };
  // "make sure that the public key doesn't already have an association with another user" (Apple).
  if ((db.prepare("SELECT 1 FROM app_enclave_legs WHERE attest_key_id = ?").get(attested.keyId))) return { ok: false, reason: "this App Attest key is already bound to another post-quantum key" };

  const publicKey = akpKeyOf(pub);
  const leg: PqLegRow = { credential_id: legId, partner_credential_id: a.partner, public_key: publicKey, spki_sha256: spkiSha256OfCose(publicKey), alg: APP_ENCLAVE_ALG, aaguid: APP_ENCLAVE_AAGUID, counter: 0,
    rp_id: w.rp_id, origin: appOrigin(attested.appId), label: partner.label, binding_json: "{}", enrolled_at: now.toISOString(), status: "ACTIVE", revoked_at: null };
  return completeLegBinding(db, {
    window: w, partner, leg, partner_binding: a.partner_binding, pq_binding: a.pq_binding, vouch: a.vouch,
    alsoStore: () => db.prepare(`INSERT INTO app_enclave_legs (credential_id, app_id, environment, attest_key_id, attest_public_key, receipt, validation_category, bundle_version, client_data, attested_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(legId, attested.appId, attested.environment, attested.keyId, attested.publicKeySpki, attested.receipt, attested.validationCategory, attested.bundleVersion, req.data.client_data, now.toISOString()),
    auditExtra: { kind: "app-enclave", app_id: attested.appId, environment: attested.environment, validation_category: attested.validationCategory, bundle_version: attested.bundleVersion },
  }, now);
}

export { appEnclaveOf };
