/**
 * Purser Files' explorer (FILES.md): the user's own files, beside the sealed vault. The home folders, Purser's folders
 * under ~/Purser, the user's drives (from /proc/mounts and lsblk) and the desktop's trash (freedesktop.org's
 * ~/.local/share/Trash): list, search, preview, details, a SHA-256 on demand, a new folder, a new name, the trash and
 * back. Confined:
 *
 *   - Only inside the user's home, or read-only on the user's own removable drives (/run/media/<user>): every path is
 *     absolute, has no "." or ".." segment and no control character, and its real path (symlinks resolved) must stay
 *     inside. A link that leads out is listed as a link and never followed.
 *   - Changes (a folder, a name, the trash) only inside the home; the last part of a path is never followed, so a
 *     rename or a trash moves the link, never what it points at.
 *   - Keys and sealed stores are never opened here (SEALED): ~/.ssh, ~/.gnupg, Purser's keys and sealed folders, the
 *     browsers' profiles. They are listed, marked, and refused.
 *   - Nothing runs, nothing is rendered as markup: text comes back as text, an image only as PNG, JPEG, GIF or WebP
 *     bytes (by their magic number, the page decodes them into a canvas: no URL, no SVG), a PDF as its metadata.
 * Every refusal throws with a sentence that says why; the desk returns it as the answer.
 */
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statfsSync, statSync, writeFileSync, type Stats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";

/** Paths under the home that are never opened, renamed or moved here (keys, sealed stores, browser profiles). */
export const SEALED = [".ssh", ".gnupg", ".pki", ".password-store", ".local/share/keyrings", ".local/share/purser", ".config/purser", ".config/credstore", ".config/credstore.encrypted", ".mozilla", ".config/chromium", ".config/google-chrome", "Purser/Files", "Purser/Passwords"] as const;
export const LIMITS = { entries: 5000, visit: 20000, results: 500, depth: 12, text: 256 * 1024, image: 10 * 1024 * 1024, hash: 2 * 1024 * 1024 * 1024, trash: 200 } as const;

export class Refused extends Error {}
const no = (why: string): never => { throw new Refused(why); };

const PathIn = z.string().min(1).max(4096);
/** A file or folder name: one part of a path, never a path, never "." or "..", at most 255 bytes. */
export const FileName = z.string().min(1).max(255)
  .refine((n) => !/[/\0]/.test(n) && ![...n].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127), "a name, not a path")
  .refine((n) => n !== "." && n !== "..", "not . or ..")
  .refine((n) => Buffer.byteLength(n) <= 255, "at most 255 bytes");

/** An absolute path as text, checked before anything touches the disk: no "." or ".." part, no control character. */
export function checkPath(p: unknown): string {
  const s = PathIn.safeParse(p); if (!s.success) return no("Not a path.");
  const v = s.data;
  if (!v.startsWith("/")) return no("Not an absolute path.");
  if ([...v].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return no("A path with a control character is refused.");
  const parts = v.split("/").filter(Boolean);
  if (parts.some((x) => x === ".." || x === ".")) return no("A path with . or .. is refused: name the folder itself.");
  return "/" + parts.join("/");
}
const under = (p: string, root: string) => p === root || p.startsWith(root.endsWith("/") ? root : root + "/");

const TYPES: Record<string, string> = { pdf: "PDF", md: "Markdown", txt: "Text", log: "Log", csv: "CSV", tsv: "CSV", json: "JSON", jsonl: "JSON", yaml: "YAML", yml: "YAML", toml: "TOML", xml: "XML", html: "HTML", svg: "SVG image", png: "PNG image", jpg: "JPEG image", jpeg: "JPEG image", gif: "GIF image", webp: "WebP image", docx: "Word", odt: "Document", xlsx: "Excel", ods: "Sheet", pptx: "PowerPoint", odp: "Slides", zip: "Archive", gz: "Archive", tar: "Archive", xz: "Archive", zst: "Archive", "7z": "Archive", iso: "Disk image", mp3: "Audio", flac: "Audio", ogg: "Audio", wav: "Audio", mp4: "Video", mkv: "Video", webm: "Video", ts: "TypeScript", js: "JavaScript", py: "Python", sh: "Shell script", rs: "Rust", go: "Go", sql: "SQL", sha256: "Checksum", sig: "Signature", pem: "Certificate", desktop: "Launcher" };
export const typeOf = (name: string, kind: Entry["kind"]) => kind === "dir" ? "Folder" : kind === "link" ? "Link" : TYPES[(/\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1] ?? "").toLowerCase()] ?? "File";
/** The permission bits as ls shows them: drwxr-x--- */
export function modeString(st: Pick<Stats, "mode" | "isDirectory" | "isSymbolicLink">): string {
  const m = st.mode, t = st.isSymbolicLink() ? "l" : st.isDirectory() ? "d" : "-";
  const r = (b: number, s: number, x: string) => (m & b ? "r" : "-") + (m & (b >> 1) ? "w" : "-") + (m & s ? (m & (b >> 2) ? x : x.toUpperCase()) : m & (b >> 2) ? "x" : "-");
  return t + r(0o400, 0o4000, "s") + r(0o40, 0o2000, "s") + r(0o4, 0o1000, "t");
}

export interface Entry { name: string; path: string; kind: "dir" | "file" | "link" | "other"; size: number; mtime: string; type: string; mode: string; hidden: boolean; sealed: boolean; escapes?: boolean; target?: "dir" | "file"; trashed?: { from: string; at: string } }
export interface Drive { dev: string; mount: string; fs: string; label: string | null; size: number | null; free: number | null; removable: boolean; readOnly: boolean; browsable: boolean }

export interface ExplorerOpts {
  home: string; user: string;
  /** Read-only roots for the user's removable drives (default /run/media/<user> and /media/<user>). */
  media?: string[];
  mounts?: () => string; lsblk?: () => string | null; statfs?: (p: string) => { size: number; free: number } | null;
  passwd?: () => string; group?: () => string; now?: () => Date;
}

/** /proc/mounts: the block devices and where they are, each device once (its shortest mount point), \040 unescaped. */
export function parseMounts(text: string): { dev: string; mount: string; fs: string; ro: boolean }[] {
  const un = (s: string) => s.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
  const by = new Map<string, { dev: string; mount: string; fs: string; ro: boolean }>();
  for (const l of text.split("\n")) {
    const f = l.trim().split(/\s+/); if (f.length < 4) continue;
    const dev = un(f[0]!), mount = un(f[1]!), fs = f[2]!, ro = f[3]!.split(",").includes("ro");
    if (!dev.startsWith("/dev/") || /^\/dev\/(loop|zram|ram)/.test(dev) || /^\/(proc|sys|dev)(\/|$)/.test(mount)) continue;
    const old = by.get(dev); if (!old || mount.length < old.mount.length) by.set(dev, { dev, mount, fs, ro });
  }
  return [...by.values()].sort((a, b) => a.mount.localeCompare(b.mount));
}
interface Blk { name?: string; label?: string | null; size?: number | string | null; rm?: boolean | string | number | null; children?: Blk[] }
/** lsblk -J -b -o NAME,LABEL,SIZE,RM: label, size and removable for each /dev/<name>. */
export function parseLsblk(json: string | null): Map<string, { label: string | null; size: number | null; removable: boolean }> {
  const m = new Map<string, { label: string | null; size: number | null; removable: boolean }>();
  if (!json) return m;
  let v: { blockdevices?: Blk[] }; try { v = JSON.parse(json) as { blockdevices?: Blk[] }; } catch { return m; }
  const walk = (xs: Blk[] | undefined, rm: boolean) => { for (const b of xs ?? []) { if (typeof b.name !== "string") continue; const r = rm || b.rm === true || b.rm === "1" || b.rm === 1; const n = Number(b.size); m.set(`/dev/${b.name}`, { label: typeof b.label === "string" ? b.label.slice(0, 64) : null, size: Number.isFinite(n) && n > 0 ? n : null, removable: r }); walk(b.children, r); } };
  walk(v.blockdevices, false);
  return m;
}

/** Image bytes by their magic number, with the size the header states: PNG, JPEG, GIF, WebP; anything else is not an image here. */
export function sniffImage(b: Uint8Array): { mime: string; width: number | null; height: number | null } | null {
  const u = (i: number) => b[i] ?? 0, be16 = (i: number) => (u(i) << 8) | u(i + 1), le16 = (i: number) => u(i) | (u(i + 1) << 8), be32 = (i: number) => ((u(i) << 24) >>> 0) + (u(i + 1) << 16) + (u(i + 2) << 8) + u(i + 3);
  if (b.length >= 24 && u(0) === 0x89 && u(1) === 0x50 && u(2) === 0x4e && u(3) === 0x47 && u(4) === 0x0d && u(5) === 0x0a && u(6) === 0x1a && u(7) === 0x0a) return { mime: "image/png", width: be32(16), height: be32(20) };
  if (b.length >= 10 && u(0) === 0x47 && u(1) === 0x49 && u(2) === 0x46 && u(3) === 0x38 && (u(4) === 0x37 || u(4) === 0x39) && u(5) === 0x61) return { mime: "image/gif", width: le16(6), height: le16(8) };
  if (b.length >= 4 && u(0) === 0xff && u(1) === 0xd8 && u(2) === 0xff) {
    let i = 2, w: number | null = null, h: number | null = null;
    while (i + 9 < b.length) { if (u(i) !== 0xff) { i++; continue; } const mk = u(i + 1), len = be16(i + 2); if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) { h = be16(i + 5); w = be16(i + 7); break; } if (mk === 0xd8 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7)) { i += 2; continue; } i += 2 + len; }
    return { mime: "image/jpeg", width: w, height: h };
  }
  if (b.length >= 30 && String.fromCharCode(u(0), u(1), u(2), u(3)) === "RIFF" && String.fromCharCode(u(8), u(9), u(10), u(11)) === "WEBP") {
    const c = String.fromCharCode(u(12), u(13), u(14), u(15));
    if (c === "VP8X") return { mime: "image/webp", width: 1 + (u(24) | (u(25) << 8) | (u(26) << 16)), height: 1 + (u(27) | (u(28) << 8) | (u(29) << 16)) };
    if (c === "VP8 ") return { mime: "image/webp", width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
    if (c === "VP8L") { const x = u(21) | (u(22) << 8) | (u(23) << 16) | (u(24) << 24); return { mime: "image/webp", width: (x & 0x3fff) + 1, height: ((x >>> 14) & 0x3fff) + 1 }; }
    return { mime: "image/webp", width: null, height: null };
  }
  return null;
}
/** A PDF's metadata, read as bytes (latin1), never rendered: version, pages, title and the like, and what it carries. */
export function pdfMeta(b: Buffer): { version: string | null; pages: number | null; encrypted: boolean; javascript: boolean; attachments: boolean; forms: boolean; info: Record<string, string> } {
  const s = b.toString("latin1");
  const str = (k: string) => { const m = new RegExp(`/${k}\\s*\\(((?:\\\\.|[^\\\\)]){0,300})\\)`).exec(s); return m ? m[1]!.replace(/\\([()\\])/g, "$1").replace(/[^\x20-\x7e\u00a0-\u00ff]/g, "").trim().slice(0, 200) : null; };
  const info: Record<string, string> = {};
  for (const k of ["Title", "Author", "Subject", "Creator", "Producer", "CreationDate", "ModDate"]) { const v = str(k); if (v) info[k] = v; }
  const pages = (s.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
  return { version: /^%PDF-(\d\.\d)/.exec(s)?.[1] ?? null, pages: pages || null, encrypted: /\/Encrypt\b/.test(s), javascript: /\/(JavaScript|JS)\b/.test(s), attachments: /\/EmbeddedFiles?\b/.test(s), forms: /\/AcroForm\b/.test(s), info };
}
const isUtf8Text = (b: Uint8Array) => { if (b.subarray(0, 8192).includes(0)) return false; try { new TextDecoder("utf-8", { fatal: true }).decode(b.length > LIMITS.text ? b.subarray(0, LIMITS.text - 4) : b); return true; } catch { return false; } };
/** The freedesktop.org trash's Path= value: each part percent-encoded, the slashes kept. */
const trashPath = (p: string) => p.split("/").map((x) => encodeURIComponent(x)).join("/");
const pad = (n: number) => String(n).padStart(2, "0");
const localStamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export function explorer(o: ExplorerOpts) {
  const now = o.now ?? (() => new Date());
  const real = (p: string) => { try { return realpathSync(p); } catch { return null; } };
  const homeLex = checkPath(o.home), homeReal = real(homeLex) ?? homeLex;
  const mediaLex = (o.media ?? [`/run/media/${o.user}`, `/media/${o.user}`]).map((m) => checkPath(m));
  const media = () => mediaLex.map((m) => [m, real(m)] as const).filter((x): x is readonly [string, string] => x[1] !== null);
  const trashDir = join(homeReal, ".local/share/Trash"), trashFiles = join(trashDir, "files"), trashInfo = join(trashDir, "info");
  const sealedReal = SEALED.map((s) => join(homeReal, s));
  const sealed = (r: string) => sealedReal.some((s) => under(r, s));
  const names = (text: () => string) => { let m: Map<number, string> | null = null; return (id: number) => { if (!m) { m = new Map(); try { for (const l of text().split("\n")) { const f = l.split(":"); if (f.length > 2 && /^\d+$/.test(f[2]!)) m.set(Number(f[2]), f[0]!.slice(0, 32)); } } catch { /* no names */ } } return m.get(id) ?? null; }; };
  const userName = names(o.passwd ?? (() => readFileSync("/etc/passwd", "utf8"))), groupName = names(o.group ?? (() => readFileSync("/etc/group", "utf8")));
  /** Which root a real path is in: the home (read and write) or a drive (read only). */
  const rootOf = (r: string): { lex: string; real: string; write: boolean } | null => {
    if (under(r, homeReal)) return { lex: homeLex, real: homeReal, write: true };
    for (const [l, m] of media()) if (under(r, m)) return { lex: l, real: m, write: false };
    return null;
  };
  /** The lexical path's root: the home or a drive, by its text (before any link is followed). */
  const lexRoot = (p: string) => under(p, homeLex) ? homeLex : under(p, homeReal) ? homeReal : media().map((m) => under(p, m[0]) ? m[0] : under(p, m[1]) ? m[1] : null).find((x) => x) ?? null;
  /** An existing path, followed to its real place: refused outside the roots and in a sealed place. */
  const resolve = (p: unknown) => {
    const lex = checkPath(p);
    if (!lexRoot(lex)) return no("Outside your home and your drives: not opened here.");
    const r = real(lex); if (!r) return no("No such file or folder.");
    const root = rootOf(r); if (!root) return no("A link that leads outside your home is not followed.");
    if (sealed(r)) return no("Keys and sealed stores are not opened here.");
    return { lex, real: r, root, st: statSync(r) };
  };
  /** An entry to change (rename, trash): its folder followed, its own name not; only in the home. */
  const entry = (p: unknown) => {
    const lex = checkPath(p);
    if (!lexRoot(lex)) return no("Outside your home: not changed here.");
    const parent = real(dirname(lex)); if (!parent) return no("No such folder.");
    const root = rootOf(parent); if (!root) return no("A link that leads outside your home is not followed.");
    if (!root.write) return no("Drives are read-only here: copy the file into your home first.");
    const name = FileName.parse(basename(lex)), at = join(parent, name);
    let st: Stats; try { st = lstatSync(at); } catch { return no("No such file or folder."); }
    if (sealed(at)) return no("Keys and sealed stores are not changed here.");
    if (at === homeReal || [trashDir, trashFiles, trashInfo, join(homeReal, ".local"), join(homeReal, ".local/share"), join(homeReal, "Purser")].includes(at)) return no("That folder stays where it is.");
    return { lex, at, parent, name, st };
  };
  const toEntry = (dirLex: string, dirReal: string, name: string): Entry | null => {
    let st: Stats; try { st = lstatSync(join(dirReal, name)); } catch { return null; }
    const at = join(dirReal, name), kind: Entry["kind"] = st.isSymbolicLink() ? "link" : st.isDirectory() ? "dir" : st.isFile() ? "file" : "other";
    const e: Entry = { name, path: join(dirLex, name), kind, size: kind === "file" ? st.size : 0, mtime: st.mtime.toISOString(), type: typeOf(name, kind), mode: modeString(st), hidden: name.startsWith("."), sealed: sealed(at) };
    if (kind === "link") { const r = real(at); if (!r || !rootOf(r) || sealed(r)) e.escapes = true; else { try { const t = statSync(r); e.target = t.isDirectory() ? "dir" : "file"; e.size = t.isFile() ? t.size : 0; e.type = t.isDirectory() ? "Link to a folder" : typeOf(name, "file"); } catch { e.escapes = true; } } }
    return e;
  };
  const crumbs = (lex: string) => {
    const root = lexRoot(lex) ?? homeLex, base = root === homeLex || root === homeReal ? "Home" : basename(root);
    const out = [{ name: base, path: root }]; let cur = root;
    for (const part of lex.slice(root.length).split("/").filter(Boolean)) { cur = join(cur, part); out.push({ name: part, path: cur }); }
    return out;
  };
  const readInfo = (name: string) => { try { const t = readFileSync(join(trashInfo, `${name}.trashinfo`), "utf8"); const p = /^Path=(.*)$/m.exec(t)?.[1], d = /^DeletionDate=(.*)$/m.exec(t)?.[1]; return p ? { from: decodeURIComponent(p), at: d ?? "" } : null; } catch { return null; } };
  const openFile = (r: string) => {
    const fd = openSync(r, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
    const st = fstatSync(fd); if (!st.isFile()) { closeSync(fd); return no("Not a file."); }
    return { fd, st };
  };
  const head = (fd: number, n: number) => { const b = Buffer.alloc(n); let got = 0; while (got < n) { const k = readSync(fd, b, got, n - got, got); if (!k) break; got += k; } return b.subarray(0, got); };

  return {
    home: homeLex,
    roots() {
      const dir = (rel: string, label: string) => { const p = rel ? join(homeLex, rel) : homeLex; let ok = false; try { ok = statSync(p).isDirectory(); } catch { /* not there */ } return { label, path: p, exists: ok }; };
      const blk = parseLsblk((o.lsblk ?? (() => null))()), fsz = o.statfs ?? ((p: string) => { try { const s = statfsSync(p); return { size: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch { return null; } });
      let mounts: ReturnType<typeof parseMounts> = []; try { mounts = parseMounts((o.mounts ?? (() => readFileSync("/proc/mounts", "utf8")))()); } catch { /* none read */ }
      const drives: Drive[] = mounts.map((m) => { const b = blk.get(m.dev), f = fsz(m.mount), r = real(m.mount); return { dev: m.dev, mount: m.mount, fs: m.fs, label: b?.label ?? null, size: f?.size ?? b?.size ?? null, free: f?.free ?? null, removable: b?.removable ?? false, readOnly: m.ro, browsable: !!r && !!rootOf(r) }; });
      let trashCount = 0; try { trashCount = readdirSync(trashFiles).length; } catch { /* empty */ }
      return {
        home: homeLex,
        places: [dir("", "Home"), dir("Desktop", "Desktop"), dir("Documents", "Documents"), dir("Downloads", "Downloads"), dir("Pictures", "Pictures"), dir("Music", "Music"), dir("Videos", "Videos")].filter((x, i) => i === 0 || x.exists),
        purser: [dir("Purser", "Purser"), dir("Purser/Knowledge", "Knowledge"), dir("Purser/Office", "Office"), dir("Purser/Exports", "Exports"), dir("Purser/Repository", "Repository"), dir("Windows", "From Windows")].filter((x) => x.exists),
        drives, trash: { path: join(homeLex, ".local/share/Trash/files"), count: trashCount },
      };
    },
    list(body: unknown) {
      const b = z.object({ path: z.string().optional(), hidden: z.boolean().default(false) }).parse(body ?? {});
      const d = resolve(b.path ?? homeLex); if (!d.st.isDirectory()) return no("Not a folder.");
      const all = readdirSync(d.real), inTrash = d.real === trashFiles;
      const entries = all.filter((n) => b.hidden || !n.startsWith(".")).slice(0, LIMITS.entries).map((n) => toEntry(d.lex, d.real, n)).filter((e): e is Entry => e !== null);
      if (inTrash) for (const e of entries) { const i = readInfo(e.name); if (i) e.trashed = i; }
      return { path: d.lex, crumbs: crumbs(d.lex), writable: d.root.write && !inTrash, trash: inTrash, entries, total: all.length, truncated: all.length > LIMITS.entries, hiddenCount: all.filter((n) => n.startsWith(".")).length };
    },
    search(body: unknown) {
      const b = z.object({ path: z.string().optional(), q: z.string().trim().min(1).max(100), recursive: z.boolean().default(true), hidden: z.boolean().default(false) }).parse(body ?? {});
      const d = resolve(b.path ?? homeLex); if (!d.st.isDirectory()) return no("Not a folder.");
      const q = b.q.toLowerCase(), results: (Entry & { folder: string })[] = []; let visited = 0, capped: string | null = null;
      const queue: [string, string, number][] = [[d.lex, d.real, 0]];
      while (queue.length && !capped) {
        const [lex, r, depth] = queue.shift()!;
        let names: string[]; try { names = readdirSync(r); } catch { continue; }
        for (const n of names) {
          if (++visited > LIMITS.visit) { capped = `stopped after ${LIMITS.visit.toLocaleString("en")} entries`; break; }
          if (!b.hidden && n.startsWith(".")) continue;
          const at = join(r, n); if (sealed(at)) continue;
          let st: Stats; try { st = lstatSync(at); } catch { continue; }
          if (n.toLowerCase().includes(q)) { const e = toEntry(lex, r, n); if (e) results.push({ ...e, folder: lex }); if (results.length >= LIMITS.results) { capped = `the first ${LIMITS.results} matches`; break; } }
          if (b.recursive && st.isDirectory() && depth < LIMITS.depth) queue.push([join(lex, n), at, depth + 1]);
        }
      }
      return { path: d.lex, q: b.q, recursive: b.recursive, results, visited: Math.min(visited, LIMITS.visit), capped };
    },
    stat(body: unknown) {
      const b = z.object({ path: z.string(), hash: z.boolean().default(false) }).parse(body ?? {});
      const lex = checkPath(b.path), parent = real(dirname(lex));
      if (!parent || !rootOf(parent) || !lexRoot(lex)) return no("Outside your home and your drives: not opened here.");
      const at = join(parent, FileName.parse(basename(lex)));
      if (sealed(at)) return no("Keys and sealed stores are not opened here.");
      let l: Stats; try { l = lstatSync(at); } catch { return no("No such file or folder."); }
      const kind: Entry["kind"] = l.isSymbolicLink() ? "link" : l.isDirectory() ? "dir" : l.isFile() ? "file" : "other";
      const out: Record<string, unknown> = { path: lex, name: basename(lex), kind, type: typeOf(basename(lex), kind), size: l.size, mode: modeString(l), octal: (l.mode & 0o7777).toString(8).padStart(4, "0"), owner: { uid: l.uid, name: userName(l.uid) }, group: { gid: l.gid, name: groupName(l.gid) }, mtime: l.mtime.toISOString(), ctime: l.ctime.toISOString(), atime: l.atime.toISOString(), birth: l.birthtimeMs > 0 ? l.birthtime.toISOString() : null, inode: l.ino, links: l.nlink, sha256: null as string | null, writable: rootOf(parent)!.write };
      if (kind === "link") { const r = real(at); out.target = r && rootOf(r) && !sealed(r) ? r : null; out.escapes = !out.target; }
      if (kind === "dir") { try { out.items = readdirSync(at).length; } catch { out.items = null; } }
      if (b.hash) {
        const r = resolve(lex); if (!r.st.isFile()) return no("Only a file has a SHA-256.");
        if (r.st.size > LIMITS.hash) return no("Over 2 GiB: hash it in a terminal (sha256sum).");
        const f = openFile(r.real), hsh = createHash("sha256"), buf = Buffer.alloc(1 << 20); let pos = 0;
        try { for (;;) { const k = readSync(f.fd, buf, 0, buf.length, pos); if (!k) break; hsh.update(buf.subarray(0, k)); pos += k; } } finally { closeSync(f.fd); }
        out.sha256 = hsh.digest("hex"); out.hashed = pos;
      }
      return out;
    },
    preview(body: unknown) {
      const b = z.object({ path: z.string() }).parse(body ?? {});
      const r = resolve(b.path); if (r.st.isDirectory()) { let n = 0; try { n = readdirSync(r.real).length; } catch { /* unreadable */ } return { kind: "folder" as const, items: n }; }
      const f = openFile(r.real);
      try {
        const first = head(f.fd, Math.min(f.st.size, 64 * 1024)), img = sniffImage(first);
        if (img) { if (f.st.size > LIMITS.image) return { kind: "image" as const, ...img, data: null, size: f.st.size, why: "Over 10 MB: not decoded here." }; return { kind: "image" as const, ...img, data: head(f.fd, f.st.size).toString("base64"), size: f.st.size }; }
        if (first.subarray(0, 5).toString("latin1") === "%PDF-") return { kind: "pdf" as const, size: f.st.size, ...pdfMeta(head(f.fd, Math.min(f.st.size, 4 * 1024 * 1024))) };
        const t = head(f.fd, Math.min(f.st.size, LIMITS.text));
        if (isUtf8Text(t)) { const text = new TextDecoder().decode(t); return { kind: "text" as const, text, truncated: f.st.size > LIMITS.text, lines: text.split("\n").length, size: f.st.size }; }
        return { kind: "binary" as const, head: Buffer.from(t.subarray(0, 256)).toString("hex"), size: f.st.size };
      } finally { closeSync(f.fd); }
    },
    mkdir(body: unknown) {
      const b = z.object({ path: z.string().optional(), name: FileName.optional() }).parse(body ?? {});
      const d = resolve(b.path ?? homeLex); if (!d.st.isDirectory()) return no("Not a folder.");
      if (!d.root.write) return no("Drives are read-only here.");
      if (under(d.real, trashDir)) return no("Not in the trash.");
      let name = b.name ?? "New folder";
      if (!b.name) for (let i = 2; real(join(d.real, name)) !== null || exists(join(d.real, name)); i++) name = `New folder ${i}`;
      try { mkdirSync(join(d.real, name), { mode: 0o755 }); } catch (e) { return no((e as NodeJS.ErrnoException).code === "EEXIST" ? "Something of that name is already there." : "The folder was not made."); }
      return { path: join(d.lex, name), name };
    },
    rename(body: unknown) {
      const b = z.object({ path: z.string(), name: FileName }).parse(body ?? {});
      const e = entry(b.path);
      if (under(e.at, trashDir)) return no("Restore it from the trash first.");
      const to = join(e.parent, b.name); if (to === e.at) return { path: e.lex, name: b.name };
      if (exists(to)) return no("Something of that name is already there.");
      renameSync(e.at, to);
      return { path: join(dirname(e.lex), b.name), name: b.name };
    },
    trash(body: unknown) {
      const b = z.object({ paths: z.array(z.string()).min(1).max(LIMITS.trash) }).parse(body ?? {});
      mkdirSync(trashFiles, { recursive: true, mode: 0o700 }); mkdirSync(trashInfo, { recursive: true, mode: 0o700 });
      const moved: { from: string; name: string }[] = [], refused: { path: string; why: string }[] = [];
      for (const p of b.paths) {
        try {
          const e = entry(p); if (under(e.at, trashDir)) return no("Already in the trash.");
          // The spec's reservation: the .trashinfo is made first, exclusively; its name is the name in files/.
          let name = e.name, info = "";
          for (let i = 2; ; i++) { info = join(trashInfo, `${name}.trashinfo`); if (!exists(join(trashFiles, name))) { try { writeFileSync(info, `[Trash Info]\nPath=${trashPath(join(e.parent, e.name))}\nDeletionDate=${localStamp(now())}\n`, { flag: "wx", mode: 0o600 }); break; } catch { /* taken: try the next */ } } const dot = e.name.lastIndexOf("."); name = dot > 0 ? `${e.name.slice(0, dot)}.${i}${e.name.slice(dot)}` : `${e.name}.${i}`; if (i > 999) return no("No free name in the trash."); }
          try { renameSync(e.at, join(trashFiles, name)); } catch (x) { rmSync(info, { force: true }); return no((x as NodeJS.ErrnoException).code === "EXDEV" ? "On another drive: not moved to this trash." : "Not moved."); }
          moved.push({ from: e.lex, name });
        } catch (x) { refused.push({ path: String(p).slice(0, 300), why: x instanceof Refused || x instanceof z.ZodError ? (x instanceof z.ZodError ? "not a name" : x.message) : "not moved" }); }
      }
      return { moved, refused, trash: join(homeLex, ".local/share/Trash/files") };
    },
    restore(body: unknown) {
      const b = z.object({ name: FileName }).parse(body ?? {});
      const at = join(trashFiles, b.name), i = readInfo(b.name);
      if (!exists(at)) return no("Not in the trash.");
      if (!i) return no("The trash has no record of where it came from.");
      const to = checkPath(i.from), parent = real(dirname(to));
      if (!parent || !rootOf(parent)?.write || !under(to, homeReal) && !under(to, homeLex)) return no("Its old place is not in your home: not restored.");
      const dest = join(parent, FileName.parse(basename(to)));
      if (sealed(dest)) return no("Not into a sealed place.");
      if (exists(dest)) return no("Something of that name is there now: rename it first.");
      renameSync(at, dest); rmSync(join(trashInfo, `${b.name}.trashinfo`), { force: true });
      return { path: to };
    },
  };
}
function exists(p: string): boolean { try { lstatSync(p); return true; } catch { return false; } }
export type Explorer = ReturnType<typeof explorer>;
