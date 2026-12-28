// A sealed copy of the whole repository, and the proof that it opens (P16-027). If the account that hosts the code is lost or
// locked, the code and its history are not.
//   npm run repo:copy -- <folder> [--to <recipient.pub>]               every branch and tag, sealed and signed, into the folder
//   npm run repo:copy -- check <folder> --key <recipient.key> --signer-pub <file> [--name <copy>] [--out <new folder>]
//                                                                      opens the newest (or named) copy and proves it whole;
//                                                                      --out keeps the repository it holds
// The copy is a git bundle of every branch and tag with the list of where each stands, sealed to the owner's key and signed
// with the backup-signing key as the off-site copies are (./offsiteBackup.ts): who holds the folder can neither read nor
// change it. Checking opens it, lets git verify the bundle, makes a repository from it and compares every branch and tag
// with the list; nothing is taken from it before the owner's signature holds. The folder lies outside any repository.
// Run it in a clone that has everything (git fetch --all --tags); a shallow clone is refused.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { parseArgs, readInput, readSecretFile, Refusal, refuseInsideGit, UsageError } from "../cli/sealedFiles.js";
import { recipient, signer } from "../cli/offsiteBackup.js";
import type { PublicKeys } from "../crypto/pqChannelAuth.js";
import type { RecipientPublic, RecipientSecret } from "../crypto/pqenc/envelope.js";
import { parseSecretKeyFile } from "../crypto/pqenc/keys.js";
import { PqEncError } from "../crypto/pqenc/suites.js";
import { BackupRefused, dirDestination, fetchBackup, makeBackup, openBackup, parseSignerPub, pushBackup, type BackupSigner } from "./offsiteBackup.js";

const SOURCE = "repository";
/** Node reads no larger file into memory; far above the repository's own size. */
const MAX_BYTES = 1_900_000_000;
const START = "purser/repository-copy/v1\n";
const Heads = z.record(z.string().regex(/^refs\/(heads|tags|remotes)\/[^\s~^:?*[\\]{1,250}$/), z.string().regex(/^[0-9a-f]{40,64}$/));
type Heads = z.infer<typeof Heads>;

/** git, with no setting or hook of the repository it reads that could run something. */
const git = (cwd: string, args: string[]): string => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } });
const headsOf = (repo: string): Heads => Heads.parse(Object.fromEntries(git(repo, ["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/tags", "refs/remotes/origin"]).split("\n").filter((l) => l && !l.endsWith("/HEAD")).map((l) => { const i = l.indexOf(" "); return [l.slice(i + 1), l.slice(0, i)]; })));

/** The copy's bytes: what it is, where every branch and tag stands, then git's bundle of them. */
export function packRepository(repo: string): { bytes: Uint8Array; heads: Heads } {
  if (git(repo, ["rev-parse", "--is-shallow-repository"]).trim() !== "false") throw new BackupRefused("this clone holds only a part of the history: run git fetch --unshallow --tags first");
  const heads = headsOf(repo), work = mkdtempSync(join(tmpdir(), "purser-repo-copy-"));
  if (!Object.keys(heads).length) throw new BackupRefused("this repository has no branch or tag");
  try {
    const file = join(work, "all.bundle");
    git(repo, ["bundle", "create", "--quiet", file, ...Object.keys(heads)]);
    git(repo, ["bundle", "verify", "--quiet", file]);
    const bundle = readFileSync(file);
    if (bundle.length > MAX_BYTES) throw new BackupRefused(`the bundle is ${bundle.length} bytes, more than this copy holds`);
    return { bytes: new Uint8Array(Buffer.concat([Buffer.from(`${START}${JSON.stringify(heads)}\n`), bundle])), heads };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

/** Makes a repository from an opened copy and compares every branch and tag with its list; `out` keeps it. */
export function proveRepository(bytes: Uint8Array, out?: string): { branches: number; tags: number; commits: number } {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = b.indexOf("\n", START.length);
  if (b.toString("utf8", 0, START.length) !== START || end < 0) throw new BackupRefused("it opened, and is not a copy of a repository");
  const heads = Heads.parse(JSON.parse(b.toString("utf8", START.length, end))), work = mkdtempSync(join(tmpdir(), "purser-repo-check-"));
  try {
    const file = join(work, "all.bundle"), repo = join(work, "repository.git");
    writeFileSync(file, b.subarray(end + 1), { mode: 0o600 });
    try {
      git(work, ["init", "--quiet", "--bare", repo]);
      git(repo, ["bundle", "verify", "--quiet", file]);
      git(repo, ["fetch", "--quiet", "--no-auto-maintenance", file, "refs/*:refs/*"]);
      // Every object there and whole, not only named.
      git(repo, ["fsck", "--full", "--no-dangling"]);
    } catch (e) { throw new BackupRefused(`git does not take the copy: ${String((e as { stderr?: string }).stderr ?? (e as Error).message).split("\n")[0]!.slice(0, 200)}`); }
    const got = headsOf(repo);
    const wrong = [...new Set([...Object.keys(heads), ...Object.keys(got)])].filter((r) => heads[r] !== got[r]);
    if (wrong.length) throw new BackupRefused(`${wrong.length} branch(es) or tag(s) are missing or stand elsewhere than the copy's list says: ${wrong.slice(0, 5).join(", ")}`);
    const n = { branches: Object.keys(got).filter((r) => !r.startsWith("refs/tags/")).length, tags: Object.keys(got).filter((r) => r.startsWith("refs/tags/")).length, commits: Number(git(repo, ["rev-list", "--all", "--count"])) };
    if (out) { try { renameSync(repo, out); } catch { git(work, ["clone", "--quiet", "--mirror", "--no-local", repo, out]); } }
    return n;
  } finally { rmSync(work, { recursive: true, force: true }); }
}

export async function takeRepoCopy(o: { repo: string; folder: string; to: RecipientPublic; signer: BackupSigner; now?: Date }): Promise<{ name: string; heads: Heads; bytes: number }> {
  const dest = dirDestination(o.folder), { bytes, heads } = packRepository(o.repo);
  const { backup } = await makeBackup("repository", SOURCE, bytes, o.to, o.signer, o.now);
  await pushBackup(dest, backup);
  return { name: backup.name, heads, bytes: bytes.length };
}

export async function checkRepoCopy(o: { folder: string; secret: RecipientSecret; signer: PublicKeys; name?: string; out?: string }): Promise<{ name: string; branches: number; tags: number; commits: number }> {
  const dest = dirDestination(o.folder), copies = (await dest.list()).filter((f) => f.startsWith("repository-") && f.endsWith(".index.json")).map((f) => f.slice(0, -".index.json".length));
  // The names end in the moment they were made, so the last is the newest.
  const name = o.name ?? copies.at(-1);
  if (!name) throw new BackupRefused(`no copy of the repository in ${dest.describe}`);
  const { plaintext } = openBackup(await fetchBackup(dest, name), o.secret, { kind: "repository", source: SOURCE, signer: o.signer });
  return { name, ...proveRepository(plaintext, o.out) };
}

const USAGE = `npm run repo:copy -- <folder> [--to <recipient.pub>]
npm run repo:copy -- check <folder> --key <recipient.key> --signer-pub <file> [--name <copy>] [--out <new folder>]`;

export async function run(argv: string[], out: (l: string) => void = console.log, env: Record<string, string | undefined> = process.env, repo = resolve(import.meta.dirname, "../..")): Promise<number> {
  try {
    const check = argv[0] === "check", { flags, positional } = parseArgs(check ? argv.slice(1) : argv, check ? ["--key", "--signer-pub", "--name", "--out"] : ["--to"]);
    const folder = positional[0];
    if (!folder || positional.length > 1) throw new UsageError(USAGE);
    if (!check) {
      const r = await takeRepoCopy({ repo, folder, to: recipient(flags, env), signer: signer(env) });
      out(`${r.name}: ${Object.keys(r.heads).length} branches and tags, ${r.bytes} bytes, sealed, signed and read back from ${resolve(folder)}. Now check it: npm run repo:copy -- check`);
      return 0;
    }
    const key = flags.get("--key"), pub = flags.get("--signer-pub"), keep = flags.get("--out");
    if (!key || !pub) throw new UsageError(USAGE);
    if (keep) { refuseInsideGit(keep, "--out"); if (existsSync(keep)) throw new Refusal(`${keep} exists: nothing is written over`); }
    const r = await checkRepoCopy({ folder, secret: parseSecretKeyFile(readSecretFile(key, "--key")), signer: parseSignerPub(new TextDecoder().decode(readInput(pub, "--signer-pub"))), ...(flags.get("--name") ? { name: flags.get("--name")! } : {}), ...(keep ? { out: keep } : {}) });
    out(`${r.name}: opened, and whole: ${r.branches} branches, ${r.tags} tags, ${r.commits} commits, each where the copy says${keep ? `; the repository is in ${resolve(keep)}` : ""}`);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { console.error(e.message); return 2; }
    if (e instanceof Refusal || e instanceof BackupRefused || e instanceof PqEncError) { console.error(`refused: ${e.message}`); return 1; }
    throw e;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await run(process.argv.slice(2).filter((a) => a !== "--")));
