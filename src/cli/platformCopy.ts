// npm run copy:take and npm run copy:check: the owner's own copy of Purser Cloud, on the owner's machine
// (src/ops/platformCopy.ts; docs/ops/backup-and-restore.md, "Your own copy"). NOT RUN LIVE yet: tested against a stand-in
// of the two programs of Cloudflare it starts.
//
//   npm run copy:take -- --to <owner.pub> --out <folder outside any repository> --cf <folder of the cf package>
//       [--database purser-cloud|purser-try] [--signing-key <backup-signing.key>]
//   npm run copy:check -- --from <folder> --key <owner.key> --signer-pub <backup-signing.pub.json> [--name <list>]
//
// In PowerShell: npm.cmd instead of npm (npm's PowerShell script drops the -- and with it every option).
// The keys are the owner's: npm run export-sealed -- keygen (owner.pub, owner.key) and npm run backup:offsite --
// signing-keygen. Neither command prints a key. Exit codes: 0 complete, 1 refused or not complete, 2 usage.

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parsePublicKeyFile, parseSecretKeyFile } from "../crypto/pqenc/keys.js";
import { PqEncError } from "../crypto/pqenc/suites.js";
import { BackupRefused, dirDestination, parseSignerPub } from "../ops/offsiteBackup.js";
import { checkCopy, inWords, liveTool, takeCopy, type Tool } from "../ops/platformCopy.js";
import { signer } from "./offsiteBackup.js";
import { parseArgs, readInput, readSecretFile, Refusal, UsageError } from "./sealedFiles.js";

const ROOT = resolve(import.meta.dirname, "../..");
const USAGE = `npm run copy:take -- --to <owner.pub> --out <folder outside any repository> --cf <folder of the cf package> [--database purser-cloud|purser-try] [--signing-key <file>]
npm run copy:check -- --from <folder> --key <owner.key> --signer-pub <file> [--name <list>]
In PowerShell, type npm.cmd instead of npm.`;

type Env = Record<string, string | undefined>;
type Print = (l: string) => void;
const text = (b: Uint8Array) => new TextDecoder().decode(b);

export async function run(argv: string[], out: Print = (l) => console.log(l), err: Print = (l) => console.error(l), env: Env = process.env, live: { tool?: Tool; wait?: (ms: number) => Promise<void>; now?: () => Date; tempRoot?: string } = {}): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    const { flags, positional } = parseArgs(rest, cmd === "take" ? ["--to", "--out", "--cf", "--database", "--signing-key"] : cmd === "check" ? ["--from", "--key", "--signer-pub", "--name"] : []);
    if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
    const need = (...names: string[]) => names.map((n) => { const v = flags.get(n); if (!v) throw new UsageError(`${n} is missing`); return v; });
    if (cmd === "take") {
      const [to, folder] = need("--to", "--out") as [string, string];
      const key = flags.get("--signing-key");
      const sign = signer(key ? { PURSER_BACKUP_SIGNING_KEY_FILE: key } : env);
      const recipient = parsePublicKeyFile(text(readInput(to, "--to")));
      const dest = dirDestination(folder);
      const tool = live.tool ?? liveTool(ROOT, need("--cf")[0]!);
      const r = await takeCopy({ database: flags.get("--database") ?? "purser-cloud", root: ROOT, dest, recipient, signer: sign, tool, say: out, ...(live.wait ? { wait: live.wait } : {}), ...(live.now ? { now: live.now } : {}), ...(live.tempRoot ? { tempRoot: live.tempRoot } : {}) });
      for (const l of inWords(r, `sealed to key ${recipient.kid.slice(0, 16)}... in ${resolve(folder)}, read back and checked`)) out(l);
      return r.list.missing.length ? 1 : 0;
    }
    if (cmd === "check") {
      const [from, key, pub] = need("--from", "--key", "--signer-pub") as [string, string, string];
      const name = flags.get("--name");
      const r = await checkCopy({ dest: dirDestination(from), secret: parseSecretKeyFile(readSecretFile(key, "--key")), signer: parseSignerPub(text(readInput(pub, "--signer-pub"))), say: out, ...(name ? { name } : {}) });
      for (const l of inWords(r, "opened with your key, read back and checked; nothing was written to disk")) out(l);
      return r.list.missing.length ? 1 : 0;
    }
    throw new UsageError(cmd ? `unknown command ${cmd}` : "no command");
  } catch (e) {
    if (e instanceof UsageError) { err(`copy: ${e.message}\n${USAGE}`); return 2; }
    if (e instanceof BackupRefused || e instanceof Refusal || e instanceof PqEncError) { err(`copy: refused: ${e.message}`); return 1; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await run(process.argv.slice(2)));
