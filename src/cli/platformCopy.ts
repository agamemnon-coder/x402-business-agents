// npm run copy:take, copy:check and copy:forget: the owner's own copy of Purser Cloud, on the owner's machine
// (src/ops/platformCopy.ts; docs/ops/backup-and-restore.md, "Your own copy"). NOT RUN LIVE yet: tested against a stand-in
// of the two programs of Cloudflare it starts.
//
//   npm run copy:take -- --to <owner.pub> --out <folder outside any repository> --cf <folder of the cf package>
//       [--database purser-cloud|purser-try] [--signing-key <backup-signing.key>] [--company-keys <folder>]
//   npm run copy:check -- --from <folder> --key <owner.key> --signer-pub <backup-signing.pub.json> [--name <list>] [--company-keys <folder>]
//   npm run copy:forget -- --company <id> --company-keys <folder> --from <folder of the copies> [--database <name>] [--signing-key <file>]
//   npm run copy:nightly -- --from <folder> --key <owner.key> --signer-pub <backup-signing.pub.json> --company <id>[,<id>...] [--database <name>]
//
// copy:nightly opens the newest copy each company's engine made of itself (cloud/src/engine/nightlyCopy.ts), from a folder
// the bucket was brought to, and says how old it is; older than eight days is said and ends with code 1: a night on which
// nothing changed makes none, but once a week there is one (an engine that fails to make its own is an alarm in Purser Cloud).
//
// Each company's engine is sealed to a key of its own (src/ops/copyKeys.ts), kept in --company-keys: the folder
// company-keys beside the owner's key when it is not given. copy:forget destroys one company's: no copy of its engine
// opens again, not with the owner's key either. It asks nothing back: the company must be deleted in Purser Cloud first.
//
// In PowerShell: npm.cmd instead of npm (npm's PowerShell script drops the -- and with it every option).
// The keys are the owner's: npm run export-sealed -- keygen (owner.pub, owner.key) and npm run backup:offsite --
// signing-keygen. Neither command prints a key. Exit codes: 0 complete, 1 refused or not complete, 2 usage.

import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parsePublicKeyFile, parseSecretKeyFile } from "../crypto/pqenc/keys.js";
import { PqEncError } from "../crypto/pqenc/suites.js";
import { copyKeys, databaseCopies, forgetCompany, openEngineCopies } from "../ops/copyKeys.js";
import { BackupRefused, dirDestination, engineSource, parseSignerPub } from "../ops/offsiteBackup.js";
import { checkCopy, inWords, liveTool, openNightly, PLATFORMS, takeCopy, type Tool } from "../ops/platformCopy.js";
import { signer } from "./offsiteBackup.js";
import { parseArgs, readInput, readSecretFile, Refusal, UsageError } from "./sealedFiles.js";

const ROOT = resolve(import.meta.dirname, "../..");
const USAGE = `npm run copy:take -- --to <owner.pub> --out <folder outside any repository> --cf <folder of the cf package> [--database purser-cloud|purser-try] [--signing-key <file>] [--company-keys <folder>]
npm run copy:check -- --from <folder> --key <owner.key> --signer-pub <file> [--name <list>] [--company-keys <folder>]
npm run copy:nightly -- --from <folder> --key <owner.key> --signer-pub <file> --company <id>[,<id>...] [--database purser-cloud|purser-try]
npm run copy:forget -- --company <id> --company-keys <folder> --from <folder of the copies> [--database purser-cloud|purser-try] [--signing-key <file>]
In PowerShell, type npm.cmd instead of npm.`;

type Env = Record<string, string | undefined>;
type Print = (l: string) => void;
const text = (b: Uint8Array) => new TextDecoder().decode(b);

export async function run(argv: string[], out: Print = (l) => console.log(l), err: Print = (l) => console.error(l), env: Env = process.env, live: { tool?: Tool; wait?: (ms: number) => Promise<void>; now?: () => Date; tempRoot?: string } = {}): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    const { flags, positional } = parseArgs(rest, cmd === "take" ? ["--to", "--out", "--cf", "--database", "--signing-key", "--company-keys"] : cmd === "check" ? ["--from", "--key", "--signer-pub", "--name", "--company-keys"] : cmd === "forget" ? ["--company", "--company-keys", "--from", "--database", "--signing-key"] : cmd === "nightly" ? ["--from", "--key", "--signer-pub", "--company", "--database"] : []);
    if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
    const need = (...names: string[]) => names.map((n) => { const v = flags.get(n); if (!v) throw new UsageError(`${n} is missing`); return v; });
    if (cmd === "take") {
      const [to, folder] = need("--to", "--out") as [string, string];
      const key = flags.get("--signing-key");
      const keys = flags.get("--company-keys") ?? join(dirname(resolve(to)), "company-keys");
      const sign = signer(key ? { PURSER_BACKUP_SIGNING_KEY_FILE: key } : env);
      const recipient = parsePublicKeyFile(text(readInput(to, "--to")));
      const dest = dirDestination(folder);
      const tool = live.tool ?? liveTool(ROOT, need("--cf")[0]!);
      const r = await takeCopy({ database: flags.get("--database") ?? "purser-cloud", root: ROOT, dest, recipient, signer: sign, companyKeys: copyKeys(keys, recipient, folder), tool, say: out, ...(live.wait ? { wait: live.wait } : {}), ...(live.now ? { now: live.now } : {}), ...(live.tempRoot ? { tempRoot: live.tempRoot } : {}) });
      for (const l of inWords(r, `sealed to key ${recipient.kid.slice(0, 16)}... in ${resolve(folder)}, read back and checked`)) out(l);
      out(`Each company's own key is in ${resolve(keys)}. Without them no engine opens: keep a copy of that folder where you keep your key, never beside the copies.`);
      return r.list.missing.length ? 1 : 0;
    }
    if (cmd === "check") {
      const [from, key, pub] = need("--from", "--key", "--signer-pub") as [string, string, string];
      const name = flags.get("--name"), keys = flags.get("--company-keys") ?? join(dirname(resolve(key)), "company-keys");
      const r = await checkCopy({ companyKeys: copyKeys(keys, null, from), dest: dirDestination(from), secret: parseSecretKeyFile(readSecretFile(key, "--key")), signer: parseSignerPub(text(readInput(pub, "--signer-pub"))), say: out, ...(name ? { name } : {}) });
      for (const l of inWords(r, "opened with your key, read back and checked; nothing was written to disk")) out(l);
      if (r.forgotten) out(`${r.forgotten} ${r.forgotten === 1 ? "engine is" : "engines are"} of a company that was erased: unreadable on purpose, and not counted as missing.`);
      return r.list.missing.length ? 1 : 0;
    }
    if (cmd === "nightly") {
      const [from, key, pub, companies] = need("--from", "--key", "--signer-pub", "--company") as [string, string, string, string];
      const o = { dest: dirDestination(from), secret: parseSecretKeyFile(readSecretFile(key, "--key")), signer: parseSignerPub(text(readInput(pub, "--signer-pub"))), database: flags.get("--database") ?? "purser-cloud", now: live.now?.() ?? new Date() };
      let bad = 0;
      for (const id of companies.split(",")) {
        try {
          const r = await openNightly(o, id);
          r.db.close();
          const old = r.age_hours > 8 * 24;
          if (old) bad++;
          out(`${id}: ${old ? "OLD: " : ""}made ${r.age_hours} hours ago, ${r.rows} rows and ${r.pieces} pieces of documents, opened and counted the same as when it was sealed`);
        } catch (e) { if (!(e instanceof BackupRefused || e instanceof PqEncError)) throw e; bad++; out(`${id}: refused: ${e.message}`); }
      }
      return bad ? 1 : 0;
    }
    if (cmd === "forget") {
      const [company, keys, from] = need("--company", "--company-keys", "--from") as [string, string, string], database = flags.get("--database") ?? "purser-cloud", platform = PLATFORMS[database];
      if (!platform) throw new BackupRefused(`--database is one of ${Object.keys(PLATFORMS).join(", ")}`);
      const key = flags.get("--signing-key"), sign = signer(key ? { PURSER_BACKUP_SIGNING_KEY_FILE: key } : env);
      const r = forgetCompany(copyKeys(keys, null, from).dir, engineSource(platform.worker, company), sign, live.now?.() ?? new Date());
      out(`The key of ${company} ${r.already ? "was already destroyed" : "is destroyed"}, on ${r.record.destroyed_at.slice(0, 10)}. No copy of its engine sealed to that key opens any more. Do the same in every other copy of the folder of keys.`);
      const still = openEngineCopies(resolve(from), engineSource(platform.worker, company), r.record.kid);
      if (still.length) out(`From before companies had keys of their own: ${still.length === 1 ? "this copy of its engine still opens" : "these copies of its engine still open"} with your own key. Delete ${still.length === 1 ? "it" : "them"}, here and wherever else you keep the copies: ${still.join(", ")}`);
      out(`Proof to write down: record ${r.record_sha256}`);
      const old = databaseCopies(resolve(from), database);
      out(old.length ? `Copies of the database from before the company was deleted still hold its rows. Take a new copy, check it, then delete the ones from before that day. In this folder: ${old.join(", ")}` : "There is no copy of the database in that folder.");
      return 0;
    }
    throw new UsageError(cmd ? `unknown command ${cmd}` : "no command");
  } catch (e) {
    if (e instanceof UsageError) { err(`copy: ${e.message}\n${USAGE}`); return 2; }
    if (e instanceof BackupRefused || e instanceof Refusal || e instanceof PqEncError) { err(`copy: refused: ${e.message}`); return 1; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await run(process.argv.slice(2)));
