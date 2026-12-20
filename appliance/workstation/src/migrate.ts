// purser-migrate: bring documents, browser bookmarks and Wi-Fi networks over from Windows on the same ThinkPad,
// dual-boot first. Read-only, always: the Windows partition is mounted ro,noexec,nosuid,nodev (ntfs3) and nothing on
// it is written, renamed or deleted. BitLocker is left alone: a BitLocker volume is detected and refused (Purser never
// asks for its recovery key and never unlocks it); copy what you need from inside Windows first (appliance/INSTALL.md,
// "Moving over from Windows").
//
// Wi-Fi passwords: Windows keeps them DPAPI-encrypted under the SYSTEM account, unreadable from another OS. The guide
// has you export them from Windows (netsh wlan export profile key=clear folder=<USB stick>); this reads those exports.
// The keyfile it writes for NetworkManager is 0600, installed with the password on stdin, never on a command line.
import { z } from "zod";

export interface BlockDev { name: string; fstype: string | null; label: string | null; size: string; parttypename: string | null; mountpoint: string | null; children?: BlockDev[] }
const Lsblk = z.object({ blockdevices: z.array(z.any()) });

export type WindowsVolume = { dev: string; label: string | null; size: string; state: "ntfs" | "bitlocker"; note: string };

/** From `lsblk -J -o NAME,FSTYPE,LABEL,SIZE,PARTTYPENAME,MOUNTPOINT`: the Windows data volumes, BitLocker ones marked. */
export function findWindows(lsblkJson: string): WindowsVolume[] {
  const flat: BlockDev[] = [];
  const walk = (d: BlockDev) => { flat.push(d); for (const c of d.children ?? []) walk(c); };
  for (const d of Lsblk.parse(JSON.parse(lsblkJson)).blockdevices as BlockDev[]) walk(d);
  return flat
    .filter((d) => d.fstype === "ntfs" || d.fstype === "BitLocker")
    .filter((d) => !/recovery|reserved/i.test(`${d.label ?? ""} ${d.parttypename ?? ""}`))
    .map((d) => d.fstype === "BitLocker"
      ? { dev: `/dev/${d.name}`, label: d.label, size: d.size, state: "bitlocker" as const, note: "BitLocker: left untouched. Copy what you need from inside Windows to a USB stick, then import from there." }
      : { dev: `/dev/${d.name}`, label: d.label, size: d.size, state: "ntfs" as const, note: "Readable: mounted read-only to import from." });
}

/** The one mount this helper makes: read-only, no exec, no set-uid, no devices. Refuses a BitLocker volume. */
export function mountPlan(v: WindowsVolume, at: string): string[] {
  if (v.state !== "ntfs") throw new Error("BitLocker volumes are never mounted or unlocked by Purser");
  if (!/^\/dev\/(nvme\d+n\d+p\d+|sd[a-z]\d+)$/.test(v.dev) || !/^\/run\/purser-migrate\/[a-z0-9-]{1,32}$/.test(at)) throw new Error("not a device or mount point this helper uses");
  return ["mount", "-t", "ntfs3", "-o", "ro,noexec,nosuid,nodev,iocharset=utf8", v.dev, at];
}

/** Which folders of a Windows user's profile to copy, and where to: copies only, into ~/Windows/<folder>. */
export const COPY = ["Documents", "Pictures", "Desktop", "Music", "Videos"] as const;
export function copyPlan(winRoot: string, user: string, home: string): { from: string; to: string; argv: string[] }[] {
  if (!/^[A-Za-z0-9 ._-]{1,64}$/.test(user) || user === "." || user === "..") throw new Error("not a Windows user name");
  return COPY.map((f) => {
    const from = `${winRoot}/Users/${user}/${f}/`, to = `${home}/Windows/${f}/`;
    return { from, to, argv: ["rsync", "-rt", "--no-links", "--chmod=Du=rwx,Dgo=,Fu=rw,Fgo=", "--exclude=desktop.ini", "--exclude=Thumbs.db", from, to] };
  });
}

const EdgeNode: z.ZodType<{ type: string; name?: string; url?: string; children?: unknown[] }> = z.lazy(() => z.object({ type: z.string(), name: z.string().max(1000).optional(), url: z.string().max(4000).optional(), children: z.array(EdgeNode).max(10_000).optional() }).passthrough());
const EdgeFile = z.object({ roots: z.record(z.string(), EdgeNode) }).passthrough();
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Edge's or Chrome's `Bookmarks` (JSON) as a Netscape bookmarks file Purser Browser (Chromium) imports. Only http(s) links are kept. */
export function bookmarksToHtml(json: string): { html: string; count: number; skipped: number } {
  const f = EdgeFile.parse(JSON.parse(json));
  let count = 0, skipped = 0;
  const node = (n: { type: string; name?: string; url?: string; children?: unknown[] }, depth: number): string => {
    const pad = "    ".repeat(depth);
    if (n.type === "url") {
      if (!n.url || !/^https?:\/\//i.test(n.url)) { skipped++; return ""; }
      count++;
      return `${pad}<DT><A HREF="${esc(n.url)}">${esc(n.name ?? n.url)}</A>\n`;
    }
    if (n.type === "folder") return `${pad}<DT><H3>${esc(n.name ?? "Folder")}</H3>\n${pad}<DL><p>\n${(n.children as typeof n[] | undefined ?? []).map((c) => node(c, depth + 1)).join("")}${pad}</DL><p>\n`;
    skipped++;
    return "";
  };
  const body = Object.entries(f.roots).filter(([, v]) => v && typeof v === "object" && (v as { type?: string }).type === "folder").map(([, v]) => node(v as never, 1)).join("");
  return { html: `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks from Windows</TITLE>\n<H1>Bookmarks from Windows</H1>\n<DL><p>\n${body}</DL><p>\n`, count, skipped };
}

const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]{0,512})</${name}>`).exec(xml)?.[1] ?? null;
const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export type WifiImport = { ok: true; ssid: string; security: "wpa-psk" | "sae" | "open"; keyfile: string } | { ok: false; ssid: string | null; reason: string };

/** One `netsh wlan export profile key=clear` XML as a NetworkManager keyfile. A protected (encrypted) key is refused. */
export function wifiToKeyfile(xml: string, uuid: string): WifiImport {
  if (xml.length > 64 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return { ok: false, ssid: null, reason: "not a Wi-Fi profile export" };
  const ssid = tag(xml, "name") ? unxml(tag(xml, "name")!) : null;
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (!ssid || ssid.length > 32 || /[\u0000-\u001f\n]/.test(ssid)) return { ok: false, ssid, reason: "no usable network name" };
  const auth = tag(xml, "authentication") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(uuid)) return { ok: false, ssid, reason: "bad uuid" };
  const head = `[connection]\nid=${ssid}\nuuid=${uuid}\ntype=wifi\npermissions=\n\n[wifi]\nmode=infrastructure\nssid=${ssid}\nmac-address-randomization=2\n\n`;
  const tail = "[ipv4]\nmethod=auto\n\n[ipv6]\naddr-gen-mode=stable-privacy\nmethod=auto\n";
  if (auth === "open") return { ok: true, ssid, security: "open", keyfile: head + tail };
  if (!/^(WPA2PSK|WPA3SAE|WPAPSK)$/.test(auth)) return { ok: false, ssid, reason: `${auth || "this"} networks (enterprise, WEP) are set up by hand` };
  if (tag(xml, "protected") !== "false") return { ok: false, ssid, reason: "the password is still DPAPI-encrypted: export with key=clear in Windows" };
  const key = tag(xml, "keyMaterial");
  if (!key || key.length < 8 || key.length > 63) return { ok: false, ssid, reason: "no usable password in the export" };
  const security = auth === "WPA3SAE" ? "sae" : "wpa-psk";
  return { ok: true, ssid, security, keyfile: `${head}[wifi-security]\nkey-mgmt=${security}\npsk=${unxml(key)}\n\n${tail}` };
}
