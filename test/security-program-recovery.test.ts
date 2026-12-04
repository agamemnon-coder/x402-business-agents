// The yearly recovery drill (docs/security/recovery-keys.md): any k shares of a split root recover it to the fingerprint
// on record, and the drill never writes or prints the secret; a wrong set, a lost quorum or an altered share fails it and
// says why. Made-up keys only, in a temporary folder.
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { keyIdOf, rawPublicKey } from "../src/audit/checkpoint.js";
import { run } from "../src/cli/recoveryDrill.js";
import { encodeShare, splitSecret, type Share } from "../src/crypto/shamir.js";
import { fingerprintOf, runDrill } from "../src/recovery/drill.js";

const NOW = () => new Date("2026-12-04T12:00:00Z");
const pemKey = () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { pem, keyId: keyIdOf(rawPublicKey(privateKey)) };
};

describe("the recovery drill", () => {
  it("recovers a checkpoint key from 2 of 3 shares to its key_id, with one share lost, and records no secret", () => {
    const { pem, keyId } = pemKey();
    const split = splitSecret(new TextEncoder().encode(pem), { k: 2, n: 3, labels: ["A", "B", "C"] });
    const rec = runDrill({ root: "runner-checkpoint-key", kind: "ed25519-pkcs8-pem", expected: keyId, now: NOW, shares: [{ share: split.shares[0]!, custody: "owner-safe" }, { share: split.shares[2]!, custody: "bank-vault" }] });
    expect(rec).toMatchObject({ verdict: "pass", commitment_held: true, k: 2, n: 3, set_id: split.setId, secret_written: false, problem: null, fingerprint: { expected: keyId, recovered: keyId, match: true } });
    expect(rec.shares_presented).toEqual([{ x: 1, custody: "owner-safe" }, { x: 3, custody: "bank-vault" }]);
    const text = JSON.stringify(rec);
    expect(text).not.toContain("PRIVATE KEY");
    for (const s of split.shares) expect(text).not.toContain(s.y);
    expect(text).not.toMatch(/"label"/);
  });

  it("fails, saying why, on one share short, a share of another set, an altered share, or another key", () => {
    const { pem, keyId } = pemKey();
    const a = splitSecret(new TextEncoder().encode(pem), { k: 2, n: 3 });
    const b = splitSecret(new TextEncoder().encode(pem), { k: 2, n: 3 });
    const drill = (shares: Share[], expected = keyId) => runDrill({ root: "test", kind: "ed25519-pkcs8-pem", expected, now: NOW, shares: shares.map((share) => ({ share, custody: "other" as const })) });
    expect(drill([a.shares[0]!])).toMatchObject({ verdict: "fail", commitment_held: false, problem: expect.stringMatching(/^too_few_shares/) });
    expect(drill([a.shares[0]!, b.shares[1]!])).toMatchObject({ verdict: "fail", problem: expect.stringMatching(/^mixed_sets/) });
    const y = a.shares[1]!.y;
    const altered = { ...a.shares[1]!, y: (y.slice(0, -2) + ((parseInt(y.slice(-2), 16) ^ 1).toString(16).padStart(2, "0"))) };
    expect(drill([a.shares[0]!, altered])).toMatchObject({ verdict: "fail", commitment_held: false });
    const other = pemKey().keyId;
    expect(drill([a.shares[0]!, a.shares[1]!], other)).toMatchObject({ verdict: "fail", commitment_held: true, fingerprint: { recovered: keyId, match: false }, problem: expect.stringContaining("rotated since the split") });
  });

  it("fingerprints a symmetric root by a domain-separated SHA-256, and takes the full 64-hex form too", () => {
    const secret = randomBytes(32);
    const fp = fingerprintOf("secret-sha256", secret);
    expect(fp.full).toMatch(/^[0-9a-f]{64}$/);
    expect(fp.full).not.toBe(createHash("sha256").update(secret).digest("hex"));
    const split = splitSecret(secret, { k: 3, n: 5 });
    const rec = runDrill({ root: "oauth-token-key", kind: "secret-sha256", expected: fp.full, now: NOW, shares: split.shares.slice(1, 4).map((share) => ({ share, custody: "second-person" as const })) });
    expect(rec.verdict).toBe("pass");
    expect(() => runDrill({ root: "test", kind: "secret-sha256", expected: "not hex", shares: [] })).toThrow(/16 or 64/);
    expect(() => fingerprintOf("ed25519-pkcs8-pem", secret)).toThrow(/not a PKCS#8 PEM/);
  });

  it("the command takes share files with a custody category, writes the record once, and refuses names it does not know", () => {
    const dir = mkdtempSync(join(tmpdir(), "drill-"));
    const { pem, keyId } = pemKey();
    writeFileSync(join(dir, "key.pem"), pem, { mode: 0o600 });
    const split = splitSecret(new TextEncoder().encode(pem), { k: 2, n: 3 });
    split.shares.forEach((s, i) => writeFileSync(join(dir, `s${i + 1}.json`), encodeShare(s)));
    const out: string[] = [];
    expect(run(["fingerprint", "--kind", "ed25519-pkcs8-pem", "--in", join(dir, "key.pem")], (l) => out.push(l))).toBe(0);
    expect(out[0]).toContain(keyId);
    const ev = join(dir, "evidence");
    const drill = ["drill", "--root", "runner-checkpoint-key", "--kind", "ed25519-pkcs8-pem", "--expect", keyId, "--share", `${join(dir, "s2.json")}=second-person`, "--share", `${join(dir, "s3.json")}=bank-vault`, "--out", ev];
    expect(run(drill, (l) => out.push(l), NOW)).toBe(0);
    const recFile = join(ev, readdirSync(ev)[0]!);
    expect(recFile).toMatch(/recovery-drill-runner-checkpoint-key-2026-12-04\.json$/);
    expect(JSON.parse(readFileSync(recFile, "utf8"))).toMatchObject({ verdict: "pass", shares_presented: [{ x: 2, custody: "second-person" }, { x: 3, custody: "bank-vault" }] });
    expect(out.join("\n")).not.toContain("PRIVATE KEY");
    expect(run(drill, () => {}, NOW)).toBe(1); // the record is never overwritten
    expect(run(["drill", "--root", "runner-checkpoint-key", "--kind", "ed25519-pkcs8-pem", "--expect", keyId, "--share", `${join(dir, "s2.json")}=Alice`], () => {}, NOW)).toBe(2);
    expect(run(["drill", "--root", "my-key", "--kind", "ed25519-pkcs8-pem", "--expect", keyId, "--share", `${join(dir, "s2.json")}=bank-vault`], () => {}, NOW)).toBe(2);
    expect(run(["drill", "--root", "test", "--kind", "ed25519-pkcs8-pem", "--expect", keyId, "--share", `${join(dir, "s2.json")}=bank-vault`], () => {}, NOW)).toBe(1);
    expect(run(["fingerprint", "--kind", "ed25519-pkcs8-pem", "--secret", "x"], () => {})).toBe(2);
  });
});
