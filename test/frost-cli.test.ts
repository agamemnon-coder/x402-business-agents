// npm run frost (src/cli/frost.ts): a 2-of-3 ceremony with files (dealer, round 1, package, round 2, aggregate,
// verify) whose signature node:crypto verifies under the group key; an imported Ed25519 key keeps its public key;
// files are 0600, never over an existing file or inside a git working tree; no secret is printed; a nonce file is
// destroyed by round 2 and a restored copy refused; fewer than t, a forged share and another message are refused.
import { createPrivateKey, createPublicKey, generateKeyPairSync, verify as nodeVerify } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/cli/frost.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "purser-frost-")); dirs.push(d); return d; };
const posix = process.platform !== "win32";
const mode = (p: string) => statSync(p).mode & 0o777;

function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const status = run(argv, (l) => out.push(l), (l) => err.push(l));
  return { status, out: out.join("\n"), err: err.join("\n") };
}

const find = (dir: string, re: RegExp) => readdirSync(dir).filter((f) => re.test(f)).sort().map((f) => join(dir, f));

function ceremony(o: { import?: string } = {}) {
  const d = tmp();
  const keys = join(d, "keys");
  const dealt = cli("dealer", "--t", "2", "--n", "3", "--out", keys, "--labels", "CFO,director,safe", ...(o.import ? ["--import", o.import] : []));
  expect(dealt.status, dealt.err).toBe(0);
  const group = find(keys, /^frost-group-/)[0]!;
  const shares = find(keys, /^frost-share-/);
  const msgPath = join(d, "message.txt");
  writeFileSync(msgPath, '{"v":"purser.checkpoint/v1","n":12,"head":"ab"}');
  const work = join(d, "work");
  mkdirSync(work);
  return { d, keys, group, shares, msgPath, work, dealt };
}

function round1(c: ReturnType<typeof ceremony>, i: number, msgPath = c.msgPath) {
  const dir = join(c.work, `p${i}`);
  mkdirSync(dir, { recursive: true });
  const r = cli("round1", "--share", c.shares[i]!, "--message", msgPath, "--out", dir);
  expect(r.status, r.err).toBe(0);
  return { nonces: find(dir, /^frost-nonces-/).at(-1)!, commitment: find(dir, /^frost-commitment-/).at(-1)!, out: r.out };
}

describe("npm run frost", { timeout: 30_000 }, () => {
  it("runs a 2-of-3 ceremony end to end; the signature is a standard Ed25519 signature node:crypto verifies", () => {
    const c = ceremony();
    expect(c.shares).toHaveLength(3);
    if (posix) for (const f of [c.group, ...c.shares]) expect(mode(f)).toBe(0o600);
    const secrets = c.shares.map((s) => (JSON.parse(readFileSync(s, "utf8")) as { secret: string }).secret);
    for (const s of secrets) expect(c.dealt.out).not.toContain(s);

    const a = round1(c, 0), b = round1(c, 2);
    const nonceSecrets = [a, b].map((x) => (JSON.parse(readFileSync(x.nonces, "utf8")) as { hiding_nonce: string }).hiding_nonce);
    if (posix) expect(mode(a.nonces)).toBe(0o600);
    for (const s of nonceSecrets) expect(a.out + b.out).not.toContain(s);

    const pkg = join(c.work, "package.json");
    expect(cli("package", "--group", c.group, "--message", c.msgPath, "--out", pkg, b.commitment, a.commitment).status).toBe(0);
    const s1 = join(c.work, "s1.json"), s3 = join(c.work, "s3.json");
    const r2a = cli("round2", "--share", c.shares[0]!, "--nonces", a.nonces, "--package", pkg, "--out", s1);
    expect(r2a.status, r2a.err).toBe(0);
    expect(existsSync(a.nonces)).toBe(false); // destroyed
    expect(readFileSync(`${resolve(c.shares[0]!)}.spent`, "utf8").trim()).toMatch(/^[0-9a-f]{64}$/);
    expect(cli("round2", "--share", c.shares[2]!, "--nonces", b.nonces, "--package", pkg, "--out", s3).status).toBe(0);
    const sigPath = join(c.work, "signature.json");
    const agg = cli("aggregate", "--group", c.group, "--package", pkg, "--out", sigPath, s3, s1);
    expect(agg.status, agg.err).toBe(0);
    for (const s of [...secrets, ...nonceSecrets]) expect(agg.out).not.toContain(s);

    const sig = JSON.parse(readFileSync(sigPath, "utf8")) as { signature: string; group_public_key: string; signers: { label: string }[] };
    expect(sig.signers.map((s) => s.label)).toEqual(["CFO", "safe"]);
    const pub = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(sig.group_public_key, "hex")]), format: "der", type: "spki" });
    expect(nodeVerify(null, readFileSync(c.msgPath), pub, Buffer.from(sig.signature, "hex"))).toBe(true);
    expect(cli("verify", "--group", c.group, "--message", c.msgPath, "--signature", sigPath).status).toBe(0);
    const other = join(c.d, "other.txt");
    writeFileSync(other, "another message");
    expect(cli("verify", "--group", c.group, "--message", other, "--signature", sigPath).status).toBe(1);
  });

  it("--import splits an existing Ed25519 key file: the group key is its public key, and it is never printed", () => {
    const d = tmp();
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const keyPath = join(d, "checkpoint.pem");
    const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    writeFileSync(keyPath, pem, { mode: 0o600 });
    chmodSync(keyPath, 0o600);
    const c = ceremony({ import: keyPath });
    const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
    expect(c.dealt.out).toContain(raw);
    expect(c.dealt.out).not.toContain(pem.split("\n")[1]!);
    const a = round1(c, 1), b = round1(c, 2);
    const pkg = join(c.work, "package.json");
    cli("package", "--group", c.group, "--message", c.msgPath, "--out", pkg, a.commitment, b.commitment);
    cli("round2", "--share", c.shares[1]!, "--nonces", a.nonces, "--package", pkg, "--out", join(c.work, "a.json"));
    cli("round2", "--share", c.shares[2]!, "--nonces", b.nonces, "--package", pkg, "--out", join(c.work, "b.json"));
    const sigPath = join(c.work, "sig.json");
    expect(cli("aggregate", "--group", c.group, "--package", pkg, "--out", sigPath, join(c.work, "a.json"), join(c.work, "b.json")).status).toBe(0);
    const sig = JSON.parse(readFileSync(sigPath, "utf8")) as { signature: string };
    expect(nodeVerify(null, readFileSync(c.msgPath), publicKey, Buffer.from(sig.signature, "hex"))).toBe(true);
    // A key file others can read is refused.
    if (posix) {
      chmodSync(keyPath, 0o644);
      expect(cli("dealer", "--out", join(d, "again"), "--import", keyPath).err).toMatch(/can be read by others/);
    }
    expect(createPrivateKey(pem).asymmetricKeyType).toBe("ed25519");
  });

  it("a nonce file is used once: round 2 destroys it, and a copy restored later is refused by the spent-list", () => {
    const c = ceremony();
    const a = round1(c, 0), b = round1(c, 1);
    const backup = join(c.d, "nonce-backup.json");
    copyFileSync(a.nonces, backup);
    chmodSync(backup, 0o600);
    const pkg = join(c.work, "package.json");
    cli("package", "--group", c.group, "--message", c.msgPath, "--out", pkg, a.commitment, b.commitment);
    expect(cli("round2", "--share", c.shares[0]!, "--nonces", a.nonces, "--package", pkg, "--out", join(c.work, "s1.json")).status).toBe(0);
    const again = cli("round2", "--share", c.shares[0]!, "--nonces", backup, "--package", pkg, "--out", join(c.work, "s1b.json"));
    expect(again.status).toBe(1);
    expect(again.err).toMatch(/nonce_reused/);
    expect(existsSync(join(c.work, "s1b.json"))).toBe(false);
  });

  it("refuses fewer than t, a forged share (naming its signer), and nonces for another message", () => {
    const c = ceremony();
    const a = round1(c, 0), b = round1(c, 1);
    expect(cli("package", "--group", c.group, "--message", c.msgPath, "--out", join(c.work, "solo.json"), a.commitment).err).toMatch(/too_few_participants/);
    const other = join(c.d, "other.txt");
    writeFileSync(other, "pay 1,000,000.00");
    expect(cli("package", "--group", c.group, "--message", other, "--out", join(c.work, "o.json"), a.commitment, b.commitment).err).toMatch(/committed to another message/);
    const pkg = join(c.work, "package.json");
    cli("package", "--group", c.group, "--message", c.msgPath, "--out", pkg, a.commitment, b.commitment);
    const s1 = join(c.work, "s1.json"), s2 = join(c.work, "s2.json");
    cli("round2", "--share", c.shares[0]!, "--nonces", a.nonces, "--package", pkg, "--out", s1);
    cli("round2", "--share", c.shares[1]!, "--nonces", b.nonces, "--package", pkg, "--out", s2);
    const forged = JSON.parse(readFileSync(s2, "utf8")) as { share: string };
    forged.share = `${(parseInt(forged.share.slice(0, 2), 16) ^ 1).toString(16).padStart(2, "0")}${forged.share.slice(2)}`;
    writeFileSync(s2, JSON.stringify(forged));
    const agg = cli("aggregate", "--group", c.group, "--package", pkg, "--out", join(c.work, "sig.json"), s1, s2);
    expect(agg.status).toBe(1);
    expect(agg.err).toMatch(/bad_share.*director/);
    expect(cli("aggregate", "--group", c.group, "--package", pkg, "--out", join(c.work, "sig2.json"), s1).err).toMatch(/too_few_participants.*director/);
  });

  it("writes nothing inside a git working tree, over an existing file, or from a key share others can read", () => {
    const repo = resolve(".");
    expect(cli("dealer", "--out", join(repo, "frost-should-not-exist")).err).toMatch(/inside a git working tree/);
    expect(existsSync(join(repo, "frost-should-not-exist"))).toBe(false);
    const c = ceremony();
    const second = cli("dealer", "--out", c.keys);
    expect(second.status).toBe(0); // a new group key: new file names, nothing overwritten
    const a = round1(c, 0);
    expect(cli("round2", "--share", c.shares[0]!, "--nonces", a.nonces, "--package", a.commitment, "--out", c.shares[1]!).err).toMatch(/already exists/);
    if (posix) {
      chmodSync(c.shares[0]!, 0o644);
      expect(cli("round1", "--share", c.shares[0]!, "--message", c.msgPath, "--out", c.work).err).toMatch(/can be read by others/);
    }
    expect(cli("round1", "--secret", "x").status).toBe(2);
  });
});
