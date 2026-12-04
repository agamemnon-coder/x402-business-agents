// npm run bank-key: the bank-key quorum's owner commands (docs/security/bank-key-quorum.md).
//
//   npm run bank-key -- executor-key --out <file>
//       makes this executor host's two identity keys, never over an existing file, mode 0600: Ed25519 (PKCS#8 PEM, at
//       <file>) and ML-DSA-65 (its 32-byte seed in hex, at <file>.ml-dsa-65), and prints both public keys for the manifest. Run it on each host that may rebuild the key (the runner; later an attested engine).
//   npm run bank-key -- seal --company <id> --currency EUR --k 2 --notary N1=<key_id>:<x_wing> [...]
//                            --executor runner=<ed25519>:<ml_dsa_65> [...] --in <credential file> --out <dir> [--alone-day-max 0.00]
//       THE CEREMONY, offline, where the owner holds the credential: reads the Airwallex client id and scoped payout key
//       from a file (two lines; never from the command line), refuses one others can read, splits it k of n, seals share
//       x to notary x's X-Wing key (from `node dist/cli.js bank-key-pub` on that notary's console) and writes the manifest
//       and one file per notary (mode 0600). Then: delete the credential file, install each file on its notary's console
//       (`node dist/cli.js bank-key-install <file>`), adopt the manifest in the ledger (below), set the pin.
//   npm run bank-key -- adopt <manifest.json>
//       records the manifest in this ledger (never a share) and prints the pin to set (PURSER_BANK_KEY_PIN).
//   npm run bank-key -- show
//       the setting in force, the manifest, and the release log's size and root.
//
// Exit codes: 0 done, 1 refused, 2 usage.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { join } from "node:path";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { openDb } from "../db/open.js";
import { adoptBankKeyManifest, bankKeyManifest, bankKeyQuorumOn, manifestText } from "../bankkey/vault.js";
import { sealBankKey } from "../bankkey/ceremony.js";
import { bankKeyReleaseLog } from "../bankkey/release.js";
import { encodeAirwallexCredential, unb64u, wipe } from "../bankkey/wire.js";

const out = (s: string) => process.stdout.write(`${s}\n`);
const [cmd, ...rest] = process.argv.slice(2);
const flags = (name: string): string[] => rest.flatMap((a, i) => (a === `--${name}` && rest[i + 1] ? [rest[i + 1]!] : []));
const flag = (name: string): string | undefined => flags(name)[0];

function writeNew(path: string, text: string): void {
  const fd = openSync(path, "wx", 0o600);
  try { writeSync(fd, text); } finally { closeSync(fd); }
}

function main(): number {
  if (cmd === "executor-key") {
    const file = flag("out");
    if (!file) return usage();
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const seed = new Uint8Array(randomBytes(32));
    const pq = ml_dsa65.keygen(seed);
    writeNew(file, privateKey.export({ type: "pkcs8", format: "pem" }) as string);
    writeNew(`${file}.ml-dsa-65`, `${Buffer.from(seed).toString("hex")}\n`);
    wipe(seed, pq.secretKey);
    out(JSON.stringify({ ed25519: publicKey.export({ format: "jwk" }).x, ml_dsa_65: Buffer.from(pq.publicKey).toString("base64url"), note: `pin both in the ceremony as --executor <name>=<ed25519>:<ml_dsa_65>; set PURSER_BANK_KEY_EXECUTOR, PURSER_BANK_KEY_IDENTITY=${file} and PURSER_BANK_KEY_IDENTITY_PQ=${file}.ml-dsa-65 on this host` }, null, 2));
    return 0;
  }
  if (cmd === "seal") {
    const company = flag("company"), currency = flag("currency") ?? "EUR", k = Number(flag("k") ?? "2"), file = flag("in"), dir = flag("out");
    if (!company || !file || !dir) return usage();
    if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) { out(`${file} is readable by others: chmod 600 it first`); return 1; }
    const notaries = flags("notary").map((s) => {
      const m = /^([A-Za-z0-9][A-Za-z0-9_-]{0,15})=([0-9a-f]{16}):([A-Za-z0-9_-]+)$/.exec(s);
      if (!m) throw new Error(`--notary is name=<key_id>:<x_wing public key, base64url>, not ${s.slice(0, 30)}`);
      return { name: m[1]!, key_id: m[2]!, kemPublic: unb64u(m[3]!) };
    });
    const executors = flags("executor").map((s) => {
      const m = /^([A-Za-z0-9][A-Za-z0-9_-]{0,15})=([A-Za-z0-9_-]{43}):([A-Za-z0-9_-]{2603})$/.exec(s);
      if (!m) throw new Error(`--executor is name=<ed25519 public key>:<ml-dsa-65 public key>, base64url, not ${s.slice(0, 30)}`);
      return { name: m[1]!, ed25519: m[2]!, ml_dsa_65: m[3]! };
    });
    const raw = readFileSync(file);
    const [clientId, apiKey] = raw.toString("utf8").split(/\r?\n/).map((l) => l.trim());
    wipe(raw);
    if (!clientId || !apiKey) { out("the credential file is two lines: the client id, then the scoped payout API key"); return 1; }
    const sealed = sealBankKey(encodeAirwallexCredential(clientId, apiKey), { company, currency, k, notaries, executors, ...(flag("alone-day-max") ? { aloneDayMax: flag("alone-day-max")! } : {}) });
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeNew(join(dir, "manifest.json"), `${manifestText(sealed.manifest)}\n`);
    for (const s of sealed.shares) writeNew(join(dir, `share-${s.notary}.json`), `${JSON.stringify({ manifest: manifestText(sealed.manifest), share: s })}\n`);
    out(`Sealed ${company}'s bank key ${k} of ${notaries.length} (manifest ${sealed.manifest_sha256}). Delete ${file} now, install each share-<notary>.json on that notary's console, then: npm run bank-key -- adopt ${join(dir, "manifest.json")}`);
    return 0;
  }
  if (cmd === "adopt" && rest[0]) {
    const db = openDb();
    const sha = adoptBankKeyManifest(db, JSON.parse(readFileSync(rest[0], "utf8")) as unknown, "cli");
    out(`Adopted manifest ${sha}. Set PURSER_BANK_KEY_PIN=${sha} on this runner (or as the engine's secret) so the quorum stays on whatever the ledger says.`);
    return 0;
  }
  if (cmd === "show") {
    const db = openDb();
    const v = bankKeyManifest(db);
    out(JSON.stringify({ quorum_on: bankKeyQuorumOn(db), manifest_sha256: v?.sha256 ?? null, notaries: v?.manifest.notaries ?? [], executors: v?.manifest.executors.map((e) => e.name) ?? [], release_log: bankKeyReleaseLog(db) }, null, 2));
    return 0;
  }
  return usage();
}

function usage(): number {
  out("usage: npm run bank-key -- executor-key --out <file> | seal --company <id> --k 2 --notary N1=<key_id>:<x_wing> ... --executor runner=<ed25519>:<ml_dsa_65> --in <file> --out <dir> | adopt <manifest.json> | show");
  return 2;
}

try { process.exitCode = main(); } catch (e) { out(`refused: ${(e as Error).message}`); process.exitCode = 1; }
