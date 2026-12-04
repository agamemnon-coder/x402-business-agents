// The code transparency key and the log (docs/security/code-transparency.md, "Keys"): the runner side, in Node.
//
// The code transparency key is its own key: an Ed25519 private key made by `npm run code-transparency -- keygen`
// (random, never derived from another key), read from PURSER_CODE_TRANSPARENCY_KEY (its PEM) or from the 0600 file
// outside the repo that PURSER_CODE_TRANSPARENCY_KEY_FILE names. Its ML-DSA-65 half is derived from that key's own seed
// by the hybrid construction of src/audit/pq.ts, under its own HKDF label (ML_DSA_CODE_INFO). The public halves are
// committed in docs/transparency/code/purser-code-transparency.pub.json and pinned by every client.
//
// The log is Sigstore's Rekor, through src/transparency/: the signed manifest's canonical JSON is the artifact, its
// SHA-256 goes into a hashedrekord v0.0.1 entry signed by Purser's transparency key (ECDSA P-256, the key Purser's other
// Rekor entries carry: Rekor's hashedrekord takes no pure Ed25519), and the log's answer is checked offline with
// ./verify.ts before it is kept. No key, PEM or seed is ever printed or written into a record.

import { createPublicKey, createPrivateKey, generateKeyPairSync, sign as nodeSign, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { ed25519Seed, ML_DSA_CODE_INFO, mlDsaFromSeed, pqSign, type PqSigner } from "../audit/pq.js";
import { hashedRekord, keyId, type LogTrust, type RekorClient } from "../transparency/rekor.js";
import { readPurserKey, rekorTrust } from "../transparency/transparency.js";
import { canonicalJson, LOG_RECORD_SCHEMA, SIGNED_SCHEMA, signedArtifact, toB64u, type CodeLogRecord, type CodeManifest, type SignedCodeManifest } from "./manifest.js";
import { logProblems, rawKeyId, sha256Hex, signatureProblems, type CodeTrust } from "./verify.js";

export const CODE_KEY_ENV = "PURSER_CODE_TRANSPARENCY_KEY";
export const CODE_KEY_FILE_ENV = "PURSER_CODE_TRANSPARENCY_KEY_FILE";
/** Where the public halves are committed. */
export const CODE_PUB_FILE = "docs/transparency/code/purser-code-transparency.pub.json";
/** The schema of that file. */
export const CODE_PUB_SCHEMA = "purser.code-transparency-key/v1";
/** The other Purser signing keys' variables: the code transparency key must not be any of them. */
const OTHER_KEY_ENVS = ["PURSER_CHECKPOINT_KEY", "PURSER_TRANSPARENCY_KEY", "PURSER_CLOUD_CHECKPOINT_KEY", "PURSER_CLOUD_KEY", "PURSER_CLOUD_CARD_KEY", "PURSER_ENROLMENT_SEAL_KEY"];

export class CodeKeyError extends Error {}

/** The code transparency key: its Ed25519 private key and the ML-DSA-65 pair derived from its seed. */
export interface CodeKey { ed: KeyObject; pq: PqSigner; edPublic: string; edKeyId: string }

export interface CodePublicKey { schema: typeof CODE_PUB_SCHEMA; ed25519: string; ml_dsa_65: string; ed25519_key_id: string; ml_dsa_65_key_id: string }

const edRaw = (k: KeyObject): Uint8Array => new Uint8Array(createPublicKey(k).export({ format: "der", type: "spki" })).subarray(12);

/** The key pair from a PEM: refuses anything but an Ed25519 private key. */
export async function codeKeyFromPem(pem: string, from = "the key"): Promise<CodeKey> {
  let ed: KeyObject;
  try { ed = createPrivateKey(pem); } catch { throw new CodeKeyError(`${from} holds no private key`); }
  if (ed.asymmetricKeyType !== "ed25519") throw new CodeKeyError(`${from} is not an Ed25519 key`);
  const pq = mlDsaFromSeed(ed25519Seed(ed), 65, ML_DSA_CODE_INFO);
  const raw = edRaw(ed);
  return { ed, pq, edPublic: toB64u(raw), edKeyId: await rawKeyId(raw) };
}

const inside = (dir: string, p: string) => {
  const rel = relative(realpathSync(dir), realpathSync(p));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * The key from the environment (PURSER_CODE_TRANSPARENCY_KEY, or the file PURSER_CODE_TRANSPARENCY_KEY_FILE names:
 * outside the repo, 0600), checked against the committed public key, and refused when it is another Purser key.
 * Errors name the variable or the path, never the key.
 */
export async function loadCodeKey(root: string, env: Record<string, string | undefined> = process.env): Promise<CodeKey> {
  let pem: string, from: string;
  if (env[CODE_KEY_ENV]) { pem = env[CODE_KEY_ENV]!; from = CODE_KEY_ENV; }
  else if (env[CODE_KEY_FILE_ENV]) {
    const file = resolve(env[CODE_KEY_FILE_ENV]!);
    from = file;
    if (!existsSync(file)) throw new CodeKeyError(`no key file at ${file}`);
    if (inside(root, file)) throw new CodeKeyError(`${file} is inside the repository: keep the key file outside it`);
    if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) throw new CodeKeyError(`${file} is readable by others: chmod 600 it`);
    pem = readFileSync(file, "utf8");
  } else throw new CodeKeyError(`no code transparency key: set ${CODE_KEY_ENV} or ${CODE_KEY_FILE_ENV} (docs/security/code-transparency.md)`);
  for (const other of OTHER_KEY_ENVS) if (env[other] && env[other]!.trim() === pem.trim()) throw new CodeKeyError(`${from} is the same key as ${other}: the code transparency key is its own key`);
  const key = await codeKeyFromPem(pem, from);
  const pub = readCodePublicKey(root);
  if (pub.ed25519 !== key.edPublic || pub.ml_dsa_65 !== key.pq.publicKey) throw new CodeKeyError(`${from} is not the key whose public halves are ${CODE_PUB_FILE}`);
  return key;
}

/** The committed public key file; throws when it is missing or malformed. */
export function readCodePublicKey(root: string): CodePublicKey {
  const file = join(root, CODE_PUB_FILE);
  if (!existsSync(file)) throw new CodeKeyError(`no ${CODE_PUB_FILE}: make the key with npm run code-transparency -- keygen --out <file outside the repo>, and commit the public file`);
  const p = JSON.parse(readFileSync(file, "utf8")) as CodePublicKey;
  if (p.schema !== CODE_PUB_SCHEMA || typeof p.ed25519 !== "string" || typeof p.ml_dsa_65 !== "string") throw new CodeKeyError(`${CODE_PUB_FILE} is not a ${CODE_PUB_SCHEMA}`);
  return p;
}

/** The keys a check pins, from the committed files: the code key, Purser's log-submission key, Rekor's key. */
export function committedTrust(root: string): CodeTrust {
  const code = readCodePublicKey(root);
  const log = rekorTrust(root);
  return { codeKey: { ed25519: code.ed25519, ml_dsa_65: code.ml_dsa_65 }, logSignerPem: readPurserKey(root), log: { publicKeyPem: log.publicKeyPem, origin: log.origin } };
}

/** The public file for a key. */
export const publicKeyOf = (k: CodeKey): CodePublicKey => ({ schema: CODE_PUB_SCHEMA, ed25519: k.edPublic, ml_dsa_65: k.pq.publicKey, ed25519_key_id: k.edKeyId, ml_dsa_65_key_id: k.pq.keyId });

/**
 * A new code transparency key (random): the private key to `out` (outside the repo, 0600, never over a file), the public
 * halves to docs/transparency/code/purser-code-transparency.pub.json (only with `replace` when one is there: rotating
 * the key is a decision every client must follow). Returns the key ids.
 */
export async function generateCodeKey(root: string, out: string, o: { replace?: boolean } = {}): Promise<CodePublicKey> {
  const file = resolve(out);
  if (existsSync(file)) throw new CodeKeyError(`${file} exists: not overwritten`);
  mkdirSync(dirname(file), { recursive: true });
  if (inside(root, dirname(file))) throw new CodeKeyError(`${file} is inside the repository: keep the key file outside it`);
  const pubFile = join(root, CODE_PUB_FILE);
  if (existsSync(pubFile) && !o.replace) throw new CodeKeyError(`${CODE_PUB_FILE} exists: pass --replace to rotate the key`);
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  writeFileSync(file, pem, { mode: 0o600, flag: "wx" });
  const pub = publicKeyOf(await codeKeyFromPem(pem));
  mkdirSync(dirname(pubFile), { recursive: true });
  writeFileSync(pubFile, `${JSON.stringify(pub, null, 2)}\n`);
  return pub;
}

/** Signs a manifest with both halves (Ed25519 pure; ML-DSA-65 deterministic, context purser.code-manifest/v1). */
export async function signManifest(m: CodeManifest, k: CodeKey): Promise<SignedCodeManifest> {
  const message = canonicalJson(m);
  const signed: SignedCodeManifest = {
    schema: SIGNED_SCHEMA, manifest: m,
    signature: {
      ed25519: { key_id: k.edKeyId, sig: toB64u(new Uint8Array(nodeSign(null, Buffer.from(message, "utf8"), k.ed))) },
      ml_dsa_65: { key_id: k.pq.keyId, sig: pqSign("codeManifest", message, k.pq) },
    },
  };
  const own = await signatureProblems(signed, { ed25519: k.edPublic, ml_dsa_65: k.pq.publicKey });
  if (own.length) throw new CodeKeyError(`the manifest's own signature does not verify: ${own.join("; ")}`);
  return signed;
}

/**
 * Publishes a signed manifest in the log: a hashedrekord of SHA-256 of its canonical JSON, signed by the log-submission
 * key (ECDSA P-256), sent to the log; the answer is checked offline (./verify.ts logProblems) before it is returned.
 */
export async function publishToLog(signed: SignedCodeManifest, submitKey: KeyObject, submitKeyPem: string, client: RekorClient, log: LogTrust, trust: CodeTrust): Promise<CodeLogRecord> {
  const artifact = signedArtifact(signed);
  const digest = await sha256Hex(artifact);
  const sig = nodeSign("sha256", artifact, submitKey).toString("base64");
  const { uuid, entry } = await client.createEntry(hashedRekord(digest, sig, submitKeyPem));
  const record: CodeLogRecord = { schema: LOG_RECORD_SCHEMA, signed, artifact_sha256: digest, log: { url: client.url, origin: log.origin, log_id: keyId(log.publicKeyPem) }, uuid, entry };
  const { problems } = await logProblems(record, trust);
  if (problems.length) throw new CodeKeyError(`the log's answer does not verify: ${problems.join("; ")}`);
  return record;
}
