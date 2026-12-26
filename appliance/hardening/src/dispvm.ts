// Disposable VMs for untrusted files, in the spirit of Qubes OS's DisposableVMs and "convert to trusted PDF"
// (https://doc.qubes-os.org/en/latest/user/how-to-guides/how-to-use-disposables.html,
//  https://github.com/QubesOS/qubes-app-linux-pdf-converter). An invoice, a PDF, an email attachment or a download is
// opened only inside a throwaway Firecracker microVM (the research sandbox's pinned Firecracker and jailer): no network
// device, no vsock, no host directory, nothing of the vault, the keys or the home folder. The file goes in on a
// read-only block device; the VM renders each page to raw RGB pixels (and the text layer to UTF-8) and writes them to a
// second, fixed-size block device; then it powers off and its whole jail is deleted. The host never parses the
// original again: it reads only width, height and pixels (and plain text) under hard limits, and builds a NEW PDF from
// the pixels alone. That PDF has no scripts, no links, no forms, no embedded files and no fonts, by construction.
//
// Trust boundary: everything the guest writes is hostile. parseOutput() is the only code that reads it, and it reads
// numbers and bytes, never structure (no PDF, no image format, no JSON from the guest beyond a fixed-size header).
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { z } from "zod";
import { closedVm, sharesFor } from "./windowShare.js";

export const DISPVM = {
  /** Where untrusted files wait for conversion (the inbox; anything else is refused). */
  inboxes: ["/var/lib/purser/dispvm/inbox", "/run/purser-dispvm/inbox"] as const,
  /** Where sanitized results are written (never read back by the VM). */
  outbox: "/var/lib/purser/dispvm/out",
  /** The jailer's chroot base: one directory per run, deleted after. */
  jail: "/run/purser-dispvm/jail",
  /** The VM image, read-only in /usr (verity). */
  vm: "/usr/lib/purser/dispvm/vm",
  bin: "/usr/lib/purser/dispvm/bin",
} as const;

/** Never an input, whatever a symlink or a ".." says: the vault, the keys, the home folders, the configuration. */
export const FORBIDDEN = [
  "/home", "/root", "/etc", "/boot", "/efi", "/usr", "/proc", "/sys", "/dev",
  "/var/lib/purser/vault", "/var/lib/purser/notary", "/var/lib/purser/admin", "/var/lib/purser/settings",
  "/var/lib/systemd", "/var/lib/purser-sandbox", "/run/credentials", "/run/purser",
] as const;

export const LIMITS = {
  inputBytes: 32 * 1024 * 1024,
  pages: 50,
  side: 5000,
  /** All pages together (RGB, 3 bytes a pixel): 50 A4 pages at 100 dpi fit. */
  pixelBytes: 200 * 1024 * 1024,
  textBytes: 1024 * 1024,
  /** The output block device the guest writes (fixed; anything beyond the declared content is ignored). */
  outputDevice: 256 * 1024 * 1024,
  header: 4096,
  dpi: 100,
  vcpus: 1,
  memoryMib: 1024,
  seconds: 60,
} as const;

export type Kind = "pdf" | "png" | "jpeg";
const MAGIC: [Kind, number[]][] = [["pdf", [0x25, 0x50, 0x44, 0x46, 0x2d]], ["png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]], ["jpeg", [0xff, 0xd8, 0xff]]];
export function kindOf(head: Uint8Array): Kind | null {
  for (const [k, m] of MAGIC) if (m.every((b, i) => head[i] === b)) return k;
  return null;
}

export type Admit = { ok: true; real: string; size: number; kind: Kind } | { ok: false; code: "not_absolute" | "outside_inbox" | "forbidden" | "symlink" | "not_file" | "too_large" | "empty" | "unknown_type" | "missing"; reason: string };

const inside = (child: string, parent: string) => { const r = relative(parent, child); return r === "" || (!r.startsWith("..") && !isAbsolute(r) && !r.split(sep).includes("..")); };

/**
 * The only way a host path reaches a DispVM: absolute, a regular file (not a symlink, and no symlink on the way that
 * leads elsewhere), inside one of the inboxes after resolving, never under a forbidden path, at most LIMITS.inputBytes,
 * and a PDF, PNG or JPEG by its first bytes. `root` prefixes every path (tests); "" on the device.
 */
export function admitInput(path: string, o: { root?: string; inboxes?: readonly string[] } = {}): Admit {
  const root = o.root ?? "";
  const inboxes = o.inboxes ?? DISPVM.inboxes;
  if (!isAbsolute(path)) return { ok: false, code: "not_absolute", reason: "an input is an absolute path" };
  const host = join(root, path);
  if (!existsSync(host)) return { ok: false, code: "missing", reason: "no such file" };
  if (lstatSync(host).isSymbolicLink()) return { ok: false, code: "symlink", reason: "a symbolic link is never followed into a DispVM" };
  let real: string;
  try { real = realpathSync(host); } catch { return { ok: false, code: "missing", reason: "the path does not resolve" }; }
  const logical = root ? `/${relative(realpathSync(root), real).split(sep).join("/")}` : real;
  if (FORBIDDEN.some((f) => inside(logical, f)) && !inboxes.some((i) => inside(logical, i))) return { ok: false, code: "forbidden", reason: `${logical} is under a protected path: refused` };
  if (!inboxes.some((i) => inside(logical, i) && logical !== i)) return { ok: false, code: "outside_inbox", reason: `only files in ${inboxes.join(" or ")} open in a DispVM` };
  const st = statSync(real);
  if (!st.isFile()) return { ok: false, code: "not_file", reason: "not a regular file" };
  if (st.size === 0) return { ok: false, code: "empty", reason: "the file is empty" };
  if (st.size > LIMITS.inputBytes) return { ok: false, code: "too_large", reason: `over ${LIMITS.inputBytes / 1024 / 1024} MiB` };
  const fd = openSync(real, "r");
  const head = Buffer.alloc(8);
  try { readSync(fd, head, 0, 8, 0); } finally { closeSync(fd); }
  const kind = kindOf(head);
  if (!kind) return { ok: false, code: "unknown_type", reason: "only PDF, PNG and JPEG are converted" };
  return { ok: true, real, size: st.size, kind };
}

/** The input block device: a 4 KiB header line, then the file's bytes. The guest reads it; it never writes it. */
export function inputImage(kind: Kind, bytes: Uint8Array): Buffer {
  const head = Buffer.alloc(LIMITS.header);
  head.write(`PURSER-DISPVM-IN1 ${kind} ${bytes.length}\n`, "latin1");
  const pad = (LIMITS.header - (bytes.length % LIMITS.header)) % LIMITS.header;
  return Buffer.concat([head, Buffer.from(bytes), Buffer.alloc(pad)]);
}

/**
 * The Firecracker configuration of one DispVM (firecracker --config-file, --no-api). Exactly three drives, all inside
 * the jail; no network interface; no vsock (the output disk is the only way out); one vCPU, no SMT. Paths are the
 * jail's own ("/x" is <jail>/<id>/root/x on the host).
 */
export function vmSpec(o: { vcpus?: number; memoryMib?: number } = {}) {
  return {
    "boot-source": { kernel_image_path: "/vmlinux", boot_args: "console=ttyS0 reboot=k panic=1 pci=off ro quiet init=/usr/lib/purser-dispvm/init" },
    drives: [
      { drive_id: "rootfs", path_on_host: "/rootfs.erofs", is_root_device: true, is_read_only: true },
      { drive_id: "input", path_on_host: "/input.img", is_root_device: false, is_read_only: true },
      { drive_id: "output", path_on_host: "/output.img", is_root_device: false, is_read_only: false },
    ],
    "machine-config": { vcpu_count: o.vcpus ?? LIMITS.vcpus, mem_size_mib: o.memoryMib ?? LIMITS.memoryMib, smt: false },
    "network-interfaces": [] as never[],
  };
}

/** The guest's output header (the first 4 KiB of the output device): fixed fields, parsed strictly. */
const OutHeader = z.object({ v: z.literal(1), pages: z.number().int().min(0).max(LIMITS.pages), text_bytes: z.number().int().min(0).max(LIMITS.textBytes), error: z.string().max(200).optional() }).strict();
export interface Page { width: number; height: number; rgb: Buffer }
export type Output = { ok: true; pages: Page[]; text: string } | { ok: false; code: "bad_magic" | "bad_header" | "guest_error" | "bad_page" | "too_large" | "truncated"; reason: string };

const OUT_MAGIC = "PURSER-DISPVM-OUT1\n";

/** Read what the guest wrote. Numbers and bytes only; every bound checked before any allocation. */
export function parseOutput(dev: Buffer): Output {
  if (dev.length < LIMITS.header || dev.subarray(0, OUT_MAGIC.length).toString("latin1") !== OUT_MAGIC) return { ok: false, code: "bad_magic", reason: "the VM wrote no result" };
  const raw = dev.subarray(OUT_MAGIC.length, LIMITS.header);
  const end = raw.indexOf(0x0a);
  if (end < 0) return { ok: false, code: "bad_header", reason: "the result header is not one line" };
  let h: z.infer<typeof OutHeader>;
  try { h = OutHeader.parse(JSON.parse(raw.subarray(0, end).toString("utf8"))); } catch { return { ok: false, code: "bad_header", reason: "the result header is not what a DispVM writes" }; }
  if (h.error !== undefined) return { ok: false, code: "guest_error", reason: `the file could not be rendered: ${h.error.replace(/[^\x20-\x7e]/g, "?").slice(0, 120)}` };
  let at = LIMITS.header;
  if (at + h.text_bytes > dev.length) return { ok: false, code: "truncated", reason: "the text runs past the device" };
  const text = sanitizeText(dev.subarray(at, at + h.text_bytes));
  at += h.text_bytes;
  const pages: Page[] = [];
  let total = 0;
  for (let i = 0; i < h.pages; i++) {
    if (at + 8 > dev.length) return { ok: false, code: "truncated", reason: `page ${i + 1} is missing` };
    const width = dev.readUInt32BE(at), height = dev.readUInt32BE(at + 4);
    if (width < 1 || height < 1 || width > LIMITS.side || height > LIMITS.side) return { ok: false, code: "bad_page", reason: `page ${i + 1} is ${width} x ${height}: over ${LIMITS.side}` };
    const n = width * height * 3;
    total += n;
    if (total > LIMITS.pixelBytes) return { ok: false, code: "too_large", reason: "the pages are larger than allowed" };
    if (at + 8 + n > dev.length) return { ok: false, code: "truncated", reason: `page ${i + 1} is cut short` };
    pages.push({ width, height, rgb: Buffer.from(dev.subarray(at + 8, at + 8 + n)) });
    at += 8 + n;
  }
  return { ok: true, pages, text };
}

/**
 * Text from a DispVM is data: valid UTF-8 only (anything else replaced), NFC, no control characters but newline and
 * tab, no bidirectional overrides or zero-width characters (the tricks that hide an instruction or swap an IBAN's
 * digits on screen), at most LIMITS.textBytes.
 */
export function sanitizeText(bytes: Uint8Array): string {
  const s = new TextDecoder("utf-8", { fatal: false }).decode(bytes).normalize("NFC");
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]/g, "").slice(0, LIMITS.textBytes);
}

/** Points for a page rendered at `dpi`: the new PDF has the original's page size. */
const pt = (px: number, dpi: number) => Math.round((px * 72 * 100) / dpi) / 100;

/**
 * A new PDF from pixels alone: per page one RGB image (8 bits, Flate) drawn full-page, nothing else. No /Names, no
 * /OpenAction, no /AA, no /Annots, no /AcroForm, no fonts, no JavaScript, no embedded files, no object streams.
 */
export function pagesToPdf(pages: readonly Page[], dpi: number = LIMITS.dpi): Buffer {
  if (pages.length === 0) throw new Error("no pages");
  const objs: Buffer[] = [];
  const add = (b: Buffer | string) => { objs.push(typeof b === "string" ? Buffer.from(b, "latin1") : b); return objs.length; };
  const catalog = add(""); const pagesObj = add("");
  const kids: number[] = [];
  for (const p of pages) {
    const data = deflateSync(p.rgb, { level: 6 });
    const img = add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]));
    const w = pt(p.width, dpi), h = pt(p.height, dpi);
    const content = Buffer.from(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`, "latin1");
    const c = add(Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`, "latin1"), content, Buffer.from("\nendstream", "latin1")]));
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  objs[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`, "latin1");
  objs[pagesObj - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`, "latin1");
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let len = parts[0]!.length;
  objs.forEach((o, i) => {
    offsets.push(len);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, "latin1"), o, Buffer.from("\nendobj\n", "latin1")]);
    parts.push(b); len += b.length;
  });
  const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${len}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}

/** One page as a PNG (RGB, 8 bits): the "rendered to images" result. */
export function pageToPng(p: Page): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const t = Buffer.concat([Buffer.from(type, "latin1"), data]); const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(t)); return Buffer.concat([l, t, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(p.width, 0); ihdr.writeUInt32BE(p.height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const stride = p.width * 3; const raw = Buffer.alloc((stride + 1) * p.height);
  for (let y = 0; y < p.height; y++) p.rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** PDF names that carry behaviour (scripts, links, launches, forms, attachments, rich media, incremental tricks). */
export const ACTIVE = ["/JavaScript", "/JS", "/URI", "/Launch", "/EmbeddedFile", "/EmbeddedFiles", "/OpenAction", "/AA", "/RichMedia", "/XFA", "/AcroForm",
  "/SubmitForm", "/ImportData", "/GoToR", "/GoToE", "/Annots", "/Names", "/ObjStm", "/Encrypt", "/Font", "/Movie", "/Sound"] as const;

/**
 * Every active name in a PDF: in its bytes, and in every Flate stream it holds once inflated (bounded). Used on our
 * own output (it must find none) and, in the tests, on the hostile inputs (it must find them).
 */
export function activeContent(pdf: Uint8Array, maxInflated = 64 * 1024 * 1024): string[] {
  const found = new Set<string>();
  const scan = (s: string) => { for (const n of ACTIVE) if (new RegExp(`${n.replace("/", "\\/")}(?![A-Za-z0-9])`).test(s)) found.add(n); };
  const buf = Buffer.from(pdf);
  scan(buf.toString("latin1").replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))));
  let budget = maxInflated;
  const re = /stream\r?\n/g;
  const text = buf.toString("latin1");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index + m[0].length;
    const end = text.indexOf("endstream", start);
    if (end < 0) break;
    try { const out = inflateSync(buf.subarray(start, end), { maxOutputLength: Math.max(1, budget) }); budget -= out.length; if (out.length < 4 * 1024 * 1024) scan(out.toString("latin1")); } catch { /* not Flate, or over budget */ }
  }
  return [...found].sort();
}

export interface RunEnv {
  run: (cmd: string[]) => { status: number | null; stdout: string; stderr: string };
  /** Starts the VM for `id` and waits for it to power off; on the device: systemctl start --wait purser-dispvm@<id>. */
  bootAndWait: (id: string, jailRoot: string) => { ok: boolean; reason?: string };
  now: () => number;
  log: (e: Record<string, unknown>) => void;
}

export type Converted = { ok: true; id: string; pdf: Buffer; pngs: Buffer[]; text: string; pages: number } | { ok: false; id: string; code: string; reason: string };

/**
 * One conversion, start to end: admit the input, make a fresh jail (input.img, an empty output.img, the VM config),
 * boot the VM and wait (it powers itself off; the unit's RuntimeMaxSec kills it otherwise), parse the output device,
 * build the safe PDF and the page images, and delete the jail whatever happened.
 */
export function convert(path: string, env: RunEnv, o: { root?: string; jail?: string; inboxes?: readonly string[]; /** What the caller wants shared: nothing can be (./windowShare.ts); asking for it stops the start. */ share?: unknown } = {}): Converted {
  sharesFor("document", o.share);
  const id = randomBytes(8).toString("hex");
  const admit = admitInput(path, { root: o.root, inboxes: o.inboxes });
  if (!admit.ok) { env.log({ event: "dispvm.refused", code: admit.code }); return { ok: false, id, code: admit.code, reason: admit.reason }; }
  const jailRoot = join(o.root ?? "", o.jail ?? DISPVM.jail, "firecracker", id, "root");
  try {
    mkdirSync(jailRoot, { recursive: true, mode: 0o750 });
    writeFileSync(join(jailRoot, "input.img"), inputImage(admit.kind, readFileSync(admit.real)), { mode: 0o440 });
    writeFileSync(join(jailRoot, "output.img"), Buffer.alloc(0), { mode: 0o660 });
    env.run(["truncate", "-s", String(LIMITS.outputDevice), join(jailRoot, "output.img")]);
    writeFileSync(join(jailRoot, "vm-config.json"), `${JSON.stringify(closedVm(vmSpec()))}\n`, { mode: 0o440 });
    const booted = env.bootAndWait(id, jailRoot);
    if (!booted.ok) return { ok: false, id, code: "vm_failed", reason: booted.reason ?? "the DispVM did not finish" };
    const out = parseOutput(readFileSync(join(jailRoot, "output.img")));
    if (!out.ok) { env.log({ event: "dispvm.refused", code: out.code }); return { ok: false, id, code: out.code, reason: out.reason }; }
    if (out.pages.length === 0) return { ok: false, id, code: "no_pages", reason: "the file has no page" };
    const pdf = pagesToPdf(out.pages);
    const left = activeContent(pdf);
    if (left.length) return { ok: false, id, code: "active_content", reason: `the rebuilt PDF holds ${left.join(", ")}: refused` };
    env.log({ event: "dispvm.converted", pages: out.pages.length, kind: admit.kind, bytes_in: admit.size, bytes_out: pdf.length });
    return { ok: true, id, pdf, pngs: out.pages.map(pageToPng), text: out.text, pages: out.pages.length };
  } finally {
    rmSync(dirname(jailRoot), { recursive: true, force: true });
  }
}

/** The device's runner: the systemd template unit does the jailer, the limits and the cleanup (purser-dispvm@.service). */
export const deviceBoot = (run: RunEnv["run"]) => (id: string): { ok: boolean; reason?: string } => {
  const r = run(["systemctl", "start", "--wait", `purser-dispvm@${id}.service`]);
  return r.status === 0 ? { ok: true } : { ok: false, reason: "the DispVM unit failed or timed out" };
};
