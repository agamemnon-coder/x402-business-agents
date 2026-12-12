// Purser Passwords (appliance/workstation/src/passwords/vault.ts): one envelope sealed with the post-quantum envelope;
// the list never carries a secret; a changed byte or another device's key opens nothing; the generator draws every class
// asked for from the CSPRNG; the health check finds weak, common, reused, old and plain-http entries; one-time codes per
// RFC 6238; import reads browser and Bitwarden CSVs and refuses what it cannot read; export defuses spreadsheet formulas.
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { csvRows, generate, passwordVault, strength } from "../appliance/workstation/src/passwords/vault.js";

const now = new Date("2026-12-12T10:00:00Z");
const fresh = () => { const d = mkdtempSync(join(tmpdir(), "pw-")); return { dir: join(d, "v"), keyFile: join(d, "k", "passwords.key") }; };

describe("the password vault", () => {
  it("is sealed on disk: no password, user or title in the bytes; the list carries no secret; reveal gives one entry's", () => {
    const p = fresh(), v = passwordVault({ ...p, now: () => now });
    const e = v.save({ title: "Bank login", username: "max", password: "Tr0ub4dor&3-very-long-secret", notes: "PIN hint", url: "https://bank.example" });
    const raw = readFileSync(join(p.dir, "vault.pqenc"));
    for (const x of ["Tr0ub4dor", "Bank login", "max", "PIN hint"]) expect(raw.includes(Buffer.from(x))).toBe(false);
    expect(readFileSync(p.keyFile).length).toBe(32);
    const l = v.list();
    expect(JSON.stringify(l)).not.toContain("Tr0ub4dor"); expect(JSON.stringify(l)).not.toContain("PIN hint");
    expect(l[0]).toMatchObject({ title: "Bank login", host: "bank.example", has: { password: true, notes: true, totp: false } });
    expect(v.reveal({ id: e.id })).toMatchObject({ password: "Tr0ub4dor&3-very-long-secret", notes: "PIN hint" });
  });
  it("a changed byte, or another device's key, opens nothing", () => {
    const p = fresh(), v = passwordVault({ ...p, now: () => now }); v.save({ title: "A", password: "x" });
    const f = join(p.dir, "vault.pqenc"), b = readFileSync(f); b[b.length - 20]! ^= 1; writeFileSync(f, b);
    expect(() => v.list()).toThrow();
    const q = fresh(), w = passwordVault({ ...q, now: () => now }); w.save({ title: "B", password: "y" });
    writeFileSync(q.keyFile, Buffer.alloc(32, 7));
    expect(() => w.list()).toThrow();
  });
  it("a changed password keeps the old one in its history; an unknown id and a bad one-time secret are refused", () => {
    const v = passwordVault({ ...fresh(), now: () => now });
    const e = v.save({ title: "Site", password: "first-password-1" });
    v.save({ id: e.id, title: "Site", password: "second-password-2" });
    expect(v.reveal({ id: e.id }).history.map((h) => h.password)).toEqual(["first-password-1"]);
    expect(() => v.reveal({ id: "p-00000000000000000000" })).toThrow(/no such entry/);
    expect(() => v.save({ title: "T", totp: "not base32!" })).toThrow();
    expect(() => v.save({ title: "bad\u0007title" })).toThrow();
  });
  it("one-time codes: RFC 6238's SHA-1 test vector", () => {
    // RFC 6238 Appendix B: secret "12345678901234567890" (base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ), T = 59 s -> 94287082 (8 digits); 6 digits -> 287082.
    const v = passwordVault({ ...fresh(), now: () => new Date(59_000) });
    const e = v.save({ title: "2FA", totp: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" });
    expect(v.code({ id: e.id })).toEqual({ code: "287082", left: 1 });
  });
  it("the health check: common, weak, reused, old, plain http; a fine one has no issue", () => {
    let t = new Date("2025-01-01T00:00:00Z");
    const v = passwordVault({ ...fresh(), now: () => t });
    v.save({ title: "Old", password: "Shared-Pass-2025!x", url: "http://old.example" });
    t = now;
    v.save({ title: "Twin", password: "Shared-Pass-2025!x" }); v.save({ title: "Common", password: "password1" }); v.save({ title: "Short", password: "ab12" });
    v.save({ title: "Good", password: generate({ length: 28 }).password });
    const by = Object.fromEntries(v.list().map((e) => [e.title, e.issues]));
    expect(by.Old).toEqual(expect.arrayContaining(["reused", "old", "no https"])); expect(by.Twin).toEqual(["reused"]);
    expect(by.Common).toEqual(["common"]); expect(by.Short).toEqual(["weak"]); expect(by.Good).toEqual([]);
    expect(v.health()).toMatchObject({ entries: 5, logins: 5, reused: 2, common: 1, weak: 1, old: 1, insecure: 1, score: 20 });
  });
  it("the generator: every class asked for, the length asked for, from the CSPRNG; words for a passphrase", () => {
    for (let i = 0; i < 50; i++) { const g = generate({ length: 12 }); expect(g.password).toHaveLength(12); expect(g.password).toMatch(/[a-z]/); expect(g.password).toMatch(/[A-Z]/); expect(g.password).toMatch(/[0-9]/); expect(g.password).toMatch(/[^a-zA-Z0-9]/); }
    expect(generate({ length: 16, symbols: false, digits: false }).password).toMatch(/^[a-zA-Z]{16}$/);
    const w = generate({ mode: "words", words: 6 }); expect(w.password.split("-").length).toBe(7); expect(w.bits).toBeGreaterThanOrEqual(48);
    expect(new Set(Array.from({ length: 200 }, () => generate({}).password)).size).toBe(200);
    expect(() => generate({ length: 4 })).toThrow();
    expect(strength("password")).toBeLessThan(10); expect(strength(generate({ length: 24 }).password)).toBeGreaterThan(100);
  });
  it("import reads a browser CSV, keeps quotes and commas, refuses what it cannot read; export defuses formulas", () => {
    const v = passwordVault({ ...fresh(), now: () => now });
    const csv = 'name,url,username,password,note\n"Bank, main",https://bank.example,max,"p""w,1",hi\nBroken,,,,\n';
    expect(csvRows(csv)[1]).toEqual(["Bank, main", "https://bank.example", "max", 'p"w,1', "hi"]);
    expect(v.import({ csv })).toEqual({ added: 2, refused: 0 });
    expect(v.reveal({ id: v.list().find((e) => e.title === "Bank, main")!.id }).password).toBe('p"w,1');
    expect(() => v.import({ csv: "a,b\n1,2" })).toThrow(/no password column/);
    v.save({ title: "=HYPERLINK(\"http://evil\")", password: "+cmd|' /C calc'!A0" });
    const out = v.export().content;
    expect(out).toContain('"\'=HYPERLINK(""http://evil"")"'); expect(out).toContain("\"'+cmd|' /C calc'!A0\"");
    expect(out.split("\r\n")[0]).toBe("name,url,username,password,note,totp");
  });
});
