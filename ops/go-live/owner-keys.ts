// The owner's keys for going live (ops/go-live/README.md, step 1): run on the owner's own machine, offline if wanted.
//
//   npm run go-live:keys -- --out-dir <a private folder outside every git working tree> [--with-appliance]
//
// Makes, with the repository's own tools and formats (nothing new):
//   - the release signing key, SLH-DSA-SHA2-192s (FIPS 205): scripts/pq-release-sign.ts's key files; the public key to
//     docs/security/pq-release-key.pub (docs/security/post-quantum.md, "Release signature");
//   - the code transparency key, Ed25519 with its derived ML-DSA-65 half: src/codeTransparency/sign.ts generateCodeKey;
//     the public halves to docs/transparency/code/purser-code-transparency.pub.json (docs/security/code-transparency.md);
//   - the hybrid transparency key, Ed25519 with its derived ML-DSA-87 half (hybrid from day one, the highest level):
//     src/transparency/hybridCosign.ts; the public halves to docs/transparency/purser-transparency-hybrid.pub.json. It
//     co-signs every transparency statement beside the Rekor submission key, which stays ECDSA P-256 because Rekor's
//     hashedrekord format takes nothing else (docs/security/post-quantum.md, "Transparency: the hybrid key");
//   - with --with-appliance, the appliance release key, SLH-DSA-SHA2-192s: scripts/appliance-pq-sign.ts's key files; the
//     public key to appliance/pins/appliance-release-key.pub (appliance/KEYS.md, part 2; that ceremony's offline machine
//     is the place for it).
//
// The private parts go to --out-dir only: a folder that is private (created 0700 when missing; an existing one must
// already be 0700), outside the repository and outside any git working tree; each file is created with mode 0600 and
// O_EXCL, so an existing file is never overwritten. Every target is checked before anything is made: one existing file
// (private or public) and nothing is written at all. What is printed is public: the public keys, their fingerprints,
// the files to commit, and the exact NAMES of the GitHub environment secrets with the command that reads each value
// from its file (the value never passes through a terminal, a chat or an argument). No network is used.
//
// Exit 0 when the keys are made, 2 on a refusal (nothing written).

import { createHash, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import process from "node:process";
import * as appliance from "../../scripts/appliance-pq-sign.js";
import * as release from "../../scripts/pq-release-sign.js";
import { CODE_KEY_FILE_ENV, CODE_PUB_FILE, generateCodeKey, loadCodeKey } from "../../src/codeTransparency/sign.js";
import { HYBRID_KEY_ENV, HYBRID_KEY_FILE_ENV, HYBRID_PUB_FILE, loadHybridKey, newHybridKeyPem } from "../../src/transparency/hybridCosign.js";

/** The repository the printed `gh` commands name (public; the same slug the docs use). */
export const REPO_SLUG = "agamemnon-coder/x402-business-agents";
export const APPLIANCE_PUB_FILE = "appliance/pins/appliance-release-key.pub";

/** The private files' names inside --out-dir. */
export const PRIVATE_NAMES = {
  release: "purser-release-slh-dsa.key",
  code: "purser-code-transparency.key.pem",
  transparency: "purser-transparency-hybrid.key.pem",
  appliance: "appliance-release.secret",
} as const;

export class RefusedError extends Error {}

export interface Io { out: (line: string) => void; err: (line: string) => void }
export interface OwnerKeysOptions { root: string; outDir: string; withAppliance?: boolean; io: Io; platform?: NodeJS.Platform }

/** The nearest existing folder at or above `p`. */
function nearestExisting(p: string): string {
  let d = resolve(p);
  while (!existsSync(d)) {
    const up = dirname(d);
    if (up === d) return d;
    d = up;
  }
  return realpathSync(d);
}

const isInside = (dir: string, p: string) => {
  const rel = relative(dir, p);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** The git working tree that holds `p` (a `.git` folder or file at or above it), or null. */
export function gitTreeOf(p: string): string | null {
  let d = nearestExisting(p);
  for (;;) {
    if (existsSync(join(d, ".git"))) return d;
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

const sha256 = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

/**
 * Every refusal is decided here, before any key is made: a folder inside the repository or any git working tree, a
 * folder others can read, and any target file (private or public) that exists already.
 */
function preflight(o: OwnerKeysOptions): { outDir: string; privates: Record<string, string>; publics: Record<string, string> } {
  const root = realpathSync(o.root);
  const outDir = resolve(o.outDir);
  const near = nearestExisting(outDir);
  if (isInside(root, near) || isInside(root, outDir)) throw new RefusedError(`${outDir} is inside the repository: keep private keys outside it`);
  const tree = gitTreeOf(outDir);
  if (tree) throw new RefusedError(`${outDir} is inside the git working tree ${tree}: keep private keys outside every git working tree`);
  const platform = o.platform ?? process.platform;
  if (existsSync(outDir)) {
    const s = statSync(outDir);
    if (!s.isDirectory()) throw new RefusedError(`${outDir} is not a folder`);
    if (platform !== "win32") {
      if ((s.mode & 0o077) !== 0) throw new RefusedError(`${outDir} can be read by others (mode ${(s.mode & 0o777).toString(8)}): chmod 700 it, or name a new folder`);
      const uid = typeof process.getuid === "function" ? process.getuid() : null;
      if (uid !== null && s.uid !== uid) throw new RefusedError(`${outDir} belongs to uid ${s.uid}, not to you`);
    }
  }
  const privates: Record<string, string> = { release: join(outDir, PRIVATE_NAMES.release), code: join(outDir, PRIVATE_NAMES.code), transparency: join(outDir, PRIVATE_NAMES.transparency) };
  const publics: Record<string, string> = { release: join(root, release.PUBLIC_KEY_PATH), code: join(root, CODE_PUB_FILE), transparency: join(root, HYBRID_PUB_FILE) };
  if (o.withAppliance) {
    privates.appliance = join(outDir, PRIVATE_NAMES.appliance);
    publics.appliance = join(root, APPLIANCE_PUB_FILE);
  }
  const there = [...Object.values(privates), ...Object.values(publics)].filter((f) => existsSync(f));
  if (there.length) {
    throw new RefusedError(`refusing: these files exist and are never overwritten (an existing key would be lost; rotating a key is its own decision, see ops/go-live/README.md):\n  ${there.join("\n  ")}`);
  }
  return { outDir, privates, publics };
}

/** Throws unless `file` is a regular file with mode 0600 (POSIX). */
function assertPrivateFile(file: string, platform: NodeJS.Platform): void {
  const s = statSync(file);
  if (!s.isFile()) throw new Error(`${file} is not a regular file`);
  if (platform !== "win32" && (s.mode & 0o777) !== 0o600) throw new Error(`${file} has mode ${(s.mode & 0o777).toString(8)}, not 600`);
}

/** Makes the keys. Prints public material only. Throws RefusedError before writing anything when a check fails. */
export async function makeOwnerKeys(o: OwnerKeysOptions): Promise<void> {
  const platform = o.platform ?? process.platform;
  const root = realpathSync(o.root);
  const { outDir, privates, publics } = preflight(o);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true, mode: 0o700 });

  // 1. The release signing key (scripts/pq-release-sign.ts's formats).
  const rel = release.generateKeyPair();
  writeFileSync(privates.release!, release.formatSecretKey(rel.secretKey), { flag: "wx", mode: 0o600 });
  rel.secretKey.fill(0);
  mkdirSync(dirname(publics.release!), { recursive: true });
  writeFileSync(publics.release!, release.formatPublicKey(rel.publicKey), { flag: "wx" });
  // Read back: the file's secret key must give the committed public key.
  const relBack = release.parseSecretKey(readFileSync(privates.release!, "utf8"));
  const relOk = release.fingerprint(release.publicKeyOf(relBack)) === release.fingerprint(release.parsePublicKey(readFileSync(publics.release!, "utf8")));
  relBack.fill(0);
  if (!relOk) throw new Error("the release key file does not match its public key: delete both files and run again");
  assertPrivateFile(privates.release!, platform);

  // 2. The code transparency key (src/codeTransparency/sign.ts: O_EXCL, 0600, the public halves into the repository).
  const code = await generateCodeKey(root, privates.code!);
  // Read back through the loader every deploy uses: outside the repository, 0600, and the committed public halves.
  await loadCodeKey(root, { [CODE_KEY_FILE_ENV]: privates.code! });
  assertPrivateFile(privates.code!, platform);

  // 3. The hybrid transparency key: Ed25519 + ML-DSA-87 from day one (O_EXCL, 0600; the public halves into the repository).
  const hy = newHybridKeyPem(() => generateKeyPairSync("ed25519").privateKey);
  writeFileSync(privates.transparency!, hy.pem, { flag: "wx", mode: 0o600 });
  mkdirSync(dirname(publics.transparency!), { recursive: true });
  writeFileSync(publics.transparency!, `${JSON.stringify(hy.pub, null, 2)}\n`, { flag: "wx" });
  // Read back through the loader every publish uses: the file outside the repository, 0600, the committed halves.
  if (!loadHybridKey(root, { [HYBRID_KEY_FILE_ENV]: privates.transparency! })) throw new Error("the hybrid transparency key did not load back");
  assertPrivateFile(privates.transparency!, platform);

  // 4. Optionally, the appliance release key (scripts/appliance-pq-sign.ts's formats).
  let appPub: Uint8Array | null = null;
  if (o.withAppliance) {
    const k = appliance.generateKeyPair();
    writeFileSync(privates.appliance!, appliance.formatSecretKey(k.secretKey), { flag: "wx", mode: 0o600 });
    k.secretKey.fill(0);
    mkdirSync(dirname(publics.appliance!), { recursive: true });
    writeFileSync(publics.appliance!, appliance.formatPublicKey(k.publicKey), { flag: "wx" });
    const back = appliance.parseSecretKey(readFileSync(privates.appliance!, "utf8"));
    const ok = appliance.fingerprint(appliance.publicKeyOf(back)) === appliance.fingerprint(k.publicKey);
    back.fill(0);
    if (!ok) throw new Error("the appliance key file does not match its public key: delete both files and run again");
    assertPrivateFile(privates.appliance!, platform);
    appPub = k.publicKey;
  }

  // What is printed: public values, file names, secret NAMES, and commands that read each value from its file.
  const p = o.io.out;
  const relPub = release.formatPublicKey(rel.publicKey).trim();
  const codePubText = readFileSync(publics.code!, "utf8");
  p("Purser go-live: the owner's keys are made. Everything below is public; no private key is printed.");
  p("");
  p("1. Release signing key: SLH-DSA-SHA2-192s (FIPS 205), scripts/pq-release-sign.ts");
  p(`   public key      ${relPub}`);
  p(`   key-sha256      ${release.fingerprint(rel.publicKey)}`);
  p(`   commit          ${release.PUBLIC_KEY_PATH}`);
  p(`   private key     ${privates.release} (mode 600)`);
  p(`   GitHub secret   ${release.SECRET_ENV} in the environment "release" (deployment rule: tags v*), from the file:`);
  p(`                   gh secret set ${release.SECRET_ENV} --env release -R ${REPO_SLUG} < "${privates.release}"`);
  p("");
  p("2. Code transparency key: Ed25519 + ML-DSA-65, src/codeTransparency/sign.ts");
  p(`   ed25519 key id  ${code.ed25519_key_id}`);
  p(`   ml-dsa-65 id    ${code.ml_dsa_65_key_id}`);
  p(`   commit          ${CODE_PUB_FILE} (sha256 ${sha256(codePubText)})`);
  p(`   private key     ${privates.code} (mode 600)`);
  p(`   GitHub secret   PURSER_CODE_TRANSPARENCY_KEY in the environment "code-transparency" (branch main, a required reviewer):`);
  p(`                   gh secret set PURSER_CODE_TRANSPARENCY_KEY --env code-transparency -R ${REPO_SLUG} < "${privates.code}"`);
  p("                   and PURSER_TRANSPARENCY_KEY there too: the existing Rekor submission key (not made here), from its own file.");
  p("   At home instead: PURSER_CODE_TRANSPARENCY_KEY_FILE=<that path> npm run deploy (the file stays where it is).");
  p("");
  p(`3. Transparency key: ${hy.pub.suite === "ed25519+ml-dsa-87" ? "Ed25519 + ML-DSA-87" : "Ed25519 + ML-DSA-65"} (hybrid), src/transparency/hybridCosign.ts`);
  p(`   ed25519 key id  ${hy.pub.ed25519_key_id}`);
  p(`   ml-dsa key id   ${hy.pub.ml_dsa_key_id}`);
  p(`   commit          ${HYBRID_PUB_FILE} (sha256 ${sha256(readFileSync(publics.transparency!, "utf8"))})`);
  p(`   private key     ${privates.transparency} (mode 600)`);
  p(`   GitHub secret   ${HYBRID_KEY_ENV} in the environment "code-transparency", from the file:`);
  p(`                   gh secret set ${HYBRID_KEY_ENV} --env code-transparency -R ${REPO_SLUG} < "${privates.transparency}"`);
  p("                   It co-signs each transparency statement; Rekor's own entry stays ECDSA P-256 (Rekor's format).");
  if (o.withAppliance && appPub) {
    p("");
    p("4. Appliance release key: SLH-DSA-SHA2-192s, scripts/appliance-pq-sign.ts");
    p(`   public key      ${appliance.formatPublicKey(appPub).trim()}`);
    p(`   key-sha256      ${appliance.fingerprint(appPub)}`);
    p(`   commit          ${APPLIANCE_PUB_FILE}`);
    p(`   private key     ${privates.appliance} (mode 600): offline only; split it (appliance/KEYS.md, part 5), never a GitHub secret`);
  }
  p("");
  p("Next, in this order (ops/go-live/README.md, step 1):");
  p("  a. back each private file up 2 of 3: npm run key-split -- split --k 2 --n 3 --in <file> --out <share media> --labels <three custodians>");
  p("  b. set the GitHub secrets above from their files (create the environments first);");
  p(`  c. commit the public file(s) on a branch and merge by pull request: git add ${[release.PUBLIC_KEY_PATH, CODE_PUB_FILE, HYBRID_PUB_FILE, ...(o.withAppliance ? [APPLIANCE_PUB_FILE] : [])].join(" ")}`);
  p("  d. check: npm run go-live:status -- --offline");
  o.io.err(`private keys in ${outDir} (mode 600 each); nothing was written into the repository but the public files`);
}

function parseArgs(argv: string[]): { outDir: string; withAppliance: boolean } {
  let outDir: string | undefined;
  let withAppliance = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--out-dir") outDir = argv[++i];
    else if (a === "--with-appliance") withAppliance = true;
    else throw new RefusedError(`unknown argument ${a}`);
  }
  if (!outDir) throw new RefusedError("usage: npm run go-live:keys -- --out-dir <private folder outside every git working tree> [--with-appliance]");
  return { outDir: isAbsolute(outDir) ? outDir : resolve(process.env.INIT_CWD ?? process.cwd(), outDir), withAppliance };
}

if (process.argv[1]?.endsWith("owner-keys.ts")) {
  const io: Io = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) };
  try {
    const { outDir, withAppliance } = parseArgs(process.argv.slice(2));
    await makeOwnerKeys({ root: resolve(import.meta.dirname, "../.."), outDir, withAppliance, io });
  } catch (e) {
    // A refusal or a failure names files and reasons, never key material (no function above puts a key in a message).
    io.err(`go-live:keys: ${(e as Error).message}`);
    process.exitCode = 2;
  }
}
