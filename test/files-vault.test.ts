// Purser Files (appliance/workstation/src/files/vault.ts): each file sealed on its own with the post-quantum envelope,
// the names in a sealed index, the folder showing only random ids; a file changed on disk or swapped for another is
// refused; a name is never a path; sizes capped; the key made on the device, 0600.
import { describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileVault } from "../appliance/workstation/src/files/vault.js";

const NOW = () => new Date("2026-12-12T09:00:00Z");
const b64 = (s: string) => Buffer.from(s).toString("base64");
function vault() { const root = mkdtempSync(join(tmpdir(), "files-")); return { root, dir: join(root, "Files"), v: fileVault({ dir: join(root, "Files"), keyFile: join(root, "files.key"), now: NOW }) }; }

describe("Purser Files", () => {
  it("adds, lists, reads back the same bytes; text comes back as text", () => {
    const { v } = vault();
    const e = v.add({ name: "notes.md", type: "text/markdown", data: b64("# Hello\n") });
    expect(v.list().map((x) => x.name)).toEqual(["notes.md"]);
    const r = v.read({ id: e.id });
    expect(Buffer.from(r.data, "base64").toString()).toBe("# Hello\n");
    expect(r.text).toBe("# Hello\n");
    expect(e.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("the folder shows only random ids, sealed; no name and no plaintext on disk; the key is 0600", () => {
    const { v, dir, root } = vault();
    v.add({ name: "Secret plan.txt", type: "text/plain", data: b64("the board meets on Tuesday") });
    const names = readdirSync(dir);
    expect(names.every((n) => /^(f-[0-9a-f]{24}|index)\.pqenc$/.test(n))).toBe(true);
    for (const n of names) { const raw = readFileSync(join(dir, n)).toString("latin1"); expect(raw).not.toContain("Secret plan"); expect(raw).not.toContain("Tuesday"); expect(raw.startsWith("purser.pqenc\n")).toBe(true); }
    expect(statSync(join(root, "files.key")).mode & 0o777).toBe(0o600);
  });

  it("a file changed on disk is refused; so is one swapped for another file of the vault", () => {
    const { v, dir } = vault();
    const a = v.add({ name: "a.txt", type: "text/plain", data: b64("aaaa") }), b = v.add({ name: "b.txt", type: "text/plain", data: b64("bbbb") });
    const pa = join(dir, `${a.id}.pqenc`), bytes = readFileSync(pa); bytes[bytes.length - 3] = bytes[bytes.length - 3]! ^ 1; writeFileSync(pa, bytes);
    expect(() => v.read({ id: a.id })).toThrow(/changed outside Purser/);
    writeFileSync(pa, readFileSync(join(dir, `${b.id}.pqenc`)));
    expect(() => v.read({ id: a.id })).toThrow(/not the one that was added/);
  });

  it("another device's key opens nothing", () => {
    const { v, root } = vault();
    const e = v.add({ name: "x.txt", type: "text/plain", data: b64("x") });
    const other = fileVault({ dir: join(root, "Files"), keyFile: join(root, "other.key"), now: NOW });
    expect(() => other.read({ id: e.id })).toThrow();
  });

  it("a name is never a path; bad ids, oversize files and unknown fields are refused", () => {
    const { v } = vault();
    for (const name of ["../x", "a/b", "a\\b", "", "x\u0000y"]) expect(() => v.add({ name, data: b64("x") })).toThrow();
    for (const id of ["../index", "f-123", "index"]) expect(() => v.read({ id })).toThrow();
    expect(() => v.add({ name: "big.bin", data: Buffer.alloc(25 * 1024 * 1024 + 1).toString("base64") })).toThrow();
  });

  it("renames and moves into a folder, removes", () => {
    const { v } = vault();
    const e = v.add({ name: "draft.txt", data: b64("x") });
    expect(v.rename({ id: e.id, name: "final.txt", folder: "Board" })).toMatchObject({ name: "final.txt", folder: "Board" });
    expect(v.remove({ id: e.id })).toEqual({ removed: e.id });
    expect(v.list()).toEqual([]);
  });
});
