// npm run pq-zoo-sign -- ...: an experimental family's EXTRA signature on what Purser ships (src/crypto/pqzoo/
// artifactLeg.ts), beside the SLH-DSA signature scripts/pq-release-sign.ts makes, never instead of it. Run on the owner's
// offline machine for keygen and sign; verify runs anywhere. Every family is OFF on the kill switch
// (src/config/cryptoAgility.ts, artifact-signature): until a reviewed change lists one, sign and verify refuse it.
//
//   keygen <algorithm> --out <secret file> [--pub <public key file>]
//       A fresh 48-byte seed from the OS CSPRNG, written (mode 600, never over an existing file); prints the public key
//       line. <algorithm>: mayo-1-r3, uov-Is-pkc-skc-r3, sqisign-p324-3-r3 or faest-128s-r3.
//   sign <file> --context <purser.x/v1> [--secret-key-file <path>] > <file>.<algorithm>.sig
//       The seed comes from PQ_ZOO_SECRET (the secret file's one line) or the file, never from the command line.
//   verify <file> --context <purser.x/v1> --key <public key file>... --sig <signature file>...
//       Exit 0 and OK only when every family whose key is given has a verifying signature (AND), and no other.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { extraLegKeyFromSeed, formatExtraPublicKey, formatExtraSecret, parseExtraPublicKey, parseExtraSecret, signExtraLeg, verifyExtraLegs } from "../src/crypto/pqzoo/artifactLeg.js";
import { isZooSigId, ZOO_SIG_IDS } from "../src/crypto/pqzoo/families.js";
import { secureRandomBytes } from "../src/crypto/random.js";

export const SECRET_ENV = "PQ_ZOO_SECRET";

const opt = (args: string[], name: string): string | undefined => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const opts = (args: string[], name: string): string[] => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]!] : []));

export function main(argv: string[]): number {
  const [cmd, first, ...rest] = argv;
  if (cmd === "keygen") {
    const out = opt(rest, "--out");
    if (!first || !isZooSigId(first)) throw new Error(`keygen <algorithm>: one of ${ZOO_SIG_IDS.join(", ")}`);
    if (!out) throw new Error("keygen needs --out <secret file>");
    if (existsSync(out)) throw new Error(`${out} exists: not overwritten`);
    const seed = secureRandomBytes(48);
    const pub = formatExtraPublicKey(first, extraLegKeyFromSeed(first, seed).publicKey);
    writeFileSync(out, formatExtraSecret(first, seed), { mode: 0o600, flag: "wx" });
    seed.fill(0);
    const pubOut = opt(rest, "--pub");
    if (pubOut) writeFileSync(pubOut, pub, { flag: "wx" });
    process.stdout.write(pub);
    return 0;
  }
  if (cmd === "sign") {
    const context = opt(rest, "--context");
    if (!first || !context) throw new Error("sign <file> --context <purser.x/v1>");
    const keyFile = opt(rest, "--secret-key-file");
    const text = process.env[SECRET_ENV] ?? (keyFile ? readFileSync(keyFile, "utf8") : undefined);
    if (!text) throw new Error(`no secret: set ${SECRET_ENV} or give --secret-key-file`);
    const { id, bytes } = parseExtraSecret(text);
    try { process.stdout.write(signExtraLeg(id, bytes, context, new Uint8Array(readFileSync(first)))); } finally { bytes.fill(0); }
    return 0;
  }
  if (cmd === "verify") {
    const context = opt(rest, "--context");
    if (!first || !context) throw new Error("verify <file> --context <purser.x/v1> --key <file>... --sig <file>...");
    const pinned: Record<string, Uint8Array> = {};
    for (const k of opts(rest, "--key")) { const p = parseExtraPublicKey(readFileSync(k, "utf8")); pinned[p.id] = p.bytes; }
    if (!Object.keys(pinned).length) throw new Error("verify needs at least one --key");
    const v = verifyExtraLegs(new Uint8Array(readFileSync(first)), opts(rest, "--sig").map((s) => readFileSync(s, "utf8")), pinned, context);
    if (v.ok) { console.log(`OK: ${v.legs.map((l, i) => `${l} (${v.families[i]})`).join(", ")} over ${first}, context ${context}`); return 0; }
    console.error(`REFUSED (${v.reason}): ${v.detail}`);
    return 1;
  }
  throw new Error("pq-zoo-sign: keygen | sign | verify (see the header of scripts/pq-zoo-sign.ts)");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(`pq-zoo-sign: ${(e as Error).message}`); process.exitCode = 1; }
}
