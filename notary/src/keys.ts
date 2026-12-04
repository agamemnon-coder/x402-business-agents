// The notary's own hybrid key pair: Ed25519 and ML-DSA-65, made on the notary's machine the first time it starts, from
// the OS's CSPRNG, and never derived from any Purser key (an attacker who holds every Purser secret learns nothing of
// these). Two independent 32-byte seeds: the Ed25519 private key (PKCS#8 PEM) and the ML-DSA-65 key generation seed
// (FIPS 204 ML-DSA.KeyGen from a 32-byte seed), each in its own file, mode 0600, written once (O_EXCL: an existing
// file is never overwritten) and fsynced. The notary refuses to start on a key file anyone but its owner can read.
// The public keys are printed at every start for the owner to pin in Purser (they are not secret).

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

/** Where the keys and the store live unless NOTARY_DATA_DIR says otherwise: the Windows service's, or the container's volume. */
export const defaultDataDir = (platform: NodeJS.Platform = process.platform): string => (platform === "win32" ? "C:\\ProgramData\\PurserNotary\\data" : "/data");

export const ED25519_FILE = "notary-ed25519.pem";
export const ML_DSA_FILE = "notary-ml-dsa-65.seed";

export interface NotaryKeys {
  ed25519: KeyObject;
  /** The raw 32-byte Ed25519 public key, base64url. */
  ed25519Public: string;
  mlDsaSecret: Uint8Array;
  /** The raw 1952-byte ML-DSA-65 public key, base64url. */
  mlDsaPublic: string;
  /** The first 16 hex of SHA-256(Ed25519 public ‖ ML-DSA-65 public): names this key pair in every co-signature. */
  keyId: string;
}

/** What the owner pins in Purser, and compares on the notary's console. */
export interface PublicKeys { scheme: "ed25519+ml-dsa-65"; key_id: string; ed25519: string; ml_dsa_65: string }

/** Writes `data` to a new file only its owner can read; refuses if the file exists. */
function writeSecret(path: string, data: string): void {
  const fd = openSync(path, "wx", 0o600);
  try {
    writeSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Throws unless `path` is a regular file of this process's user that no one else may read or write. On Windows the mode
 * bits mean nothing: there the data folder's NTFS ACL (inheritance removed; only the service's own account and
 * Administrators) is what protects the keys, set and checked by notary/deploy/windows/install.ps1 (Assert-NotaryAcl).
 */
export function checkPrivate(path: string, platform: NodeJS.Platform = process.platform): void {
  const s = statSync(path);
  if (!s.isFile()) throw new Error(`${path} is not a regular file`);
  if (platform === "win32") return;
  if ((s.mode & 0o077) !== 0) throw new Error(`${path} is readable or writable by others (mode ${(s.mode & 0o777).toString(8)}); chmod 600 it before the notary starts`);
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  if (uid !== null && s.uid !== uid) throw new Error(`${path} belongs to uid ${s.uid}, not to the notary's user (${uid})`);
}

const keyId = (ed: Buffer, ml: Uint8Array) => createHash("sha256").update(ed).update(ml).digest("hex").slice(0, 16);

/** The key pair in `dir`, made there first if neither file exists. Half a pair on disk is refused, never completed. */
export function loadOrCreateKeys(dir: string): { keys: NotaryKeys; created: boolean } {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const edPath = join(dir, ED25519_FILE);
  const mlPath = join(dir, ML_DSA_FILE);
  const [hasEd, hasMl] = [existsSync(edPath), existsSync(mlPath)];
  if (hasEd !== hasMl) throw new Error(`only one of ${ED25519_FILE} and ${ML_DSA_FILE} is in ${dir}: restore both from the backup; the notary does not make half a key pair`);
  let created = false;
  if (!hasEd) {
    const { privateKey } = generateKeyPairSync("ed25519");
    writeSecret(edPath, privateKey.export({ type: "pkcs8", format: "pem" }) as string);
    writeSecret(mlPath, `${randomBytes(32).toString("hex")}\n`);
    created = true;
  }
  checkPrivate(edPath);
  checkPrivate(mlPath);
  const ed25519 = createPrivateKey(readFileSync(edPath));
  if (ed25519.asymmetricKeyType !== "ed25519") throw new Error(`${ED25519_FILE} is not an Ed25519 key`);
  const seedHex = readFileSync(mlPath, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(seedHex)) throw new Error(`${ML_DSA_FILE} is not a 32-byte seed in hex`);
  const { secretKey, publicKey } = ml_dsa65.keygen(Buffer.from(seedHex, "hex"));
  const edPub = Buffer.from(createPublicKey(ed25519).export({ format: "jwk" }).x!, "base64url");
  return {
    keys: { ed25519, ed25519Public: edPub.toString("base64url"), mlDsaSecret: secretKey, mlDsaPublic: Buffer.from(publicKey).toString("base64url"), keyId: keyId(edPub, publicKey) },
    created,
  };
}

export function publicKeys(k: NotaryKeys): PublicKeys {
  return { scheme: "ed25519+ml-dsa-65", key_id: k.keyId, ed25519: k.ed25519Public, ml_dsa_65: k.mlDsaPublic };
}
