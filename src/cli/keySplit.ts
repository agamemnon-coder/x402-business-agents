// npm run key-split: threshold backup and recovery of a long-term secret (src/crypto/shamir.ts; docs/security/
// key-management.md, "Splitting the root keys"). Offline, on the owner's computer; nothing at run time uses it.
//
//   npm run key-split -- split --k 2 --n 3 --in <secret file> --out <dir> [--labels CFO,director,safe]
//   npm run key-split -- combine <share file> <share file> [...] --out <file>
//   npm run key-split -- inspect <share file> [...]
//
// split   reads the secret from a file (never from the command line: argv is visible to other processes and kept in
//         shell history), refuses one that others can read, writes n share files (mode 0600, never over an existing
//         file, never inside a git working tree), reads them back and recovers the secret from them before it reports
//         success. It never prints the secret or a share's value.
// combine reads at least k share files of one set, refuses fewer, shares of another set, a share given twice and a
//         damaged or altered share, checks the result against the set's commitment, and writes it (mode 0600) to a new
//         file: byte for byte the file that was split, so a recovered checkpoint key file is used as it is.
// inspect says what a share file is (its set, x of n, k, label, length, whether its check holds), not its value.
//
// Exit codes: 0 done, 1 refused (nothing written, or what was written removed), 2 usage.

import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { combineShares, encodeShare, MAX_SECRET_BYTES, parseShare, ShamirError, splitSecret, type Share } from "../crypto/shamir.js";

const USAGE = `npm run key-split -- split --k 2 --n 3 --in <secret file> --out <dir> [--labels CFO,director,safe]
npm run key-split -- combine <share file> <share file> [...] --out <file>
npm run key-split -- inspect <share file> [...]`;

const MAX_SHARE_FILE_BYTES = 64 * 1024;

type Print = (line: string) => void;

class Refusal extends Error {}
class UsageError extends Error {}

interface Parsed { flags: Map<string, string>; positional: string[] }

function parseArgs(argv: string[], known: readonly string[]): Parsed {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const [name, inline] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
      if (!known.includes(name)) throw new UsageError(`unknown option ${name}${name === "--secret" ? " (the secret is read from a file: --in)" : ""}`);
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${name} needs a value`);
      if (flags.has(name)) throw new UsageError(`${name} given twice`);
      flags.set(name, value);
    } else positional.push(a);
  }
  return { flags, positional };
}

function intFlag(flags: Map<string, string>, name: string, fallback: number): number {
  const v = flags.get(name);
  if (v === undefined) return fallback;
  if (!/^\d{1,3}$/.test(v)) throw new UsageError(`${name} is a whole number, not ${JSON.stringify(v)}`);
  return Number(v);
}

/** The git working tree a path would land in, if any: a share or a recovered key never goes into a repository. */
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

/** A new file, mode 0600, never over an existing one. */
function writeNew(path: string, data: Uint8Array | string): void {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const fd = openSync(path, "wx", 0o600);
  try {
    for (let off = 0; off < bytes.length;) off += writeSync(fd, bytes, off, bytes.length - off);
  } finally { closeSync(fd); }
  chmodSync(path, 0o600);
}

function readSecretFile(path: string): Uint8Array {
  if (!existsSync(path)) throw new Refusal(`--in ${path} does not exist`);
  const st = statSync(path);
  if (!st.isFile()) throw new Refusal(`--in ${path} is not a file`);
  if (process.platform !== "win32" && (st.mode & 0o077) !== 0) throw new Refusal(`--in ${path} can be read by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it first`);
  if (st.size === 0) throw new Refusal(`--in ${path} is empty`);
  if (st.size > MAX_SECRET_BYTES) throw new Refusal(`--in ${path} is ${st.size} bytes: at most ${MAX_SECRET_BYTES} (a key file or a seed)`);
  return new Uint8Array(readFileSync(path));
}

function readShareFile(path: string): Share {
  if (!existsSync(path)) throw new Refusal(`${path} does not exist`);
  const st = statSync(path);
  if (!st.isFile() || st.size > MAX_SHARE_FILE_BYTES) throw new Refusal(`${path} is not a share file`);
  return parseShare(readFileSync(path, "utf8"), path);
}

const safeName = (label: string) => label.replace(/[^A-Za-z0-9._-]+/g, "-").toLowerCase();

function split(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--k", "--n", "--in", "--out", "--labels"]);
  if (positional.length) throw new UsageError(`split takes no positional arguments (${positional.join(" ")}); the secret is read from --in <file>`);
  const k = intFlag(flags, "--k", 2);
  const n = intFlag(flags, "--n", 3);
  const inPath = flags.get("--in");
  const outDir = flags.get("--out");
  if (!inPath || !outDir) throw new UsageError("split needs --in <secret file> and --out <dir>");
  const labels = flags.get("--labels")?.split(",").map((l) => l.trim());

  refuseInsideGit(outDir, "--out");
  if (existsSync(outDir) && !statSync(outDir).isDirectory()) throw new Refusal(`--out ${outDir} is not a directory`);
  const secret = readSecretFile(inPath);
  let result;
  try { result = splitSecret(secret, { k, n, labels }); } finally { secret.fill(0); }

  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const written: string[] = [];
  try {
    for (const s of result.shares) {
      const path = join(outDir, `purser-share-${result.setId.slice(0, 8)}-${s.x}-of-${s.n}-${safeName(s.label)}.json`);
      if (existsSync(path)) throw new Refusal(`${path} already exists: nothing is written over a share`);
      writeNew(path, encodeShare(s));
      written.push(path);
    }
    // Read the files back and recover the secret from them, every share taking part at least once (windows of k).
    const back = written.map((p) => readShareFile(p));
    for (let start = 0; start < n; start += k) {
      const group = Array.from({ length: k }, (_, i) => back[(start + i) % n]!);
      const recovered = combineShares(group);
      recovered.fill(0);
    }
  } catch (e) {
    for (const p of written) rmSync(p, { force: true });
    throw e;
  }

  out(`key-split: split ${basename(inPath)} (${result.shares[0]!.secret_bytes} bytes) into ${n} shares; any ${k} recover it, fewer reveal nothing about it.`);
  out(`  share set ${result.setId}`);
  for (const [i, s] of result.shares.entries()) out(`  share ${s.x} of ${s.n}  ${s.label.padEnd(16)} ${written[i]}`);
  out("  read back from disk and recovered from them: ok (mode 0600)");
  out("Next:");
  out(`  1. Give each share to a different custodian, kept in a different place (paper in a safe, a hardware key); never two shares, or a share and the key, together.`);
  out(`  2. Test a recovery: npm run key-split -- combine <${k} share files> --out <file outside the repository>, compare it with the original (cmp), then delete the copy.`);
  out(`  3. Remove the original from every place that does not need it to run (docs/security/key-management.md, "Splitting the root keys").`);
}

function combine(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--out"]);
  const outPath = flags.get("--out");
  if (!outPath) throw new UsageError("combine needs --out <file>");
  if (positional.length === 0) throw new UsageError("combine needs the share files");
  refuseInsideGit(dirname(resolve(outPath)), "--out");
  if (existsSync(outPath)) throw new Refusal(`--out ${outPath} already exists: nothing is written over a file`);
  const shares = positional.map((p) => readShareFile(p));
  const secret = combineShares(shares);
  try {
    if (!existsSync(dirname(resolve(outPath)))) throw new Refusal(`--out: the directory ${dirname(resolve(outPath))} does not exist`);
    writeNew(outPath, secret);
  } finally {
    secret.fill(0);
  }
  const s = shares[0]!;
  out(`key-split: recovered ${s.secret_bytes} bytes from ${shares.length} of ${s.n} shares (set ${s.set_id}); it matches the set's commitment.`);
  out(`  wrote ${outPath} (mode 0600). Put it where it is needed (for the runner's checkpoint key: PURSER_CHECKPOINT_KEY_FILE), and delete any other copy.`);
}

function inspect(argv: string[], out: Print): void {
  const { positional } = parseArgs(argv, []);
  if (positional.length === 0) throw new UsageError("inspect needs share files");
  for (const p of positional) {
    const s = readShareFile(p);
    out(`${p}: share ${s.x} of ${s.n} (${s.label}), any ${s.k} recover; set ${s.set_id}; ${s.secret_bytes} bytes; check ok`);
  }
}

/** Runs the CLI; returns the exit code. */
export function run(argv: string[], out: Print = (l) => console.log(l), err: Print = (l) => console.error(l)): number {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === "split") split(rest, out);
    else if (cmd === "combine") combine(rest, out);
    else if (cmd === "inspect") inspect(rest, out);
    else throw new UsageError(cmd ? `unknown command ${cmd}` : "no command");
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { err(`key-split: ${e.message}\n${USAGE}`); return 2; }
    if (e instanceof ShamirError) { err(`key-split: refused (${e.code}): ${e.message}`); return 1; }
    if (e instanceof Refusal) { err(`key-split: refused: ${e.message}`); return 1; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(run(process.argv.slice(2)));
