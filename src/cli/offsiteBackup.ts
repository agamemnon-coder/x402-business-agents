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
// Exit codes: 0 done, 1 refused (nothing counted as backed up or restored), 2 usage.

import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parsePublicKeyFile, parseSecretKeyFile } from "../crypto/pqenc/keys.js";
import { PqEncError } from "../crypto/pqenc/suites.js";
import { DEFAULT_LEDGER } from "../db/open.js";
import { BackupRefused, destinationFrom, fetchBackup, makeBackup, openBackup, pushBackup, restoreInto, type BackupKind, type Fetch } from "../ops/offsiteBackup.js";
import { parseArgs, readInput, readSecretFile, Refusal, UsageError } from "./sealedFiles.js";

const USAGE = `npm run backup:offsite -- ledger --to <recipient.pub> [--db <ledger>] [--dest dir:<path>|https://…]
npm run backup:offsite -- d1 --to <recipient.pub> --sql <export.sql> --database <name> [--dest …]
npm run backup:offsite -- restore --kind ledger|d1 --name <backup> --key <recipient.key> --scratch <new db file> [--database <name>] [--dest …]`;

type Env = Record<string, string | undefined>;
type Print = (l: string) => void;

function recipient(flags: Map<string, string>, env: Env) {
  const to = flags.get("--to");
  if (to) return parsePublicKeyFile(new TextDecoder().decode(readInput(to, "--to")));
  if (env.PURSER_BACKUP_RECIPIENT?.trim()) return parsePublicKeyFile(env.PURSER_BACKUP_RECIPIENT);
  throw new UsageError("no recipient key: --to <recipient.pub> or PURSER_BACKUP_RECIPIENT");
}

/** A consistent snapshot of the ledger, in memory (SQLite's serialise through a read-only connection). */
function snapshot(path: string): Uint8Array {
  if (!existsSync(path)) throw new Refusal(`the ledger ${path} does not exist`);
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
      const kind: BackupKind = cmd === "ledger" ? "runner-ledger" : "d1";
      let source: string, plaintext: Uint8Array;
      if (kind === "runner-ledger") {
        const path = flags.get("--db") ?? env.KIT11_DB ?? DEFAULT_LEDGER;
        source = "runner"; plaintext = snapshot(path);
      } else {
        const sql = flags.get("--sql"), database = flags.get("--database");
        if (!sql || !database) throw new UsageError("d1 needs --sql <export.sql> and --database <name>");
        source = database; plaintext = readInput(sql, "--sql");
      }
      const { backup, manifest } = await makeBackup(kind, source, plaintext, to);
      await pushBackup(dest, backup);
      const chains = kind === "runner-ledger" ? "the audit chain verified" : `${Object.keys(manifest.chains).length} companies' chains verified`;
      out(`${backup.name}  ${plaintext.length} bytes, ${Object.keys(manifest.tables).length} tables, ${chains}; sealed to key ${to.kid.slice(0, 16)}… (X-Wing) and read back from ${dest.describe}`);
      return 0;
    }
    if (cmd === "restore") {
      const { flags, positional } = parseArgs(rest, ["--kind", "--name", "--key", "--scratch", "--database", "--dest"]);
      if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
      const k = flags.get("--kind"), name = flags.get("--name"), key = flags.get("--key"), scratch = flags.get("--scratch");
      if ((k !== "ledger" && k !== "d1") || !name || !key || !scratch) throw new UsageError("restore needs --kind ledger|d1, --name, --key and --scratch");
      const kind: BackupKind = k === "ledger" ? "runner-ledger" : "d1";
      const source = kind === "runner-ledger" ? "runner" : flags.get("--database");
      if (!source) throw new UsageError("a d1 restore needs --database <name>");
      const dest = destinationFrom(flags.get("--dest"), env, fetchFn);
      const files = await fetchBackup(dest, name);
      const { plaintext, manifest } = openBackup(files, parseSecretKeyFile(readSecretFile(key, "--key")), { kind, source });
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
