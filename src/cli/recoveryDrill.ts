// npm run recovery-drill: the yearly drill of the Shamir-split roots (docs/security/recovery-keys.md;
// src/recovery/drill.ts). Offline, on the computer the custodians bring their shares to.
//
//   npm run recovery-drill -- fingerprint --kind ed25519-pkcs8-pem|secret-sha256 --in <secret file>
//       at split time: the fingerprint to keep on record (for a checkpoint key, its key_id, which checkpoints show anyway)
//   npm run recovery-drill -- drill --root <root> --kind <kind> --expect <fingerprint>
//                                   --share <share file>=<custody> --share <share file>=<custody> [...] [--out <dir>]
//       combines the shares in memory, compares the fingerprint of what they recover, overwrites it, and prints (and with
//       --out writes) the record recovery-drill-<root>-<date>.json. The secret is never written or printed.
//
// <custody>: owner-safe, bank-vault, second-person, offline-safe or other (a category, never a name or an address).
// Exit codes: 0 the drill passed, 1 it failed (the record says why), 2 usage.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseShare } from "../crypto/shamir.js";
import { CUSTODY, fingerprintOf, ROOT_KINDS, ROOTS, runDrill, type Custody, type Root, type RootKind } from "../recovery/drill.js";

const USAGE = `npm run recovery-drill -- fingerprint --kind ${ROOT_KINDS.join("|")} --in <secret file>
npm run recovery-drill -- drill --root <${ROOTS.join("|")}> --kind <kind> --expect <fingerprint> --share <file>=<${CUSTODY.join("|")}> [...] [--out <dir>]`;

type Print = (line: string) => void;
class UsageError extends Error {}

function args(argv: string[]): { flags: Map<string, string>; shares: string[]; positional: string[] } {
  const flags = new Map<string, string>();
  const shares: string[] = [];
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) { positional.push(a); continue; }
    if (!["--kind", "--in", "--root", "--expect", "--share", "--out"].includes(a)) throw new UsageError(`unknown option ${a}`);
    const v = argv[++i];
    if (v === undefined || v.startsWith("--")) throw new UsageError(`${a} needs a value`);
    if (a === "--share") shares.push(v);
    else if (flags.has(a)) throw new UsageError(`${a} given twice`);
    else flags.set(a, v);
  }
  return { flags, shares, positional };
}

const oneOf = <T extends string>(list: readonly T[], v: string | undefined, name: string): T => {
  if (v === undefined || !(list as readonly string[]).includes(v)) throw new UsageError(`${name} is one of ${list.join(", ")}`);
  return v as T;
};

export function run(argv: string[], print: Print = console.log, now: () => Date = () => new Date()): number {
  try {
    const [cmd, ...rest] = argv;
    const { flags, shares, positional } = args(rest);
    if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
    if (cmd === "fingerprint") {
      const kind = oneOf(ROOT_KINDS, flags.get("--kind"), "--kind");
      const file = flags.get("--in");
      if (!file) throw new UsageError("--in names the secret file (never the secret itself)");
      const secret = new Uint8Array(readFileSync(file));
      try {
        const fp = fingerprintOf(kind, secret);
        print(`fingerprint (${kind}): ${fp.short}  full: ${fp.full}`);
      } finally { secret.fill(0); }
      return 0;
    }
    if (cmd !== "drill") throw new UsageError("fingerprint or drill");
    const root = oneOf<Root>(ROOTS, flags.get("--root"), "--root");
    const kind = oneOf<RootKind>(ROOT_KINDS, flags.get("--kind"), "--kind");
    const expected = flags.get("--expect");
    if (!expected) throw new UsageError("--expect is the fingerprint on record");
    if (!shares.length) throw new UsageError("--share <file>=<custody>, once per share brought");
    const presented = shares.map((s) => {
      const i = s.lastIndexOf("=");
      if (i < 1) throw new UsageError(`--share ${s}: <file>=<custody>`);
      const custody = oneOf<Custody>(CUSTODY, s.slice(i + 1), "custody");
      return { share: parseShare(readFileSync(s.slice(0, i), "utf8"), s.slice(0, i)), custody };
    });
    const rec = runDrill({ root, kind, expected, shares: presented, now });
    print(`recovery drill ${root} (${kind}): ${rec.shares_presented.length} shares of ${rec.n}, k ${rec.k}, set ${rec.set_id.slice(0, 8)}`);
    print(`  commitment held: ${rec.commitment_held ? "yes" : "no"}; fingerprint ${rec.fingerprint.recovered ?? "(none)"} vs ${rec.fingerprint.expected}: ${rec.fingerprint.match ? "match" : "NO MATCH"}`);
    if (rec.problem) print(`  problem: ${rec.problem}`);
    print(`  ${rec.duration_ms} ms; the recovered root was kept in memory only and overwritten`);
    const out = flags.get("--out");
    if (out) {
      if (!existsSync(out)) mkdirSync(out, { recursive: true });
      const file = join(out, `recovery-drill-${root}-${rec.drilled_at.slice(0, 10)}.json`);
      writeFileSync(file, `${JSON.stringify(rec, null, 2)}\n`, { flag: "wx" });
      print(`record: ${file}`);
    }
    print(`verdict: ${rec.verdict}`);
    return rec.verdict === "pass" ? 0 : 1;
  } catch (e) {
    if (e instanceof UsageError) { print(`${e.message}\n${USAGE}`); return 2; }
    print(`refused: ${(e as Error).message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(run(process.argv.slice(2)));
