// A post-quantum attestation of a release tag (or of one commit), beside git's own signatures (docs/security/
// post-quantum.md, "Release attestation"). Git signs tags and commits with OpenPGP, X.509 or SSH keys only, all
// classical; it cannot carry ML-DSA. So the attestation is a detached file: a statement naming the tag object, the
// commit, the tree, and a SHA-256 over every file's content (git's own object ids are SHA-1 in this repository), signed
// with THREE keys of three families, ALL of which must verify:
//
//   Ed25519 (elliptic curve), ML-DSA-87 (FIPS 204, module lattice, category 5), SLH-DSA-SHA2-192s (FIPS 205, hash-based)
//
// ML-DSA-87 and SLH-DSA sign under the FIPS 204/205 context string CONTEXT; Ed25519 signs the same bytes, which start
// with the statement's own versioned header. A forger must break all three: Shor's algorithm takes Ed25519, and the
// attestation still stands while lattices OR SHA-2 hold.
//
//   node scripts/release-attest.ts keygen --out <secret file> --pub <public key file>
//   node scripts/release-attest.ts statement (--tag <tag> | --commit <rev>) [--repo <dir>]          prints the statement
//   node scripts/release-attest.ts sign (--tag <tag> | --commit <rev>) [--repo <dir>] [--expect-key <pub>] > <tag>.purser-attestation
//       the secret from PQ_RELEASE_ATTEST_KEY (the secret file's one line) or --secret-key-file, never the command line
//   node scripts/release-attest.ts verify <attestation> (--tag <tag> | --commit <rev>) [--repo <dir>] [--key <pub>]
//       recomputes the statement from the repository, then all three signatures. npm run verify-release -- ...
//   node scripts/release-attest.ts spki --key <pub> --alg ed25519|ml-dsa-87|slh-dsa-sha2-192s     one leg's key as PEM (for OpenSSL on the appliance)
//
// Per commit on main (optional): sign with --commit and store it as a git note, `git notes --ref=purser-attestation
// add -F <file> <commit>`; verify with `git notes --ref=purser-attestation show <commit> > a && ... verify a --commit <commit>`.

import { createHash, hkdfSync, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ed25519 } from "@noble/curves/ed25519.js";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_192s as slh } from "@noble/post-quantum/slh-dsa.js";

export const CONTEXT = "purser.release-attestation/v1";
export const STATEMENT_TAG = "purser-release-attestation-v1";
export const FILE_TAG = "purser-release-attestation-file-v1";
export const PUBLIC_KEY_PATH = "docs/security/release-attest-key.pub";
export const SECRET_ENV = "PQ_RELEASE_ATTEST_KEY";
export const NOTES_REF = "refs/notes/purser-attestation";
const PUB_TAG = "purser-release-attest-key-v1", SECRET_TAG = "purser-release-attest-secret-v1";
export const LEGS = ["ed25519", "ml-dsa-87", "slh-dsa-sha2-192s"] as const;
type Leg = (typeof LEGS)[number];
const LEN = { pub: { "ed25519": 32, "ml-dsa-87": 2592, "slh-dsa-sha2-192s": 48 }, sig: { "ed25519": 64, "ml-dsa-87": 4627, "slh-dsa-sha2-192s": 16224 } } as const;
const ctx = new TextEncoder().encode(CONTEXT);
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
function unb64(s: string, len: number, what: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) throw new Error(`${what}: not base64`);
  const b = new Uint8Array(Buffer.from(s, "base64"));
  if (b.length !== len || b64(b) !== s) throw new Error(`${what}: ${b.length} bytes, not ${len}`);
  return b;
}

// --- keys -------------------------------------------------------------------------------------------------------------

export type PublicKey = Record<Leg, Uint8Array>;
interface SecretKey { pub: PublicKey; sign(m: Uint8Array): Record<Leg, Uint8Array> }

export function keyFromMaster(master: Uint8Array): SecretKey {
  if (master.length !== 64) throw new Error("the attestation master secret is 64 bytes");
  const d = (info: string, n: number) => new Uint8Array(hkdfSync("sha256", master, CONTEXT, info, n));
  const edSeed = d("ed25519", 32), ml = ml_dsa87.keygen(d("ml-dsa-87", 32)), s = slh.keygen(d("slh-dsa-sha2-192s", 72));
  return {
    pub: { "ed25519": ed25519.getPublicKey(edSeed), "ml-dsa-87": ml.publicKey, "slh-dsa-sha2-192s": s.publicKey },
    sign: (m) => ({ "ed25519": ed25519.sign(m, edSeed), "ml-dsa-87": ml_dsa87.sign(m, ml.secretKey, { context: ctx }), "slh-dsa-sha2-192s": slh.sign(m, s.secretKey, { context: ctx }) }),
  };
}
export const formatPublicKey = (p: PublicKey) => `${PUB_TAG} ${LEGS.map((l) => `${l}:${b64(p[l])}`).join(" ")}\n`;
export function parsePublicKey(text: string): PublicKey {
  const parts = text.trim().split(/\s+/);
  if (parts[0] !== PUB_TAG || parts.length !== 4) throw new Error(`not a ${PUB_TAG} line`);
  const out = {} as PublicKey;
  LEGS.forEach((l, i) => {
    const [name, v] = parts[i + 1]!.split(":");
    if (name !== l || !v) throw new Error(`the public key's ${i + 1}th part is not ${l}`);
    out[l] = unb64(v, LEN.pub[l], `the ${l} public key`);
  });
  return out;
}
export const fingerprint = (p: PublicKey) => sha256(formatPublicKey(p));
function parseSecret(line: string): SecretKey {
  const [tag, v, ...rest] = line.trim().split(/\s+/);
  if (tag !== SECRET_TAG || !v || rest.length) throw new Error(`the secret key is not a ${SECRET_TAG} line`);
  return keyFromMaster(unb64(v, 64, "the secret key"));
}

/** One leg's public key as SubjectPublicKeyInfo PEM (RFC 8410, RFC 9881, RFC 9909's SLH-DSA identifiers), for OpenSSL. */
export function spkiPem(p: PublicKey, leg: Leg): string {
  const oid = { "ed25519": "06032b6570", "ml-dsa-87": "0609608648016503040313", "slh-dsa-sha2-192s": "0609608648016503040316" }[leg];
  const tlv = (tag: number, body: Buffer) => { const n = body.length; const len = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff]; return Buffer.concat([Buffer.from([tag, ...len]), body]); };
  const der = tlv(0x30, Buffer.concat([tlv(0x30, Buffer.from(oid, "hex")), tlv(0x03, Buffer.concat([Buffer.from([0]), p[leg]]))]));
  return `-----BEGIN PUBLIC KEY-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n").replace(/\n$/, "")}\n-----END PUBLIC KEY-----\n`;
}

// --- the statement ----------------------------------------------------------------------------------------------------

function git(repo: string, args: string[], input?: string): Buffer {
  const r = spawnSync("git", ["-C", repo, ...args], { maxBuffer: 1 << 30, ...(input !== undefined ? { input } : {}) });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString().trim().slice(0, 200)}`);
  return r.stdout;
}

/** SHA-256 over every file of a tree: one line per entry, "mode type sha256(content) path", in git's order. */
export function treeSha256(repo: string, tree: string): string {
  const entries = git(repo, ["ls-tree", "-r", "-z", "--full-tree", tree]).toString("utf8").split("\0").filter(Boolean)
    .map((e) => { const tab = e.indexOf("\t"); const [mode, type, oid] = e.slice(0, tab).split(" "); return { mode: mode!, type: type!, oid: oid!, path: e.slice(tab + 1) }; });
  const blobs = entries.filter((e) => e.type === "blob");
  const out = git(repo, ["cat-file", "--batch"], blobs.map((b) => `${b.oid}\n`).join(""));
  const digest = new Map<string, string>();
  let at = 0;
  for (const b of blobs) {
    const nl = out.indexOf(0x0a, at);
    const size = Number(out.subarray(at, nl).toString("utf8").split(" ")[2]);
    digest.set(b.oid, sha256(out.subarray(nl + 1, nl + 1 + size)));
    at = nl + 1 + size + 1;
  }
  const h = createHash("sha256");
  for (const e of entries) h.update(`${e.mode} ${e.type} ${e.type === "blob" ? digest.get(e.oid)! : e.oid}\t${e.path}\n`);
  return h.digest("hex");
}

/** The statement for a tag (its tag object must exist: an annotated tag) or for one commit, from the repository. */
export function statement(repo: string, o: { tag?: string; commit?: string }): string {
  const lines = [STATEMENT_TAG, `object-format: ${git(repo, ["rev-parse", "--show-object-format"]).toString().trim()}`];
  let commit: string;
  if (o.tag !== undefined) {
    if (!/^[A-Za-z0-9._/-]{1,100}$/.test(o.tag)) throw new Error("not a tag name");
    const tagObj = git(repo, ["rev-parse", "--verify", `refs/tags/${o.tag}`]).toString().trim();
    if (git(repo, ["cat-file", "-t", tagObj]).toString().trim() !== "tag") throw new Error(`${o.tag} is a lightweight tag: a release tag is an annotated tag object`);
    commit = git(repo, ["rev-parse", "--verify", `${tagObj}^{commit}`]).toString().trim();
    lines.push("kind: tag", `tag: ${o.tag}`, `tag-object: ${tagObj}`, `tag-object-sha256: ${sha256(git(repo, ["cat-file", "tag", tagObj]))}`);
  } else if (o.commit !== undefined) {
    commit = git(repo, ["rev-parse", "--verify", `${o.commit}^{commit}`]).toString().trim();
    lines.push("kind: commit");
  } else throw new Error("--tag or --commit");
  const tree = git(repo, ["rev-parse", "--verify", `${commit}^{tree}`]).toString().trim();
  lines.push(`commit: ${commit}`, `commit-object-sha256: ${sha256(git(repo, ["cat-file", "commit", commit]))}`, `tree: ${tree}`, `tree-sha256: ${treeSha256(repo, tree)}`);
  return `${lines.join("\n")}\n`;
}

// --- the file ---------------------------------------------------------------------------------------------------------

export function signStatement(key: SecretKey, text: string): string {
  const m = new TextEncoder().encode(text);
  const s = key.sign(m);
  const out = [FILE_TAG, `context: ${CONTEXT}`, `key-sha256: ${fingerprint(key.pub)}`, `statement-sha256: ${sha256(m)}`, ...LEGS.map((l) => `${l}: ${b64(s[l])}`), "--- statement", text].join("\n");
  return out;
}

export interface Verdict { ok: boolean; reason: string }

/** All three legs over the statement, and the statement equal to the one the repository gives. Never throws. */
export function verifyAttestation(file: string, expected: string, pub: PublicKey): Verdict {
  try {
    const cut = file.indexOf("\n--- statement\n");
    if (cut < 0) return { ok: false, reason: "not an attestation file (no statement)" };
    const head = file.slice(0, cut).split("\n"), text = file.slice(cut + "\n--- statement\n".length);
    if (head[0] !== FILE_TAG) return { ok: false, reason: `not a ${FILE_TAG} file` };
    const field = (k: string) => head.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2);
    if (field("context") !== CONTEXT) return { ok: false, reason: `not made under ${CONTEXT}` };
    if (text !== expected) {
      const diff = text.split("\n").find((l, i) => l !== expected.split("\n")[i]) ?? "(length)";
      return { ok: false, reason: `the statement is not this repository's: ${diff.slice(0, 120)}` };
    }
    const m = new TextEncoder().encode(text);
    for (const l of LEGS) {
      const v = field(l);
      if (!v) return { ok: false, reason: `the ${l} leg is missing: all three legs are required` };
      const sig = unb64(v, LEN.sig[l], `the ${l} signature`);
      const ok = l === "ed25519" ? ed25519.verify(sig, m, pub[l]) : l === "ml-dsa-87" ? ml_dsa87.verify(sig, m, pub[l], { context: ctx }) : slh.verify(sig, m, pub[l], { context: ctx });
      if (!ok) return { ok: false, reason: `the ${l} signature does not verify with the key ${fingerprint(pub).slice(0, 16)}…` };
    }
    return { ok: true, reason: `${text.match(/^kind: (.+)$/m)?.[1]} ${text.match(/^tag: (.+)$/m)?.[1] ?? text.match(/^commit: (.+)$/m)?.[1]} attested by Ed25519, ML-DSA-87 and SLH-DSA-SHA2-192s (key ${fingerprint(pub).slice(0, 16)}…), tree-sha256 ${text.match(/^tree-sha256: (.+)$/m)?.[1]?.slice(0, 16)}…` };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

// --- command line -----------------------------------------------------------------------------------------------------

const here = resolve(fileURLToPath(new URL("..", import.meta.url)));
const at = (p: string) => (isAbsolute(p) ? p : resolve(process.env.INIT_CWD ?? process.cwd(), p));
function opts(argv: string[]): { pos: string[]; o: Record<string, string> } {
  const pos: string[] = [], o: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); o[a.slice(2)] = v; } else pos.push(a);
  }
  return { pos, o };
}
const which = (o: Record<string, string>) => ({ ...(o.tag ? { tag: o.tag } : {}), ...(o.commit ? { commit: o.commit } : {}) });

export function cli(argv: string[], env: NodeJS.ProcessEnv = process.env): { code: number; out: string; err: string } {
  const [cmd, ...rest] = argv;
  const { pos, o } = opts(rest);
  const repo = at(o.repo ?? ".");
  if (cmd === "keygen") {
    if (!o.out || !o.pub) throw new Error("keygen --out <secret file> --pub <public key file>");
    if (existsSync(at(o.out)) || existsSync(at(o.pub))) throw new Error("refusing to overwrite an existing file");
    const master = randomBytes(64);
    const key = keyFromMaster(master);
    writeFileSync(at(o.out), `${SECRET_TAG} ${b64(master)}\n`, { mode: 0o600 });
    writeFileSync(at(o.pub), formatPublicKey(key.pub));
    return { code: 0, out: `key-sha256 ${fingerprint(key.pub)}\n`, err: "" };
  }
  if (cmd === "statement") return { code: 0, out: statement(repo, which(o)), err: "" };
  if (cmd === "sign") {
    const line = o["secret-key-file"] ? readFileSync(at(o["secret-key-file"]), "utf8") : env[SECRET_ENV];
    if (!line) throw new Error(`no secret key: set ${SECRET_ENV} or pass --secret-key-file`);
    const key = parseSecret(line);
    if (o["expect-key"] && fingerprint(parsePublicKey(readFileSync(at(o["expect-key"]), "utf8"))) !== fingerprint(key.pub)) throw new Error("the secret key is not the expected public key's");
    const text = statement(repo, which(o));
    const file = signStatement(key, text);
    const v = verifyAttestation(file, text, key.pub);
    if (!v.ok) throw new Error(`self-check failed: ${v.reason}`);
    return { code: 0, out: file, err: "" };
  }
  if (cmd === "verify") {
    if (!pos[0]) throw new Error("verify <attestation file> (--tag <tag> | --commit <rev>)");
    const pub = parsePublicKey(readFileSync(o.key ? at(o.key) : resolve(here, PUBLIC_KEY_PATH), "utf8"));
    const v = verifyAttestation(readFileSync(at(pos[0]), "utf8"), statement(repo, which(o)), pub);
    return v.ok ? { code: 0, out: `OK: ${v.reason}\n`, err: "" } : { code: 1, out: "", err: `REFUSED: ${v.reason}\n` };
  }
  if (cmd === "spki") {
    if (!o.key || !(LEGS as readonly string[]).includes(o.alg ?? "")) throw new Error(`spki --key <pub> --alg ${LEGS.join("|")}`);
    return { code: 0, out: spkiPem(parsePublicKey(readFileSync(at(o.key), "utf8")), o.alg as Leg), err: "" };
  }
  throw new Error("usage: release-attest keygen | statement | sign | verify | spki (scripts/release-attest.ts)");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = cli(process.argv.slice(2));
    process.stdout.write(r.out);
    process.stderr.write(r.err);
    process.exitCode = r.code;
  } catch (e) {
    process.stderr.write(`release-attest: ${(e as Error).message}\n`);
    process.exitCode = 2;
  }
}
