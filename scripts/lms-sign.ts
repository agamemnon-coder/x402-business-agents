// The stateful hash-based signing tool (RFC 8554 HSS; NIST SP 800-208), for the owner's OFFLINE machine: the second
// post-quantum signature, beside SLH-DSA, on Purser appliance images (appliance/KEYS.md, part 6) and Purser Key
// firmware images (hardware/purser-key/docs/06-threat-model-and-certification.md). docs/security/post-quantum.md,
// "LMS/HSS for firmware and images", says why and what it does not do.
//
// Every signature uses up one index of the key, forever: the tool reserves the index on disk (a write-ahead journal
// beside the state file, a monotonic counter on ANOTHER medium, then the state, each synced) before it signs, and
// refuses to sign when the state file is missing, older than its journal, or restored from a backup
// (src/crypto/lms/state.ts). Run it with tsx (npm ci, then npx tsx), from the repository.
//
//   npx tsx scripts/lms-sign.ts keygen --secret <file> --pub <file> --state <file> --counter <file>
//   npx tsx scripts/lms-sign.ts sign <file> --context appliance-image|key-firmware --secret <file> --expect-key <pub>
//       --state <file> --counter <file> [--out <signature file>]     (default: <file>.hss.sig)
//   npx tsx scripts/lms-sign.ts verify <file> <signature file> --key <pub> --context appliance-image|key-firmware
//   npx tsx scripts/lms-sign.ts status --key <pub> --state <file> --counter <file>
//   npx tsx scripts/lms-sign.ts resume --key <pub> --state <file> --counter <file> [--past <latest published signature>]
//       [--rebuild-state] [--break-stale-lock]                         moves FORWARD only; every skipped index is burned
//   npx tsx scripts/lms-sign.ts audit --key <pub> <signature file>...  two files signed at one index: the key is compromised
//
// The secret is read from --secret only (never argv, never the environment), never printed, never written elsewhere.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import {
  findIndexReuse, forgetTrees, formatPublicKey, formatSecret, generateHssKey, HSS_CONTEXTS, keyId, parsePublicKey, parseSecret, publicKeyOf, signatureFileFields, verifySignatureFile,
} from "../src/crypto/lms/signer.js";
import { initState, resume, signWithState, status, type StatePaths } from "../src/crypto/lms/state.js";

const here = (p: string) => (isAbsolute(p) ? p : resolve(process.env.INIT_CWD ?? process.cwd(), p));

function flags(args: string[], valued: string[], bare: string[] = []): { pos: string[]; opt: Map<string, string> } {
  const pos: string[] = [], opt = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (bare.includes(a)) { opt.set(a, "yes"); continue; }
    if (a.startsWith("--")) {
      if (!valued.includes(a)) throw new Error(`unknown option ${a}`);
      const v = args[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      opt.set(a, v);
    } else pos.push(a);
  }
  return { pos, opt };
}
const need = (opt: Map<string, string>, k: string) => { const v = opt.get(k); if (!v) throw new Error(`${k} is required`); return here(v); };
const paths = (opt: Map<string, string>): StatePaths => ({ state: need(opt, "--state"), counter: need(opt, "--counter") });
const readKey = (opt: Map<string, string>, k = "--key") => parsePublicKey(readFileSync(need(opt, k), "utf8"));

function contextOf(name: string | undefined): string {
  if (name === "appliance-image") return HSS_CONTEXTS.applianceImage;
  if (name === "key-firmware") return HSS_CONTEXTS.keyFirmware;
  throw new Error("--context is appliance-image or key-firmware");
}

export function main(argv: string[], out: (s: string) => void = (s) => process.stdout.write(s)): number {
  const [cmd, ...rest] = argv;
  if (cmd === "keygen") {
    const { pos, opt } = flags(rest, ["--secret", "--pub", "--state", "--counter"]);
    if (pos.length) throw new Error("usage: keygen --secret <file> --pub <file> --state <file> --counter <file>");
    const secretPath = need(opt, "--secret"), pubPath = need(opt, "--pub");
    for (const p of [secretPath, pubPath]) if (existsSync(p)) throw new Error(`${p} exists: not overwritten (an old key would be lost)`);
    const k = generateHssKey();
    initState(paths(opt), k.publicKey);
    writeFileSync(secretPath, formatSecret(k.secret), { flag: "wx", mode: 0o600 });
    k.secret.seed.fill(0);
    forgetTrees();
    writeFileSync(pubPath, formatPublicKey(k.publicKey), { flag: "wx" });
    out(formatPublicKey(k.publicKey));
    process.stderr.write(`HSS key ${keyId(k.publicKey).slice(0, 16)}…: secret at ${secretPath} (mode 600, keep it off the repository); state and journal at ${opt.get("--state")}, counter at ${opt.get("--counter")} (keep the counter on another medium)\n`);
    return 0;
  }
  if (cmd === "sign") {
    const { pos, opt } = flags(rest, ["--context", "--secret", "--expect-key", "--state", "--counter", "--out"]);
    if (pos.length !== 1) throw new Error("usage: sign <file> --context ... --secret <file> --expect-key <pub> --state <file> --counter <file>");
    const context = contextOf(opt.get("--context"));
    const secret = parseSecret(readFileSync(need(opt, "--secret"), "utf8"));
    const expected = readKey(opt, "--expect-key");
    if (keyId(publicKeyOf(secret)) !== keyId(expected)) { secret.seed.fill(0); throw new Error(`the secret key's public key is not ${opt.get("--expect-key")}: refusing to sign with another key`); }
    const file = here(pos[0]!);
    const target = opt.has("--out") ? here(opt.get("--out")!) : `${file}.hss.sig`;
    if (existsSync(target)) throw new Error(`${target} exists: not overwritten`);
    try {
      const r = signWithState(paths(opt), secret, context, new Uint8Array(readFileSync(file)));
      writeFileSync(target, r.file, { flag: "wx" });
      out(`signed ${pos[0]} at index ${r.index}: ${target}\n`);
    } finally { secret.seed.fill(0); forgetTrees(); }
    return 0;
  }
  if (cmd === "verify") {
    const { pos, opt } = flags(rest, ["--key", "--context"]);
    if (pos.length !== 2) throw new Error("usage: verify <file> <signature file> --key <pub> --context ...");
    const v = verifySignatureFile(new Uint8Array(readFileSync(here(pos[0]!))), readFileSync(here(pos[1]!), "utf8"), readKey(opt), contextOf(opt.get("--context")));
    out(v.ok ? `${v.summary}\n` : `REFUSED: ${v.reason}\n`);
    return v.ok ? 0 : 1;
  }
  if (cmd === "status") {
    const { pos, opt } = flags(rest, ["--key", "--state", "--counter"]);
    if (pos.length) throw new Error("usage: status --key <pub> --state <file> --counter <file>");
    const s = status(paths(opt), readKey(opt));
    out(`${s}\n`);
    return s.startsWith("ok") ? 0 : 1;
  }
  if (cmd === "resume") {
    const { pos, opt } = flags(rest, ["--key", "--state", "--counter", "--past"], ["--rebuild-state", "--break-stale-lock"]);
    if (pos.length) throw new Error("usage: resume --key <pub> --state <file> --counter <file> [--past <signature file>] [--rebuild-state] [--break-stale-lock]");
    const key = readKey(opt);
    let past: number | undefined;
    if (opt.has("--past")) {
      const f = signatureFileFields(readFileSync(need(opt, "--past"), "utf8"));
      if (!f || f.keySha256 !== keyId(key)) throw new Error("--past is not a signature file of this key");
      past = f.index;
    }
    const r = resume(paths(opt), key, { past, rebuildState: opt.has("--rebuild-state"), breakStaleLock: opt.has("--break-stale-lock") });
    out(`resumed: next index ${r.next} (from ${r.burned}); every index below it is burned, never reused\n`);
    return 0;
  }
  if (cmd === "audit") {
    const { pos, opt } = flags(rest, ["--key"]);
    const key = keyId(readKey(opt));
    const sigs = pos.map((p) => ({ name: p, f: signatureFileFields(readFileSync(here(p), "utf8")) }));
    const bad = sigs.filter((s) => !s.f || s.f.keySha256 !== key);
    if (bad.length) throw new Error(`not signature files of this key: ${bad.map((b) => b.name).join(", ")}`);
    const reuse = findIndexReuse(sigs.map((s) => ({ name: s.name, index: s.f!.index, signedSha256: s.f!.signedSha256 })));
    if (reuse.length) { out(`COMPROMISED: ${reuse.map((r) => `index ${r.index} signed two files (${r.names.join(", ")})`).join("; ")}: stop using this key, revoke its pin\n`); return 1; }
    out(`ok: ${sigs.length} signature(s), no index used twice\n`);
    return 0;
  }
  throw new Error("usage: lms-sign.ts keygen | sign | verify | status | resume | audit (see the comment at the top of scripts/lms-sign.ts)");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`lms-sign: ${(e as Error).message}`);
    process.exitCode = 2;
  }
}
