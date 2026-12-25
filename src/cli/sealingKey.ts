// npm run sealing-key: the next sealing key of Purser Cloud, for a planned change (cloud/src/sealingChange.ts;
// docs/security/key-management.md, "Changing the sealing key without its old value"). Offline, on the owner's computer.
//
//   npm run sealing-key -- make <file>   a new key (32 random bytes, base64) in a new file, mode 0600, outside this repository;
//   npm run sealing-key -- id <file>     the public ids of the key in a file, to set beside it. Never the key itself.
//
// The id is made from the file the owner keeps. The Worker uses the next key only when the key it was given has that same
// id, so a key that was pasted wrong, and that nobody holds a copy of, never seals anything.
// Exit codes: 0 done, 1 refused (nothing written), 2 usage.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sealingKeyId } from "../../cloud/src/sealed.js";
import { dekPqKeyId } from "../../cloud/src/tenantDek.js";
import { loadXwing } from "../crypto/xwingLean.js";

const USAGE = "npm run sealing-key -- make <file>\nnpm run sealing-key -- id <file>";
const ROOT = resolve(import.meta.dirname, "../..");

class Refusal extends Error {}

async function ids(file: string): Promise<string[]> {
  if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) throw new Refusal(`${file} is readable by others: chmod 600 it`);
  const key = readFileSync(file, "utf8").trim();
  let id: string;
  try { id = await sealingKeyId(key); } catch (e) { throw new Refusal(`${file}: ${(e as Error).message}`); }
  await loadXwing();
  return [`as OAUTH_TOKEN_KEY_NEXT, set OAUTH_TOKEN_KEY_NEXT_ID to    ${id}`, `as PURSER_DEK_PQ_KEY_NEXT, set PURSER_DEK_PQ_KEY_NEXT_ID to  ${await dekPqKeyId(key)}`];
}

export async function sealingKeyCli(argv: string[], print: (line: string) => void = console.log): Promise<number> {
  const [what, given, extra] = argv;
  if ((what !== "make" && what !== "id") || !given || extra !== undefined) { print(USAGE); return 2; }
  const file = resolve(given);
  try {
    if (what === "make") {
      if (existsSync(file)) throw new Refusal(`${file} exists: nothing is written over it`);
      if (!existsSync(dirname(file))) throw new Refusal(`there is no folder ${dirname(file)}`);
      const rel = relative(realpathSync(ROOT), join(realpathSync(dirname(file)), basename(file)));
      if (!rel.startsWith("..") && !isAbsolute(rel)) throw new Refusal(`${file} is inside the repository: keep the key outside it`);
      writeFileSync(file, `${randomBytes(32).toString("base64")}\n`, { mode: 0o600, flag: "wx" });
      print(`a new key is in ${file}: keep a copy of it offline before you set it. One key for one setting.`);
    } else if (!existsSync(file)) throw new Refusal(`there is no file ${file}`);
    for (const l of await ids(file)) print(l);
    return 0;
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    print(`refused: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await sealingKeyCli(process.argv.slice(2)));
