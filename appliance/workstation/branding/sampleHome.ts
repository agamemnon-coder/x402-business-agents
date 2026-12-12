// The sample machine's home for Files' explorer (renders, tests, npm run os:preview): a small home in a fresh temporary
// folder, made-up files only (every one says "sample"), a removable drive, the desktop's trash, a sealed ~/.ssh and a
// link that leads out of the home (refused when followed). Never in the image.
import { mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import type { ExplorerOpts } from "../src/files/explorer.js";

/** A small PNG made here: a calm gradient with a horizon, w x h, RGB. */
export function samplePng(w: number, h: number, seed = 0): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const t = y / h, sea = y > h * 0.62, wave = sea ? 0.06 * Math.sin((x + seed * 13) / 9 + y / 3) : 0, i = y * (w * 3 + 1) + 1 + x * 3;
      raw[i] = Math.round(sea ? 12 + 30 * wave : 20 + 90 * t); raw[i + 1] = Math.round(sea ? 40 + 60 * (1 - t) + 40 * wave : 40 + 110 * t); raw[i + 2] = Math.round(sea ? 70 + 50 * (1 - t) : 90 + 140 * t);
    }
  }
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type, "latin1"), data]); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(td) >>> 0); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** A minimal two-page PDF with an Info dictionary (metadata only is ever read from it). */
function samplePdf(): Buffer {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>", "<< /Title (Board pack, December \\(sample\\)) /Author (Purser sample) /Producer (Purser OS sample) /CreationDate (D:20261201090000Z) >>"];
  let out = "%PDF-1.7\n"; const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export function sampleHome(now: number): ExplorerOpts {
  const base = mkdtempSync(join(tmpdir(), "purser-sample-home-")), home = join(base, "max"), media = join(base, "media");
  const file = (rel: string, body: string | Buffer, ageDays: number) => { const p = join(home, rel); mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, body); const t = new Date(now - ageDays * 86_400_000); utimesSync(p, t, t); };
  for (const d of ["Desktop", "Documents/Contracts", "Documents/Finance", "Downloads", "Pictures", "Music", "Videos", "Purser/Knowledge", "Purser/Office", "Purser/Exports", "Purser/Files", ".ssh", ".local/share/Trash/files", ".local/share/Trash/info", ".config"]) mkdirSync(join(home, d), { recursive: true });
  file("Documents/Contracts/Pilot contract (draft).md", "# Pilot contract (draft)\n\nSample file. Three weeks, test money only.\n\n- The agent proposes; the CFO approves above the limit with a passkey.\n- One cent changed after the signature is refused.\n", 3);
  file("Documents/Contracts/Supplier terms (sample).txt", "Supplier terms (sample)\nNet 30. Test money only.\n", 12);
  file("Documents/Finance/Q4 budget (sample).csv", "month,category,amount_cents\n2026-10,software,184000\n2026-11,software,191500\n2026-12,software,188250\n", 6);
  file("Documents/Finance/Board pack (sample).pdf", samplePdf(), 9);
  file("Documents/Reading list.md", "# Reading list (sample)\n\n1. The freedesktop.org trash specification\n2. WebAuthn level 3\n", 30);
  file("Desktop/Today (sample).txt", "Call the bank sandbox team. Review two invoices.\n", 0.2);
  file("Downloads/purser-os-workstation.sha256", "7f3a0c2b9d4e1f6a8b5c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a  purser-os-workstation-45.20261204.1.iso\n", 8);
  file("Downloads/invoice-scan (sample).png", samplePng(240, 160, 3), 2);
  file("Pictures/Harbour at dusk (sample).png", samplePng(480, 300, 1), 40);
  file("Pictures/Office window (sample).png", samplePng(320, 200, 7), 21);
  file("Purser/Knowledge/Daily (sample).md", "# Daily (sample)\n\nA note kept in ~/Purser/Knowledge.\n", 1);
  file("Purser/Exports/audit-2026-12-01.jsonl", "{\"schema\":\"purser.ws-audit/v1\",\"seq\":1,\"action\":\"guard.pass\",\"outcome\":\"done\",\"sample\":true}\n", 11);
  file("Purser/Files/index.pqenc", Buffer.alloc(64, 7), 1);
  file(".ssh/known_hosts", "# sample: never opened here\n", 50);
  file(".bashrc", "# sample\n", 90);
  // One file already in the trash, with its record (freedesktop.org's format).
  file(".local/share/Trash/files/old draft (sample).txt", "An old draft, moved to the trash.\n", 4);
  writeFileSync(join(home, ".local/share/Trash/info/old draft (sample).txt.trashinfo"), `[Trash Info]\nPath=${encodeURI(join(home, "Documents/old draft (sample).txt"))}\nDeletionDate=2026-12-08T10:12:00\n`);
  // A link that leads out of the home: listed, never followed.
  try { symlinkSync("/etc", join(home, "Documents/Shortcut to etc (sample)")); } catch { /* no symlinks here */ }
  // A removable drive, read-only here.
  mkdirSync(join(media, "MOVE/Photos"), { recursive: true });
  writeFileSync(join(media, "MOVE/Photos/Holiday (sample).png"), samplePng(200, 140, 5));
  writeFileSync(join(media, "MOVE/README (sample).txt"), "A sample USB drive.\n");
  const mounts = [`/dev/nvme0n1p3 / btrfs ro,relatime,seclabel,compress=zstd:1 0 0`, `/dev/nvme0n1p3 /var btrfs rw,relatime 0 0`, `/dev/nvme0n1p2 /boot ext4 rw,relatime 0 0`, `/dev/nvme0n1p1 /boot/efi vfat rw,relatime 0 0`, `/dev/sda1 ${join(media, "MOVE").replace(/ /g, "\\040")} exfat rw,nosuid,nodev,relatime 0 0`, "proc /proc proc rw 0 0", "tmpfs /tmp tmpfs rw 0 0"].join("\n");
  const lsblk = JSON.stringify({ blockdevices: [{ name: "nvme0n1", label: null, size: 1024209543168, rm: false, children: [{ name: "nvme0n1p1", label: "EFI", size: 629145600, rm: false }, { name: "nvme0n1p2", label: "boot", size: 1073741824, rm: false }, { name: "nvme0n1p3", label: "fedora", size: 1022505287680, rm: false }] }, { name: "sda", label: null, size: 62537072640, rm: true, children: [{ name: "sda1", label: "MOVE", size: 62535434240, rm: true }] }] });
  const sizes: Record<string, { size: number; free: number }> = { "/": { size: 1022505287680, free: 731906375680 }, "/boot": { size: 1023303680, free: 611319808 }, "/boot/efi": { size: 627900416, free: 601006080 }, [join(media, "MOVE")]: { size: 62535434240, free: 41204899840 } };
  return { home, user: "max", media: [media], mounts: () => mounts, lsblk: () => lsblk, statfs: (p) => sizes[p] ?? null, passwd: () => "root:x:0:0::/root:/bin/bash\nmax:x:1000:1000:Max:/home/max:/bin/bash\n", group: () => "root:x:0:\nmax:x:1000:\n", now: () => new Date(now) };
}
