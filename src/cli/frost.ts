// npm run frost: a t-of-n FROST(Ed25519, SHA-512) ceremony with files (src/crypto/frost/; RFC 9591;
// docs/security/key-custody.md, "Threshold signing"). Offline, on the custodians' own computers; nothing at run time
// uses it. The signature it makes is an ordinary Ed25519 signature under the group key.
//
//   npm run frost -- dealer --t 2 --n 3 --out <dir> [--labels CFO,director,safe] [--import <Ed25519 PEM key file>]
//   npm run frost -- round1 --share <key-share file> --message <file> --out <dir>
//   npm run frost -- package --group <group file> --message <file> --out <file> <commitment file> <commitment file> [...]
//   npm run frost -- round2 --share <key-share file> --nonces <nonce file> --package <package file> --out <file>
//   npm run frost -- aggregate --group <group file> --package <package file> --out <file> <signature-share file> [...]
//   npm run frost -- verify --group <group file> --message <file> --signature <signature file>
//
// dealer    the trusted dealer (RFC 9591 Appendix C): a fresh group key, or --import an existing Ed25519 key file (the
//           runner's checkpoint key: the group key is then that key's public key, so every verifier is unchanged), split
//           into n key shares; writes the group file (public) and one key-share file per custodian (secret), reads them
//           back and checks every share against the VSS commitment and a t-of-n signature from them before it reports.
// round1    a participant's commitment, bound to the message: writes its nonce file (secret, one use) and its
//           commitment file (public, for the coordinator).
// package   the coordinator: the message and the commitments (at least t, from one group, for that message).
// round2    a participant's signature share. It checks the package first (the group, at least t, its own commitment,
//           the message its nonces were made for), then records the commitment in the share's spent-list
//           (<key-share file>.spent) and destroys the nonce file (overwritten, then removed) BEFORE it computes the
//           share: a nonce signs once, and a copy of the nonce file restored later is refused by the spent-list.
// aggregate the coordinator: checks every share (naming a forged one's signer), refuses fewer than t and shares over a
//           different commitment list, and writes the signature once noble's and node:crypto's Ed25519 verifiers accept it.
// verify    checks a signature file against the group key with both verifiers.
//
// The rules of npm run key-split (src/cli/keySplit.ts): secrets are read from files, never argv; a secret file that
// others can read is refused; every file is written mode 0600, never over an existing one, never inside a git working
// tree; nothing secret is ever printed. Exit codes: 0 done, 1 refused, 2 usage.

import { createHash, createPrivateKey, createPublicKey, verify as nodeVerify } from "node:crypto";
import { appendFileSync, chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  aggregate, checkPackage, checkSignable, commit, commitmentId, ed25519SeedScalar, FrostError, H4, packageDigest, sign, toHex, trustedDealerKeygen, verifyEd25519,
  verifyKeyShare, wipeKeyShare, type Commitment, type KeyShare,
} from "../crypto/frost/frost.js";
import {
  encodeCommitment, encodeGroup, encodeKeyShare, encodeNonces, encodePackage, encodeSignature, encodeSignatureShare, parseCommitment, parseGroup, parseKeyShare,
  parseNonces, parsePackage, parseSignature, parseSignatureShare,
} from "../crypto/frost/files.js";

const USAGE = `npm run frost -- dealer --t 2 --n 3 --out <dir> [--labels CFO,director,safe] [--import <Ed25519 PEM key file>]
npm run frost -- round1 --share <key-share file> --message <file> --out <dir>
npm run frost -- package --group <group file> --message <file> --out <file> <commitment file> <commitment file> [...]
npm run frost -- round2 --share <key-share file> --nonces <nonce file> --package <package file> --out <file>
npm run frost -- aggregate --group <group file> --package <package file> --out <file> <signature-share file> [...]
npm run frost -- verify --group <group file> --message <file> --signature <signature file>`;

const MAX_FILE_BYTES = 64 * 1024;
const MAX_MESSAGE_BYTES = 1024 * 1024;
const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");

type Print = (line: string) => void;
class Refusal extends Error {}
class UsageError extends Error {}

function parseArgs(argv: string[], known: readonly string[]): { flags: Map<string, string>; positional: string[] } {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const [name, inline] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
      if (!known.includes(name)) throw new UsageError(`unknown option ${name}`);
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${name} needs a value`);
      if (flags.has(name)) throw new UsageError(`${name} given twice`);
      flags.set(name, value);
    } else positional.push(a);
  }
  return { flags, positional };
}

function need(flags: Map<string, string>, ...names: string[]): string[] {
  const missing = names.filter((n) => !flags.get(n));
  if (missing.length) throw new UsageError(`needs ${missing.join(", ")}`);
  return names.map((n) => flags.get(n)!);
}

function intFlag(flags: Map<string, string>, name: string, fallback: number): number {
  const v = flags.get(name);
  if (v === undefined) return fallback;
  if (!/^\d{1,3}$/.test(v)) throw new UsageError(`${name} is a whole number, not ${JSON.stringify(v)}`);
  return Number(v);
}

/** The git working tree a path would land in, if any: a key share or a nonce never goes into a repository. */
function gitTreeOf(path: string): string | null {
  for (let dir = resolve(path); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

function refuseInsideGit(path: string, what: string): void {
  const tree = gitTreeOf(path);
  if (tree) throw new Refusal(`${what} ${path} is inside a git working tree (${tree}): write it outside any repository, so it can never be committed`);
}

/** A new file, mode 0600, never over an existing one, never in a git working tree. */
function writeNew(path: string, data: string): void {
  refuseInsideGit(dirname(resolve(path)), "--out");
  if (!existsSync(dirname(resolve(path)))) throw new Refusal(`the directory ${dirname(resolve(path))} does not exist`);
  const bytes = new TextEncoder().encode(data);
  let fd: number;
  try { fd = openSync(path, "wx", 0o600); } catch { throw new Refusal(`${path} already exists (or cannot be created): nothing is written over a file`); }
  try {
    for (let off = 0; off < bytes.length;) off += writeSync(fd, bytes, off, bytes.length - off);
  } finally { closeSync(fd); }
  chmodSync(path, 0o600);
}

function readSmall(path: string, what: string, secret: boolean, max = MAX_FILE_BYTES): Buffer {
  if (!existsSync(path)) throw new Refusal(`${what} ${path} does not exist`);
  const st = statSync(path);
  if (!st.isFile()) throw new Refusal(`${what} ${path} is not a file`);
  if (secret && process.platform !== "win32" && (st.mode & 0o077) !== 0) throw new Refusal(`${what} ${path} can be read by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it first`);
  if (st.size > max) throw new Refusal(`${what} ${path} is ${st.size} bytes: at most ${max}`);
  return readFileSync(path);
}

const readText = (path: string, what: string, secret = false) => readSmall(path, what, secret).toString("utf8");
const readMessage = (path: string) => new Uint8Array(readSmall(path, "--message", false, MAX_MESSAGE_BYTES));
const keyIdOf = (pub: Uint8Array) => createHash("sha256").update(pub).digest("hex").slice(0, 16);
const safeName = (label: string) => label.replace(/[^A-Za-z0-9._-]+/g, "-").toLowerCase();
const nodeVerifies = (sig: Uint8Array, msg: Uint8Array, pub: Uint8Array) =>
  nodeVerify(null, msg, createPublicKey({ key: Buffer.concat([SPKI_ED25519, pub]), format: "der", type: "spki" }), sig);

function readShare(path: string): KeyShare {
  const s = parseKeyShare(readText(path, "--share", true), `key-share file ${path}`);
  verifyKeyShare(s);
  return s;
}

/** The spent-list of a key share: the commitments it has signed with (public ids, one per line). */
const spentPath = (sharePath: string) => `${resolve(sharePath)}.spent`;
function spentOf(sharePath: string): Set<string> {
  const p = spentPath(sharePath);
  if (!existsSync(p)) return new Set();
  return new Set(readFileSync(p, "utf8").split("\n").filter((l) => /^[0-9a-f]{64}$/.test(l)));
}
function addSpent(sharePath: string, id: string): void {
  const p = spentPath(sharePath);
  appendFileSync(p, `${id}\n`, { mode: 0o600 });
  chmodSync(p, 0o600);
}

/** Overwrites a file with zeros, then removes it (a best effort on journaling or copy-on-write disks: see the doc). */
function destroy(path: string): void {
  const fd = openSync(path, "r+");
  try {
    const size = fstatSync(fd).size;
    writeSync(fd, new Uint8Array(size), 0, size, 0);
  } finally { closeSync(fd); }
  rmSync(path, { force: true });
}

// --- Commands ----------------------------------------------------------------------------------------------------------

function dealer(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--t", "--n", "--out", "--labels", "--import"]);
  if (positional.length) throw new UsageError(`dealer takes no positional arguments (${positional.join(" ")})`);
  const t = intFlag(flags, "--t", 2), n = intFlag(flags, "--n", 3);
  const [outDir] = need(flags, "--out");
  const labels = flags.get("--labels")?.split(",").map((l) => l.trim()) ?? Array.from({ length: n }, (_, i) => `participant-${i + 1}`);
  if (labels.length !== n) throw new UsageError(`--labels names ${labels.length} custodians for --n ${n}`);
  refuseInsideGit(outDir!, "--out");
  if (existsSync(outDir!) && !statSync(outDir!).isDirectory()) throw new Refusal(`--out ${outDir} is not a directory`);

  let secret: Uint8Array | undefined;
  const importPath = flags.get("--import");
  if (importPath) {
    const pem = readSmall(importPath, "--import", true);
    let seed: Buffer;
    try {
      const key = createPrivateKey(pem);
      if (key.asymmetricKeyType !== "ed25519") throw new Refusal(`--import ${importPath} is ${key.asymmetricKeyType ?? "unknown"}, not an Ed25519 key`);
      seed = key.export({ format: "der", type: "pkcs8" }).subarray(-32);
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw new Refusal(`--import ${importPath} is not a PEM private key`);
    } finally { pem.fill(0); }
    secret = ed25519SeedScalar(new Uint8Array(seed));
    seed.fill(0);
  }

  const { shares, group } = trustedDealerKeygen({ min: t, max: n, labels, ...(secret ? { secret } : {}) });
  if (!existsSync(outDir!)) mkdirSync(outDir!, { recursive: true, mode: 0o700 });
  const kid = keyIdOf(group.groupPublicKey);
  const groupPath = join(outDir!, `frost-group-${kid}.json`);
  const written: string[] = [];
  try {
    writeNew(groupPath, encodeGroup(group));
    written.push(groupPath);
    for (const s of shares) {
      const p = join(outDir!, `frost-share-${kid}-${s.id}-of-${n}-${safeName(s.label)}.json`);
      writeNew(p, encodeKeyShare(s));
      written.push(p);
    }
    // Read everything back; check each share against the VSS commitment, and that t of them sign under the group key.
    const back = written.slice(1).map((p) => readShare(p));
    const g = parseGroup(readText(groupPath, "group file"));
    if (toHex(g.groupPublicKey) !== toHex(group.groupPublicKey)) throw new Refusal("the group file read back is not the group made");
    const msg = new TextEncoder().encode(`purser/frost/dealer-self-test/${kid}`);
    const signers = back.slice(0, t);
    const nonces = signers.map((s) => commit(s, msg));
    const pkg = { groupPublicKey: g.groupPublicKey, message: msg, commitments: nonces.map((x) => x.commitment) };
    const sig = aggregate(g, pkg, signers.map((s, i) => sign(s, nonces[i]!, pkg)));
    if (!nodeVerifies(sig, msg, g.groupPublicKey)) throw new Refusal("the self-test signature does not verify with node:crypto");
    for (const s of back) wipeKeyShare(s);
  } catch (e) {
    for (const p of written) rmSync(p, { force: true });
    throw e;
  } finally {
    for (const s of shares) wipeKeyShare(s);
  }

  out(`frost: ${importPath ? `split the Ed25519 key in ${importPath}` : "made a new group key"} into ${n} key shares; any ${t} sign, fewer cannot.`);
  out(`  group public key ${toHex(group.groupPublicKey)} (key id ${kid})${importPath ? ": the imported key's own public key" : ""}`);
  out(`  group file        ${groupPath} (public)`);
  for (const [i, s] of shares.entries()) out(`  share ${s.id} of ${n}  ${s.label.padEnd(16)} ${written[i + 1]} (secret)`);
  out(`  read back, checked against the VSS commitment, and a ${t}-of-${n} self-test signature verified (noble and node:crypto): ok`);
  out("Next:");
  out("  1. Give each key-share file to its custodian on their own device; never two shares in one place. Keep the group file with every one.");
  out(`  2. ${importPath ? "Remove the imported key file from every place that does not need it, once the shares are tested" : "Pin the group public key where verifiers read it"} (docs/security/key-custody.md).`);
}

function round1(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--share", "--message", "--out"]);
  if (positional.length) throw new UsageError("round1 takes no positional arguments");
  const [sharePath, messagePath, outDir] = need(flags, "--share", "--message", "--out");
  refuseInsideGit(outDir!, "--out");
  if (!existsSync(outDir!) || !statSync(outDir!).isDirectory()) throw new Refusal(`--out ${outDir} is not a directory`);
  const share = readShare(sharePath!);
  const msg = readMessage(messagePath!);
  try {
    const nonces = commit(share, msg);
    const cid = commitmentId(nonces.commitment).slice(0, 12);
    const noncePath = join(outDir!, `frost-nonces-${share.id}-${cid}.json`);
    const commitPath = join(outDir!, `frost-commitment-${share.id}-${cid}.json`);
    writeNew(noncePath, encodeNonces(nonces, share.group.groupPublicKey));
    try { writeNew(commitPath, encodeCommitment(nonces.commitment, share.label, share.group.groupPublicKey, nonces.messageHash)); } catch (e) { destroy(noncePath); throw e; }
    nonces.consume(); // the in-memory copy is wiped; the nonce file is now the only one
    out(`frost: round 1 for ${share.label} (participant ${share.id}), bound to the message's hash ${toHex(H4(msg)).slice(0, 16)}…`);
    out(`  nonce file      ${noncePath} (SECRET, one use: round2 destroys it)`);
    out(`  commitment file ${commitPath} (public: send it to the coordinator)`);
  } finally { wipeKeyShare(share); }
}

function makePackage(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--group", "--message", "--out"]);
  const [groupPath, messagePath, outPath] = need(flags, "--group", "--message", "--out");
  if (positional.length === 0) throw new UsageError("package needs the commitment files");
  const group = parseGroup(readText(groupPath!, "--group"));
  const msg = readMessage(messagePath!);
  const h4 = toHex(H4(msg));
  const commitments: Commitment[] = positional.map((p) => {
    const c = parseCommitment(readText(p, "commitment file"), `commitment file ${p}`);
    if (toHex(c.groupPublicKey) !== toHex(group.groupPublicKey)) throw new Refusal(`${p} is for another group key`);
    if (toHex(c.messageH4) !== h4) throw new Refusal(`${p} was committed to another message`);
    return c.commitment;
  }).sort((a, b) => a.id - b.id);
  const pkg = { groupPublicKey: group.groupPublicKey, message: msg, commitments };
  checkPackage(group, pkg);
  const digest = packageDigest(pkg);
  writeNew(outPath!, encodePackage(pkg, digest));
  out(`frost: signing package for ${commitments.length} of ${group.maxParticipants} (${commitments.map((c) => group.participants[c.id - 1]!.label).join(", ")}); digest ${digest}`);
  out(`  wrote ${outPath} (public: send the same file to every signer)`);
}

function round2(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--share", "--nonces", "--package", "--out"]);
  if (positional.length) throw new UsageError("round2 takes no positional arguments");
  const [sharePath, noncePath, packagePath, outPath] = need(flags, "--share", "--nonces", "--package", "--out");
  refuseInsideGit(dirname(resolve(outPath!)), "--out");
  if (existsSync(outPath!)) throw new Refusal(`--out ${outPath} already exists: nothing is written over a file`);
  const share = readShare(sharePath!);
  try {
    const { nonces, groupPublicKey } = parseNonces(readText(noncePath!, "--nonces", true), `nonce file ${noncePath}`);
    if (toHex(groupPublicKey) !== toHex(share.group.groupPublicKey)) throw new Refusal(`${noncePath} is for another group key`);
    const { pkg, digest } = parsePackage(readText(packagePath!, "--package"), `package file ${packagePath}`);
    if (packageDigest(pkg) !== digest) throw new Refusal(`${packagePath}: its digest is not its content's`);
    const spent = spentOf(sharePath!);
    checkSignable(share, nonces, pkg, { spent });
    // Spend the commitment and destroy the nonce file before the share exists: a crash after this point loses the
    // round (start again with round1), never reuses a nonce.
    addSpent(sharePath!, commitmentId(nonces.commitment));
    destroy(noncePath!);
    const s = sign(share, nonces, pkg);
    writeNew(outPath!, encodeSignatureShare(s));
    out(`frost: round 2 for ${share.label} (participant ${share.id}) over package ${digest}`);
    out(`  nonce file destroyed; commitment recorded in ${spentPath(sharePath!)}`);
    out(`  wrote ${outPath} (public: send it to the coordinator)`);
  } finally { wipeKeyShare(share); }
}

function aggregateCmd(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--group", "--package", "--out"]);
  const [groupPath, packagePath, outPath] = need(flags, "--group", "--package", "--out");
  if (positional.length === 0) throw new UsageError("aggregate needs the signature-share files");
  const group = parseGroup(readText(groupPath!, "--group"));
  const { pkg, digest } = parsePackage(readText(packagePath!, "--package"), `package file ${packagePath}`);
  if (packageDigest(pkg) !== digest) throw new Refusal(`${packagePath}: its digest is not its content's`);
  const shares = positional.map((p) => parseSignatureShare(readText(p, "signature-share file"), `signature-share file ${p}`));
  const sig = aggregate(group, pkg, shares);
  const both = verifyEd25519(sig, pkg.message, group.groupPublicKey) && nodeVerifies(sig, pkg.message, group.groupPublicKey);
  if (!both) throw new Refusal("the aggregate signature does not verify with both Ed25519 verifiers");
  writeNew(outPath!, encodeSignature({
    group_public_key: toHex(group.groupPublicKey), message_sha256: createHash("sha256").update(pkg.message).digest("hex"), signature: toHex(sig),
    signers: shares.map((s) => ({ id: s.id, label: group.participants[s.id - 1]!.label })).sort((a, b) => a.id - b.id),
    verified_by: ["@noble/curves ed25519.verify (cofactored)", "node:crypto verify (OpenSSL Ed25519)"],
  }));
  out(`frost: ${shares.length} of ${group.maxParticipants} signed; every share checked; the Ed25519 signature verifies (noble and node:crypto)`);
  out(`  signature ${toHex(sig)}`);
  out(`  wrote ${outPath}`);
}

function verifyCmd(argv: string[], out: Print): void {
  const { flags } = parseArgs(argv, ["--group", "--message", "--signature"]);
  const [groupPath, messagePath, sigPath] = need(flags, "--group", "--message", "--signature");
  const group = parseGroup(readText(groupPath!, "--group"));
  const msg = readMessage(messagePath!);
  const s = parseSignature(readText(sigPath!, "--signature"), `signature file ${sigPath}`);
  if (s.group_public_key !== toHex(group.groupPublicKey)) throw new Refusal("the signature file names another group key");
  const sig = new Uint8Array(Buffer.from(s.signature, "hex"));
  const noble = verifyEd25519(sig, msg, group.groupPublicKey), node = nodeVerifies(sig, msg, group.groupPublicKey);
  if (!noble || !node) throw new Refusal(`the signature does not verify (noble ${noble ? "ok" : "no"}, node:crypto ${node ? "ok" : "no"})`);
  out(`frost: the signature verifies under ${toHex(group.groupPublicKey)} with noble and node:crypto (a standard Ed25519 signature)`);
}

/** Runs the CLI; returns the exit code. */
export function run(argv: string[], out: Print = (l) => console.log(l), err: Print = (l) => console.error(l)): number {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === "dealer") dealer(rest, out);
    else if (cmd === "round1") round1(rest, out);
    else if (cmd === "package") makePackage(rest, out);
    else if (cmd === "round2") round2(rest, out);
    else if (cmd === "aggregate") aggregateCmd(rest, out);
    else if (cmd === "verify") verifyCmd(rest, out);
    else throw new UsageError(cmd ? `unknown command ${cmd}` : "no command");
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { err(`frost: ${e.message}\n${USAGE}`); return 2; }
    if (e instanceof FrostError) { err(`frost: refused (${e.code}): ${e.message}`); return 1; }
    if (e instanceof Refusal) { err(`frost: refused: ${e.message}`); return 1; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(run(process.argv.slice(2)));
