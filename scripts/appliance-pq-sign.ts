// The post-quantum signature over the Purser Security appliance image's SHA256SUMS (appliance/SUPPLY-CHAIN.md,
// docs/security/appliance.md). The same conventions as scripts/pq-release-sign.ts, the repository's release
// signature: SLH-DSA-SHA2-192s (FIPS 205; NIST category 3; its security rests on SHA-256 alone), pure SLH-DSA (not the
// pre-hash variant) over the exact bytes of SHA256SUMS, a FIPS 205 context string, one-line key files, a text
// signature file with the same fields. What differs is deliberate domain separation: its own context string
// (CONTEXT below) and its own file tags, so an appliance image signature is never a release signature and the other
// way round, even if one key were (wrongly) used for both.
//
// The classical signatures on the image are Secure Boot's (the db key over the UKI, checked by the firmware) and the
// dm-verity signature (the verity key over the /usr root hash, checked by the initrd); this one is checked by the
// owner before writing an image to disk and by purser-update on the appliance before an update is staged, with
// OpenSSL 3.5+'s SLH-DSA (the image's Fedora 45 OpenSSL), so the appliance needs no JavaScript runtime for it.
//
//   node scripts/appliance-pq-sign.ts keygen --out <secret key file> [--pub <public key file>]
//   node scripts/appliance-pq-sign.ts sign <SHA256SUMS> --expect-key <public key file> [--secret-key-file <file>]
//       > SHA256SUMS.slh-dsa.sig     (the secret key from --secret-key-file or PURSER_APPLIANCE_SIGNING_KEY, never argv)
//   node scripts/appliance-pq-sign.ts verify [SHA256SUMS] [SHA256SUMS.slh-dsa.sig] --key <public key file>
//   node scripts/appliance-pq-sign.ts spki --key <public key file>          the key as an X.509 SubjectPublicKeyInfo PEM
//                                                                           (RFC 9909), for OpenSSL on the appliance
//   node scripts/appliance-pq-sign.ts kat --out <dir>                       a known answer for the image build's
//                                                                           OpenSSL check (appliance/pins/slh-dsa-kat)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import process from "node:process";
import { slh_dsa_sha2_192s as slh } from "@noble/post-quantum/slh-dsa.js";

export const ALGORITHM = "slh-dsa-sha2-192s";
/** The FIPS 205 context string of every appliance image signature (and of purser-update's OpenSSL call). */
export const CONTEXT = "purser.appliance-image/v1";
export const SIGNATURE_NAME = "SHA256SUMS.slh-dsa.sig";
export const SECRET_ENV = "PURSER_APPLIANCE_SIGNING_KEY";

const PUB_TAG = "purser-appliance-key-v1";
const SECRET_TAG = "purser-appliance-secret-v1";
const SIG_TAG = "purser-appliance-signature-v1";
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

export const fingerprint = (publicKey: Uint8Array) => sha256(publicKey);
export const formatPublicKey = (publicKey: Uint8Array) => `${PUB_TAG} ${ALGORITHM} ${b64(publicKey)}\n`;
export const formatSecretKey = (secretKey: Uint8Array) => `${SECRET_TAG} ${ALGORITHM} ${b64(secretKey)}\n`;

export function parsePublicKey(text: string): Uint8Array {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 3 || parts[0] !== PUB_TAG) throw new Error(`not a Purser appliance public key (expected "${PUB_TAG} ${ALGORITHM} <base64>")`);
  if (parts[1] !== ALGORITHM) throw new Error(`the key is ${parts[1]}, not ${ALGORITHM}`);
  return unb64(parts[2]!, PUB_BYTES, "public key");
}

export function parseSecretKey(text: string): Uint8Array {
  const parts = text.trim().split(/\s+/);
  // Never echo the text: it is the secret.
  if (parts.length !== 3 || parts[0] !== SECRET_TAG) throw new Error(`not a Purser appliance secret key (expected one line "${SECRET_TAG} ${ALGORITHM} <base64>")`);
  if (parts[1] !== ALGORITHM) throw new Error(`the secret key is for ${parts[1]}, not ${ALGORITHM}`);
  return unb64(parts[2]!, SECRET_BYTES, "secret key");
}

/** FIPS 205's secret key is SK.seed || SK.prf || PK.seed || PK.root: its public key is the last 48 bytes. */
export const publicKeyOf = (secretKey: Uint8Array) => secretKey.slice(SECRET_BYTES - PUB_BYTES);

export function generateKeyPair(seed?: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array } {
  const k = slh.keygen(seed);
  return { publicKey: k.publicKey, secretKey: k.secretKey };
}

/** The DER prefix of an SLH-DSA-SHA2-192s SubjectPublicKeyInfo (RFC 9909): SEQUENCE { SEQUENCE { OID
 * 2.16.840.1.101.3.4.3.22 (id-slh-dsa-sha2-192s), parameters absent }, BIT STRING (0 unused bits) PK.seed || PK.root }. */
const SPKI_PREFIX = Uint8Array.from([
  0x30, 0x40, 0x30, 0x0b, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x16, 0x03, 0x31, 0x00,
]);

/** The public key as a SubjectPublicKeyInfo, DER. */
export function spkiDer(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length !== PUB_BYTES) throw new Error(`public key: ${publicKey.length} bytes, not ${PUB_BYTES}`);
  const out = new Uint8Array(SPKI_PREFIX.length + PUB_BYTES);
  out.set(SPKI_PREFIX);
  out.set(publicKey, SPKI_PREFIX.length);
  return out;
}

/** The public key as the PEM OpenSSL reads with -pubin -inkey. */
export function spkiPem(publicKey: Uint8Array): string {
  const body = b64(spkiDer(publicKey)).replace(/(.{64})/g, "$1\n").replace(/\n$/, "");
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----\n`;
}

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

/** Verify a signature file over SHA256SUMS with the pinned key. The file's own fields only explain a refusal; what
 * decides is the SLH-DSA verification of these bytes, under CONTEXT, with this key. */
export function verifySums(sums: Uint8Array, signatureFile: string, publicKey: Uint8Array): Verdict {
  const lines = signatureFile.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const fields = new Map<string, string>();
  if (lines[0] !== SIG_TAG) return { ok: false, reason: `not a Purser appliance signature (first line is not "${SIG_TAG}")` };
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
  return { ok: true, summary: `OK: SHA256SUMS (sha256 ${sha256(sums).slice(0, 16)}…) is signed with ${ALGORITHM} (FIPS 205) by the appliance key ${key.slice(0, 16)}…` };
}

/** A known answer for OpenSSL: a fresh test key (not the release key), a message, the context and the signature. */
export function knownAnswer(seed?: Uint8Array): { publicKeyPem: string; message: string; context: string; signatureB64: string } {
  const { publicKey, secretKey } = generateKeyPair(seed);
  const message = "Purser appliance SLH-DSA known answer (test key only; never a release key). Test money only.\n";
  const sig = slh.sign(new TextEncoder().encode(message), secretKey, { context: ctx });
  secretKey.fill(0);
  return { publicKeyPem: spkiPem(publicKey), message, context: CONTEXT, signatureB64: b64(sig) };
}

// --- the command line ---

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

function readPublicKeyFile(path: string | undefined): Uint8Array {
  if (!path) throw new Error("--key <public key file> is required (the appliance key is the owner's; nothing has a default)");
  if (!existsSync(here(path))) throw new Error(`no public key at ${path}`);
  return parsePublicKey(readFileSync(here(path), "utf8"));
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
    writeFileSync(here(out), formatSecretKey(secretKey), { flag: "wx", mode: 0o600 });
    secretKey.fill(0);
    if (pub) writeFileSync(here(pub), formatPublicKey(publicKey), { flag: "wx" });
    process.stdout.write(formatPublicKey(publicKey));
    process.stderr.write(`secret key written to ${out} (mode 600): keep it off the repository; key sha256 ${fingerprint(publicKey)}\n`);
    return 0;
  }
  if (cmd === "sign") {
    const { pos, opt } = flags(rest, ["--secret-key-file", "--expect-key"]);
    if (pos.length !== 1 || !opt.has("--expect-key")) throw new Error(`usage: sign <SHA256SUMS> --expect-key <public key file> > ${SIGNATURE_NAME}`);
    const file = opt.get("--secret-key-file");
    const line = file ? readFileSync(here(file), "utf8") : process.env[SECRET_ENV];
    delete process.env[SECRET_ENV];
    if (!line) throw new Error(`no secret key: pass --secret-key-file or set ${SECRET_ENV}`);
    const secretKey = parseSecretKey(line);
    const expected = readPublicKeyFile(opt.get("--expect-key"));
    if (fingerprint(publicKeyOf(secretKey)) !== fingerprint(expected)) {
      secretKey.fill(0);
      throw new Error(`the secret key's public key is not ${opt.get("--expect-key")}: refusing to sign with another key`);
    }
    const out = signSums(new Uint8Array(readFileSync(here(pos[0]!))), secretKey);
    secretKey.fill(0);
    process.stdout.write(out);
    return 0;
  }
  if (cmd === "verify") {
    const { pos, opt } = flags(rest, ["--key"]);
    if (pos.length > 2) throw new Error(`usage: verify [SHA256SUMS] [${SIGNATURE_NAME}] --key <public key file>`);
    const [sums = "SHA256SUMS", sig = SIGNATURE_NAME] = pos;
    for (const f of [sums, sig]) if (!existsSync(here(f))) throw new Error(`no ${f} at ${here(f)}`);
    const v = verifySums(new Uint8Array(readFileSync(here(sums))), readFileSync(here(sig), "utf8"), readPublicKeyFile(opt.get("--key")));
    if (!v.ok) { console.log(`REFUSED: ${v.reason}`); return 1; }
    console.log(v.summary);
    return 0;
  }
  if (cmd === "spki") {
    const { pos, opt } = flags(rest, ["--key"]);
    if (pos.length) throw new Error("usage: spki --key <public key file>");
    process.stdout.write(spkiPem(readPublicKeyFile(opt.get("--key"))));
    return 0;
  }
  if (cmd === "kat") {
    const { pos, opt } = flags(rest, ["--out"]);
    const out = opt.get("--out");
    if (!out || pos.length) throw new Error("usage: kat --out <dir>");
    const k = knownAnswer();
    mkdirSync(here(out), { recursive: true });
    writeFileSync(join(here(out), "public-key.pem"), k.publicKeyPem);
    writeFileSync(join(here(out), "message.txt"), k.message);
    writeFileSync(join(here(out), "context.txt"), k.context);
    writeFileSync(join(here(out), "signature.b64"), `${k.signatureB64}\n`);
    console.log(`known answer written to ${out}`);
    return 0;
  }
  throw new Error("usage: appliance-pq-sign.ts keygen | sign | verify | spki | kat (see the comment at the top of scripts/appliance-pq-sign.ts)");
}

if (process.argv[1]?.endsWith("appliance-pq-sign.ts")) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`appliance-pq-sign: ${(e as Error).message}`);
    process.exitCode = 2;
  }
}
