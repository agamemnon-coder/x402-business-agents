// P05-008, P06-004: the signed list of systems that may never start again (appliance/hardening/src/dbx.ts,
// appliance/hardening/scripts/make-dbx.ts). Refusals first: the hash of what runs or of the newest system, a system that is not
// older, another KEK, a file that is cut off or changed in any byte. Then the bytes against the UEFI layout, field by
// field, and the signature opened by openssl itself over the bytes the firmware puts together.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guidBytes, makeDbxUpdate, parseDbxUpdate, peDigest, readBack, signedBy, versionsOf, withdraw, type BootFile } from "../appliance/hardening/src/dbx.js";

const dir = mkdtempSync(join(tmpdir(), "purser-dbx-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const at = (f: string) => join(dir, f);
const OWNER = "0f2c6a1e-58b7-4c3d-9e21-7a6b5c4d3e2f";
beforeAll(() => {
  for (const k of ["KEK", "other"]) execFileSync("openssl", ["req", "-new", "-x509", "-newkey", "rsa:2048", "-sha256", "-days", "30", "-nodes", "-subj", `/CN=${k}/`, "-keyout", at(`${k}.key`), "-out", at(`${k}.crt`)], { stdio: "ignore" });
});

/** A small PE32+ file with an os-release section and a code section; `signed`: with a certificate table at its end. */
function uki(o: { svn?: number | null; version?: string; signed?: number; sum?: number; code?: string } = {}): Buffer {
  const headers = 0x400, osrel = Buffer.alloc(0x200), code = Buffer.alloc(0x200, 0x90);
  osrel.write(`NAME=Purser\nIMAGE_VERSION=${o.version ?? "2026.12.1.1"}\n${o.svn === null ? "" : `SECURITY_VERSION=${o.svn ?? 1}\n`}`);
  code.write(o.code ?? "code");
  const b = Buffer.alloc(headers);
  b.write("MZ", 0); b.writeUInt32LE(0x80, 0x3c); b.write("PE\0\0", 0x80, "latin1");
  b.writeUInt16LE(0x8664, 0x84); b.writeUInt16LE(2, 0x86); b.writeUInt16LE(240, 0x94);
  const opt = 0x98;
  b.writeUInt16LE(0x20b, opt); b.writeUInt32LE(headers, opt + 60); b.writeUInt32LE(o.sum ?? 0, opt + 64); b.writeUInt32LE(16, opt + 108);
  // The sections in the table are not in the file's order: the digest goes by where the bytes are.
  [[".text", 0x600], [".osrel", 0x400]].forEach(([n, from], i) => { const s = opt + 240 + i * 40; b.write(n as string, s); b.writeUInt32LE(0x200, s + 16); b.writeUInt32LE(from as number, s + 20); });
  const body = Buffer.concat([b, osrel, code]);
  if (o.signed) { body.writeUInt32LE(body.length, opt + 112 + 32); body.writeUInt32LE(o.signed, opt + 112 + 36); }
  return Buffer.concat([body, Buffer.alloc(o.signed ?? 0, 0x5a)]);
}
const file = (name: string, o: Parameters<typeof uki>[0]): BootFile => ({ name, bytes: uki(o) });
const OLD = file("purser-appliance_1.efi", { svn: 1, version: "1" }), RUNS = file("purser-appliance_2.efi", { svn: 2, version: "2" }), NEWEST = file("purser-appliance_3.efi", { svn: 3, version: "3" });
const make = (hashes: string[]) => makeDbxUpdate({ hashes, owner: OWNER, at: new Date("2026-12-26T10:11:12Z"), key: at("KEK.key"), cert: at("KEK.crt") });

describe("the digest the firmware compares", () => {
  it("does not change with the signatures or the checksum, and changes with any other byte", () => {
    const plain = uki();
    expect(peDigest(uki({ signed: 0x80 }))).toBe(peDigest(plain));
    expect(peDigest(uki({ sum: 0xdeadbeef }))).toBe(peDigest(plain));
    for (const i of [0x10, 0x90, 0x3ff, 0x400, 0x5ff, 0x600, 0x7ff]) { const c = Buffer.from(plain); c[i]! ^= 1; expect(peDigest(c), String(i)).not.toBe(peDigest(plain)); }
    // By hand: everything but the four bytes of the checksum and the eight of the signatures' entry.
    const h = createHash("sha256").update(plain.subarray(0, 0x98 + 64)).update(plain.subarray(0x98 + 68, 0x98 + 144)).update(plain.subarray(0x98 + 152));
    expect(peDigest(plain)).toBe(h.digest("hex"));
    expect(versionsOf(plain)).toEqual({ security: 1, image: "2026.12.1.1" });
  });
  it("refuses what is no boot file, one that is cut off, and one with something behind its signatures", () => {
    for (const b of [Buffer.alloc(0), Buffer.from("MZ"), Buffer.alloc(4096), uki().subarray(0, 0x700), uki({ signed: 0x80 }).subarray(0, 0x850), Buffer.concat([uki({ signed: 0x80 }), Buffer.from("x")])]) expect(() => peDigest(b)).toThrow(/boot file/);
  });
});

describe("what may be withdrawn", () => {
  it("never the running or the newest system, also under another name or with other signatures", () => {
    for (const keep of [[RUNS, NEWEST], [NEWEST, RUNS]]) for (const f of [RUNS, NEWEST, { name: "old.efi", bytes: uki({ svn: 2, version: "2", signed: 0x80 }) }]) expect(() => withdraw([OLD, f], keep), f.name).toThrow(/must keep starting/);
  });
  it("only a system with a lower security version than each that stays, and never without knowing what stays", () => {
    expect(() => withdraw([OLD], [])).toThrow(/name the system that runs/);
    expect(() => withdraw([OLD], [file("systemd-bootx64.efi", { svn: null })])).toThrow(/name the system that runs/);
    expect(() => withdraw([file("same.efi", { svn: 2, version: "2.1" })], [RUNS, NEWEST])).toThrow(/only an older one/);
    expect(() => withdraw([file("bootmgfw.efi", { svn: null })], [RUNS])).toThrow(/not one of Purser's systems/);
    expect(() => withdraw([], [RUNS])).toThrow(/at least one/);
    expect(withdraw([OLD, OLD], [RUNS, NEWEST])).toEqual([{ hash: peDigest(OLD.bytes), name: "purser-appliance_1.efi (1)" }]);
  });
});

describe("the signed update", () => {
  const hashes = () => [peDigest(OLD.bytes), "ab".repeat(32)];
  it("has the UEFI layout, field by field", () => {
    const b = make(hashes()), len = b.readUInt32LE(16);
    expect(b.toString("hex", 0, 16)).toBe("ea070c1a0a0b0c000000000000000000");
    expect([b.readUInt16LE(20), b.readUInt16LE(22)]).toEqual([0x0200, 0x0ef1]);
    expect(b.toString("hex", 24, 40)).toBe("9dd2af4adf68ee498aa9347d375665a7");
    // Bare SignedData, version 1, with SHA-256 where the firmware looks for it.
    expect(b.toString("hex", 44, 47)).toBe("020101");
    expect(b.subarray(40).indexOf(Buffer.from("0609608648016503040201", "hex"))).toBe(11);
    const list = b.subarray(16 + len);
    expect(list.toString("hex", 0, 16)).toBe("2616c4c14c509240aca941f936934328");
    expect([list.readUInt32LE(16), list.readUInt32LE(20), list.readUInt32LE(24), list.length]).toEqual([28 + 96, 0, 48, 28 + 96]);
    expect(list.subarray(28, 44).equals(guidBytes(OWNER))).toBe(true);
    expect([list.toString("hex", 44, 76), list.toString("hex", 92, 124)]).toEqual(hashes());
    expect(parseDbxUpdate(b)).toMatchObject({ at: "2026-12-26T10:11:12Z", owner: OWNER, hashes: hashes() });
  });

  it("opens with openssl over the bytes the firmware puts together: the name, the vendor, the attributes, the time, the list", () => {
    const b = make(hashes()), len = b.readUInt32LE(16), sd = b.subarray(40, 16 + len);
    const signed = Buffer.concat([Buffer.from("640062007800", "hex"), Buffer.from("cbb219d73a3d9645a3bcdad00e67656f", "hex"), Buffer.from("67000000", "hex"), b.subarray(0, 16), b.subarray(16 + len)]);
    const l = sd.length, inner = Buffer.concat([Buffer.from("06092a864886f70d010702a082", "hex"), Buffer.from([l >> 8, l & 255]), sd]);
    writeFileSync(at("sig.der"), Buffer.concat([Buffer.from([0x30, 0x82, inner.length >> 8, inner.length & 255]), inner])); writeFileSync(at("signed"), signed);
    const check = (content: string) => spawnSync("openssl", ["cms", "-verify", "-binary", "-inform", "DER", "-in", at("sig.der"), "-content", content, "-CAfile", at("KEK.crt"), "-purpose", "any", "-out", at("out")]).status;
    expect(check(at("signed"))).toBe(0);
    signed[signed.length - 1]! ^= 1; writeFileSync(at("signed"), signed);
    expect(check(at("signed"))).not.toBe(0);
  });

  it("is refused under another KEK, with any byte of it changed, cut off anywhere, or longer", () => {
    const b = make(hashes());
    expect(signedBy(parseDbxUpdate(b), at("KEK.crt"))).toBe(true);
    expect(() => readBack(b, at("other.crt"), [], [RUNS, NEWEST])).toThrow(/did not sign/);
    expect(() => makeDbxUpdate({ hashes: hashes(), owner: OWNER, at: new Date(), key: at("other.key"), cert: at("KEK.crt") })).toThrow(/belong together/);
    const list = 16 + b.readUInt32LE(16);
    for (const i of [2, 6, list + 30, list + 50, b.length - 1]) { const c = Buffer.from(b); c[i]! ^= 1; expect(() => readBack(c, at("KEK.crt"), [], [RUNS]), String(i)).toThrow(); }
    for (const n of [0, 15, 39, 200, list, list + 27, b.length - 48, b.length - 1]) expect(() => parseDbxUpdate(b.subarray(0, n)), String(n)).toThrow(/cut off|malformed/);
    expect(() => parseDbxUpdate(Buffer.concat([b, Buffer.alloc(48)]))).toThrow(/added to it/);
  });

  it("the words: what never starts again, what goes on starting; refused when it would forbid that, or when nothing is named", () => {
    const b = make([peDigest(OLD.bytes)]);
    const words = readBack(b, at("KEK.crt"), [OLD], [RUNS, NEWEST]).join("\n");
    expect(words).toMatch(/never starts again: purser-appliance_1\.efi, security version 1/);
    expect(words).toMatch(/keeps starting: purser-appliance_3\.efi/);
    expect(() => readBack(b, at("KEK.crt"), [OLD], [])).toThrow(/name the system that runs/);
    expect(() => readBack(make([peDigest(RUNS.bytes)]), at("KEK.crt"), [], [RUNS, NEWEST])).toThrow(/forbids purser-appliance_2\.efi/);
  });
});

describe("the command", () => {
  const run = (...a: string[]) => spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--import", "tsx", "appliance/hardening/scripts/make-dbx.ts", ...a], { encoding: "utf8" });
  it("writes the file and says it in words; the hash of the running system or an open key file writes nothing", () => {
    for (const f of [OLD, RUNS, NEWEST]) writeFileSync(at(f.name), f.bytes);
    chmodSync(at("KEK.key"), 0o600);
    const args = (old: BootFile, out: string) => ["make", "--withdraw", at(old.name), "--keep", at(RUNS.name), "--keep", at(NEWEST.name), "--kek-key", at("KEK.key"), "--kek-cert", at("KEK.crt"), "--owner", OWNER, "--out", at(out)];
    const r = run(...args(OLD, "dbx.auth"));
    expect(r.stderr).toBe(""); expect(r.stdout).toMatch(/never starts again: purser-appliance_1\.efi/);
    expect(parseDbxUpdate(readFileSync(at("dbx.auth"))).hashes).toEqual([peDigest(OLD.bytes)]);
    expect(run("show", at("dbx.auth"), "--kek-cert", at("other.crt"), "--keep", at(RUNS.name))).toMatchObject({ status: 1, stdout: "", stderr: expect.stringMatching(/^REFUSED: this KEK did not sign/) as string });
    expect(run(...args(RUNS, "none.auth"))).toMatchObject({ status: 1, stderr: expect.stringMatching(/must keep starting/) as string });
    chmodSync(at("KEK.key"), 0o644);
    expect(run(...args(OLD, "none.auth"))).toMatchObject({ status: 1, stderr: expect.stringMatching(/chmod 600/) as string });
    expect(() => readFileSync(at("none.auth"))).toThrow();
  }, 60_000);
});
