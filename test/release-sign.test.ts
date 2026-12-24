// scripts/release-sign.mjs, what release.yml's `sign` job signs with: node:crypto alone, so it needs Node 24.8 or later
// and runs here as a process of that Node (PURSER_NODE24, which ci.yml sets; else this Node, or a skip where it is older).
// Its files are checked by the other implementation, scripts/pq-release-sign.ts and scripts/release-attest.ts.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatPublicKey, formatSecretKey, generateKeyPair, parsePublicKey, verifySums } from "../scripts/pq-release-sign.js";
import { cli, statement } from "../scripts/release-attest.js";

const NODE = process.env.PURSER_NODE24 || process.execPath;
const [major = 0, minor = 0] = spawnSync(NODE, ["-p", "process.versions.node"], { encoding: "utf8" }).stdout.trim().split(".").map(Number);
const able = major > 24 || (major === 24 && minor >= 8);

it("in CI, the Node that ci.yml names can sign (a missing one is a failure, not a skip)", () => {
  if (process.env.PURSER_NODE24) expect({ major, able }).toEqual({ major, able: true });
  expect(readFileSync("scripts/release-sign.mjs", "utf8").match(/from "[^"]+"/g)).toEqual(expect.arrayContaining(['from "node:crypto"']));
  for (const m of readFileSync("scripts/release-sign.mjs", "utf8").matchAll(/(?:from|import\(|require\() ?"([^"]+)"/g)) expect(m[1]).toMatch(/^node:/);
});

describe.skipIf(!able)("the release's signatures, made without a package", () => {
  let dir: string, repo: string, attestSecret: string;
  const a = generateKeyPair(new Uint8Array(72).fill(1)), b = generateKeyPair(new Uint8Array(72).fill(2));
  const p = (n: string) => join(dir, n);
  const git = (...x: string[]) => { const r = spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...x], { encoding: "utf8" }); expect(r.status, r.stderr).toBe(0); };
  const run = (args: string[], env: Record<string, string>) => spawnSync(NODE, ["scripts/release-sign.mjs", ...args], { encoding: "utf8", env: { PATH: process.env.PATH!, ...env } });

  beforeAll(() => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "release-sign-")); repo = p("repo"); mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(p("SHA256SUMS"), "aa  file\n"); writeFileSync(p("a.pub"), formatPublicKey(a.publicKey)); writeFileSync(p("b.pub"), formatPublicKey(b.publicKey));
    writeFileSync(join(repo, "é.txt"), "one\n"); writeFileSync(join(repo, "src/empty"), ""); symlinkSync("src/empty", join(repo, "link"));
    git("init", "-q"); git("add", "-A"); git("commit", "-qm", "x"); git("tag", "-a", "v1.0.0", "-m", "v1.0.0"); git("tag", "light");
    for (const n of ["one", "two"]) cli(["keygen", "--out", p(`${n}.secret`), "--pub", p(`${n}.pub`)]);
    attestSecret = readFileSync(p("one.secret"), "utf8");
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("SHA256SUMS: the library's verifier accepts it for this file and key, and for no other", () => {
    const r = run(["sums", p("SHA256SUMS"), "--expect-key", p("a.pub")], { PQ_RELEASE_SIGNING_KEY: formatSecretKey(a.secretKey) });
    expect(r.status, r.stderr).toBe(0);
    const sums = new Uint8Array(readFileSync(p("SHA256SUMS")));
    expect(verifySums(sums, r.stdout, parsePublicKey(readFileSync(p("a.pub"), "utf8")))).toMatchObject({ ok: true });
    expect(verifySums(sums, r.stdout, b.publicKey)).toMatchObject({ ok: false });
    expect(verifySums(new TextEncoder().encode("ab  file\n"), r.stdout, a.publicKey)).toMatchObject({ ok: false });
  }, 60_000);

  it("refuses another key's secret, a damaged one and none at all, prints nothing and never the secret", () => {
    const secret = formatSecretKey(b.secretKey), word = secret.trim().split(" ")[2]!;
    // The right public half with a wrong seed: the signature it makes does not verify, so nothing is written.
    const mixed = Buffer.from(a.secretKey); mixed[0]! ^= 1;
    for (const line of [secret, secret.replace(word, word.slice(0, 40)), "", "purser-release-secret-v1", formatSecretKey(new Uint8Array(mixed))]) {
      const r = run(["sums", p("SHA256SUMS"), "--expect-key", p("a.pub")], { PQ_RELEASE_SIGNING_KEY: line });
      expect({ status: r.status, out: r.stdout }).toEqual({ status: 2, out: "" });
      expect(r.stderr).not.toContain(word.slice(0, 24));
    }
    expect(run(["sums", p("SHA256SUMS")], { PQ_RELEASE_SIGNING_KEY: secret }).status).toBe(2); // the expected key is required
  });

  it("the tag: all three legs verify over the statement release-attest.ts computes itself", () => {
    const r = run(["tag", "v1.0.0", "--repo", repo, "--expect-key", p("one.pub")], { PQ_RELEASE_ATTEST_KEY: attestSecret });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.endsWith(`\n--- statement\n${statement(repo, { tag: "v1.0.0" })}`)).toBe(true);
    writeFileSync(p("att"), r.stdout);
    expect(cli(["verify", p("att"), "--tag", "v1.0.0", "--repo", repo, "--key", p("one.pub")])).toMatchObject({ code: 0 });
    expect(cli(["verify", p("att"), "--tag", "v1.0.0", "--repo", repo, "--key", p("two.pub")])).toMatchObject({ code: 1 });
  }, 60_000);

  it("refuses a tag with another key's secret, a lightweight tag and a tag that is not there", () => {
    for (const [tag, pub] of [["v1.0.0", "two.pub"], ["light", "one.pub"], ["v9", "one.pub"]] as const) {
      const r = run(["tag", tag, "--repo", repo, "--expect-key", p(pub)], { PQ_RELEASE_ATTEST_KEY: attestSecret });
      expect({ tag, status: r.status, out: r.stdout }).toEqual({ tag, status: 2, out: "" });
    }
  }, 60_000);
});
