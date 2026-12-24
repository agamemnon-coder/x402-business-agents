// The post-quantum release signature (4 Dec 2026): SLH-DSA-SHA2-192s (FIPS 205) over a release's SHA256SUMS
// (scripts/pq-release-sign.ts), and release.yml's one step that signs with the maintainer's key. The refusals are tested
// as well as the success: one byte changed in SHA256SUMS or in the signature, another key, another context, and a
// secret key for another key than the committed one. SLH-DSA signing takes seconds, so each signature is made once.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { slh_dsa_sha2_192s } from "@noble/post-quantum/slh-dsa.js";
import { beforeAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  ALGORITHM, CONTEXT, fingerprint, formatPublicKey, formatSecretKey, generateKeyPair, parsePublicKey, parseSecretKey,
  publicKeyOf, PUBLIC_KEY_PATH, SECRET_ENV, signSums, SIGNATURE_NAME, verifySums, type KeyPair,
} from "../scripts/pq-release-sign.js";

const ROOT = new URL("../", import.meta.url).pathname;
const SCRIPT = join(ROOT, "scripts/pq-release-sign.ts");
const SUMS = new TextEncoder().encode(
  "779b7c26be15f35659aa9837347acdb828261f53a89ed9747982cb4b7432981e  x402-business-agents-v9.9.9.tar.gz\n" +
  "0f3c1f5d7f8a2b0c9e4d6a1b3c5e7f9a1b2c3d4e5f60718293a4b5c6d7e8f901  x402-business-agents-v9.9.9.sbom.cdx.json\n",
);
const seed = (n: number) => new Uint8Array(72).fill(n); // SLH-DSA-SHA2-192s keygen seed: 3n = 72 bytes

describe("the signature over SHA256SUMS", () => {
  let key: KeyPair, other: KeyPair, sig: string;
  beforeAll(() => {
    key = generateKeyPair(seed(1));
    other = generateKeyPair(seed(2));
    sig = signSums(SUMS, key.secretKey);
    // Two SLH-DSA-SHA2-192s keygens and one signature in pure JS: about a minute alone, and more than 120 s on a
    // loaded CI shard (4 Dec 2026, shard 3 of 9faa249b). The budget is for CPU time, not for a wait on anything.
  }, 360_000);

  it("is SLH-DSA-SHA2-192s: a 48-byte public key, a 96-byte secret key, a 16,224-byte signature", () => {
    expect(ALGORITHM).toBe("slh-dsa-sha2-192s");
    expect([key.publicKey.length, key.secretKey.length]).toEqual([48, 96]);
    const b64 = /^signature: (\S+)$/m.exec(sig)![1]!;
    expect(Buffer.from(b64, "base64").length).toBe(16224);
    expect(slh_dsa_sha2_192s.securityLevel).toBe(192);
  });

  it("round-trips: signed, then verified with the public key", () => {
    const v = verifySums(SUMS, sig, key.publicKey);
    expect(v).toEqual({ ok: true, summary: expect.stringContaining(`signed with ${ALGORITHM} (FIPS 205)`) });
    expect(sig).toContain(`context: ${CONTEXT}\n`);
    expect(sig).toContain(`key-sha256: ${fingerprint(key.publicKey)}\n`);
  });

  it("is the library's own SLH-DSA signature, under the context string, over the exact bytes", () => {
    const raw = new Uint8Array(Buffer.from(/^signature: (\S+)$/m.exec(sig)![1]!, "base64"));
    expect(slh_dsa_sha2_192s.verify(raw, SUMS, key.publicKey, { context: new TextEncoder().encode(CONTEXT) })).toBe(true);
    // Without the context, or under another, it is not a signature: a signature made for something else is not one here.
    expect(slh_dsa_sha2_192s.verify(raw, SUMS, key.publicKey)).toBe(false);
    expect(slh_dsa_sha2_192s.verify(raw, SUMS, key.publicKey, { context: new TextEncoder().encode("purser.release-sha256sums/v2") })).toBe(false);
  });

  it("refuses SHA256SUMS with one byte flipped", () => {
    const flipped = SUMS.slice();
    flipped[10] = flipped[10]! ^ 0x01;
    expect(verifySums(flipped, sig, key.publicKey)).toEqual({ ok: false, reason: expect.stringMatching(/not the file that was signed/) });
    // Even when the forger also rewrites the file's own SHA-256 line: what decides is the SLH-DSA verification.
    const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
    const relabelled = sig.replace(/^signed-sha256: \S+$/m, `signed-sha256: ${createHash("sha256").update(flipped).digest("hex")}`);
    expect(relabelled).not.toBe(sig);
    expect(verifySums(flipped, relabelled, key.publicKey)).toEqual({ ok: false, reason: expect.stringMatching(/SLH-DSA signature does not verify/) });
    expect(hex(flipped)).not.toBe(hex(SUMS));
  });

  it("refuses a signature with one byte flipped", () => {
    const b64 = /^signature: (\S+)$/m.exec(sig)![1]!;
    const raw = Buffer.from(b64, "base64");
    raw[5000] = raw[5000]! ^ 0x80;
    const tampered = sig.replace(b64, raw.toString("base64"));
    expect(verifySums(SUMS, tampered, key.publicKey)).toEqual({ ok: false, reason: expect.stringMatching(/does not verify/) });
  });

  it("refuses the wrong key, also when the forger relabels the key line", () => {
    expect(verifySums(SUMS, sig, other.publicKey)).toEqual({ ok: false, reason: expect.stringMatching(/signed by another key/) });
    const relabelled = sig.replace(/^key-sha256: \S+$/m, `key-sha256: ${fingerprint(other.publicKey)}`);
    expect(verifySums(SUMS, relabelled, other.publicKey)).toEqual({ ok: false, reason: expect.stringMatching(/does not verify/) });
  });

  it("refuses another algorithm or context named in the file, and a malformed file", () => {
    expect(verifySums(SUMS, sig.replace(`algorithm: ${ALGORITHM}`, "algorithm: slh-dsa-sha2-128s"), key.publicKey)).toMatchObject({ ok: false });
    expect(verifySums(SUMS, sig.replace(`context: ${CONTEXT}`, "context: other"), key.publicKey)).toMatchObject({ ok: false });
    expect(verifySums(SUMS, `${sig}extra: line\nextra: again\n`, key.publicKey)).toEqual({ ok: false, reason: "the signature file is malformed" });
    expect(verifySums(SUMS, "", key.publicKey)).toMatchObject({ ok: false });
  });

  it("reads and writes the key files; the secret key holds its public key", () => {
    expect(parsePublicKey(formatPublicKey(key.publicKey))).toEqual(key.publicKey);
    expect(parseSecretKey(formatSecretKey(key.secretKey))).toEqual(key.secretKey);
    expect(publicKeyOf(key.secretKey)).toEqual(key.publicKey);
    expect(() => parsePublicKey(formatSecretKey(key.secretKey))).toThrow(/not a Purser release public key/);
    // A refused secret key never appears in the error.
    const secretLine = formatSecretKey(key.secretKey);
    let message = "";
    try { parseSecretKey(secretLine.replace("slh-dsa-sha2-192s", "slh-dsa-sha2-256s")); } catch (e) { message = (e as Error).message; }
    expect(message).toMatch(/not slh-dsa-sha2-192s/);
    expect(message).not.toContain(secretLine.split(" ")[2]!.trim().slice(0, 20));
  });
});

describe("the command line (node runs the script as release.yml does)", () => {
  const dir = mkdtempSync(join(tmpdir(), "pq-release-"));
  const run = (args: string[], env: Record<string, string> = {}) => {
    const e: NodeJS.ProcessEnv = { ...process.env, ...env };
    delete e.INIT_CWD;
    if (!(SECRET_ENV in env)) delete e[SECRET_ENV];
    return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env: e });
  };
  let secretLine = "";

  it("keygen writes the secret key (mode 600, never over a file), prints only the public key", () => {
    const k = run(["keygen", "--out", join(dir, "release.key"), "--pub", join(dir, "release.pub")]);
    expect(k.status).toBe(0);
    secretLine = readFileSync(join(dir, "release.key"), "utf8");
    const secretB64 = secretLine.trim().split(" ")[2]!;
    expect(k.stdout).toBe(readFileSync(join(dir, "release.pub"), "utf8"));
    expect(k.stdout).toMatch(/^purser-release-key-v1 slh-dsa-sha2-192s [A-Za-z0-9+/]{64}\n$/);
    expect(k.stdout + k.stderr).not.toContain(secretB64);
    if (process.platform !== "win32") expect(statSync(join(dir, "release.key")).mode & 0o777).toBe(0o600);
    const again = run(["keygen", "--out", join(dir, "release.key")]);
    expect(again.status).toBe(2);
    expect(again.stderr).toMatch(/exists: not overwritten/);
    expect(readFileSync(join(dir, "release.key"), "utf8")).toBe(secretLine);
  });

  it("sign reads the key from the environment, checks it against the committed key, and verify exits 0, then 1 on a flipped byte", () => {
    writeFileSync(join(dir, "SHA256SUMS"), SUMS);
    const s = run(["sign", "SHA256SUMS", "--expect-key", "release.pub"], { [SECRET_ENV]: secretLine });
    expect(s.status).toBe(0);
    expect(s.stdout + s.stderr).not.toContain(secretLine.trim().split(" ")[2]!);
    writeFileSync(join(dir, SIGNATURE_NAME), s.stdout);
    const ok = run(["verify", "SHA256SUMS", SIGNATURE_NAME, "--key", "release.pub"]);
    expect({ status: ok.status, out: ok.stdout }).toEqual({ status: 0, out: expect.stringMatching(/^OK: SHA256SUMS/) });
    const flipped = SUMS.slice();
    flipped[0] = flipped[0]! ^ 0x01;
    writeFileSync(join(dir, "SHA256SUMS.flipped"), flipped);
    const bad = run(["verify", "SHA256SUMS.flipped", SIGNATURE_NAME, "--key", "release.pub"]);
    expect({ status: bad.status, out: bad.stdout }).toEqual({ status: 1, out: expect.stringMatching(/^REFUSED: /) });
  }, 360_000);

  it("sign refuses without a key, and a secret key that is not the committed public key's", () => {
    const none = run(["sign", "SHA256SUMS"]);
    expect({ status: none.status, err: none.stderr }).toEqual({ status: 2, err: expect.stringMatching(new RegExp(`no secret key: set ${SECRET_ENV}`)) });
    writeFileSync(join(dir, "other.pub"), formatPublicKey(generateKeyPair(seed(3)).publicKey));
    const wrong = run(["sign", "SHA256SUMS", "--expect-key", "other.pub"], { [SECRET_ENV]: secretLine });
    expect({ status: wrong.status, out: wrong.stdout, err: wrong.stderr }).toEqual({ status: 2, out: "", err: expect.stringMatching(/refusing to sign with another key/) });
    const wrongKey = run(["verify", "SHA256SUMS", SIGNATURE_NAME, "--key", "other.pub"]);
    expect({ status: wrongKey.status, out: wrongKey.stdout }).toEqual({ status: 1, out: expect.stringMatching(/signed by another key/) });
  });
});

// release.yml: the secret reaches the one signing step, through env only.
type Step = { name?: string; run?: string; env?: Record<string, string>; "working-directory"?: string };
describe("release.yml's post-quantum signing step", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");
  const wf = parseYaml(text) as { jobs: Record<string, { env?: Record<string, string>; environment?: { name: string }; steps?: Step[] }> };
  const steps = wf.jobs.sign!.steps!;
  const i = steps.findIndex((s) => s.name?.startsWith("Post-quantum signature over SHA256SUMS"));
  const step = steps[i]!;

  it("is the only place in the workflow that reads the secret, through its own env, never in run:", () => {
    expect(i).toBeGreaterThan(-1);
    expect(text.match(/secrets\.PQ_RELEASE_SIGNING_KEY/g)).toHaveLength(1);
    expect(step.env).toEqual({ PQ_RELEASE_SIGNING_KEY: "${{ secrets.PQ_RELEASE_SIGNING_KEY }}" });
    for (const [name, j] of Object.entries(wf.jobs)) {
      expect({ name, jobEnv: JSON.stringify(j.env ?? {}).includes("secrets.") }).toEqual({ name, jobEnv: false });
      for (const s of j.steps ?? []) {
        if (s === step) continue;
        expect({ name, step: s.name, secret: JSON.stringify(s).includes("PQ_RELEASE_SIGNING_KEY") }).toEqual({ name, step: s.name, secret: false });
      }
    }
    expect(step.run).not.toContain("${{");
    expect(step.run).not.toMatch(/set -x|echo[^\n]*\$\{?PQ_RELEASE_SIGNING_KEY|printenv/);
    expect(step.run).not.toMatch(/--secret-key-file/);
    expect(wf.jobs.sign!.environment).toEqual({ name: "release" });
    expect(Object.entries(wf.jobs).filter(([, j]) => j.environment).map(([n]) => n)).toEqual(["sign"]);
  });

  it("skips with a notice (no failure) without the secret, and unsets it before anything else runs", () => {
    const run = step.run!;
    expect(run).toMatch(/if \[ -z "\$\{PQ_RELEASE_SIGNING_KEY:-\}" \]; then\n\s+echo "::notice title=Post-quantum signature::[^\n]*"\n\s+exit 0\nfi/);
    expect(run).toContain(`node scripts/release-sign.mjs sums dist/SHA256SUMS --expect-key ${PUBLIC_KEY_PATH} > signed/${SIGNATURE_NAME}`);
    const afterSign = run.slice(run.indexOf("release-sign.mjs sums"));
    expect(afterSign.split("\n")[1]!.trim()).toBe("unset PQ_RELEASE_SIGNING_KEY");
    const check = wf.jobs["check-signatures"]!.steps!.map((s) => s.run ?? "").join("\n");
    expect(check).toContain(`pq-release-sign.ts verify signed/SHA256SUMS signed/${SIGNATURE_NAME} --key ${PUBLIC_KEY_PATH}`);
  });

  it("runs after SHA256SUMS is written, and the job that publishes dist/* waits for it", () => {
    const at = steps.findIndex((s) => s.name === "SHA256SUMS");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(i);
    const rel = wf.jobs.release as { needs?: string[]; steps?: Step[] };
    expect(rel.needs).toEqual(["gate", "build", "sign", "check-signatures"]);
    expect(rel.steps!.find((s) => s.name === "Publish the GitHub release")!.run).toContain("dist/*");
  });
});
