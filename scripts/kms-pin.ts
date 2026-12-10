// npm run kms:pin: pin a KMS key's public key (P04-006; docs/security/runbooks/google-kms-signer.md). Reads the public
// key of an ML-DSA-65 key version in Google Cloud KMS once (getPublicKey, NIST_PQC format, its CRC32C checked), prints its
// SHA-256, and with --write puts that pin in docs/security/kms-public-keys.json, to be reviewed and committed. Purser
// Cloud uses a KMS key only once it is pinned there, and refuses it when the KMS later publishes another public key.
//
//   GOOGLE_OAUTH_ACCESS_TOKEN=$(gcloud auth print-access-token) npm run kms:pin -- \
//     --key-version projects/<project>/locations/<location>/keyRings/<ring>/cryptoKeys/<key>/cryptoKeyVersions/1 [--write] [--replace]
//
// The token is the owner's own short-lived gcloud token (an hour), read from the environment, never from the command
// line, never printed; it needs only cloudkms.cryptoKeyVersions.viewPublicKey on that key. A pin that is already there
// for the same version with another SHA-256 is refused unless --replace (a changed key is a decision, not a refresh).

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gcpKmsProvider } from "../src/crypto/signer/gcpKms.js";
import { GCP_KMS_ALGORITHM } from "../src/crypto/signer/googleKmsSigner.js";
import { KMS_PINS_SCHEMA, parseKmsPins, type KmsPin } from "../src/crypto/signer/kmsSigner.js";
import { sha256Hex } from "../src/crypto/signer/signer.js";

const MANIFEST = resolve("docs/security/kms-public-keys.json");
const TOKEN_ENV = "GOOGLE_OAUTH_ACCESS_TOKEN";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function fail(msg: string): never {
  console.error(`kms:pin: ${msg}`);
  process.exit(2);
}

const keyVersion = arg("--key-version") ?? fail("give --key-version projects/…/cryptoKeyVersions/<n>");
const purpose = arg("--purpose") ?? "checkpoint-anchor";
const token = process.env[TOKEN_ENV]?.trim() || fail(`set ${TOKEN_ENV} (gcloud auth print-access-token) in the environment`);

const provider = gcpKmsProvider({ keyVersion, algorithm: GCP_KMS_ALGORITHM, accessToken: async () => token });
const key = await provider.describe().catch((e: unknown) => fail(e instanceof Error ? e.message : "Cloud KMS could not be reached"));
const pin: KmsPin = { provider: "gcp-kms", purpose, key_version: keyVersion, algorithm: GCP_KMS_ALGORITHM, public_key_sha256: sha256Hex(key.publicKey), pinned_at: new Date().toISOString().slice(0, 10) };
console.log(`${keyVersion}\n  ${GCP_KMS_ALGORITHM}, ${key.publicKey.length}-byte public key\n  SHA-256 ${pin.public_key_sha256}`);

if (process.argv.includes("--write")) {
  const pins = parseKmsPins(JSON.parse(readFileSync(MANIFEST, "utf8")));
  const had = pins.keys.find((k) => k.key_version === keyVersion);
  if (had && had.public_key_sha256 !== pin.public_key_sha256 && !process.argv.includes("--replace")) {
    fail(`${keyVersion} is pinned to ${had.public_key_sha256.slice(0, 16)}…, and Cloud KMS now publishes ${pin.public_key_sha256.slice(0, 16)}…: refused (--replace if the key was changed on purpose)`);
  }
  const keys = [...pins.keys.filter((k) => k.key_version !== keyVersion), had && had.public_key_sha256 === pin.public_key_sha256 ? had : pin];
  writeFileSync(MANIFEST, `${JSON.stringify({ ...pins, v: KMS_PINS_SCHEMA, keys }, null, 2)}\n`);
  console.log(`  pinned in ${MANIFEST}: review and commit it, then deploy`);
}
