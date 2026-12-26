// The head log's key (src/witness/publish.ts): the Ed25519 key that signs Purser's checkpoint-head log, so a witness
// (witness-server/) cosigns only that log's checkpoints. Like the transparency key (src/transparency/transparency.ts):
// never in the repository, a record or a log line; read from PURSER_HEAD_LOG_KEY (the PEM) or from the file
// PURSER_HEAD_LOG_KEY_FILE names (outside the repository, mode 0600). Its public half, as a C2SP vkey, is public: the
// witness is configured with it, and verifiers pin it.
//
// 25 Dec 2026: a second key beside it, ML-DSA-87 (FIPS 204), made apart from random bytes of its own (PURSER_HEAD_LOG_PQ_KEY
// or PURSER_HEAD_LOG_PQ_KEY_FILE; src/audit/pqSeed.ts), so a head of the log still proves who signed it when Ed25519 can
// be forged. Its public half is a vkey too, which verifiers pin with the size it signs from. Errors name the variable or the path, never the key.

import { createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { mlDsaFromOwnSeed, type PqSigner } from "../audit/pq.js";
import { newPqSeedText, parsePqSeed } from "../audit/pqSeed.js";
import { WitnessError } from "./heads.js";
import { ed25519Raw, formatVkey, logPqVkey, parseVkey, SIG_TYPE, type Vkey } from "./tlog.js";

export const LOG_KEY_ENV = "PURSER_HEAD_LOG_KEY";
export const LOG_KEY_FILE_ENV = "PURSER_HEAD_LOG_KEY_FILE";
export const LOG_PQ_KEY_ENV = "PURSER_HEAD_LOG_PQ_KEY";
export const LOG_PQ_KEY_FILE_ENV = "PURSER_HEAD_LOG_PQ_KEY_FILE";
/** HKDF info of the log's ML-DSA key: never a checkpoint's key, even from the same seed file by mistake. */
const LOG_PQ_INFO = "purser/head-log/ml-dsa-87/v1";
/** The head log's origin unless PURSER_HEAD_LOG_ORIGIN says otherwise: a name under Purser's own host (C2SP: a schema-less URL). */
export const DEFAULT_ORIGIN = "kit11.max-31b.workers.dev/checkpoint-heads";

const inside = (dir: string, p: string) => {
  const rel = relative(realpathSync(dir), realpathSync(p));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** Which variables hold a log key (the PEM, or the file holding it), and the command that makes one. */
export interface LogKeyNames { key: string; file: string; make: string; what: string }
const HEAD_LOG_NAMES: LogKeyNames = { key: LOG_KEY_ENV, file: LOG_KEY_FILE_ENV, make: "npm run witness -- log-key --out <file>", what: "head-log key" };

/** A key's text from its variable, or from the file named: outside `root`, 0600. Null: neither is set. */
function keyText(root: string, env: Record<string, string | undefined>, names: { key: string; file: string }): { text: string; from: string } | null {
  if (env[names.key]) return { text: env[names.key]!, from: names.key };
  if (!env[names.file]) return null;
  const file = resolve(env[names.file]!);
  if (!existsSync(file)) throw new WitnessError(`no key file at ${file}`);
  if (inside(root, file)) throw new WitnessError(`${file} is inside the repository: keep the key file outside it`);
  if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) throw new WitnessError(`${file} is readable by others: chmod 600 it`);
  return { text: readFileSync(file, "utf8"), from: file };
}

/** The head log's second key (ML-DSA-87), or null when none is set; checked to be made apart from `beside`, the Ed25519 one. */
export function loadLogPqKey(root: string, beside: KeyObject, env: Record<string, string | undefined> = process.env): PqSigner | null {
  const got = keyText(root, env, { key: LOG_PQ_KEY_ENV, file: LOG_PQ_KEY_FILE_ENV });
  if (!got) return null;
  try { return mlDsaFromOwnSeed(parsePqSeed(got.text, got.from, beside), 87, LOG_PQ_INFO); } catch (e) { throw new WitnessError((e as Error).message); }
}

/** A new ML-DSA key for the head log written to `out` (as generateLogKey writes); returns its vkey text. */
export function generateLogPqKey(root: string, out: string, origin: string): string {
  const file = newKeyFile(root, out), text = newPqSeedText();
  writeFileSync(file, text, { mode: 0o600, flag: "wx" });
  return formatVkey(logPqVkey(origin, mlDsaFromOwnSeed(parsePqSeed(text, file, null), 87, LOG_PQ_INFO)));
}

/** Where a new key goes: not over a file, and outside `root`. */
function newKeyFile(root: string, out: string): string {
  const file = resolve(out);
  if (existsSync(file)) throw new WitnessError(`${file} exists: not overwritten`);
  mkdirSync(dirname(file), { recursive: true });
  if (inside(root, dirname(file))) throw new WitnessError(`${file} is inside the repository: keep the key file outside it`);
  return file;
}

/**
 * The head log's signing key (or, with `names`, another log's: the key-rotation log, src/crypto/rotation/host.ts), from
 * the environment; checked to be Ed25519, and a file to be outside `root` and 0600.
 */
export function loadLogKey(root: string, env: Record<string, string | undefined> = process.env, names: LogKeyNames = HEAD_LOG_NAMES): KeyObject {
  const got = keyText(root, env, names);
  if (!got) throw new WitnessError(`no ${names.what}: set ${names.key} or ${names.file} (${names.make})`);
  const { text: pem, from } = got;
  let key: KeyObject;
  try { key = createPrivateKey(pem); } catch { throw new WitnessError(`${from} holds no private key`); }
  if (key.asymmetricKeyType !== "ed25519") throw new WitnessError(`${from} is not an Ed25519 key`);
  return key;
}

/** The log's vkey (signed-note Ed25519, type 0x01), from its key. */
export const logVkey = (origin: string, key: KeyObject): Vkey => parseVkey(formatVkey({ name: origin, type: SIG_TYPE.ed25519, publicKey: ed25519Raw(key) }));

/** A new head-log key written to `out` (outside `root`, mode 0600, never over a file); returns its vkey text. */
export function generateLogKey(root: string, out: string, origin: string): string {
  const file = newKeyFile(root, out);
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  return formatVkey({ name: origin, type: SIG_TYPE.ed25519, publicKey: ed25519Raw(privateKey) });
}
