// Purser Cloud's integrity keys (posture review, 4 Dec): what is off in the hosted engine while a Worker secret is
// unset, so it is never silent. Without PURSER_CLOUD_CHECKPOINT_KEY a company's audit log is hash-chained but not
// checkpointed (./engine/checkpoints.ts), and since 5 Dec 2026 (controls L1) its engine FAILS CLOSED: no payment, no
// loosening policy change, no key enrolment; without PURSER_ENROLMENT_SEAL_KEY the engine's passkey rows carry no
// enrolment seal (src/passkey/seal.ts), an allowed state. Nothing refuses here. What it gives is a status:
// GET /v1/health says integrity.ok (a boolean, nothing more, for an uptime monitor), GET /v1/status names the unset
// keys and what is off for each (the company's owners), and the Worker logs integrity_keys_unset once per isolate.
// 27 Dec 2026: broken names a setting that is set and cannot work: the anchor signer in Google Cloud KMS, half set or with a
// credential that is no service account's key. Every company's engine then refuses to sign, and the first to notice was a
// person at the button. No request is made for it: a key that Google refuses is still only found when a company's engine opens.
// Only whether a secret is set, or has the shape it needs, is read here: never its value, which is not kept.
import { GCP_KMS_CREDENTIALS_ENV, googleKmsConfig } from "../../src/crypto/signer/googleKmsSigner.js";
import { serviceAccountFault } from "../../src/crypto/signer/googleServiceAccount.js";

/** The Worker secrets this reads (cloud/src/worker.ts Bindings). */
export interface IntegritySecrets { PURSER_CLOUD_CHECKPOINT_KEY?: string; PURSER_ENROLMENT_SEAL_KEY?: string }
/** The settings of the anchor signer in Google Cloud KMS: optional, and both or neither. */
export interface AnchorSettings { PURSER_GCP_KMS_ML_DSA_KEY?: string; PURSER_GCP_KMS_CREDENTIALS?: string }

export interface IntegrityKeys {
  ok: boolean;
  /** Whether the engine runs here (ENGINE_MODE test_money): without it no company's ledger is in the cloud, and nothing is off. */
  engine: boolean;
  unset: { name: keyof IntegritySecrets; off: string }[];
  /** A setting that is there and cannot be used, with what is off for it; absent while there is none. */
  broken?: { name: string; off: string }[];
}

const OFF: Record<keyof IntegritySecrets, string> = {
  PURSER_CLOUD_CHECKPOINT_KEY: "each company's audit log cannot be signed, so every company's engine refuses payments, loosening policy changes and key enrolments (fail closed; GET /v1/engine audit_checkpoints says broken): set it (openssl rand -base64 32)",
  // Not "set it now": a deployment that already has passkeys would refuse every one of them (unsealed) until each is
  // sealed again, and the cloud has no re-seal step yet (the runner's is npm run passkey -- seal).
  PURSER_ENROLMENT_SEAL_KEY: "the engine's passkey rows carry no enrolment seal, so a row written straight into its storage is not refused; setting it on a deployment that already has passkeys leaves each unsealed, so refused, until it is sealed again, and the cloud has no re-seal step yet",
};

const isSet = (v: string | undefined) => typeof v === "string" && v.trim().length > 0;

/** Why the anchor signer's settings cannot work, or null: neither is set, or both are and the credential reads as one. */
function anchorFault(b: AnchorSettings): string | null {
  try {
    const kms = googleKmsConfig({ PURSER_GCP_KMS_ML_DSA_KEY: b.PURSER_GCP_KMS_ML_DSA_KEY, PURSER_GCP_KMS_CREDENTIALS: b.PURSER_GCP_KMS_CREDENTIALS });
    return kms && serviceAccountFault(kms.credentialJson, GCP_KMS_CREDENTIALS_ENV);
  } catch (e) { return e instanceof Error ? e.message : "the anchor signer's settings cannot be read"; }
}

/** The status of the integrity keys for this deployment. */
export function integrityKeys(b: IntegritySecrets & AnchorSettings, engine: boolean): IntegrityKeys {
  const unset = engine ? (Object.keys(OFF) as (keyof IntegritySecrets)[]).filter((n) => !isSet(b[n])).map((name) => ({ name, off: OFF[name] })) : [];
  const fault = engine ? anchorFault(b) : null;
  return { ok: unset.length === 0 && !fault, engine, unset, ...(fault ? { broken: [{ name: GCP_KMS_CREDENTIALS_ENV, off: `${fault}; every company's engine refuses payments, loosening policy changes and key enrolments until it can be used (fail closed): put the right key in, or delete both settings to sign with the local key again (docs/security/runbooks/google-kms-signer.md)` }] } : {}) };
}
