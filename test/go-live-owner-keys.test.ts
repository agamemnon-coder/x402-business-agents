// ops/go-live/owner-keys.ts: the owner's keys, made in a temporary "repository" and a temporary private folder. What
// is checked: private material never reaches stdout or stderr, never lands in the repository, every private file is
// 0600, and nothing existing is ever overwritten (every refusal writes nothing at all).
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { APPLIANCE_PUB_FILE, makeOwnerKeys, PRIVATE_NAMES, RefusedError, type Io } from "../ops/go-live/owner-keys.js";
import { CODE_PUB_FILE, loadCodeKey } from "../src/codeTransparency/sign.js";
import { HYBRID_PUB_FILE, loadHybridKey, readHybridPublic } from "../src/transparency/hybridCosign.js";
import * as release from "../scripts/pq-release-sign.js";
import * as appliance from "../scripts/appliance-pq-sign.js";

const made: string[] = [];
const temp = (prefix: string) => { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A stand-in repository: a folder with a .git folder, as a clone has. */
function fakeRepo(): string {
  const root = temp("golive-repo-");
  mkdirSync(join(root, ".git"));
  return root;
}

function capture(): Io & { text: () => string } {
  const lines: string[] = [];
  return { out: (l) => lines.push(l), err: (l) => lines.push(l), text: () => lines.join("\n") };
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

/** The secret strings a leak would show: each key file's base64 body and every PEM body line. */
function secretsOf(outDir: string): string[] {
  const s: string[] = [];
  for (const f of readdirSync(outDir)) {
    const text = readFileSync(join(outDir, f), "utf8");
    if (text.includes("PRIVATE KEY")) s.push(...text.split("\n").filter((l) => l && !l.startsWith("-----")));
    else s.push(text.trim().split(/\s+/)[2]!);
  }
  expect(s.length).toBeGreaterThan(0);
  return s;
}

const snapshot = (files: string[]) => Object.fromEntries(files.map((f) => [f, readFileSync(f, "utf8")]));

describe("go-live owner keys", () => {
  it("makes the keys in the repository's formats; prints only public values; private files are 0600 and outside the repository", async () => {
    const root = fakeRepo();
    const outDir = join(temp("golive-keys-"), "purser-keys");
    const io = capture();
    await makeOwnerKeys({ root, outDir, withAppliance: true, io });

    // The private files, 0600, in the folder made 0700.
    expect((statSync(outDir).mode & 0o777).toString(8)).toBe("700");
    for (const name of Object.values(PRIVATE_NAMES)) expect((statSync(join(outDir, name)).mode & 0o777).toString(8)).toBe("600");

    // The public files are in the repository and match their private keys, read back with the repository's own parsers.
    const relPub = release.parsePublicKey(readFileSync(join(root, release.PUBLIC_KEY_PATH), "utf8"));
    expect(release.publicKeyOf(release.parseSecretKey(readFileSync(join(outDir, PRIVATE_NAMES.release), "utf8")))).toEqual(relPub);
    const appPub = appliance.parsePublicKey(readFileSync(join(root, APPLIANCE_PUB_FILE), "utf8"));
    expect(appliance.publicKeyOf(appliance.parseSecretKey(readFileSync(join(outDir, PRIVATE_NAMES.appliance), "utf8")))).toEqual(appPub);
    await expect(loadCodeKey(root, { PURSER_CODE_TRANSPARENCY_KEY_FILE: join(outDir, PRIVATE_NAMES.code) })).resolves.toBeDefined();
    // The owner's transparency key is hybrid from day one: Ed25519 + ML-DSA-87, its private file the committed halves'.
    expect(readHybridPublic(root)).toMatchObject({ schema: "purser.transparency-hybrid-key/v1", suite: "ed25519+ml-dsa-87" });
    expect(loadHybridKey(root, { PURSER_TRANSPARENCY_HYBRID_KEY_FILE: join(outDir, PRIVATE_NAMES.transparency) })?.suite).toBe("ed25519+ml-dsa-87");

    // Printed: the public values and the secret NAMES; never a private key.
    const out = io.text();
    expect(out).toContain(release.formatPublicKey(relPub).trim());
    expect(out).toContain("PQ_RELEASE_SIGNING_KEY");
    expect(out).toContain("PURSER_CODE_TRANSPARENCY_KEY");
    expect(out).not.toMatch(/PRIVATE KEY|purser-release-secret-v1|purser-appliance-secret-v1/);
    for (const s of secretsOf(outDir)) expect(out).not.toContain(s);

    // Nothing private in the repository: only the three public files were written there.
    const repoFiles = walk(root).filter((f) => !f.includes(`${join(root, ".git")}`));
    expect(repoFiles.sort()).toEqual([join(root, APPLIANCE_PUB_FILE), join(root, CODE_PUB_FILE), join(root, HYBRID_PUB_FILE), join(root, release.PUBLIC_KEY_PATH)].sort());
    const repoText = repoFiles.map((f) => readFileSync(f, "utf8")).join("\n");
    for (const s of secretsOf(outDir)) expect(repoText).not.toContain(s);
  }, 60_000);

  it("refuses to run again: nothing is overwritten and nothing new is written", async () => {
    const root = fakeRepo();
    const outDir = join(temp("golive-keys-"), "k");
    await makeOwnerKeys({ root, outDir, io: capture() });
    const files = [...walk(outDir), ...walk(root).filter((f) => !f.includes(".git"))];
    const before = snapshot(files);
    const io = capture();
    await expect(makeOwnerKeys({ root, outDir, io })).rejects.toBeInstanceOf(RefusedError);
    expect(snapshot(files)).toEqual(before);
    expect([...walk(outDir), ...walk(root).filter((f) => !f.includes(".git"))].sort()).toEqual(files.sort());
    expect(io.text()).toBe("");
  }, 60_000);

  it("refuses when only one target exists (an old private key, or a committed public key), before making anything", async () => {
    const root = fakeRepo();
    const outDir = temp("golive-keys-");
    writeFileSync(join(outDir, PRIVATE_NAMES.code), "an older key the owner still needs\n", { mode: 0o600 });
    await expect(makeOwnerKeys({ root, outDir, io: capture() })).rejects.toThrow(/never overwritten/);
    expect(readFileSync(join(outDir, PRIVATE_NAMES.code), "utf8")).toBe("an older key the owner still needs\n");
    expect(readdirSync(outDir)).toEqual([PRIVATE_NAMES.code]);
    expect(existsSync(join(root, release.PUBLIC_KEY_PATH))).toBe(false);

    const root2 = fakeRepo();
    mkdirSync(join(root2, "docs/security"), { recursive: true });
    writeFileSync(join(root2, release.PUBLIC_KEY_PATH), "committed\n");
    const out2 = join(temp("golive-keys-"), "new");
    await expect(makeOwnerKeys({ root: root2, outDir: out2, io: capture() })).rejects.toThrow(/never overwritten/);
    expect(existsSync(out2)).toBe(false);
    expect(readFileSync(join(root2, release.PUBLIC_KEY_PATH), "utf8")).toBe("committed\n");

    // A committed hybrid transparency key: rotating it is its own decision, never a side effect of this script.
    const root3 = fakeRepo();
    mkdirSync(join(root3, "docs/transparency"), { recursive: true });
    writeFileSync(join(root3, HYBRID_PUB_FILE), "committed\n");
    const out3 = join(temp("golive-keys-"), "new");
    await expect(makeOwnerKeys({ root: root3, outDir: out3, io: capture() })).rejects.toThrow(/never overwritten/);
    expect(existsSync(out3)).toBe(false);
    expect(readFileSync(join(root3, HYBRID_PUB_FILE), "utf8")).toBe("committed\n");
  });

  it("refuses a folder inside the repository, inside any git working tree, or readable by others", async () => {
    const root = fakeRepo();
    await expect(makeOwnerKeys({ root, outDir: join(root, "keys"), io: capture() })).rejects.toThrow(/inside the repository/);
    expect(existsSync(join(root, "keys"))).toBe(false);

    const other = fakeRepo();
    await expect(makeOwnerKeys({ root, outDir: join(other, "deep", "keys"), io: capture() })).rejects.toThrow(/git working tree/);
    expect(existsSync(join(other, "deep"))).toBe(false);

    const open = temp("golive-open-");
    chmodSync(open, 0o755);
    await expect(makeOwnerKeys({ root, outDir: open, io: capture(), platform: "linux" })).rejects.toThrow(/read by others/);
    expect(readdirSync(open)).toEqual([]);
    expect(walk(root).filter((f) => !f.includes(".git"))).toEqual([]);
  });

  it("the command line prints no private key either", async () => {
    const { spawnSync } = await import("node:child_process");
    // The command line always names its own checkout as the repository, and a successful run would write public files
    // into it: so the command line is checked on its refusal path (a folder inside this checkout), which writes nothing.
    const r = spawnSync(process.execPath, ["--import", "tsx", "ops/go-live/owner-keys.ts", "--out-dir", join(process.cwd(), "keys-here")], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/inside the repository|inside the git working tree/);
    expect(existsSync(join(process.cwd(), "keys-here"))).toBe(false);
  }, 60_000);
});
