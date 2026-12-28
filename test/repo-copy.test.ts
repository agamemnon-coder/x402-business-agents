// P16-027: a sealed copy of the repository that proves it opens (npm run repo:copy, src/ops/repoCopy.ts), on a tiny made-up
// repository: the history comes back equal; a changed byte, a branch that is missing or stands elsewhere, another signer,
// another key and a shallow clone are refused; a folder inside a repository is never written to.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateRecipient, publicKeyFile, secretKeyFile } from "../src/crypto/pqenc/keys.js";
import { backupSigner, BackupRefused } from "../src/ops/offsiteBackup.js";
import { checkRepoCopy, packRepository, proveRepository, run, takeRepoCopy } from "../src/ops/repoCopy.js";

const dir = mkdtempSync(join(tmpdir(), "purser-repo-copy-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.example", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.example" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const repo = join(dir, "made-up"), copies = join(dir, "copies"), owner = generateRecipient(), key = backupSigner(new Uint8Array(32).fill(5));
const refs = (r: string) => git(r, "for-each-ref", "--format=%(objectname) %(refname)");

beforeAll(() => {
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  const commit = (t: string) => { writeFileSync(join(repo, "a.txt"), t); git(repo, "add", "."); git(repo, "commit", "-q", "-m", t); };
  commit("one"); git(repo, "tag", "-a", "v1", "-m", "v1"); commit("two"); git(repo, "branch", "old", "HEAD~1");
});

describe("a copy of the repository", () => {
  it("comes back with every branch, tag and commit, and says how many", async () => {
    const t = await takeRepoCopy({ repo, folder: copies, to: owner, signer: key, now: new Date("2026-12-26T09:00:00Z") });
    expect(Object.keys(t.heads).sort()).toEqual(["refs/heads/main", "refs/heads/old", "refs/tags/v1"]);
    expect(readdirSync(copies)).toHaveLength(3);
    for (const f of readdirSync(copies)) expect(readFileSync(join(copies, f), "latin1")).not.toMatch(/git bundle|refs\/heads/);
    const out = join(dir, "back.git");
    expect(await checkRepoCopy({ folder: copies, secret: owner, signer: key, out })).toEqual({ name: t.name, branches: 2, tags: 1, commits: 2 });
    expect(refs(out)).toBe(refs(repo));
    expect(git(out, "show", "main:a.txt")).toBe("two");
  });
  it("refuses a changed byte, another signer, another key, and a folder with no copy", async () => {
    const name = readdirSync(copies).find((f) => f.endsWith(".data.pqenc"))!, bad = join(dir, "bad");
    execFileSync("cp", ["-r", copies, bad]);
    const b = readFileSync(join(bad, name)); b[b.length - 40]! ^= 1; writeFileSync(join(bad, name), b);
    await expect(checkRepoCopy({ folder: bad, secret: owner, signer: key })).rejects.toThrow(BackupRefused);
    await expect(checkRepoCopy({ folder: copies, secret: owner, signer: backupSigner(new Uint8Array(32).fill(6)) })).rejects.toThrow(BackupRefused);
    await expect(checkRepoCopy({ folder: copies, secret: generateRecipient(), signer: key })).rejects.toThrow(/another key/);
    await expect(checkRepoCopy({ folder: join(dir, "nothing"), secret: owner, signer: key })).rejects.toThrow(/no copy/);
  });
  it("refuses a list that names a branch the bundle does not hold, or one that stands elsewhere, and a bundle cut short", () => {
    const { bytes, heads } = packRepository(repo), b = Buffer.from(bytes), at = b.indexOf("\n", 30), start = b.subarray(0, b.indexOf("{")), bundle = b.subarray(at + 1);
    const again = (h: object, x = bundle) => new Uint8Array(Buffer.concat([start, Buffer.from(`${JSON.stringify(h)}\n`), x]));
    expect(proveRepository(again(heads))).toEqual({ branches: 2, tags: 1, commits: 2 });
    expect(() => proveRepository(again({ ...heads, "refs/heads/lost": heads["refs/heads/main"] }))).toThrow(/1 branch\(es\) or tag\(s\) are missing.*refs\/heads\/lost/);
    expect(() => proveRepository(again({ ...heads, "refs/heads/old": heads["refs/heads/main"] }))).toThrow(/refs\/heads\/old/);
    const { "refs/heads/old": _, ...fewer } = heads;
    expect(() => proveRepository(again(fewer))).toThrow(/refs\/heads\/old/);
    expect(() => proveRepository(again(heads, bundle.subarray(0, bundle.length - 60)))).toThrow(/git does not take/);
    expect(() => proveRepository(new Uint8Array(Buffer.from("something else\n{}\n")))).toThrow(/not a copy of a repository/);
  });
  it("refuses a clone with only a part of the history", () => {
    const part = join(dir, "part");
    git(dir, "clone", "-q", "--depth", "1", `file://${repo}`, part);
    expect(() => packRepository(part)).toThrow(/only a part of the history/);
  });
});

describe("the command", () => {
  it("takes and checks a copy with the owner's keys, and refuses a folder inside a repository", async () => {
    const f = (n: string, t: string) => { const p = join(dir, n); writeFileSync(p, t, { mode: 0o600 }); return p; }, said: string[] = [], folder = join(dir, "second");
    const to = f("owner.pub", publicKeyFile(owner)), secret = f("owner.key", secretKeyFile(owner)), pub = f("signer.json", JSON.stringify({ ed25519: key.ed25519, ml_dsa_65: key.ml_dsa_65 }));
    const e = { PURSER_BACKUP_SIGNING_KEY: Buffer.from(new Uint8Array(32).fill(5)).toString("hex") };
    expect(await run([folder, "--to", to], (l) => said.push(l), e, repo)).toBe(0);
    expect(await run(["check", folder, "--key", secret, "--signer-pub", pub], (l) => said.push(l), {}, repo)).toBe(0);
    expect(said[1]).toContain("whole: 2 branches, 1 tags, 2 commits");
    expect(await run([join(repo, "inside"), "--to", to], () => {}, e, repo)).toBe(1);
    expect(await run(["check", folder, "--key", secret, "--signer-pub", pub, "--out", join(repo, "inside")], () => {}, {}, repo)).toBe(1);
    expect(await run([], () => {}, e, repo)).toBe(2);
    expect(readdirSync(repo).sort()).toEqual([".git", "a.txt"]);
  });
});
