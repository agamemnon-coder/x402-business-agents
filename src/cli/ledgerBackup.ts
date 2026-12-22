// npm run ledger-backup: encrypted backups of the runner's ledger (KIT11_DB, data/kit11.sqlite by default), opt-in
// (src/crypto/pqenc/; docs/security/pq-encryption.md, "The runner's ledger at rest"). The ledger holds invoices, bank
// details and payments in a plain SQLite file; a copy of it should never sit anywhere in the clear. A backup is a
// consistent snapshot (SQLite's serialize, taken in memory: no plaintext copy is ever written) sealed as an envelope:
//
//   with the owner's local key  PURSER_LEDGER_KEY_FILE names a file holding 32 random bytes (npm run ledger-backup --
//                               keygen); on a server, a systemd credential sealed to the TPM (systemd-creds encrypt
//                               --with-key=tpm2), which systemd decrypts into $CREDENTIALS_DIRECTORY for the service only.
//                               PURSER_LEDGER_KEY may carry the key itself instead (less good: the environment leaks
//                               further than a file). Never in the repository. Suite purser.pqenc/local-aes256gcm/v1.
//   to a recipient key (--to)   sealed with X-Wing (ML-KEM-768 + X25519) to the owner's recipient .pub: the machine
//                               that makes backups holds no key that opens them. Suite purser.pqenc/x-wing-aes256gcm/v1.
//
//   npm run ledger-backup -- keygen --out <key file>
//   npm run ledger-backup -- seal --out <file> [--db <ledger>] [--to <recipient.pub>] [--tenant runner]
//   npm run ledger-backup -- verify --in <file> [--key <recipient.key>] [--tenant runner]
//   npm run ledger-backup -- restore --in <file> --out <new ledger file> [--key <recipient.key>] [--tenant runner]
//
// verify and restore open the backup (refusing any change to it, a backup of another tenant, or another purpose), then
// check the result is a SQLite database whose PRAGMA integrity_check is ok; restore writes it as a new file (mode 0600,
// never over an existing one). The live ledger file itself stays plain while the runner uses it: an encrypted volume
// is still the owner's for that (docs/security/asvs-l2.md, V6.1.1).
//
// Exit codes: 0 done, 1 refused (nothing written), 2 usage or configuration.

import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { oneNameOnly } from "../db/fileId.js";
import { DEFAULT_LEDGER } from "../db/open.js";
import { openWithLocalKey, openWithRecipient, sealToRecipient, sealWithLocalKey, type EnvelopeHeader } from "../crypto/pqenc/envelope.js";
import { parseLocalKey, parsePublicKeyFile, parseSecretKeyFile } from "../crypto/pqenc/keys.js";
import { PqEncError, SUITE_LOCAL } from "../crypto/pqenc/suites.js";
import { secureRandomB64u } from "../crypto/random.js";
import { parseArgs, readInput, readSecretFile, refuseInsideGit, Refusal, UsageError, writeNew } from "./sealedFiles.js";

const USAGE = `npm run ledger-backup -- keygen --out <key file>
npm run ledger-backup -- seal --out <file> [--db <ledger>] [--to <recipient.pub>] [--tenant runner]
npm run ledger-backup -- verify --in <file> [--key <recipient.key>] [--tenant runner]
npm run ledger-backup -- restore --in <file> --out <new ledger file> [--key <recipient.key>] [--tenant runner]`;

export const LEDGER_KEY_ENV = { file: "PURSER_LEDGER_KEY_FILE", key: "PURSER_LEDGER_KEY" } as const;
const CONTENT_TYPE = "application/vnd.sqlite3";
const PURPOSE = "ledger-backup";

type Print = (line: string) => void;
type Env = Record<string, string | undefined>;

/** The owner's local key: from the file PURSER_LEDGER_KEY_FILE names (owner-only), else PURSER_LEDGER_KEY. */
function localKey(env: Env): Uint8Array {
  const file = env[LEDGER_KEY_ENV.file]?.trim();
  if (file) return parseLocalKey(readSecretFile(file, LEDGER_KEY_ENV.file));
  const inline = env[LEDGER_KEY_ENV.key];
  if (inline) return parseLocalKey(inline);
  throw new UsageError(`no ledger key: set ${LEDGER_KEY_ENV.file} to the key file (npm run ledger-backup -- keygen; on a server a TPM-sealed systemd credential), or seal to a recipient key with --to`);
}

function keygen(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--out"]);
  if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
  const path = flags.get("--out");
  if (!path) throw new UsageError("--out is needed");
  refuseInsideGit(path, "--out");
  writeNew(path, `${secureRandomB64u(32)}\n`, true);
  out(`${path}  SECRET (mode 0600): 32 random bytes; opens every backup sealed with it. Point ${LEDGER_KEY_ENV.file} at it.`);
  out(`on a server, seal it to the TPM and remove the plain file: systemd-creds encrypt --with-key=tpm2 --name=purser-ledger-key ${path} /etc/credstore.encrypted/purser-ledger-key`);
  out(`then in the unit: LoadCredentialEncrypted=purser-ledger-key and ${LEDGER_KEY_ENV.file}=\${CREDENTIALS_DIRECTORY}/purser-ledger-key`);
}

/** A consistent snapshot of the ledger, in memory: SQLite's own serialisation, through a read-only connection. */
function snapshot(path: string): Uint8Array {
  if (!existsSync(path)) throw new Refusal(`no backup was made: the ledger ${path} does not exist`);
  try { oneNameOnly(path); } catch (e) { throw new Refusal(`no backup was made: ${(e as Error).message}`); }
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try { return new Uint8Array(db.serialize()); } finally { db.close(); }
}

/** The opened bytes are a SQLite database that passes its integrity check: how many tables it has. */
function checkDatabase(bytes: Uint8Array): number {
  // The ledger runs in WAL mode, which an in-memory copy cannot: check a copy whose header says rollback journal
  // (file format bytes 18 and 19: 2 is WAL, 1 legacy). What is restored is the snapshot as it was taken.
  const copy = Buffer.from(bytes);
  if (copy.length >= 100 && copy.subarray(0, 16).toString("latin1") === "SQLite format 3\0" && copy[18] === 2 && copy[19] === 2) copy[18] = copy[19] = 1;
  let db: Database.Database | undefined;
  try {
    db = new Database(copy);
    const rows = db.pragma("integrity_check") as { integrity_check: string }[];
    if (rows.length !== 1 || rows[0]!.integrity_check !== "ok") throw new Refusal(`the backup's database fails its integrity check: ${rows.map((r) => r.integrity_check).slice(0, 3).join("; ")}`);
    return (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n;
  } catch (e) {
    if (e instanceof Refusal) throw e;
    throw new Refusal(`the backup opened, but is not a SQLite database: ${(e as Error).message}`);
  } finally { db?.close(); }
}

function seal(argv: string[], out: Print, env: Env): void {
  const { flags, positional } = parseArgs(argv, ["--out", "--db", "--to", "--tenant"]);
  if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
  const outPath = flags.get("--out");
  if (!outPath) throw new UsageError("--out is needed");
  const dbPath = flags.get("--db") ?? env.KIT11_DB ?? DEFAULT_LEDGER;
  const tenant = flags.get("--tenant") ?? "runner";
  const to = flags.get("--to");
  const recipient = to ? parsePublicKeyFile(new TextDecoder().decode(readInput(to, "--to"))) : null;
  const key = recipient ? null : localKey(env);
  const plaintext = snapshot(dbPath);
  const input = { plaintext, tenant, purpose: PURPOSE, contentType: CONTENT_TYPE } as const;
  const sealed = recipient ? sealToRecipient(input, recipient) : sealWithLocalKey(input, key!);
  writeNew(outPath, sealed, false);
  out(`${outPath}  the ledger ${dbPath} (${plaintext.length} bytes) sealed ${recipient ? `to key ${recipient.kid.slice(0, 16)}… (${recipient.suite})` : `with the local key (${SUITE_LOCAL})`}, tenant ${tenant}`);
}

function openBackup(flags: Map<string, string>, env: Env): { plaintext: Uint8Array; header: EnvelopeHeader } {
  const inPath = flags.get("--in");
  if (!inPath) throw new UsageError("--in is needed");
  const bytes = readInput(inPath, "--in");
  const expect = { tenant: flags.get("--tenant") ?? "runner", purpose: PURPOSE } as const;
  const keyPath = flags.get("--key");
  return keyPath ? openWithRecipient(bytes, parseSecretKeyFile(readSecretFile(keyPath, "--key")), expect) : openWithLocalKey(bytes, localKey(env), expect);
}

function verify(argv: string[], out: Print, env: Env): void {
  const { flags, positional } = parseArgs(argv, ["--in", "--key", "--tenant"]);
  if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
  const { plaintext, header } = openBackup(flags, env);
  const tables = checkDatabase(plaintext);
  out(`${flags.get("--in")}  opens: a SQLite ledger of ${plaintext.length} bytes, ${tables} tables, integrity ok; sealed ${header.created_at} under ${header.suite}`);
}

function restore(argv: string[], out: Print, env: Env): void {
  const { flags, positional } = parseArgs(argv, ["--in", "--out", "--key", "--tenant"]);
  if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
  const outPath = flags.get("--out");
  if (!outPath) throw new UsageError("--out is needed");
  if (existsSync(outPath)) throw new Refusal(`${outPath} exists: a restore never overwrites a ledger`);
  const { plaintext, header } = openBackup(flags, env);
  const tables = checkDatabase(plaintext);
  writeNew(outPath, plaintext, true);
  out(`${outPath}  restored: ${plaintext.length} bytes, ${tables} tables, integrity ok (sealed ${header.created_at}); point KIT11_DB at it`);
}

/** Runs the CLI; returns the exit code. */
export function run(argv: string[], out: Print = (l) => console.log(l), err: Print = (l) => console.error(l), env: Env = process.env): number {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === "keygen") keygen(rest, out);
    else if (cmd === "seal") seal(rest, out, env);
    else if (cmd === "verify") verify(rest, out, env);
    else if (cmd === "restore") restore(rest, out, env);
    else throw new UsageError(cmd ? `unknown command ${cmd}` : "no command");
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { err(`ledger-backup: ${e.message}\n${USAGE}`); return 2; }
    if (e instanceof PqEncError) { err(`ledger-backup: refused (${e.message})`); return 1; }
    if (e instanceof Refusal) { err(`ledger-backup: refused: ${e.message}`); return 1; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(run(process.argv.slice(2)));
