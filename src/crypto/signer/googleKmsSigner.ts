// GoogleKmsSigner (P04-006, X-PLAN-004): the KmsSigner (./kmsSigner.ts) of an ML-DSA-65 key in Google Cloud KMS,
// through the REST API (./gcpKms.ts: CryptoKeyVersions.getPublicKey with publicKeyFormat NIST_PQC, and
// CryptoKeyVersions.asymmetricSign; https://docs.cloud.google.com/kms/docs/reference/rest/v1/
// projects.locations.keyRings.cryptoKeys.cryptoKeyVersions, read 10 Dec 2026). Post-quantum signing in Cloud KMS is
// generally available since July 2026 (ML-DSA-44/65/87 and SLH-DSA-SHA2-128s; software protection level).
//
// The key's algorithm is PQ_SIGN_ML_DSA_65_EXTERNAL_MU: Purser computes FIPS 204's mu here (SHAKE256 over the public
// key's hash, the FIPS 204 context string and the message) and Cloud KMS signs mu (Digest.externalMu). So the context
// strings of Purser's records ("purser.checkpoint/v1") are kept, and the signature is an ordinary pure ML-DSA-65
// signature that any FIPS 204 verifier checks with the public key; pure PQ_SIGN_ML_DSA_65 signs with an empty context.
//
// In a Worker the access token comes from a service account's JSON key held as a Worker secret
// (./googleServiceAccount.ts); on Google's own runtimes from the metadata server (./gcpKms.ts metadataAccessToken).
// Selected by configuration (googleKmsConfig): both settings set, this signer; neither, the caller's local key; one
// alone, bad_config. There is no fallback: a KMS that cannot be reached, or whose key no longer matches its pin, gives
// an error and no signature.

import { gcpKmsProvider } from "./gcpKms.js";
import { pinFor, type KmsPins, type KmsSigner } from "./kmsSigner.js";
import { openSigner, SignerError } from "./signer.js";
import type { Fetch } from "./awsKms.js";

/** The Worker var naming the key version (a name, not a secret). */
export const GCP_KMS_KEY_ENV = "PURSER_GCP_KMS_ML_DSA_KEY";
/** The Worker secret holding the service account's JSON key (the credential; read by name, never logged). */
export const GCP_KMS_CREDENTIALS_ENV = "PURSER_GCP_KMS_CREDENTIALS";
export const GCP_KMS_ALGORITHM = "PQ_SIGN_ML_DSA_65_EXTERNAL_MU";

export interface GoogleKmsConfig {
  keyVersion: string;
  credentialJson: string;
}

/**
 * The configuration in an environment: null when neither setting is set (the local key signs), both when both are, and
 * SignerError bad_config when only one is (a half-configured KMS is never taken for "off").
 */
export function googleKmsConfig(env: Record<string, string | undefined>): GoogleKmsConfig | null {
  const keyVersion = env[GCP_KMS_KEY_ENV]?.trim() ?? "";
  const credentialJson = env[GCP_KMS_CREDENTIALS_ENV]?.trim() ?? "";
  if (!keyVersion && !credentialJson) return null;
  if (!keyVersion) throw new SignerError("bad_config", `${GCP_KMS_CREDENTIALS_ENV} is set and ${GCP_KMS_KEY_ENV} is not: name the Cloud KMS key version that signs`);
  if (!credentialJson) throw new SignerError("bad_config", `${GCP_KMS_KEY_ENV} is set and ${GCP_KMS_CREDENTIALS_ENV} is not: set the service account's JSON key as a Worker secret`);
  return { keyVersion, credentialJson };
}

export interface GoogleKmsSignerOptions {
  keyVersion: string;
  /** The committed pin manifest (docs/security/kms-public-keys.json): the key version must be in it. */
  pins: KmsPins;
  accessToken: () => Promise<string>;
  fetch?: Fetch;
  /** Default https://cloudkms.googleapis.com. */
  endpoint?: string;
}

/** What a failure is reported as: a SignerError keeps its words; anything else (a network failure) says only that. */
const asSignerError = (e: unknown): SignerError => (e instanceof SignerError ? e : new SignerError("provider_error", "Cloud KMS could not be reached"));

/**
 * Opens the key: reads its public key from Cloud KMS (NIST_PQC format, its CRC32C checked) and refuses it unless it is
 * PQ_SIGN_ML_DSA_65_EXTERNAL_MU, the configured version, and the very key the manifest pins (public_key_mismatch).
 */
export async function openGoogleKmsSigner(o: GoogleKmsSignerOptions): Promise<KmsSigner> {
  const pin = pinFor(o.pins, "gcp-kms", o.keyVersion);
  if (pin.algorithm !== GCP_KMS_ALGORITHM) throw new SignerError("algorithm_mismatch", `the pin of ${o.keyVersion} is for ${pin.algorithm}, not ${GCP_KMS_ALGORITHM}`);
  let checked;
  try {
    const provider = gcpKmsProvider({ keyVersion: o.keyVersion, algorithm: GCP_KMS_ALGORITHM, accessToken: o.accessToken, ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.endpoint ? { endpoint: o.endpoint } : {}) });
    checked = await openSigner(provider, { algorithm: "ml-dsa-65", keyId: o.keyVersion, publicKeySha256: pin.public_key_sha256 });
  } catch (e) {
    throw asSignerError(e);
  }
  const signer = `gcp-kms:${o.keyVersion}`;
  const trustedPublicKeySha256 = o.pins.keys.filter((k) => k.provider === "gcp-kms" && k.purpose === pin.purpose).map((k) => k.public_key_sha256);
  return {
    provider: "gcp-kms", algorithm: "ml-dsa-65", keyVersion: o.keyVersion, publicKey: checked.publicKey, publicKeySha256: checked.fingerprint, signer, trustedPublicKeySha256,
    async sign(message, context) {
      try {
        // openSigner's sign: Cloud KMS signs mu, and the signature is verified here under the pinned key before use.
        const signature = await checked.sign(message, { context });
        return { signature, keyVersion: o.keyVersion, signer };
      } catch (e) {
        throw asSignerError(e);
      }
    },
  };
}
