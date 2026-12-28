// The forbidden-list update for withdrawn systems, on the OFFLINE machine (appliance/KEYS.md, part 7; the code and the
// layout: ../src/dbx.ts).
//
//   npx tsx appliance/hardening/scripts/make-dbx.ts make --withdraw <old.efi> [--withdraw …] --keep <running.efi> --keep <newest.efi>
//       --kek-key keys/KEK.key --kek-cert keys/KEK.crt --owner "$(cat keys/owner-guid.txt)" --out dbx.auth
//   npx tsx appliance/hardening/scripts/make-dbx.ts show dbx.auth --kek-cert KEK.crt --keep <running.efi> --keep <newest.efi>
//       [--withdraw <old.efi> …]          the same file in words, before a person enrols it; the .efi files give it names
//
// Give --keep every boot file that must go on starting: the system that runs, the newest one and the boot loader.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { DbxError, makeDbxUpdate, readBack, withdraw, type BootFile } from "../src/dbx.js";

const usage = "usage: make-dbx.ts make --withdraw <efi> --keep <efi> --kek-key <key> --kek-cert <crt> --owner <guid> --out <file>\n       make-dbx.ts show <dbx.auth> --kek-cert <crt> --keep <efi> [--withdraw <efi>]";
const files = (l: string[] | undefined): BootFile[] => (l ?? []).map((p) => ({ name: basename(p), bytes: readFileSync(p) }));
const say = (l: string[]) => { for (const s of l) console.log(s); };

try {
  const { positionals: [cmd, file], values: v } = parseArgs({ allowPositionals: true, options: { withdraw: { type: "string", multiple: true }, keep: { type: "string", multiple: true }, "kek-key": { type: "string" }, "kek-cert": { type: "string" }, owner: { type: "string" }, out: { type: "string" } } });
  if (cmd === "make" && v["kek-key"] && v["kek-cert"] && v.owner && v.out) {
    if (statSync(v["kek-key"]).mode & 0o077) throw new DbxError(`${v["kek-key"]} can be read by others: chmod 600 it`);
    const old = files(v.withdraw), keep = files(v.keep);
    const list = withdraw(old, keep);
    const bytes = makeDbxUpdate({ hashes: list.map((e) => e.hash), owner: v.owner.trim(), at: new Date(), key: v["kek-key"], cert: v["kek-cert"] });
    // Read back from the bytes themselves before they are written: what is said here is what the firmware will get.
    const words = readBack(bytes, v["kek-cert"], old, keep);
    writeFileSync(v.out, bytes);
    say([...words, `wrote ${v.out}`]);
  } else if (cmd === "show" && file && v["kek-cert"]) say(readBack(readFileSync(file), v["kek-cert"], files(v.withdraw), files(v.keep)));
  else { console.error(usage); process.exitCode = 2; }
} catch (e) {
  if (!(e instanceof DbxError) && !(e instanceof Error && "code" in e)) throw e;
  console.error(`REFUSED: ${e.message}`);
  process.exitCode = 1;
}
