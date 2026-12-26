// npm run backup:offsite: sealed backups to a second location, and their restore into a scratch database
// (src/ops/offsiteBackup.ts; docs/ops/backup-and-restore.md). The recipient key pair is the owner's:
// `npm run export-sealed -- keygen --out <dir outside the repo>` writes <name>.pub (given to whatever makes backups) and
// <name>.key (the secret that opens them, kept by the owner only).
//
//   npm run backup:offsite -- ledger --to <recipient.pub> [--db <ledger>] [--dest dir:<path>|https://…]
//   npm run backup:offsite -- d1 --to <recipient.pub> --sql <export.sql> --database <name> [--dest …]
//       (the SQL from: npx wrangler d1 export <name> --remote --output <export.sql>, run in cloud/)
//   npm run backup:offsite -- restore --kind ledger|d1 --name <backup name> --key <recipient.key> --scratch <new db file>
//       [--database <name>] [--dest …]
//
// The destination is --dest, else PURSER_BACKUP_DEST (with PURSER_BACKUP_DEST_TOKEN): secrets the owner sets. None set:
// refused. The recipient's public key can also come from PURSER_BACKUP_RECIPIENT (the .pub file's text, e.g. a CI secret).
// PURSER_BACKUP_LOCK_DAYS: every copy is sent with S3's object lock for so many days. After each backup the lock is tried on
// a small object of its own; PURSER_BACKUP_LOCK=required: a destination where it could be replaced fails the run.
// Exit codes: 0 done, 1 refused (nothing counted as backed up or restored), 2 usage.

import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { oneNameOnly } from "../db/fileId.js";
import { parsePublicKeyFile, parseSecretKeyFile } from "../crypto/pqenc/keys.js";
import { PqEncError } from "../crypto/pqenc/suites.js";
import { DEFAULT_LEDGER } from "../db/open.js";
import { backupSigner, BackupRefused, destinationFrom, parseSignerPub, fetchBackup, lockOf, makeBackup, openBackup, pushBackup, restoreInto, type Fetch } from "../ops/offsiteBackup.js";
import { noteCopy } from "../ops/backupFreshness.js";
import { randomBytes } from "node:crypto";
import { parseArgs, readInput, readSecretFile, Refusal, refuseInsideGit, UsageError, writeNew } from "./sealedFiles.js";

const USAGE = `npm run backup:offsite -- ledger --to <recipient.pub> [--db <ledger>] [--dest dir:<path>|https://…]
npm run backup:offsite -- d1 --to <recipient.pub> --sql <export.sql> --database <name> [--dest …]
npm run backup:offsite -- restore --kind ledger|d1 --name <backup> --key <recipient.key> --scratch <new db file> [--signer-pub <file>] [--database <name>] [--dest …]
npm run backup:offsite -- signing-keygen --out <dir outside the repository>`;

type Env = Record<string, string | undefined>;
type Print = (l: string) => void;

/** The owner's backup-signing key: a 32-byte seed (hex or base64url) in PURSER_BACKUP_SIGNING_KEY_FILE (mode 0600) or PURSER_BACKUP_SIGNING_KEY. */
export function signer(env: Env) {
  const file = env.PURSER_BACKUP_SIGNING_KEY_FILE?.trim();
  const raw = (file ? readSecretFile(file, "PURSER_BACKUP_SIGNING_KEY_FILE") : env.PURSER_BACKUP_SIGNING_KEY ?? "").trim();
  if (!raw) throw new UsageError("no backup-signing key: PURSER_BACKUP_SIGNING_KEY_FILE (npm run backup:offsite -- signing-keygen) or PURSER_BACKUP_SIGNING_KEY");
  const seed = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64url");
  if (seed.length !== 32) throw new UsageError("the backup-signing key is not a 32-byte seed");
  return backupSigner(new Uint8Array(seed));
}

export function recipient(flags: Map<string, string>, env: Env) {
  const to = flags.get("--to");
  if (to) return parsePublicKeyFile(new TextDecoder().decode(readInput(to, "--to")));
  if (env.PURSER_BACKUP_RECIPIENT?.trim()) return parsePublicKeyFile(env.PURSER_BACKUP_RECIPIENT);
  throw new UsageError("no recipient key: --to <recipient.pub> or PURSER_BACKUP_RECIPIENT");
}

/** A consistent snapshot of the ledger, in memory (SQLite's serialise through a read-only connection). */
function snapshot(path: string): Uint8Array {
  if (!existsSync(path)) throw new Refusal(`no backup was made: the ledger ${path} does not exist`);
  try { oneNameOnly(path); } catch (e) { throw new Refusal(`no backup was made: ${(e as Error).message}`); }
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try { return new Uint8Array(db.serialize()); } finally { db.close(); }
}

export async function run(argv: string[], out: Print = (l) => console.log(l), err: Print = (l) => console.error(l), env: Env = process.env, fetchFn: Fetch = (u, i) => fetch(u, i)): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === "ledger" || cmd === "d1") {
      const { flags, positional } = parseArgs(rest, ["--to", "--db", "--dest", "--sql", "--database"]);
      if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
      const dest = destinationFrom(flags.get("--dest"), env, fetchFn);
      const to = recipient(flags, env);
      const kind: "runner-ledger" | "d1" = cmd === "ledger" ? "runner-ledger" : "d1";
      let source: string, plaintext: Uint8Array;
      if (kind === "runner-ledger") {
        const path = flags.get("--db") ?? env.KIT11_DB ?? DEFAULT_LEDGER;
        source = "runner"; plaintext = snapshot(path);
      } else {
        const sql = flags.get("--sql"), database = flags.get("--database");
        if (!sql || !database) throw new UsageError("d1 needs --sql <export.sql> and --database <name>");
        source = database; plaintext = readInput(sql, "--sql");
      }
      const { backup, manifest } = await makeBackup(kind, source, plaintext, to, signer(env));
      await pushBackup(dest, backup);
      const chains = kind === "runner-ledger" ? "the audit chain verified" : `${Object.keys(manifest.chains).length} companies' chains verified`;
      // Tried, not assumed: whether whoever holds this machine and its token could replace or delete the copies.
      const lock = await lockOf(dest, backup.name);
      noteCopy(kind === "runner-ledger" ? kind : `d1:${source}`, { at: backup.index.created_at, name: backup.name, locked: lock.locked }, env);
      out(`${backup.name}  ${plaintext.length} bytes, ${Object.keys(manifest.tables).length} tables, ${chains}; sealed to key ${to.kid.slice(0, 16)}… (X-Wing) and read back from ${dest.describe}`);
      (lock.locked ? out : err)(`backup:offsite: ${lock.words}`);
      if (!lock.locked && env.PURSER_BACKUP_LOCK === "required") { err("backup:offsite: the copy was made, and PURSER_BACKUP_LOCK=required asks for one nobody can replace: this run counts as failed"); return 1; }
      return 0;
    }
    if (cmd === "signing-keygen") {
      const { flags, positional } = parseArgs(rest, ["--out"]);
      const dir = flags.get("--out");
      if (positional.length || !dir) throw new UsageError("signing-keygen needs --out <dir outside the repository>");
      refuseInsideGit(dir, "--out");
      const seed = new Uint8Array(randomBytes(32));
      const s = backupSigner(seed);
      writeNew(`${dir}/backup-signing.key`, `${Buffer.from(seed).toString("hex")}\n`, true);
      writeNew(`${dir}/backup-signing.pub.json`, `${JSON.stringify({ ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 })}\n`, false);
      out(`${dir}/backup-signing.key  SECRET (mode 0600): signs every backup (PURSER_BACKUP_SIGNING_KEY_FILE)`);
      out(`${dir}/backup-signing.pub.json  pin it where restores run (PURSER_BACKUP_SIGNER_PUB, or --signer-pub)`);
      return 0;
    }
    if (cmd === "restore") {
      const { flags, positional } = parseArgs(rest, ["--kind", "--name", "--key", "--scratch", "--database", "--dest", "--signer-pub"]);
      if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
      const k = flags.get("--kind"), name = flags.get("--name"), key = flags.get("--key"), scratch = flags.get("--scratch");
      if ((k !== "ledger" && k !== "d1") || !name || !key || !scratch) throw new UsageError("restore needs --kind ledger|d1, --name, --key and --scratch");
      const kind: "runner-ledger" | "d1" = k === "ledger" ? "runner-ledger" : "d1";
      const source = kind === "runner-ledger" ? "runner" : flags.get("--database");
      if (!source) throw new UsageError("a d1 restore needs --database <name>");
      const dest = destinationFrom(flags.get("--dest"), env, fetchFn);
      const files = await fetchBackup(dest, name);
      const pub = flags.get("--signer-pub") ? new TextDecoder().decode(readInput(flags.get("--signer-pub")!, "--signer-pub")) : env.PURSER_BACKUP_SIGNER_PUB;
      if (!pub?.trim()) throw new UsageError("no pinned backup-signing public key: --signer-pub <file> or PURSER_BACKUP_SIGNER_PUB");
      const { plaintext, manifest } = openBackup(files, parseSecretKeyFile(readSecretFile(key, "--key")), { kind, source, signer: parseSignerPub(pub) });
      const facts = await restoreInto(kind, plaintext, manifest, scratch);
      out(`${scratch}  restored ${name} (made ${manifest.created_at}): ${Object.values(facts.tables).reduce((a, b) => a + b, 0)} rows in ${Object.keys(facts.tables).length} tables and every hash chain as the manifest says`);
      return 0;
    }
    throw new UsageError(cmd ? `unknown command ${cmd}` : "no command");
  } catch (e) {
    if (e instanceof UsageError) { err(`backup:offsite: ${e.message}\n${USAGE}`); return 2; }
    if (e instanceof BackupRefused || e instanceof Refusal || e instanceof PqEncError) { err(`backup:offsite: refused: ${e.message}`); return 1; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await run(process.argv.slice(2)));
