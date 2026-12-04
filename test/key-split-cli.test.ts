// npm run key-split (src/cli/keySplit.ts): the secret is read from a file, never from argv, never printed; share files
// and the recovered file are mode 0600, never written over an existing file or inside a git working tree; combine
// refuses fewer than k shares, mixed sets and damaged or altered shares, and gives back the split file byte for byte
// (an Ed25519 checkpoint key file still loads).
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/cli/keySplit.js";
import { shareCheck, type Share } from "../src/crypto/shamir.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "purser-key-split-")); dirs.push(d); return d; };
const posix = process.platform !== "win32";
const mode = (p: string) => statSync(p).mode & 0o777;

function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const status = run(argv, (l) => out.push(l), (l) => err.push(l));
  return { status, out: out.join("\n"), err: err.join("\n") };
}

function secretFile(dir: string, bytes: Uint8Array | string = new Uint8Array(randomBytes(32))): string {
  const p = join(dir, "seed.bin");
  writeFileSync(p, bytes, { mode: 0o600 });
  chmodSync(p, 0o600);
  return p;
}

const sharesIn = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => join(dir, f));

describe("npm run key-split", () => {
  it("splits 2 of 3 by default, one 0600 file per custodian, and prints neither the secret nor a share's value", () => {
    const d = tmp();
    const secret = new Uint8Array(randomBytes(32));
    const inPath = secretFile(d, secret);
    const outDir = join(d, "shares");
    const r = cli("split", "--in", inPath, "--out", outDir, "--labels", "CFO,Second director,Offline safe");
    expect(r.status, r.err).toBe(0);
    const files = sharesIn(outDir);
    expect(files).toHaveLength(3);
    for (const f of files) {
      if (posix) expect(mode(f)).toBe(0o600);
      const s = JSON.parse(readFileSync(f, "utf8")) as Share;
      expect({ k: s.k, n: s.n }).toEqual({ k: 2, n: 3 });
      expect(r.out).not.toContain(s.y);
      expect(readFileSync(f, "utf8")).not.toContain(Buffer.from(secret).toString("hex"));
    }
    if (posix) expect(mode(outDir)).toBe(0o700);
    expect(files.map((f) => f.replace(/.*-of-3-/, ""))).toEqual(["cfo.json", "second-director.json", "offline-safe.json"]);
    for (const leak of [Buffer.from(secret).toString("hex"), Buffer.from(secret).toString("base64")]) expect(r.out + r.err).not.toContain(leak);
    expect(r.out).toMatch(/any 2 recover it/);
    expect(r.out).toMatch(/different custodian/);
    expect(r.out).toMatch(/Remove the original/);
  });

  it("recovers the file byte for byte from every pair, 0600, and an Ed25519 checkpoint key file still loads", () => {
    const d = tmp();
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    const inPath = secretFile(d, pem);
    const outDir = join(d, "shares");
    expect(cli("split", "--k", "2", "--n", "3", "--in", inPath, "--out", outDir).status).toBe(0);
    const [a, b, c] = sharesIn(outDir) as [string, string, string];
    for (const [i, pair] of [[a, b], [b, c], [c, a]].entries()) {
      const out = join(d, `recovered-${i}.pem`);
      const r = cli("combine", ...pair, "--out", out);
      expect(r.status, r.err).toBe(0);
      expect(readFileSync(out, "utf8")).toBe(pem);
      if (posix) expect(mode(out)).toBe(0o600);
      expect(r.out + r.err).not.toContain(pem.split("\n")[1]!);
      const key = createPrivateKey(readFileSync(out, "utf8"));
      expect(createPublicKey(key).export({ format: "der", type: "spki" })).toEqual(publicKey.export({ format: "der", type: "spki" }));
    }
    const all = join(d, "all.pem");
    expect(cli("combine", a, b, c, "--out", all).status).toBe(0);
    expect(readFileSync(all, "utf8")).toBe(pem);
  });

  it("refuses fewer than k shares, mixed share sets, a share given twice, damaged and altered shares, and writes nothing", () => {
    const d = tmp();
    const inPath = secretFile(d);
    const one = join(d, "one");
    const two = join(d, "two");
    expect(cli("split", "--k", "3", "--n", "5", "--in", inPath, "--out", one).status).toBe(0);
    expect(cli("split", "--k", "3", "--n", "5", "--in", inPath, "--out", two).status).toBe(0);
    const s1 = sharesIn(one);
    const s2 = sharesIn(two);
    const out = join(d, "recovered.bin");

    const few = cli("combine", s1[0]!, s1[1]!, "--out", out);
    expect([few.status, few.err]).toEqual([1, expect.stringMatching(/too_few_shares.*2 shares given; any 3 of the 5/)]);
    const mixed = cli("combine", s1[0]!, s1[1]!, s2[2]!, "--out", out);
    expect([mixed.status, mixed.err]).toEqual([1, expect.stringContaining("mixed_sets")]);
    const twice = cli("combine", s1[0]!, s1[0]!, s1[1]!, "--out", out);
    expect([twice.status, twice.err]).toEqual([1, expect.stringContaining("duplicate_x")]);

    // Damaged: one hex digit of y changed, as a copying mistake would.
    const damaged = join(d, "damaged.json");
    const s = JSON.parse(readFileSync(s1[2]!, "utf8")) as Share;
    writeFileSync(damaged, JSON.stringify({ ...s, y: (s.y[0] === "0" ? "1" : "0") + s.y.slice(1) }));
    const dmg = cli("combine", s1[0]!, s1[1]!, damaged, "--out", out);
    expect([dmg.status, dmg.err]).toEqual([1, expect.stringMatching(/bad_share.*damaged/)]);

    // Altered on purpose: the check recomputed, so only the commitment can tell.
    const altered = join(d, "altered.json");
    const t = { ...s, y: (s.y[0] === "0" ? "1" : "0") + s.y.slice(1) };
    writeFileSync(altered, JSON.stringify({ ...t, check: shareCheck(t) }));
    const alt = cli("combine", s1[0]!, s1[1]!, altered, "--out", out);
    expect([alt.status, alt.err]).toEqual([1, expect.stringContaining("commitment_mismatch")]);
    const named = cli("combine", s1[0]!, s1[1]!, altered, s1[3]!, "--out", out);
    expect([named.status, named.err]).toEqual([1, expect.stringMatching(/inconsistent_shares.*share 3 \(share-3\) does not match/)]);

    const notShare = cli("combine", inPath, s1[0]!, s1[1]!, "--out", out);
    expect([notShare.status, notShare.err]).toEqual([1, expect.stringContaining("bad_share")]);
    expect(existsSync(out)).toBe(false);
  });

  it("never takes the secret from the command line, and refuses a secret file others can read", () => {
    const d = tmp();
    const r = cli("split", "--secret", "00112233", "--out", join(d, "s"));
    expect([r.status, r.err]).toEqual([2, expect.stringContaining("the secret is read from a file")]);
    const pos = cli("split", "00112233", "--in", "x", "--out", join(d, "s"));
    expect(pos.status).toBe(2);
    if (posix) {
      const inPath = secretFile(d);
      chmodSync(inPath, 0o644);
      const open = cli("split", "--in", inPath, "--out", join(d, "s"));
      expect([open.status, open.err]).toEqual([1, expect.stringContaining("chmod 600")]);
      expect(existsSync(join(d, "s"))).toBe(false);
    }
  });

  it("never writes a share or a recovered key inside a git working tree, nor over an existing file", () => {
    const d = tmp();
    const inPath = secretFile(d);
    const repo = resolve(import.meta.dirname, "..");
    const inside = join(repo, "key-split-must-not-exist");
    const r = cli("split", "--in", inPath, "--out", inside);
    expect([r.status, r.err]).toEqual([1, expect.stringContaining("inside a git working tree")]);
    expect(existsSync(inside)).toBe(false);

    const outDir = join(d, "shares");
    expect(cli("split", "--in", inPath, "--out", outDir).status).toBe(0);
    const [a, b] = sharesIn(outDir) as [string, string];
    const c = cli("combine", a, b, "--out", join(repo, "recovered-must-not-exist.bin"));
    expect([c.status, c.err]).toEqual([1, expect.stringContaining("inside a git working tree")]);
    expect(existsSync(join(repo, "recovered-must-not-exist.bin"))).toBe(false);

    const existing = join(d, "existing.bin");
    writeFileSync(existing, "keep me");
    const over = cli("combine", a, b, "--out", existing);
    expect([over.status, over.err]).toEqual([1, expect.stringContaining("already exists")]);
    expect(readFileSync(existing, "utf8")).toBe("keep me");
  });

  it("refuses bad thresholds with nothing written, and inspect shows a share's facts, never its value", () => {
    const d = tmp();
    const inPath = secretFile(d);
    for (const [k, n] of [["1", "3"], ["4", "3"], ["2", "256"]] as const) {
      const r = cli("split", "--k", k, "--n", n, "--in", inPath, "--out", join(d, `bad-${k}-${n}`));
      expect([r.status, r.err]).toEqual([1, expect.stringContaining("bad_parameters")]);
      expect(existsSync(join(d, `bad-${k}-${n}`))).toBe(false);
    }
    expect(cli("split", "--k", "two", "--in", inPath, "--out", join(d, "x")).status).toBe(2);
    expect(cli("combine", "--out", join(d, "y")).status).toBe(2);
    expect(cli("unknown").status).toBe(2);

    const outDir = join(d, "shares");
    expect(cli("split", "--in", inPath, "--out", outDir, "--labels", "CFO,Director,Safe").status).toBe(0);
    const [first] = sharesIn(outDir) as [string];
    const s = JSON.parse(readFileSync(first, "utf8")) as Share;
    const r = cli("inspect", first);
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/share 1 of 3 \(CFO\), any 2 recover/);
    expect(r.out).not.toContain(s.y);
  });
});
