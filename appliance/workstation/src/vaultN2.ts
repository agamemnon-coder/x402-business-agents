// Notary N2 inside the Purser Vault: its key pair, made on the device, never in the image.
//
// The vault has no writable disk and no TPM of its own: the host's TPM unseals the vault's 32-byte seed and hands it in
// once per start (purser-vault-seed.service, SEED_PORT). The vault agent derives N2's two key seeds from it with
// HKDF-SHA256 under their own labels (so they are independent of the vault's passkey and of each other), writes them to
// a tmpfs that only exists inside the microVM (0700 directory, 0600 files, the notary's own file format,
// notary/src/keys.ts), and vault-init then starts N2 with them. Nothing is baked into the image: the same image on
// another laptop, or with another seed, gives other keys; the image's files hold no key (test/purser-os-followups.test.ts).
import { createPrivateKey, hkdfSync } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const N2_KEYS_DIR = "/run/purser-notary/keys";
export const N2_KDF_SALT = "purser-vault/n2-keys/v1";
/** The notary's own file names (notary/src/keys.ts ED25519_FILE, ML_DSA_FILE). */
export const N2_FILES = { ed25519: "notary-ed25519.pem", mlDsa: "notary-ml-dsa-65.seed" } as const;
/** PKCS#8 for an Ed25519 private key: this prefix, then the 32-byte seed (RFC 8410). */
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/** N2's two key seeds from the vault's seed: an Ed25519 private key (PKCS#8 PEM) and an ML-DSA-65 key-generation seed. */
export function n2KeyFiles(vaultSeed: Uint8Array): { ed25519Pem: string; mlDsaSeedHex: string } {
  if (vaultSeed.length !== 32) throw new Error("the vault's seed is 32 bytes");
  const derive = (info: string) => Buffer.from(hkdfSync("sha256", vaultSeed, N2_KDF_SALT, info, 32));
  const ed = derive("notary-ed25519");
  const pem = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, ed]), format: "der", type: "pkcs8" }).export({ type: "pkcs8", format: "pem" }) as string;
  return { ed25519Pem: pem, mlDsaSeedHex: derive("notary-ml-dsa-65").toString("hex") };
}

/** Write N2's key files where vault-init's N2 reads them (a tmpfs inside the microVM). */
export function writeN2Keys(vaultSeed: Uint8Array, dir: string = N2_KEYS_DIR): void {
  const k = n2KeyFiles(vaultSeed);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  writeFileSync(join(dir, N2_FILES.ed25519), k.ed25519Pem, { mode: 0o600, flag: "w" });
  writeFileSync(join(dir, N2_FILES.mlDsa), `${k.mlDsaSeedHex}\n`, { mode: 0o600, flag: "w" });
}
