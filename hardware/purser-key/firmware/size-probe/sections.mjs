// Prints the flash and RAM sections of the size probe's ELF (32-bit, little-endian): node sections.mjs <elf>
import { readFileSync } from "node:fs";
const f = readFileSync(process.argv[2]);
const shoff = f.readUInt32LE(0x20), shentsize = f.readUInt16LE(0x2e), shnum = f.readUInt16LE(0x30), shstrndx = f.readUInt16LE(0x32);
const sec = (i) => ({ name: f.readUInt32LE(shoff + i * shentsize), size: f.readUInt32LE(shoff + i * shentsize + 20), off: f.readUInt32LE(shoff + i * shentsize + 16) });
const strtab = sec(shstrndx);
const name = (o) => { const s = strtab.off + o; return f.subarray(s, f.indexOf(0, s)).toString(); };
const out = {};
for (let i = 0; i < shnum; i++) { const s = sec(i); const n = name(s.name); if ([".text", ".rodata", ".data", ".bss"].includes(n)) out[n] = s.size; }
console.log(JSON.stringify(out));
