// P06-011: the hardening a compiled program carries, read from its ELF file (appliance/hardening/src/elf.ts): PIE,
// full RELRO, a non-executable stack, Intel CET (IBT and shadow stack) and FORTIFY_SOURCE. Synthetic ELF files built
// here show each property found and each one missing; a binary from this machine's own distribution (when there is one
// at /bin/ls) is read too, so the reader is held to a real file.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { elfHardening, hardeningGaps } from "../appliance/hardening/src/elf.js";

interface Spec { type?: number; interp?: boolean; relro?: boolean; stackFlags?: number | null; dyn?: [bigint, bigint][]; x86?: number | null }
/** An ELF-64 LE file with just the program headers the reader looks at. */
function elf(s: Spec): Buffer {
  const segs: { type: number; flags: number; data: Buffer }[] = [];
  if (s.interp) segs.push({ type: 3, flags: 4, data: Buffer.from("/lib64/ld-linux-x86-64.so.2\0") });
  if (s.relro) segs.push({ type: 0x6474e552, flags: 4, data: Buffer.alloc(0) });
  if (s.stackFlags !== null) segs.push({ type: 0x6474e551, flags: s.stackFlags ?? 6, data: Buffer.alloc(0) });
  if (s.dyn) {
    const d = Buffer.alloc((s.dyn.length + 1) * 16);
    s.dyn.forEach(([t, v], i) => { d.writeBigInt64LE(t, i * 16); d.writeBigUInt64LE(v, i * 16 + 8); });
    segs.push({ type: 2, flags: 6, data: d });
  }
  if (s.x86 !== undefined && s.x86 !== null) {
    const n = Buffer.alloc(32);
    n.writeUInt32LE(4, 0); n.writeUInt32LE(16, 4); n.writeUInt32LE(5, 8); n.write("GNU\0", 12, "latin1");
    n.writeUInt32LE(0xc0000002, 16); n.writeUInt32LE(4, 20); n.writeUInt32LE(s.x86, 24);
    segs.push({ type: 0x6474e553, flags: 4, data: n });
  }
  const h = Buffer.alloc(64);
  h.writeUInt32BE(0x7f454c46, 0); h[4] = 2; h[5] = 1; h[6] = 1;
  h.writeUInt16LE(s.type ?? 3, 16); h.writeUInt16LE(62, 18);
  h.writeBigUInt64LE(64n, 32); h.writeUInt16LE(64, 52); h.writeUInt16LE(56, 54); h.writeUInt16LE(segs.length, 56); h.writeUInt16LE(64, 58);
  let at = 64 + segs.length * 56;
  const ph = segs.map((g) => { const p = Buffer.alloc(56); p.writeUInt32LE(g.type, 0); p.writeUInt32LE(g.flags, 4); p.writeBigUInt64LE(BigInt(at), 8); p.writeBigUInt64LE(BigInt(g.data.length), 32); p.writeBigUInt64LE(BigInt(g.data.length), 40); at += g.data.length; return p; });
  return Buffer.concat([h, ...ph, ...segs.map((g) => g.data)]);
}

const HARDENED: Spec = { interp: true, relro: true, stackFlags: 6, dyn: [[30n, 0x8n], [0x6ffffffbn, 0x08000001n]], x86: 3 };

describe("ELF hardening (P06-011)", () => {
  it("a hardened PIE: full RELRO, NX stack, CET IBT and shadow stack", () => {
    expect(elfHardening(elf(HARDENED))).toMatchObject({ kind: "executable", pie: true, static: false, relro: "full", nx_stack: true, cet_ibt: true, cet_shstk: true });
    expect(hardeningGaps(elfHardening(elf(HARDENED)), ["pie", "full_relro", "nx_stack", "cet"])).toEqual([]);
  });
  it("names each thing missing: not PIE, partial RELRO, executable stack, no CET", () => {
    const weak = elfHardening(elf({ type: 2, interp: true, relro: true, stackFlags: 7, dyn: [], x86: 1 }));
    expect(weak).toMatchObject({ pie: false, relro: "partial", nx_stack: false, cet_ibt: true, cet_shstk: false });
    expect(hardeningGaps(weak, ["pie", "full_relro", "nx_stack", "cet"])).toEqual(["not position-independent (PIE)", "RELRO is partial, not full", "the stack is executable or unmarked", "not built for Intel CET (IBT and shadow stack)"]);
    expect(elfHardening(elf({ interp: true, stackFlags: null, dyn: [] }))).toMatchObject({ relro: "none", nx_stack: false, cet_ibt: false });
  });
  it("a static-pie is PIE and static; a shared library is not an executable", () => {
    expect(elfHardening(elf({ relro: true, dyn: [[0x6ffffffbn, 0x08000001n]] }))).toMatchObject({ kind: "executable", pie: true, static: true, relro: "full" });
    expect(elfHardening(elf({ relro: true, dyn: [] }))).toMatchObject({ kind: "shared_object", pie: false });
  });
  it("a crafted GNU property note (a size of 0xffffffff) is refused, never read in a loop", () => {
    const e = elf(HARDENED);
    // The property's pr_datasz sits 20 bytes into the note, which is the last segment of the file.
    const noteAt = e.length - 32;
    expect(e.readUInt32LE(noteAt + 16)).toBe(0xc0000002);
    e.writeUInt32LE(0xffffffff, noteAt + 20);
    expect(() => elfHardening(e)).toThrow(/runs past its note/);
    const z = elf(HARDENED);
    z.writeUInt32LE(0xfffffff8, z.length - 32 + 20);
    expect(() => elfHardening(z)).toThrow(/runs past its note|does not advance/);
  });
  it("refuses what is not a 64-bit little-endian ELF, or a file whose headers run past its end", () => {
    expect(() => elfHardening(Buffer.from("#!/bin/sh\necho hi\n".padEnd(80)))).toThrow(/not an ELF/);
    const big = elf(HARDENED); big[4] = 1;
    expect(() => elfHardening(big)).toThrow(/64-bit/);
    expect(() => elfHardening(elf(HARDENED).subarray(0, 100))).toThrow(/past the end/);
  });
  it.skipIf(!existsSync("/bin/ls"))("reads a real binary of this machine's distribution", () => {
    const h = elfHardening(readFileSync("/bin/ls"));
    expect(h.kind).toBe("executable");
    expect(typeof h.fortified).toBe("boolean");
    expect(["full", "partial", "none"]).toContain(h.relro);
    // Held to binutils where it is installed: the CET bits readelf reports are the ones read here.
    const r = spawnSync("readelf", ["-n", "/bin/ls"], { encoding: "utf8" });
    if (r.status === 0) {
      const line = /x86 feature: (.*)$/m.exec(r.stdout)?.[1] ?? "";
      expect({ ibt: h.cet_ibt, shstk: h.cet_shstk }).toEqual({ ibt: line.includes("IBT"), shstk: line.includes("SHSTK") });
    }
  });
});
