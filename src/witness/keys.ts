// The head log's key (src/witness/publish.ts): the Ed25519 key that signs Purser's checkpoint-head log, so a witness
// (witness-server/) cosigns only that log's checkpoints. Like the transparency key (src/transparency/transparency.ts):
// never in the repository, a record or a log line; read from PURSER_HEAD_LOG_KEY (the PEM) or from the file
// PURSER_HEAD_LOG_KEY_FILE names (outside the repository, mode 0600). Its public half, as a C2SP vkey, is public: the
// witness is configured with it, and verifiers pin it. Errors name the variable or the path, never the key.

import { createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { WitnessError } from "./heads.js";
import { ed25519Raw, formatVkey, parseVkey, SIG_TYPE, type Vkey } from "./tlog.js";

export const LOG_KEY_ENV = "PURSER_HEAD_LOG_KEY";
export const LOG_KEY_FILE_ENV = "PURSER_HEAD_LOG_KEY_FILE";
/** The head log's origin unless PURSER_HEAD_LOG_ORIGIN says otherwise: a name under Purser's own host (C2SP: a schema-less URL). */
export const DEFAULT_ORIGIN = "kit11.max-31b.workers.dev/checkpoint-heads";

const inside = (dir: string, p: string) => {
  const rel = relative(realpathSync(dir), realpathSync(p));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** Which variables hold a log key (the PEM, or the file holding it), and the command that makes one. */
export interface LogKeyNames { key: string; file: string; make: string; what: string }
const HEAD_LOG_NAMES: LogKeyNames = { key: LOG_KEY_ENV, file: LOG_KEY_FILE_ENV, make: "npm run witness -- log-key --out <file>", what: "head-log key" };

/**
 * The head log's signing key (or, with `names`, another log's: the key-rotation log, src/crypto/rotation/host.ts), from
 * the environment; checked to be Ed25519, and a file to be outside `root` and 0600.
 */
export function loadLogKey(root: string, env: Record<string, string | undefined> = process.env, names: LogKeyNames = HEAD_LOG_NAMES): KeyObject {
  let pem: string, from: string;
  if (env[names.key]) { pem = env[names.key]!; from = names.key; }
  else if (env[names.file]) {
    const file = resolve(env[names.file]!);
    from = file;
    if (!existsSync(file)) throw new WitnessError(`no key file at ${file}`);
    if (inside(root, file)) throw new WitnessError(`${file} is inside the repository: keep the key file outside it`);
    if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) throw new WitnessError(`${file} is readable by others: chmod 600 it`);
    pem = readFileSync(file, "utf8");
  } else throw new WitnessError(`no ${names.what}: set ${names.key} or ${names.file} (${names.make})`);
  let key: KeyObject;
  try { key = createPrivateKey(pem); } catch { throw new WitnessError(`${from} holds no private key`); }
  if (key.asymmetricKeyType !== "ed25519") throw new WitnessError(`${from} is not an Ed25519 key`);
  return key;
}

/** The log's vkey (signed-note Ed25519, type 0x01), from its key. */
export const logVkey = (origin: string, key: KeyObject): Vkey => parseVkey(formatVkey({ name: origin, type: SIG_TYPE.ed25519, publicKey: ed25519Raw(key) }));

/** A new head-log key written to `out` (outside `root`, mode 0600, never over a file); returns its vkey text. */
export function generateLogKey(root: string, out: string, origin: string): string {
  const file = resolve(out);
  if (existsSync(file)) throw new WitnessError(`${file} exists: not overwritten`);
  mkdirSync(dirname(file), { recursive: true });
  if (inside(root, dirname(file))) throw new WitnessError(`${file} is inside the repository: keep the key file outside it`);
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  return formatVkey({ name: origin, type: SIG_TYPE.ed25519, publicKey: ed25519Raw(privateKey) });
}
