// P06-011: the hardening a compiled program carries, read from its ELF file (what checksec reports), so the image's own
// builds (Rosenpass, the passkey daemon) and the binaries it takes from upstream (Firecracker) are checked by a test
// or at build time, not assumed from Fedora's defaults. Pure parsing of the bytes: ELF-64 little-endian (x86-64 and
// AArch64), as the System V gABI and the x86-64 psABI define them.
//
//   pie         a position-independent executable (ET_DYN with an interpreter, or flagged DF_1_PIE: static-pie too)
//   relro       "full": PT_GNU_RELRO and bind-now (DT_BIND_NOW, DF_BIND_NOW or DF_1_NOW); "partial": RELRO alone
//   nx_stack    PT_GNU_STACK present and not executable
//   cet_ibt / cet_shstk   the x86 feature bits in the GNU property note (GNU_PROPERTY_X86_FEATURE_1_AND): built for
//               Intel CET indirect branch tracking / shadow stacks (-fcf-protection=full)
//   fortified   at least one __*_chk symbol imported (_FORTIFY_SOURCE took effect); null for a static binary
// Stack clash protection and compiler CFI leave no mark a reader can rely on; they are not claimed here.

export interface ElfHardening {
  kind: "executable" | "shared_object" | "other";
  pie: boolean;
  static: boolean;
  relro: "full" | "partial" | "none";
  nx_stack: boolean;
  cet_ibt: boolean;
  cet_shstk: boolean;
  fortified: boolean | null;
}

const PT = { DYNAMIC: 2, INTERP: 3, GNU_STACK: 0x6474e551, GNU_RELRO: 0x6474e552, GNU_PROPERTY: 0x6474e553 } as const;
const DT = { NULL: 0n, BIND_NOW: 24n, FLAGS: 30n, FLAGS_1: 0x6ffffffbn } as const;
const X86_FEATURE_1_AND = 0xc0000002;

/** The hardening of one ELF-64 little-endian file. Throws on anything else, or on a file whose headers run past its end. */
export function elfHardening(bytes: Uint8Array): ElfHardening {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const need = (at: number, n: number) => { if (at < 0 || at + n > b.length) throw new Error("the ELF headers run past the end of the file"); };
  need(0, 64);
  if (b.readUInt32BE(0) !== 0x7f454c46) throw new Error("not an ELF file");
  if (b[4] !== 2 || b[5] !== 1) throw new Error("only 64-bit little-endian ELF files are read");
  const type = b.readUInt16LE(16);
  const phoff = Number(b.readBigUInt64LE(32)), shoff = Number(b.readBigUInt64LE(40));
  const phentsize = b.readUInt16LE(54), phnum = b.readUInt16LE(56), shentsize = b.readUInt16LE(58), shnum = b.readUInt16LE(60);
  if (phnum > 4096 || shnum > 65535) throw new Error("too many headers");
  let interp = false, relroSeg = false, stack: number | null = null, ibt = false, shstk = false, bindNow = false, pieFlag = false, dynamic = false;
  for (let i = 0; i < phnum; i++) {
    const at = phoff + i * phentsize;
    need(at, 56);
    const pType = b.readUInt32LE(at), flags = b.readUInt32LE(at + 4);
    const off = Number(b.readBigUInt64LE(at + 8)), size = Number(b.readBigUInt64LE(at + 32));
    if (pType === PT.INTERP) interp = true;
    else if (pType === PT.GNU_RELRO) relroSeg = true;
    else if (pType === PT.GNU_STACK) stack = flags;
    else if (pType === PT.DYNAMIC) {
      dynamic = true;
      need(off, size);
      for (let d = off; d + 16 <= off + size; d += 16) {
        const tag = b.readBigInt64LE(d), val = b.readBigUInt64LE(d + 8);
        if (tag === DT.NULL) break;
        if (tag === DT.BIND_NOW) bindNow = true;
        if (tag === DT.FLAGS && (val & 0x8n)) bindNow = true;
        if (tag === DT.FLAGS_1) { if (val & 0x1n) bindNow = true; if (val & 0x08000000n) pieFlag = true; }
      }
    } else if (pType === PT.GNU_PROPERTY) {
      need(off, size);
      // One note: namesz, descsz, type (NT_GNU_PROPERTY_TYPE_0 = 5), "GNU\0", then properties aligned to 8.
      const namesz = b.readUInt32LE(off), descsz = b.readUInt32LE(off + 4), ntype = b.readUInt32LE(off + 8);
      const align8 = (n: number) => Math.ceil(n / 8) * 8; // plain arithmetic: a crafted size never wraps to negative
      const desc = off + align8(12 + namesz);
      if (ntype === 5 && b.toString("latin1", off + 12, off + 15) === "GNU") {
        need(desc, descsz);
        for (let p = desc; p + 8 <= desc + descsz;) {
          const prType = b.readUInt32LE(p), prSize = b.readUInt32LE(p + 4);
          if (prSize > descsz) throw new Error("a GNU property runs past its note");
          if (prType === X86_FEATURE_1_AND && prSize >= 4) { need(p + 8, 4); const bits = b.readUInt32LE(p + 8); ibt = (bits & 1) !== 0; shstk = (bits & 2) !== 0; }
          const next = p + 8 + align8(prSize);
          if (!(next > p)) throw new Error("a GNU property does not advance");
          p = next;
        }
      }
    }
  }
  // Imported fortified functions: the dynamic symbol table's names.
  let fortified: boolean | null = null;
  if (dynamic && shoff > 0) {
    fortified = false;
    for (let i = 0; i < shnum; i++) {
      const at = shoff + i * shentsize;
      need(at, 64);
      if (b.readUInt32LE(at + 4) !== 11) continue; // SHT_DYNSYM
      const off = Number(b.readBigUInt64LE(at + 24)), size = Number(b.readBigUInt64LE(at + 32)), link = b.readUInt32LE(at + 40), ent = Number(b.readBigUInt64LE(at + 56)) || 24;
      const strAt = shoff + link * shentsize;
      need(strAt, 64);
      const strOff = Number(b.readBigUInt64LE(strAt + 24)), strSize = Number(b.readBigUInt64LE(strAt + 32));
      need(off, size); need(strOff, strSize);
      for (let s = off; s + ent <= off + size; s += ent) {
        const n = b.readUInt32LE(s);
        if (n >= strSize) continue;
        const end = b.indexOf(0, strOff + n);
        if (/^__\w+_chk$/.test(b.toString("latin1", strOff + n, end < 0 ? strOff + strSize : end))) { fortified = true; break; }
      }
    }
  }
  const kind = type === 2 ? "executable" : type === 3 ? (interp || pieFlag ? "executable" : "shared_object") : "other";
  return {
    kind, pie: type === 3 && (interp || pieFlag), static: !interp, relro: relroSeg ? (bindNow ? "full" : "partial") : "none",
    nx_stack: stack !== null && (stack & 1) === 0, cet_ibt: ibt, cet_shstk: shstk, fortified,
  };
}

export type HardeningNeed = "pie" | "full_relro" | "nx_stack" | "cet" | "fortified";

/** What a binary lacks of what is required of it; empty when it has it all. */
export function hardeningGaps(h: ElfHardening, need: readonly HardeningNeed[]): string[] {
  const out: string[] = [];
  if (need.includes("pie") && !h.pie) out.push("not position-independent (PIE)");
  if (need.includes("full_relro") && h.relro !== "full") out.push(`RELRO is ${h.relro}, not full`);
  if (need.includes("nx_stack") && !h.nx_stack) out.push("the stack is executable or unmarked");
  if (need.includes("cet") && !(h.cet_ibt && h.cet_shstk)) out.push("not built for Intel CET (IBT and shadow stack)");
  if (need.includes("fortified") && h.fortified !== true) out.push(h.fortified === null ? "static: FORTIFY_SOURCE cannot be read" : "no fortified function imported (_FORTIFY_SOURCE)");
  return out;
}
