/**
 * The firewall's refusals (IDEAS.md "Live threat map", X-591-049): the kernel lines nftables logs with Purser's
 * prefixes (purser-nft-in-drop, -fwd-drop, -out-drop; rate-limited at 10 a minute in nftables.conf), read from the
 * journal as the desktop user, counted per minute for the last hour, with the top sources and ports. Read only; an
 * address or a port that is not one is dropped, never shown.
 */
import { spawnSync } from "node:child_process";
import { isIP } from "node:net";
import { parseJournal } from "./journal.js";
import { PORTS } from "./net.js";

export interface Drop { at: string; dir: "in" | "fwd" | "out"; src: string; dst: string | null; proto: string; dport: number | null; iface: string }
export function parseDrops(lines: { at: string; message: string }[]): Drop[] {
  const out: Drop[] = [];
  for (const l of lines) {
    // Purser's own nftables prefixes, and firewalld's (LogDenied=unicast, set at image build): filter_IN_<zone>_DROP.
    const q = /^purser-nft-(in|fwd|out)-drop: (.*)$/.exec(l.message), fz = q ? null : /^filter_(IN|FWD|OUT)_[\w-]{1,32}_(?:DROP|REJECT): ?(.*)$/.exec(l.message);
    const p = q ?? (fz ? [fz[0], fz[1] === "IN" ? "in" : fz[1] === "FWD" ? "fwd" : "out", fz[2]] : null); if (!p) continue;
    const f: Record<string, string> = {}; for (const m of p[2]!.matchAll(/([A-Z]+)=(\S*)/g)) f[m[1]!] = m[2]!;
    if (!f.SRC || !isIP(f.SRC)) continue;
    const dp = f.DPT && /^\d{1,5}$/.test(f.DPT) ? Number(f.DPT) : null;
    out.push({ at: l.at, dir: p[1] as Drop["dir"], src: f.SRC, dst: f.DST && isIP(f.DST) ? f.DST : null, proto: /^[A-Z0-9]{2,8}$/.test(f.PROTO ?? "") ? f.PROTO! : "?", dport: dp, iface: /^[\w.-]{1,16}$/.test(f.IN || f.OUT || "") ? (f.IN || f.OUT)! : "" });
  }
  return out;
}
const top = <K>(xs: K[], n: number) => { const m = new Map<K, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, c]) => ({ key, n: c })); };
export function firewallView(drops: Drop[], now: Date) {
  const t = now.getTime(), hour = drops.filter((d) => { const a = Date.parse(d.at); return a <= t && a > t - 3_600_000; });
  const perMinute = Array.from({ length: 60 }, () => 0);
  for (const d of hour) perMinute[59 - Math.min(59, Math.floor((t - Date.parse(d.at)) / 60_000))]! += 1;
  return { total: hour.length, perMinute, byDir: { in: hour.filter((d) => d.dir === "in").length, fwd: hour.filter((d) => d.dir === "fwd").length, out: hour.filter((d) => d.dir === "out").length },
    sources: top(hour.filter((d) => d.dir !== "out").map((d) => d.src), 8), ports: top(hour.map((d) => d.dport).filter((x): x is number => x !== null), 8).map((x) => ({ ...x, service: PORTS[x.key]?.[0] ?? (x.key === 23 ? "telnet" : x.key === 3389 ? "rdp" : x.key === 445 ? "smb" : x.key === 5900 ? "vnc" : String(x.key)) })),
    recent: hour.slice(-40).reverse() };
}
export function readFirewall(now = new Date(), run: (args: string[]) => { status: number | null; stdout: string } = (a) => { const r = spawnSync("journalctl", a, { encoding: "utf8", timeout: 8000, maxBuffer: 16 * 1024 * 1024 }); return { status: r.status, stdout: r.stdout ?? "" }; }) {
  const r = run(["-k", "-o", "json", "--no-pager", "--since", "-1h", "-g", "^(purser-nft-|filter_(IN|FWD|OUT)_)"]);
  return { ...firewallView(parseDrops(parseJournal(r.stdout)), now), note: r.status === 0 || r.status === 1 ? null : "the kernel log did not answer (it needs the systemd-journal group)" };
}

/** The sample firewall (renders and tests only): documentation addresses (RFC 5737), made-up minutes. */
export function sampleFirewall(now: number) {
  const SRC = ["198.51.100.7", "203.0.113.5", "192.0.2.44", "198.51.100.90", "203.0.113.77"], DPT = [23, 22, 445, 3389, 23, 5900, 80, 23];
  // A quiet background with two bursts (a scan 12 to 18 minutes ago, a smaller one 41 to 44), the way a laptop on a café network sees it.
  const lines: { at: string; message: string }[] = [];
  for (let m = 0; m < 60; m++) {
    const n = m >= 12 && m <= 18 ? 6 + ((m * 5) % 4) : m >= 41 && m <= 44 ? 3 + (m % 2) : (m * 7) % 5 === 0 ? 1 : (m * 11) % 13 === 0 ? 2 : 0;
    for (let j = 0; j < n; j++) { const out = (m + j) % 23 === 0; lines.push({ at: new Date(now - m * 60_000 - j * 7000).toISOString(), message: `purser-nft-${out ? "out" : "in"}-drop: IN=wlan0 SRC=${out ? "192.168.1.20" : m >= 12 && m <= 18 ? SRC[j % 2]! : SRC[(m * 3 + j) % 5]!} DST=192.168.1.20 PROTO=TCP DPT=${m >= 12 && m <= 18 ? DPT[j % 8]! : DPT[(m + j * 3) % 8]!}` }); }
  }
  lines.sort((a, b) => a.at.localeCompare(b.at));
  return { ...firewallView(parseDrops(lines), new Date(now)), note: null, sample: true };
}
