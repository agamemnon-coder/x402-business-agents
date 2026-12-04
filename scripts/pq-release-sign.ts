// A post-quantum signature over a release's SHA256SUMS (4 December 2026). Every other signature on a release is classical:
// the maintainer's SSH tag signature, GitHub's Sigstore attestations and the SLSA provenance (ECDSA P-256). This one is
// SLH-DSA (FIPS 205, the stateless hash-based signature): its security rests on the hash function alone (SHA-256
// here), not on a number-theoretic or lattice problem, so it is the most conservative of NIST's post-quantum signatures.
// SHA256SUMS names every release file by its SHA-256, so one signature over it covers them all.
//
// Parameter set: SLH-DSA-SHA2-192s (NIST security category 3, the same category as the ML-DSA-65 that already signs
// Purser's audit checkpoints). The signature is made once per release and checked by people for years after, so the
// long-lived key gets the margin of category 3 over the minimum (category 1), and the "s" (small) variant: a 16,224-byte
// signature instead of 35,664 for "f", paid for with a slower signature (a few seconds, once per release); verification
// takes milliseconds. SHA2 rather than SHAKE: the same hash as the rest of the release, and much faster in the library.
//
// What is signed: the exact bytes of SHA256SUMS, as pure SLH-DSA (not the pre-hash variant) with the FIPS 205 context
// string CONTEXT, so a signature made for anything else under the same key is not one for a release. Signing is the
// library's default, hedged (fresh randomness mixed in), so two signatures over the same file differ; both verify.
//
//   node scripts/pq-release-sign.ts keygen --out <secret key file> [--pub <public key file>]
//       Writes the secret key (mode 600, never over an existing file) and prints the public key line. The secret is
//       never printed. npm run pq-release-keygen -- ...
//   node scripts/pq-release-sign.ts sign <SHA256SUMS> [--expect-key <public key file>] > SHA256SUMS.slh-dsa.sig
//       The secret key comes from the environment (PQ_RELEASE_SIGNING_KEY, the secret key file's one line) or from
//       --secret-key-file <path>, never from the command line. With --expect-key it refuses a secret key whose public
//       key is not that one. It verifies its own signature before printing it.
//   node scripts/pq-release-sign.ts verify [SHA256SUMS] [SHA256SUMS.slh-dsa.sig] [--key <public key file or line>]
//       Exit 0 and OK, or 1 and why it is refused. The key defaults to docs/security/pq-release-key.pub of this checkout.
//       npm run pq-release-verify -- ...
//
// Plain TypeScript with only node: built-ins and @noble/post-quantum, so Node runs it as it is (type stripping, Node
// 22.18 and later), as release.yml does. Relative paths are read from where npm was started (INIT_CWD) when run by npm.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { slh_dsa_sha2_192s as slh } from "@noble/post-quantum/slh-dsa.js";

/** The algorithm's name as the files spell it. */
export const ALGORITHM = "slh-dsa-sha2-192s";
/** The FIPS 205 context string every release signature is made under. */
export const CONTEXT = "purser.release-sha256sums/v1";
/** The public key's place in the repository (the maintainer commits it; nothing here generates it). */
export const PUBLIC_KEY_PATH = "docs/security/pq-release-key.pub";
/** The signature's file name on a release. */
export const SIGNATURE_NAME = "SHA256SUMS.slh-dsa.sig";
/** The environment variable that holds the secret key line in release.yml's one signing step. */
export const SECRET_ENV = "PQ_RELEASE_SIGNING_KEY";

const PUB_TAG = "purser-release-key-v1";
const SECRET_TAG = "purser-release-secret-v1";
const SIG_TAG = "purser-release-signature-v1";
const PUB_BYTES = 48, SECRET_BYTES = 96, SIG_BYTES = 16224; // FIPS 205, SLH-DSA-SHA2-192s
const ctx = new TextEncoder().encode(CONTEXT);

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
function unb64(s: string, len: number, what: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) throw new Error(`${what}: not base64`);
  const b = new Uint8Array(Buffer.from(s, "base64"));
  if (b.length !== len || b64(b) !== s) throw new Error(`${what}: ${b.length} bytes, not ${len}`);
  return b;
}

/** The public key's fingerprint: SHA-256 of its bytes, hex. */
export const fingerprint = (publicKey: Uint8Array) => sha256(publicKey);

export interface KeyPair { publicKey: Uint8Array; secretKey: Uint8Array }

/** A new key pair (the library draws the seed from the platform's CSPRNG); a seed only for tests. */
export function generateKeyPair(seed?: Uint8Array): KeyPair {
  const k = slh.keygen(seed);
  return { publicKey: k.publicKey, secretKey: k.secretKey };
}

/** The public key file's one line: tag, algorithm, base64 key. */
export const formatPublicKey = (publicKey: Uint8Array) => `${PUB_TAG} ${ALGORITHM} ${b64(publicKey)}\n`;
/** The secret key file's one line (and the GitHub secret's value). */
export const formatSecretKey = (secretKey: Uint8Array) => `${SECRET_TAG} ${ALGORITHM} ${b64(secretKey)}\n`;

export function parsePublicKey(text: string): Uint8Array {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 3 || parts[0] !== PUB_TAG) throw new Error(`not a Purser release public key (expected "${PUB_TAG} ${ALGORITHM} <base64>")`);
  if (parts[1] !== ALGORITHM) throw new Error(`the key is ${parts[1]}, not ${ALGORITHM}`);
  return unb64(parts[2]!, PUB_BYTES, "public key");
}

export function parseSecretKey(text: string): Uint8Array {
  const parts = text.trim().split(/\s+/);
  // Never echo the text: it is the secret.
  if (parts.length !== 3 || parts[0] !== SECRET_TAG) throw new Error(`not a Purser release secret key (expected one line "${SECRET_TAG} ${ALGORITHM} <base64>")`);
  if (parts[1] !== ALGORITHM) throw new Error(`the secret key is for ${parts[1]}, not ${ALGORITHM}`);
  return unb64(parts[2]!, SECRET_BYTES, "secret key");
}

/** FIPS 205's secret key is SK.seed || SK.prf || PK.seed || PK.root: its public key is the last 48 bytes. */
export const publicKeyOf = (secretKey: Uint8Array) => secretKey.slice(SECRET_BYTES - PUB_BYTES);

/** The signature file for these exact bytes of SHA256SUMS. Verifies its own signature before returning it. */
export function signSums(sums: Uint8Array, secretKey: Uint8Array): string {
  const sig = slh.sign(sums, secretKey, { context: ctx });
  const publicKey = publicKeyOf(secretKey);
  if (!slh.verify(sig, sums, publicKey, { context: ctx })) throw new Error("the signature just made does not verify: not written");
  return [
    SIG_TAG,
    `algorithm: ${ALGORITHM}`,
    `context: ${CONTEXT}`,
    `key-sha256: ${fingerprint(publicKey)}`,
    `signed-sha256: ${sha256(sums)}`,
    `signature: ${b64(sig)}`,
    "",
  ].join("\n");
}

export type Verdict = { ok: true; summary: string } | { ok: false; reason: string };

/** Verify a signature file over SHA256SUMS with the pinned public key. The file's own fields only explain a refusal;
 * what decides is the SLH-DSA verification of these bytes, under CONTEXT, with this key. */
export function verifySums(sums: Uint8Array, signatureFile: string, publicKey: Uint8Array): Verdict {
  const lines = signatureFile.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const fields = new Map<string, string>();
  if (lines[0] !== SIG_TAG) return { ok: false, reason: `not a Purser release signature (first line is not "${SIG_TAG}")` };
  for (const l of lines.slice(1)) {
    const m = /^([a-z0-9-]+): (\S+)$/.exec(l);
    if (!m || fields.has(m[1]!)) return { ok: false, reason: "the signature file is malformed" };
    fields.set(m[1]!, m[2]!);
  }
  if (fields.get("algorithm") !== ALGORITHM) return { ok: false, reason: `the signature is ${fields.get("algorithm") ?? "of no algorithm"}, not ${ALGORITHM}` };
  if (fields.get("context") !== CONTEXT) return { ok: false, reason: `the signature is for ${fields.get("context") ?? "no context"}, not ${CONTEXT}` };
  let sig: Uint8Array;
  try { sig = unb64(fields.get("signature") ?? "", SIG_BYTES, "signature"); } catch (e) { return { ok: false, reason: (e as Error).message }; }
  const key = fingerprint(publicKey);
  if (fields.get("key-sha256") !== key) return { ok: false, reason: `signed by another key (${(fields.get("key-sha256") ?? "none").slice(0, 16)}…), not the pinned key ${key.slice(0, 16)}…` };
  if (fields.get("signed-sha256") !== sha256(sums)) return { ok: false, reason: "SHA256SUMS is not the file that was signed (its SHA-256 differs)" };
  if (!slh.verify(sig, sums, publicKey, { context: ctx })) return { ok: false, reason: "the SLH-DSA signature does not verify for this SHA256SUMS and key" };
  return { ok: true, summary: `OK: SHA256SUMS (sha256 ${sha256(sums).slice(0, 16)}…) is signed with ${ALGORITHM} (FIPS 205) by the key ${key.slice(0, 16)}…` };
}

// --- the command line ---

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const here = (p: string) => (isAbsolute(p) ? p : resolve(process.env.INIT_CWD ?? process.cwd(), p));

function flags(args: string[], allowed: string[]): { pos: string[]; opt: Map<string, string> } {
  const pos: string[] = [], opt = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--")) {
      if (!allowed.includes(a)) throw new Error(`unknown option ${a}`);
      const v = args[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      opt.set(a, v);
    } else pos.push(a);
  }
  return { pos, opt };
}

function readKey(arg: string | undefined): Uint8Array {
  if (arg?.trim().startsWith(`${PUB_TAG} `)) return parsePublicKey(arg);
  const path = arg ? here(arg) : resolve(ROOT, PUBLIC_KEY_PATH);
  if (!existsSync(path)) throw new Error(arg ? `no public key at ${arg}` : `no public key committed yet (${PUBLIC_KEY_PATH}); pass --key`);
  return parsePublicKey(readFileSync(path, "utf8"));
}

function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  if (cmd === "keygen") {
    const { pos, opt } = flags(rest, ["--out", "--pub"]);
    const out = opt.get("--out");
    if (!out || pos.length) throw new Error("usage: keygen --out <secret key file> [--pub <public key file>]");
    const pub = opt.get("--pub");
    for (const p of [out, pub]) if (p && existsSync(here(p))) throw new Error(`${p} exists: not overwritten (an old key would be lost)`);
    const { publicKey, secretKey } = generateKeyPair();
    // wx: never over an existing file; 600: only its owner reads it.
    writeFileSync(here(out), formatSecretKey(secretKey), { flag: "wx", mode: 0o600 });
    secretKey.fill(0);
    if (pub) writeFileSync(here(pub), formatPublicKey(publicKey), { flag: "wx" });
    process.stdout.write(formatPublicKey(publicKey));
    process.stderr.write(`secret key written to ${out} (mode 600): keep it off the repository; key sha256 ${fingerprint(publicKey)}\n`);
    return 0;
  }
  if (cmd === "sign") {
    const { pos, opt } = flags(rest, ["--secret-key-file", "--expect-key"]);
    if (pos.length !== 1) throw new Error(`usage: sign <SHA256SUMS> [--expect-key <public key file>] > ${SIGNATURE_NAME}`);
    const file = opt.get("--secret-key-file");
    const line = file ? readFileSync(here(file), "utf8") : process.env[SECRET_ENV];
    delete process.env[SECRET_ENV];
    if (!line) throw new Error(`no secret key: set ${SECRET_ENV} or pass --secret-key-file`);
    const secretKey = parseSecretKey(line);
    if (opt.has("--expect-key")) {
      const expected = readKey(opt.get("--expect-key"));
      if (fingerprint(publicKeyOf(secretKey)) !== fingerprint(expected)) throw new Error(`the secret key's public key is not ${opt.get("--expect-key")}: refusing to sign with another key`);
    }
    const out = signSums(new Uint8Array(readFileSync(here(pos[0]!))), secretKey);
    secretKey.fill(0);
    process.stdout.write(out);
    return 0;
  }
  if (cmd === "verify") {
    const { pos, opt } = flags(rest, ["--key"]);
    if (pos.length > 2) throw new Error(`usage: verify [SHA256SUMS] [${SIGNATURE_NAME}] [--key <public key file>]`);
    const [sums = "SHA256SUMS", sig = SIGNATURE_NAME] = pos;
    for (const f of [sums, sig]) if (!existsSync(here(f))) throw new Error(`no ${f} at ${here(f)}: run it where the release's files are, or name them`);
    const v = verifySums(new Uint8Array(readFileSync(here(sums))), readFileSync(here(sig), "utf8"), readKey(opt.get("--key")));
    if (!v.ok) { console.log(`REFUSED: ${v.reason}`); return 1; }
    console.log(v.summary);
    return 0;
  }
  throw new Error("usage: pq-release-sign.ts keygen | sign | verify (see the comment at the top of scripts/pq-release-sign.ts)");
}

if (process.argv[1]?.endsWith("pq-release-sign.ts")) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`pq-release-sign: ${(e as Error).message}`);
    process.exitCode = 2;
  }
}
