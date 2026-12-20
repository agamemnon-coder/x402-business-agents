// Move from Windows, the flagship path (ROADMAP 466, 471, 712; INSTALL.md W0 and W7). On top of ./migrate.ts:
//
//   - the Windows partition and the USB stick of W0 told apart (an NTFS stick is not "Windows"), both read-only;
//   - what can be imported, counted before anything is copied (purser-migrate inventory);
//   - the import as a user unit, with progress from rsync's own counters and a summary: copied, skipped, refused;
//   - a write guard: every destination is under ~/Windows, on this machine's own disk, never through a link, never on
//     an NTFS, FAT or exFAT file system and never under a mount of the source. The Windows volume is mounted ro by the
//     kernel as well, so this is the second wall, not the first.
//   - BitLocker volumes are listed with what to do (unlock in Windows and copy to the stick), never mounted or unlocked.
//
// Everything a command or a file says is data: parsed with zod or bounded regexes, never run.
import { posix } from "node:path";
import { z } from "zod";
import { findWindows, wifiToKeyfile, type WindowsVolume } from "./migrate.js";

export const LSBLK_ARGS = ["-J", "-o", "NAME,FSTYPE,LABEL,SIZE,PARTTYPENAME,MOUNTPOINT,TRAN,HOTPLUG,RM"] as const;
export const WHATS = ["documents", "bookmarks", "wifi"] as const;
export type What = (typeof WHATS)[number];
export const SOURCES = ["windows", "stick"] as const;
const DEV = /^(nvme\d+n\d+p\d+|sd[a-z]\d*)$/;

type Node = { name: string; fstype: string | null; label: string | null; size: string; parttypename?: string | null; mountpoint: string | null; tran?: string | null; hotplug?: boolean | string | null; rm?: boolean | string | null; children?: Node[] };
const NodeSchema: z.ZodType<Node> = z.lazy(() => z.object({
  name: z.string().max(64), fstype: z.string().max(32).nullable(), label: z.string().max(128).nullable(), size: z.string().max(16),
  parttypename: z.string().max(128).nullable().optional(), mountpoint: z.string().max(4096).nullable(), tran: z.string().max(16).nullable().optional(),
  hotplug: z.union([z.boolean(), z.string().max(2)]).nullable().optional(), rm: z.union([z.boolean(), z.string().max(2)]).nullable().optional(),
  children: z.array(NodeSchema).max(256).optional(),
}));
const Lsblk = z.object({ blockdevices: z.array(NodeSchema).max(256) });
const yes = (v: boolean | string | null | undefined) => v === true || v === "1";

export type Stick = { dev: string; label: string | null; size: string; fstype: string; state: "readable" | "bitlocker"; mountpoint: string | null; note: string };

/** lsblk's JSON as the Windows volumes on the internal disk and the USB sticks, each read-only. */
export function classify(lsblkJson: string): { windows: WindowsVolume[]; sticks: Stick[] } {
  const all = Lsblk.parse(JSON.parse(lsblkJson)).blockdevices;
  const removable = (d: Node) => d.tran === "usb" || yes(d.hotplug) || yes(d.rm);
  const internal = all.filter((d) => !removable(d));
  const sticks: Stick[] = [];
  const walk = (d: Node) => {
    if (d.fstype && DEV.test(d.name)) {
      if (d.fstype === "BitLocker") sticks.push({ dev: `/dev/${d.name}`, label: d.label, size: d.size, fstype: d.fstype, state: "bitlocker", mountpoint: null, note: "BitLocker To Go: left untouched. Copy the files to an unencrypted stick in Windows." });
      else if (["vfat", "exfat", "ntfs"].includes(d.fstype)) sticks.push({ dev: `/dev/${d.name}`, label: d.label, size: d.size, fstype: d.fstype, state: "readable", mountpoint: d.mountpoint, note: "Read from, never written to." });
    }
    for (const c of d.children ?? []) walk(c);
  };
  for (const d of all.filter(removable)) walk(d);
  return { windows: findWindows(JSON.stringify({ blockdevices: internal })), sticks };
}

/** Why a BitLocker volume is not read, and the two ways forward. Shown beside it, never a prompt for its key. */
export const BITLOCKER_HELP = [
  "Purser never asks for the BitLocker recovery key and never unlocks the volume.",
  "Either: restart into Windows (Purser menu), copy Documents, Desktop and Pictures to the USB stick, export the Wi-Fi networks (netsh wlan export profile key=clear folder=E:\\) and copy Edge's or Chrome's Bookmarks file there; then import from the stick here.",
  "Do not suspend or turn off BitLocker for this: the stick is the whole bridge, and Windows stays as it is.",
] as const;

/** `purser-migrate inventory`: one line per item, `<id>\t<files>\t<bytes>`. Anything else is ignored. */
export type InventoryItem = { id: string; what: What; files: number; bytes: number };
export function parseInventory(text: string): InventoryItem[] {
  const out: InventoryItem[] = [];
  for (const l of text.slice(0, 64 * 1024).split("\n")) {
    const m = /^(Documents|Desktop|Pictures|Music|Videos|bookmarks|wifi)\t(\d{1,9})\t(\d{1,15})$/.exec(l);
    if (!m) continue;
    const id = m[1]!;
    out.push({ id, what: id === "bookmarks" ? "bookmarks" : id === "wifi" ? "wifi" : "documents", files: Number(m[2]), bytes: Number(m[3]) });
  }
  return out;
}

/** rsync --info=progress2,stats2 output: the last percentage, and the counters at the end. */
export function parseRsync(log: string): { percent: number | null; files: number | null; bytes: number | null; skipped: number } {
  const t = log.slice(-512 * 1024);
  const pcts = [...t.matchAll(/\s(\d{1,3})%\s/g)].map((m) => Math.min(100, Number(m[1])));
  const num = (re: RegExp) => { const m = re.exec(t); return m ? Number(m[1]!.replace(/,/g, "")) : null; };
  const files = num(/Number of regular files transferred: ([\d,]{1,15})/);
  const bytes = num(/Total transferred file size: ([\d,]{1,20}) bytes/);
  const skipped = (t.match(/^skipping non-regular file/gm) ?? []).length + (t.match(/^rsync: \[sender\] (?:send_files failed to open|read errors)/gm) ?? []).length;
  return { percent: pcts.length ? pcts[pcts.length - 1]! : null, files, bytes, skipped };
}

/** The unit instance for one import: what, from where, which device. Refuses anything else. */
export const ImportBody = z.strictObject({ what: z.enum(WHATS), source: z.enum(SOURCES).default("windows"), dev: z.string().regex(/^\/dev\/(nvme\d+n\d+p\d+|sd[a-z]\d*)$/).optional() });
export function unitInstance(b: z.infer<typeof ImportBody>): string {
  const dev = b.dev ? b.dev.slice(5) : "auto";
  if (dev !== "auto" && !DEV.test(dev)) throw new Error("not a device this helper reads");
  return `purser-migrate@${b.what}.${b.source}.${dev}.service`;
}

/** /proc/self/mountinfo as mount point and file system type (octal escapes of the kernel undone). */
export function parseMountinfo(text: string): { at: string; fstype: string }[] {
  const out: { at: string; fstype: string }[] = [];
  for (const l of text.slice(0, 1 << 20).split("\n")) {
    const f = l.split(" "), sep = f.indexOf("-");
    if (f.length < 10 || sep < 6) continue;
    out.push({ at: f[4]!.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8))), fstype: f[sep + 1]! });
  }
  return out;
}

const FOREIGN = /^(ntfs|ntfs3|fuseblk|vfat|msdos|exfat|fuse\.ntfs-3g)$/;
/** May an import write to `dest`? Only under ~/Windows, never through `..`, never on a Windows or stick file system,
 * never under a source's mount point, never through a link (`isLink` asks the file system for each part). */
export function writeAllowed(dest: string, home: string, mounts: { at: string; fstype: string }[], isLink: (p: string) => boolean = () => false): { ok: true } | { ok: false; reason: string } {
  if (!posix.isAbsolute(dest) || !posix.isAbsolute(home) || dest.split("/").includes("..") || home.split("/").includes("..")) return { ok: false, reason: "not an absolute path" };
  const root = posix.join(home, "Windows"), d = posix.normalize(dest);
  if (d !== root && !d.startsWith(`${root}/`)) return { ok: false, reason: "imports go to ~/Windows only" };
  const m = mounts.filter((x) => d === x.at || d.startsWith(x.at === "/" ? "/" : `${x.at}/`)).sort((a, b) => b.at.length - a.at.length)[0];
  if (m && FOREIGN.test(m.fstype)) return { ok: false, reason: `${m.at} is ${m.fstype}: never written to` };
  if (mounts.some((x) => FOREIGN.test(x.fstype) && x.at !== "/" && (d === x.at || d.startsWith(`${x.at}/`)))) return { ok: false, reason: "under a Windows or stick mount" };
  if (/^\/(run\/media|run\/purser-migrate|media|mnt)(\/|$)/.test(d)) return { ok: false, reason: "under a removable or source mount" };
  let p = root;
  for (const part of ["", ...d.slice(root.length).split("/").filter(Boolean)]) { p = part ? `${p}/${part}` : p; if (isLink(p)) return { ok: false, reason: `${p} is a link` }; }
  return { ok: true };
}

/** The Wi-Fi exports, as what can be joined and what cannot, and why. The password never leaves this function. */
export function wifiReport(files: { name: string; xml: string }[]): { ssid: string | null; file: string; ok: boolean; security: string | null; reason: string | null }[] {
  return files.slice(0, 200).map((f) => {
    const r = wifiToKeyfile(f.xml, "00000000-0000-4000-8000-000000000000");
    return r.ok ? { ssid: r.ssid, file: f.name, ok: true, security: r.security, reason: null } : { ssid: r.ssid, file: f.name, ok: false, security: null, reason: r.reason };
  });
}

export type ImportState = "idle" | "running" | "done" | "failed";
/** `systemctl --user show -p ActiveState,Result` of the import's unit. */
export function unitState(show: string): ImportState {
  const a = /^ActiveState=(\w+)$/m.exec(show)?.[1], r = /^Result=([\w-]+)$/m.exec(show)?.[1];
  if (a === "activating" || a === "active" || a === "reloading") return "running";
  if (a === "failed" || (r && r !== "success")) return "failed";
  return a === "inactive" && r === "success" ? "done" : "idle";
}

export const LastRun = z.strictObject({ unit: z.string().regex(/^purser-migrate@(documents|bookmarks|wifi)\.(windows|stick)\.(auto|nvme\d+n\d+p\d+|sd[a-z]\d*)\.service$/), what: z.enum(WHATS), source: z.enum(SOURCES), at: z.string().max(40), recorded: z.boolean() });
export type LastRun = z.infer<typeof LastRun>;
