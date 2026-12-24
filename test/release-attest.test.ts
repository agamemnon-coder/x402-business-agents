// The release attestation (scripts/release-attest.ts; docs/security/post-quantum.md, "Release attestation"): a release
// tag's tag object, commit and tree (with a SHA-256 over every file) signed with Ed25519 AND ML-DSA-87 AND
// SLH-DSA-SHA2-192s, verified by `npm run verify-release` and by the appliance's update check (purser-update-verify,
// with an OpenSSL 3.5 stand-in where the machine's openssl is older). The refusals: a wrong tree, a wrong tag, a
// missing leg, a broken leg, another key, a commit that is not the image's.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { cli, CONTEXT, FILE_TAG, LEGS, statement } from "../scripts/release-attest.js";

const ROOT = process.cwd();
const made: string[] = [], kept: string[] = [];
let inTest = false;
afterEach(() => { inTest = false; for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
beforeEach(() => { inTest = true; });
afterAll(() => { for (const d of kept.splice(0)) rmSync(d, { recursive: true, force: true }); });
/** A temporary folder: removed after the test that made it, or after the file for one a describe block made. */
const temp = (p = "purser-attest-") => { const d = mkdtempSync(join(tmpdir(), p)); (inTest ? made : kept).push(d); return d; };
const run = (cmd: string, args: string[], o: { cwd?: string; env?: Record<string, string> } = {}) => spawnSync(cmd, args, { cwd: o.cwd ?? ROOT, encoding: "utf8", env: { ...process.env, ...o.env } });
const GIT = ["-c", "user.name=Purser Test", "-c", "user.email=test@purser.invalid", "-c", "commit.gpgSign=false", "-c", "tag.gpgSign=false"];
const git = (repo: string, ...a: string[]) => { const r = run("git", ["-C", repo, ...GIT, ...a]); expect(r.status, r.stderr).toBe(0); return r.stdout.trim(); };

function repo() {
  const r = temp("purser-attest-repo-");
  git(r, "init", "-q", "-b", "main");
  writeFileSync(join(r, "a.txt"), "one\n");
  mkdirSync(join(r, "src"));
  writeFileSync(join(r, "src/b.ts"), "export const b = 1;\n");
  git(r, "add", "-A");
  git(r, "commit", "-q", "-m", "first");
  git(r, "tag", "-a", "v1.0.0", "-m", "v1.0.0");
  writeFileSync(join(r, "src/b.ts"), "export const b = 2;\n");
  git(r, "commit", "-q", "-am", "second");
  git(r, "tag", "-a", "v1.0.1", "-m", "v1.0.1");
  return r;
}
function keys() {
  const d = temp("purser-attest-keys-");
  cli(["keygen", "--out", join(d, "secret"), "--pub", join(d, "pub")]);
  return { secret: join(d, "secret"), pub: join(d, "pub") };
}
const signTag = (r: string, k: { secret: string }, tag: string) => cli(["sign", "--tag", tag, "--repo", r, "--secret-key-file", k.secret]).out;
const verify = (r: string, k: { pub: string }, text: string, ...which: string[]) => {
  const f = join(temp(), "x.purser-attestation");
  writeFileSync(f, text);
  return cli(["verify", f, "--repo", r, "--key", k.pub, ...which]);
};

describe("the release attestation: Ed25519 + ML-DSA-87 + SLH-DSA over the tag, the commit and the tree", () => {
  const r = repo(), k = keys();
  const v1 = signTag(r, k, "v1.0.0");

  it("signs a tag and verifies it; the statement names the tag object, the commit, the tree and every file's SHA-256", () => {
    expect(v1.split("\n")[0]).toBe(FILE_TAG);
    for (const l of LEGS) expect(v1).toMatch(new RegExp(`^${l}: `, "m"));
    const s = statement(r, { tag: "v1.0.0" });
    expect(s).toMatch(/^kind: tag\ntag: v1\.0\.0\ntag-object: [0-9a-f]{40}\ntag-object-sha256: [0-9a-f]{64}\ncommit: [0-9a-f]{40}\ncommit-object-sha256: [0-9a-f]{64}\ntree: [0-9a-f]{40}\ntree-sha256: [0-9a-f]{64}$/m);
    expect(verify(r, k, v1, "--tag", "v1.0.0")).toMatchObject({ code: 0, out: expect.stringMatching(/^OK: tag v1\.0\.0 attested by Ed25519, ML-DSA-87 and SLH-DSA-SHA2-192s/) });
  }, 360_000);

  it("refuses a wrong tree: the attestation of one tag checked against another tag's tree, or a statement edited to name it", () => {
    expect(verify(r, k, v1, "--tag", "v1.0.1")).toMatchObject({ code: 1, err: expect.stringMatching(/REFUSED: the statement is not this repository's: tag: v1\.0\.0/) });
    // The statement edited to the other tree's values: the statement now matches, the signatures do not.
    const other = statement(r, { tag: "v1.0.1" });
    const forged = v1.slice(0, v1.indexOf("--- statement\n") + "--- statement\n".length) + other;
    expect(verify(r, k, forged, "--tag", "v1.0.1")).toMatchObject({ code: 1, err: expect.stringMatching(/ed25519 signature does not verify/) });
  }, 360_000);

  it("refuses a wrong tag: the same name re-tagged (another tag object) on the same commit", () => {
    const r2 = repo();
    const a = signTag(r2, k, "v1.0.0");
    git(r2, "tag", "-d", "v1.0.0");
    git(r2, "tag", "-a", "v1.0.0", "-m", "v1.0.0 again", "HEAD~1");
    expect(verify(r2, k, a, "--tag", "v1.0.0")).toMatchObject({ code: 1, err: expect.stringMatching(/not this repository's: tag-object/) });
    // A lightweight tag is no release tag.
    git(r2, "tag", "light");
    expect(() => statement(r2, { tag: "light" })).toThrow(/lightweight/);
  }, 360_000);

  it("refuses a missing leg, a broken leg, and another key", () => {
    for (const l of LEGS) {
      const missing = v1.replace(new RegExp(`^${l}: .*\\n`, "m"), "");
      expect(verify(r, k, missing, "--tag", "v1.0.0")).toMatchObject({ code: 1, err: expect.stringMatching(new RegExp(`the ${l} leg is missing`)) });
    }
    const line = /^ml-dsa-87: (.+)$/m.exec(v1)![1]!;
    const flipped = Buffer.from(line, "base64"); flipped[10]! ^= 1;
    expect(verify(r, k, v1.replace(line, flipped.toString("base64")), "--tag", "v1.0.0")).toMatchObject({ code: 1, err: expect.stringMatching(/ml-dsa-87 signature does not verify/) });
    expect(verify(r, keys(), v1, "--tag", "v1.0.0")).toMatchObject({ code: 1, err: expect.stringMatching(/does not verify/) });
  }, 360_000);

  it("attests one commit (the git-notes form for main), and refuses it for another commit", () => {
    const c = cli(["sign", "--commit", "HEAD", "--repo", r, "--secret-key-file", k.secret]).out;
    expect(verify(r, k, c, "--commit", "HEAD")).toMatchObject({ code: 0 });
    expect(verify(r, k, c, "--commit", "HEAD~1")).toMatchObject({ code: 1 });
  }, 360_000);
});

/** OpenSSL 3.5's Ed25519, ML-DSA-87 and SLH-DSA verification for a machine whose openssl is older, with @noble. */
function opensslShim(): string {
  const bin = temp("purser-attest-openssl-");
  const nm = (p: string) => JSON.stringify(join(ROOT, "node_modules", p));
  writeFileSync(join(bin, "shim.mjs"), `
import { readFileSync } from "node:fs";
import { slh_dsa_sha2_192s as slh } from ${nm("@noble/post-quantum/slh-dsa.js")};
import { ml_dsa87 } from ${nm("@noble/post-quantum/ml-dsa.js")};
import { ed25519 } from ${nm("@noble/curves/ed25519.js")};
const a = process.argv.slice(2), opt = (n) => a[a.indexOf(n) + 1];
const der = (f) => Buffer.from(readFileSync(f, "utf8").replace(/-----[^-]+-----/g, "").replace(/\\s+/g, ""), "base64");
if (a[0] === "pkey") { process.stdout.write(der(opt("-in"))); process.exit(0); }
if (a[0] === "pkeyutl" && a.includes("-verify")) {
  const d = der(opt("-inkey")), sig = readFileSync(opt("-sigfile")), msg = readFileSync(opt("-in"));
  const ctx = a.includes("-pkeyopt") ? new TextEncoder().encode(opt("-pkeyopt").replace(/^context-string:/, "")) : undefined;
  const hex = d.toString("hex");
  let ok = false;
  if (hex.includes("06032b6570")) ok = !ctx && ed25519.verify(sig, msg, d.subarray(-32));
  else if (hex.includes("0609608648016503040313")) ok = ml_dsa87.verify(sig, msg, d.subarray(-2592), { context: ctx });
  else if (hex.includes("0609608648016503040316")) ok = slh.verify(sig, msg, d.subarray(-48), { context: ctx });
  process.exit(ok ? 0 : 1);
}
process.exit(2);
`);
  writeFileSync(join(bin, "openssl"), `#!/bin/bash\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(bin, "shim.mjs"))} "$@"\n`);
  chmodSync(join(bin, "openssl"), 0o755);
  return bin;
}

describe("the appliance's update check (the Updates centre) requires the attestation once its keys are pinned", () => {
  const VERIFY = join(ROOT, "appliance/mkosi.extra/usr/libexec/purser/purser-update-verify");
  const appSign = (args: string[]) => { const x = run(process.execPath, [join(ROOT, "scripts/appliance-pq-sign.ts"), ...args]); expect(x.status, x.stderr).toBe(0); return x.stdout; };
  const r = repo(), k = keys();
  const commit = git(r, "rev-parse", "v1.0.1^{commit}");
  const attestation = signTag(r, k, "v1.0.1");

  function setup(o: { commit?: string; attestation?: string | null; pin?: boolean } = {}) {
    const d = temp();
    appSign(["keygen", "--out", join(d, "release.secret"), "--pub", join(d, "release.pub")]);
    writeFileSync(join(d, "release.pem"), appSign(["spki", "--key", join(d, "release.pub")]));
    const stage = join(d, "stage");
    mkdirSync(stage);
    writeFileSync(join(stage, "purser-appliance_2026.12.18.1.image.json"), JSON.stringify({ schema: "purser.appliance-image/v1", version: "2026.12.18.1", source_commit: o.commit ?? commit, placeholders: false }));
    writeFileSync(join(stage, "purser-appliance_2026.12.18.1.efi"), "uki stand-in\n");
    // SHA256SUMS as sha256sum writes it ("<hex>  <name>", names in order), from the files themselves: no shell.
    writeFileSync(join(stage, "SHA256SUMS"), readdirSync(stage).filter((f) => f.startsWith("purser-appliance_")).sort().map((f) => `${createHash("sha256").update(readFileSync(join(stage, f))).digest("hex")}  ${f}\n`).join(""));
    writeFileSync(join(stage, "SHA256SUMS.slh-dsa.sig"), appSign(["sign", join(stage, "SHA256SUMS"), "--expect-key", join(d, "release.pub"), "--secret-key-file", join(d, "release.secret")]));
    if (o.attestation !== null) writeFileSync(join(stage, "v1.0.1.purser-attestation"), o.attestation ?? attestation);
    const keysDir = join(d, "attest-keys");
    if (o.pin !== false) {
      mkdirSync(keysDir);
      for (const l of LEGS) writeFileSync(join(keysDir, `${l}.pem`), cli(["spki", "--key", k.pub, "--alg", l]).out);
    }
    writeFileSync(join(d, "os-release"), "IMAGE_VERSION=2026.12.04.1\n");
    return run("bash", [VERIFY, stage], { env: { PATH: `${opensslShim()}:${process.env.PATH}`, PURSER_UPDATE_FRESHNESS: "/bin/true", PURSER_RELEASE_KEY: join(d, "release.pem"), PURSER_OS_RELEASE: join(d, "os-release"), PURSER_VERSION_FLOOR: join(d, "floor"), PURSER_ATTEST_KEYS: keysDir } });
  }

  it("accepts a release whose attestation's three legs verify and whose commit is the image's", () => {
    const x = setup();
    expect(x.status, x.stderr).toBe(0);
    expect(x.stderr).toMatch(/ok {4}release attestation: Ed25519, ML-DSA-87 and SLH-DSA-SHA2-192s over commit/);
  }, 360_000);

  it("refuses: no attestation, a missing leg, a broken leg, another commit; and checks nothing while no key is pinned", () => {
    expect(setup({ attestation: null }).stderr).toMatch(/REFUSED: this image requires a release attestation/);
    expect(setup({ attestation: attestation.replace(/^slh-dsa-sha2-192s: .*\n/m, "") }).stderr).toMatch(/REFUSED: the attestation's slh-dsa-sha2-192s leg is missing/);
    const line = /^ed25519: (.+)$/m.exec(attestation)![1]!;
    const flipped = Buffer.from(line, "base64"); flipped[3]! ^= 1;
    expect(setup({ attestation: attestation.replace(line, flipped.toString("base64")) }).stderr).toMatch(/REFUSED: the attestation's ed25519 signature does not verify/);
    expect(setup({ commit: "0123456789abcdef0123456789abcdef01234567" }).stderr).toMatch(/REFUSED: the attestation is for commit [0-9a-f]{40}, not the image's source_commit/);
    expect(setup({ pin: false, attestation: null }).status).toBe(0);
    expect(readFileSync(VERIFY, "utf8")).toContain(CONTEXT);
  }, 360_000);
});
