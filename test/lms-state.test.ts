// The stateful signer's state (src/crypto/lms/state.ts; RFC 8554 section 4.1, SP 800-208 sections 8.1 and 9.1): an
// index is reserved on disk before its signature exists, and is never used twice. Covers: a crash at each step between
// reserve and record (the index is burned, the next signature takes the next one); a state file restored from a
// backup, a state and journal restored together while the counter on its other medium is ahead, a counter restored
// behind, a journal cut back or edited, a missing state or counter, a held lock: each refused, naming why; resume only
// ever moves forward. And the signature file: verified, refused under another context, file, index or key, and refused
// naming the kill switch when hss-lms-sha256 is off. Breaks if any path signs twice at one index.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setCryptoOverride } from "../src/config/cryptoAgility.js";
import { artifactSignatureRefusal } from "../src/crypto/artifactSignature.js";
import {
  findIndexReuse, formatSecret, generateHssKey, HSS_CONTEXTS, HSS_SIGNATURE_BYTES, keyId, signatureFileFields, verifySignatureFile,
} from "../src/crypto/lms/signer.js";
import { initState, inspect, LmsStateError, resume, signWithState, status, type CrashPoint, type StatePaths } from "../src/crypto/lms/state.js";
import { main } from "../scripts/lms-sign.js";

const SLOW = { timeout: 180_000 };
const KEY = generateHssKey(new Uint8Array(48).map((_, i) => (i * 29 + 3) & 0xff)); // a throwaway test key, never a real one
const CTX = HSS_CONTEXTS.applianceImage;
const msg = (s: string) => new TextEncoder().encode(s);
const dirs: string[] = [];
afterEach(() => { setCryptoOverride(null); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function fresh(): StatePaths & { dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "purser-hss-"));
  dirs.push(dir);
  const p = { dir, state: join(dir, "machine", "hss.state"), counter: join(dir, "stick", "hss.counter") };
  initState(p, KEY.publicKey);
  return p;
}
const code = (f: () => unknown): string => { try { f(); return "signed"; } catch (e) { return e instanceof LmsStateError ? e.code : `other: ${(e as Error).message}`; } };
const sign = (p: StatePaths, text: string, crash?: CrashPoint) =>
  signWithState(p, KEY.secret, CTX, msg(text), crash ? { crash: (at) => { if (at === crash) throw new Error(`crash ${at}`); } } : {});
const snapshot = (p: StatePaths) => ({ state: readFileSync(p.state), journal: readFileSync(`${p.state}.journal`), counter: readFileSync(p.counter) });

describe("signing reserves, then acts", SLOW, () => {
  it("each signature takes the next index; the files agree; the signature verifies and carries its index", () => {
    const p = fresh();
    const a = sign(p, "image 1"), b = sign(p, "image 2");
    expect([a.index, b.index]).toEqual([0, 1]);
    expect(verifySignatureFile(msg("image 1"), a.file, KEY.publicKey, CTX)).toMatchObject({ ok: true, index: 0 });
    expect(verifySignatureFile(msg("image 2"), b.file, KEY.publicKey, CTX)).toMatchObject({ ok: true, index: 1 });
    expect(inspect(p, KEY.publicKey).next).toBe(2);
    expect(status(p, KEY.publicKey)).toMatch(/^ok: next index 2/);
    const ops = readFileSync(`${p.state}.journal`, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { op: string; index?: number });
    expect(ops.map((o) => `${o.op}${o.index ?? ""}`)).toEqual(["init", "reserve0", "signed0", "reserve1", "signed1"]);
    expect(readFileSync(p.counter, "utf8")).toBe(`purser-hss-counter-v1 ${keyId(KEY.publicKey)} 2\n`);
    expect(Buffer.from(/^signature: (\S+)$/m.exec(a.file)![1]!, "base64").length).toBe(HSS_SIGNATURE_BYTES);
  });

  it.each(["after-journal", "after-counter"] as const)("a crash %s (index reserved, state not yet written): signing is refused until resume, which burns the index", (at) => {
    const p = fresh();
    sign(p, "image 1");
    expect(code(() => sign(p, "image 2", at))).toBe("other: crash " + at);
    expect(code(() => sign(p, "image 2"))).toBe("older_than_journal");
    expect(status(p, KEY.publicKey)).toMatch(/stopped after reserving index 1 and before recording it/);
    expect(resume(p, KEY.publicKey).next).toBe(2);
    const after = sign(p, "image 2");
    expect(after.index).toBe(2); // index 1 was reserved and never signed: burned, not reused
  });

  it.each(["after-state", "after-sign"] as const)("a crash %s: the index is already used up; the next signature takes the next one, no resume needed", (at) => {
    const p = fresh();
    expect(code(() => sign(p, "image 1", at))).toBe("other: crash " + at);
    expect(sign(p, "image 1").index).toBe(1);
  });

  it("no index is ever used twice across crashes, resumes and signatures", () => {
    const p = fresh();
    const used: number[] = [];
    const points: (CrashPoint | null)[] = ["after-journal", null, "after-counter", "after-state", null, "after-sign", null];
    for (const [i, c] of points.entries()) {
      try { used.push(sign(p, `file ${i}`, c ?? undefined).index); } catch { /* the crash */ }
      if (status(p, KEY.publicKey).startsWith("REFUSED")) resume(p, KEY.publicKey);
    }
    expect(new Set(used).size).toBe(used.length);
    expect(used).toEqual([...used].sort((a, b) => a - b));
  });
});

describe("a restored or damaged state is refused", SLOW, () => {
  it("the state file alone restored from a backup (the journal kept): older than its journal, refused", () => {
    const p = fresh();
    sign(p, "a");
    const old = readFileSync(p.state);
    sign(p, "b");
    writeFileSync(p.state, old);
    expect(code(() => sign(p, "c"))).toBe("older_than_journal");
    expect(status(p, KEY.publicKey)).toMatch(/restored from a backup/);
  });

  it("the state AND journal restored together (the machine's backup), the counter on its own medium ahead: refused; resume moves past it", () => {
    const p = fresh();
    sign(p, "a");
    const backup = snapshot(p);
    const b = sign(p, "b"), c = sign(p, "c");
    writeFileSync(p.state, backup.state);
    writeFileSync(`${p.state}.journal`, backup.journal);
    expect(code(() => sign(p, "evil"))).toBe("restored");
    expect(status(p, KEY.publicKey)).toMatch(/counter .* is at 3, the state at 1/);
    expect(resume(p, KEY.publicKey).next).toBe(3);
    const d = sign(p, "d");
    expect(d.index).toBe(3);
    expect(findIndexReuse([b, c, d].map((s, i) => ({ name: `s${i}`, index: s.index, signedSha256: signatureFileFields(s.file)!.signedSha256 })))).toEqual([]);
  });

  it("the counter restored behind the state, or missing: refused", () => {
    const p = fresh();
    const zero = readFileSync(p.counter);
    sign(p, "a");
    writeFileSync(p.counter, zero);
    expect(code(() => sign(p, "b"))).toBe("counter");
    unlinkSync(p.counter);
    expect(code(() => sign(p, "b"))).toBe("counter");
  });

  it("the journal cut back, edited or replaced: refused", () => {
    const p = fresh();
    sign(p, "a");
    const j = `${p.state}.journal`;
    const lines = readFileSync(j, "utf8").trim().split("\n");
    writeFileSync(j, `${lines.slice(0, 2).join("\n")}\n`);
    expect(code(() => sign(p, "b"))).toBe("journal_older");
    const edited = lines.map((l, i) => (i === 1 ? l.replace('"index":0', '"index":0,"note":"x"') : l));
    writeFileSync(j, `${edited.join("\n")}\n`);
    expect(code(() => sign(p, "b"))).toBe("journal_broken");
    writeFileSync(j, `${lines.join("\n")}`); // the last line cut off (no newline)
    expect(code(() => sign(p, "b"))).toBe("journal_broken");
  });

  it("a missing state file is refused, never re-created by signing; rebuilding it needs the latest published index", () => {
    const p = fresh();
    const a = sign(p, "a");
    unlinkSync(p.state);
    expect(code(() => sign(p, "b"))).toBe("missing");
    expect(existsSync(p.state)).toBe(false);
    expect(code(() => resume(p, KEY.publicKey))).toBe("missing");
    expect(code(() => resume(p, KEY.publicKey, { rebuildState: true }))).toBe("usage");
    expect(resume(p, KEY.publicKey, { rebuildState: true, past: a.index }).next).toBe(1);
    expect(sign(p, "b").index).toBe(1);
  });

  it("another key's files, an existing state at keygen, and a held lock are refused", () => {
    const p = fresh();
    const other = generateHssKey(new Uint8Array(48).fill(9));
    expect(code(() => signWithState(p, other.secret, CTX, msg("x")))).toBe("wrong_key");
    expect(code(() => initState(p, KEY.publicKey))).toBe("exists");
    writeFileSync(`${p.state}.lock`, `${process.pid}\n`);
    expect(code(() => sign(p, "x"))).toBe("locked");
    expect(code(() => resume(p, KEY.publicKey, { breakStaleLock: true }))).toBe("locked"); // this process is alive: not stale
    writeFileSync(`${p.state}.lock`, "999999999\n");
    expect(resume(p, KEY.publicKey, { breakStaleLock: true }).next).toBe(0);
  });

  it("a backup of everything (state, journal, counter) restored together is not caught locally; the published signatures catch the reuse", () => {
    const p = fresh();
    const all = snapshot(p);
    const a = sign(p, "release 1");
    writeFileSync(p.state, all.state);
    writeFileSync(`${p.state}.journal`, all.journal);
    writeFileSync(p.counter, all.counter);
    const b = sign(p, "release 2");
    expect(b.index).toBe(a.index); // the residual risk the docs name
    const reuse = findIndexReuse([{ name: "r1", ...signatureFileFields(a.file)! }, { name: "r2", ...signatureFileFields(b.file)! }]);
    expect(reuse).toEqual([{ index: 0, names: ["r1", "r2"] }]);
  });
});

describe("the signature file", SLOW, () => {
  it("is refused under another context, for another file, with a lying index, or under another key", () => {
    const p = fresh();
    const s = sign(p, "image");
    expect(verifySignatureFile(msg("image"), s.file, KEY.publicKey, HSS_CONTEXTS.keyFirmware)).toMatchObject({ ok: false, reason: expect.stringMatching(/not purser.key-firmware/) });
    expect(verifySignatureFile(msg("imagE"), s.file, KEY.publicKey, CTX)).toMatchObject({ ok: false, reason: expect.stringMatching(/SHA-256 differs/) });
    expect(verifySignatureFile(msg("image"), s.file.replace("index: 0", "index: 7"), KEY.publicKey, CTX)).toMatchObject({ ok: false, reason: expect.stringMatching(/made at index 0/) });
    const other = generateHssKey(new Uint8Array(48).fill(1)).publicKey;
    expect(verifySignatureFile(msg("image"), s.file, other, CTX)).toMatchObject({ ok: false, reason: expect.stringMatching(/another key/) });
    const flipped = s.file.replace(/^signature: (.)/m, (_m, c: string) => `signature: ${c === "A" ? "B" : "A"}`);
    expect(verifySignatureFile(msg("image"), flipped, KEY.publicKey, CTX).ok).toBe(false);
  });

  it("is refused, naming the kill switch, when hss-lms-sha256 is off", () => {
    const p = fresh();
    const s = sign(p, "image");
    setCryptoOverride({ disable: "artifact-signature:hss-lms-sha256" });
    const v = verifySignatureFile(msg("image"), s.file, KEY.publicKey, CTX);
    expect(v).toMatchObject({ ok: false, reason: expect.stringMatching(/artifact-signature:hss-lms-sha256 is disabled by the crypto-agility switch/) });
    expect(artifactSignatureRefusal("fn-dsa-512")).toMatch(/crypto-agility switch/);
  });
});

describe("scripts/lms-sign.ts", SLOW, () => {
  it("keygen, sign, verify, status, audit: end to end in a temporary directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-hss-cli-"));
    dirs.push(dir);
    const f = (n: string) => join(dir, n);
    const out: string[] = [];
    const run = (...a: string[]) => main(a, (s) => out.push(s));
    const files = ["--state", f("m/hss.state"), "--counter", f("stick/hss.counter")];
    expect(run("keygen", "--secret", f("hss.secret"), "--pub", f("hss.pub"), ...files)).toBe(0);
    expect(readFileSync(f("hss.secret"), "utf8")).toMatch(/^purser-hss-secret-v1 hss-l2-h10w4-h10w4 \S+\n$/);
    writeFileSync(f("SHA256SUMS"), "abc  purser.img\n");
    expect(run("sign", f("SHA256SUMS"), "--context", "appliance-image", "--secret", f("hss.secret"), "--expect-key", f("hss.pub"), ...files)).toBe(0);
    expect(run("verify", f("SHA256SUMS"), f("SHA256SUMS.hss.sig"), "--key", f("hss.pub"), "--context", "appliance-image")).toBe(0);
    expect(run("verify", f("SHA256SUMS"), f("SHA256SUMS.hss.sig"), "--key", f("hss.pub"), "--context", "key-firmware")).toBe(1);
    expect(run("status", "--key", f("hss.pub"), ...files)).toBe(0);
    expect(run("audit", "--key", f("hss.pub"), f("SHA256SUMS.hss.sig"))).toBe(0);
    copyFileSync(f("hss.secret"), f("other.secret"));
    expect(() => run("sign", f("SHA256SUMS"), "--context", "appliance-image", "--secret", f("hss.secret"), "--expect-key", f("hss.pub"), ...files)).toThrow(/exists: not overwritten/);
    expect(out.join("")).toMatch(/signed .*SHA256SUMS at index 0/);
    expect(out.join("")).not.toContain(formatSecret(KEY.secret).split(" ")[2]!);
  });
});
