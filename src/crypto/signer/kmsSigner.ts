// A KMS signer (P04-006, X-PLAN-004; docs/security/key-custody.md): Purser's server-side ML-DSA-65 signature made by an
// external KMS, so the private key is never in a Worker's memory or env. What a caller holds is the key's name (a
// Cloud KMS CryptoKeyVersion), its public key and the means to ask the KMS to sign; never key material.
//
// The public key is not taken on the KMS's word. It is fetched once by the owner (npm run kms:pin), its SHA-256 written
// to a committed manifest (docs/security/kms-public-keys.json), and a KMS whose published key no longer matches that pin
// is refused before anything is signed; every signature it returns is then verified here under the pinned key
// (src/crypto/signer/signer.ts openSigner). Verification needs only the public key: anyone checks a signature as before.
// No ML-DSA code is imported statically here (signer.ts loads it on first use), so a Worker can use this file.

import { z } from "zod";
import { SignerError } from "./signer.js";

/** One ML-DSA-65 key in a KMS, opened and checked against its pin. */
export interface KmsSigner {
  /** Which KMS: "gcp-kms" (Google Cloud KMS). */
  readonly provider: "gcp-kms";
  readonly algorithm: "ml-dsa-65";
  /** The KMS's name for the exact key version that signs (projects/…/cryptoKeyVersions/<n>). */
  readonly keyVersion: string;
  /** FIPS 204 raw public key (1952 bytes), as pinned. */
  readonly publicKey: Uint8Array;
  /** SHA-256 of publicKey, hex: equal to the manifest's pin. */
  readonly publicKeySha256: string;
  /** What a record names as its signer: "<provider>:<keyVersion>". */
  readonly signer: string;
  /**
   * The SHA-256 of every key version of this provider and purpose the manifest pins, this one included: a record an
   * earlier pinned version signed still verifies during a rotation; one removed from the manifest no longer does.
   */
  readonly trustedPublicKeySha256: readonly string[];
  /**
   * ML-DSA-65 over `message` under the FIPS 204 `context` string, made in the KMS and verified here under the pinned
   * public key before it is returned. Throws SignerError (provider_error when the KMS cannot be reached): never a
   * signature by any other key.
   */
  sign(message: Uint8Array, context: Uint8Array): Promise<{ signature: Uint8Array; keyVersion: string; signer: string }>;
}

export const KMS_PINS_SCHEMA = "purser.kms-public-keys/v1";

const HEX64 = /^[0-9a-f]{64}$/;
const KmsPin = z.object({
  provider: z.literal("gcp-kms"),
  purpose: z.string().min(3).max(80),
  key_version: z.string().regex(/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/keyRings\/[A-Za-z0-9_-]+\/cryptoKeys\/[A-Za-z0-9_-]+\/cryptoKeyVersions\/\d+$/),
  algorithm: z.literal("PQ_SIGN_ML_DSA_65_EXTERNAL_MU"),
  public_key_sha256: z.string().regex(HEX64),
  pinned_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();
export type KmsPin = z.infer<typeof KmsPin>;
const KmsPins = z.object({ v: z.literal(KMS_PINS_SCHEMA), about: z.string().optional(), keys: z.array(KmsPin).max(32) }).strict();
export type KmsPins = z.infer<typeof KmsPins>;

/** The committed manifest, checked; bad_config when it is not one (fail closed: no pin, no KMS signer). */
export function parseKmsPins(raw: unknown): KmsPins {
  const r = KmsPins.safeParse(raw);
  if (!r.success) throw new SignerError("bad_config", "docs/security/kms-public-keys.json is not a KMS pin manifest (purser.kms-public-keys/v1)");
  const seen = new Set<string>();
  for (const k of r.data.keys) {
    if (seen.has(k.key_version)) throw new SignerError("bad_config", `docs/security/kms-public-keys.json pins ${k.key_version} twice`);
    seen.add(k.key_version);
  }
  return r.data;
}

/** The pin of one key version, or bad_config: a key version nobody pinned in the repository is never used. */
export function pinFor(pins: KmsPins, provider: KmsPin["provider"], keyVersion: string): KmsPin {
  const p = pins.keys.find((k) => k.provider === provider && k.key_version === keyVersion);
  if (!p) throw new SignerError("bad_config", `${provider} key ${keyVersion} has no pinned public key in docs/security/kms-public-keys.json (npm run kms:pin, then commit it)`);
  return p;
}
