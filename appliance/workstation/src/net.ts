/**
 * Purser Net (IDEAS.md, "Seeing the machine"): every TCP connection of this machine and the process that holds it (from
 * /proc/net/tcp and tcp6, and /proc/<pid>/fd for the user's own processes), and the Wi-Fi around it (NetworkManager's
 * last scan, `nmcli`, read only: no rescan, no connect). Pure parsers below; `netReader` does the reading. Nothing is
 * sent, no name is looked up (an address stays an address), and an open network or a plain-text port is marked.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

const STATES: Record<string, string> = { "01": "established", "02": "syn-sent", "03": "syn-recv", "04": "fin-wait1", "05": "fin-wait2", "06": "time-wait", "07": "close", "08": "close-wait", "09": "last-ack", "0A": "listen", "0B": "closing" };

/** An address in /proc/net/tcp's hex (little-endian words) as text: 0100007F:1F90 -> 127.0.0.1:8080; IPv6 in 4 words. */
export function hexAddr(s: string): { ip: string; port: number } {
  const [a, p] = s.split(":"); const port = parseInt(p ?? "0", 16);
  if (!a) return { ip: "", port };
  if (a.length === 8) return { ip: [3, 2, 1, 0].map((i) => parseInt(a.slice(i * 2, i * 2 + 2), 16)).join("."), port };
  const words = Array.from({ length: 4 }, (_, w) => a.slice(w * 8, w * 8 + 8)).map((w) => w.match(/../g)!.reverse().join(""));
  const hex = words.join(""), groups = hex.match(/..../g)!.map((g) => g.replace(/^0+(?=.)/, "").toLowerCase());
  if (groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") return { ip: [hex.slice(24, 26), hex.slice(26, 28), hex.slice(28, 30), hex.slice(30, 32)].map((x) => parseInt(x, 16)).join("."), port };
  return { ip: groups.join(":").replace(/(^|:)0(:0)+(:|$)/, "::"), port };
}

export interface Sock { proto: "tcp" | "tcp6"; local: string; lport: number; remote: string; rport: number; state: string; inode: number }
export function parseTcp(text: string, proto: Sock["proto"]): Sock[] {
  return text.split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((f) => f.length > 9).map((f) => {
    const l = hexAddr(f[1]!), r = hexAddr(f[2]!);
    return { proto, local: l.ip, lport: l.port, remote: r.ip, rport: r.port, state: STATES[f[3]!.toUpperCase()] ?? f[3]!, inode: Number(f[9]) };
  });
}
/** Whether a remote address is on this machine or the local network (not the internet). */
export function scope(ip: string): "loopback" | "local" | "internet" {
  if (/^127\.|^::1$/.test(ip)) return "loopback";
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|fe80:|fc|fd)/i.test(ip)) return "local";
  return "internet";
}
/** Well-known ports, so a reader sees what a connection is for; plain-text ones are marked. */
export const PORTS: Record<number, [string, boolean]> = { 443: ["https", true], 80: ["http", false], 22: ["ssh", true], 53: ["dns", false], 853: ["dns-over-tls", true], 993: ["imaps", true], 587: ["smtp", true], 51820: ["wireguard", true], 8470: ["purser-desk", true], 8471: ["purser-test", true], 5228: ["google push", true], 3389: ["rdp", true] };

/** nmcli -t output: fields split on unescaped colons, "\:" and "\\" unescaped. */
export function nmFields(line: string): string[] {
  const out: string[] = []; let cur = "";
  for (let i = 0; i < line.length; i++) { const c = line[i]!; if (c === "\\" && i + 1 < line.length) { cur += line[++i]; continue; } if (c === ":") { out.push(cur); cur = ""; continue; } cur += c; }
  out.push(cur); return out;
}
export interface Wifi { inUse: boolean; ssid: string; bssid: string; channel: number; freq: number; signal: number; security: string; open: boolean; band: "2.4 GHz" | "5 GHz" | "6 GHz" | "" }
export function parseWifi(text: string): Wifi[] {
  return text.split("\n").filter(Boolean).map(nmFields).filter((f) => f.length >= 7).map((f): Wifi => {
    const freq = parseInt(f[4]!, 10) || 0, sec = (f[6] ?? "").trim();
    return { inUse: f[0] === "*", ssid: f[1]!.slice(0, 64), bssid: f[2]!.slice(0, 17), channel: parseInt(f[3]!, 10) || 0, freq, signal: Math.max(0, Math.min(100, parseInt(f[5]!, 10) || 0)), security: sec || "open", open: !sec || sec === "--", band: (freq >= 5925 ? "6 GHz" : freq >= 4900 ? "5 GHz" : freq > 0 ? "2.4 GHz" : "") as Wifi["band"] };
  }).sort((a, b) => Number(b.inUse) - Number(a.inUse) || b.signal - a.signal).slice(0, 60);
}

export interface NetView {
  at: string; host: string;
  conns: { proto: string; process: string; pid: number | null; local: string; lport: number; remote: string; rport: number; state: string; scope: string; service: string; encrypted: boolean | null }[];
  listening: { process: string; pid: number | null; addr: string; port: number; exposed: boolean }[];
  wifi: Wifi[]; wifiNote: string | null; counts: { established: number; internet: number; plain: number; listening: number; exposed: number }; sample?: boolean;
}

export function netView(socks: Sock[], owners: Map<number, { pid: number; name: string }>, wifi: Wifi[], wifiNote: string | null, now: Date, host: string): NetView {
  const who = (s: Sock) => owners.get(s.inode);
  const conns = socks.filter((s) => s.state !== "listen" && s.remote !== "0.0.0.0" && s.remote !== "::").map((s) => {
    const p = PORTS[s.rport] ?? PORTS[s.lport]; const sc = scope(s.remote);
    return { proto: s.proto, process: who(s)?.name ?? "(another user's)", pid: who(s)?.pid ?? null, local: s.local, lport: s.lport, remote: s.remote, rport: s.rport, state: s.state, scope: sc, service: p ? p[0] : String(s.rport), encrypted: p ? p[1] : null };
  }).sort((a, b) => (a.scope === b.scope ? a.process.localeCompare(b.process) : a.scope === "internet" ? -1 : 1)).slice(0, 400);
  const listening = socks.filter((s) => s.state === "listen").map((s) => ({ process: who(s)?.name ?? "(another user's)", pid: who(s)?.pid ?? null, addr: s.local, port: s.lport, exposed: scope(s.local) !== "loopback" }))
    .filter((x, i, a) => a.findIndex((y) => y.addr === x.addr && y.port === x.port) === i).slice(0, 100);
  const est = conns.filter((c) => c.state === "established");
  return { at: now.toISOString(), host, conns, listening, wifi, wifiNote, counts: { established: est.length, internet: est.filter((c) => c.scope === "internet").length, plain: est.filter((c) => c.encrypted === false && c.scope === "internet").length, listening: listening.length, exposed: listening.filter((l) => l.exposed).length } };
}

/** The live reader: /proc and nmcli. `root` lets tests use a fake tree; `run` a fake nmcli. */
export function netReader(o: { root?: string; run?: (cmd: string[]) => { status: number | null; stdout: string }; now?: () => Date } = {}) {
  const root = o.root ?? "/", rd = (p: string) => { try { return readFileSync(join(root, p), "utf8"); } catch { return ""; } };
  const run = o.run ?? ((cmd: string[]) => { const r = spawnSync(cmd[0]!, cmd.slice(1), { encoding: "utf8", timeout: 5000 }); return { status: r.status, stdout: r.stdout ?? "" }; });
  return {
    read(): NetView {
      const socks = [...parseTcp(rd("proc/net/tcp"), "tcp"), ...parseTcp(rd("proc/net/tcp6"), "tcp6")];
      const owners = new Map<number, { pid: number; name: string }>();
      let pids: string[] = []; try { pids = readdirSync(join(root, "proc")).filter((x) => /^\d+$/.test(x)).slice(0, 4000); } catch { /* none */ }
      for (const p of pids) {
        let fds: string[]; try { fds = readdirSync(join(root, "proc", p, "fd")); } catch { continue; } // another user's process: not ours to read
        const name = rd(`proc/${p}/comm`).trim().slice(0, 40) || p;
        for (const fd of fds.slice(0, 2000)) { try { const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(join(root, "proc", p, "fd", fd))); if (m) owners.set(Number(m[1]), { pid: Number(p), name }); } catch { /* gone */ } }
      }
      const w = run(["nmcli", "-t", "-f", "IN-USE,SSID,BSSID,CHAN,FREQ,SIGNAL,SECURITY", "device", "wifi", "list", "--rescan", "no"]);
      const wifi = w.status === 0 ? parseWifi(w.stdout) : [];
      return netView(socks, owners, wifi, w.status === 0 ? null : "NetworkManager did not answer (nmcli)", (o.now ?? (() => new Date()))(), rd("proc/sys/kernel/hostname").trim().slice(0, 64));
    },
  };
}

/** The sample machine's network (renders and tests only). */
export function sampleNet(now: Date): NetView {
  const P = (process: string, pid: number, remote: string, rport: number, lport: number): Sock & { process: string; pid: number } => ({ proto: "tcp", local: "192.168.1.24", lport, remote, rport, state: "established", inode: pid * 10 + lport % 7, process, pid });
  const xs = [P("purser-uptime", 812, "198.51.100.7", 443, 51022), P("purser-vault-b", 640, "203.0.113.10", 7443, 51110), P("firefox", 2210, "192.0.2.44", 443, 51200), P("firefox", 2210, "192.0.2.45", 443, 51201), P("firefox", 2210, "198.51.100.90", 443, 51202), P("gnome-software", 1912, "192.0.2.80", 443, 51300), P("ptyxis", 1720, "203.0.113.50", 22, 51400), P("old-updater", 2402, "198.51.100.12", 80, 51500), P("chronyd", 601, "192.0.2.123", 123, 51600)];
  const socks: Sock[] = [...xs, { proto: "tcp", local: "127.0.0.1", lport: 8470, remote: "0.0.0.0", rport: 0, state: "listen", inode: 9001 }, { proto: "tcp", local: "127.0.0.1", lport: 8471, remote: "0.0.0.0", rport: 0, state: "listen", inode: 9002 }];
  const owners = new Map<number, { pid: number; name: string }>([...xs.map((x) => [x.inode, { pid: x.pid, name: x.process }] as [number, { pid: number; name: string }]), [9001, { pid: 700, name: "purser-desk" }], [9002, { pid: 701, name: "purser-desk-test" }]]);
  const wifi = parseWifi(["*:Home-5G (sample):AA\\:BB\\:CC\\:00\\:00\\:01:36:5180:82:WPA3", " :Home-2G (sample):AA\\:BB\\:CC\\:00\\:00\\:02:6:2437:74:WPA2", " :Neighbour (sample):AA\\:BB\\:CC\\:00\\:00\\:03:11:2462:48:WPA2", " :Cafe Free WiFi (sample):AA\\:BB\\:CC\\:00\\:00\\:04:1:2412:41:", " :Printer-Direct (sample):AA\\:BB\\:CC\\:00\\:00\\:05:6:2437:30:WPA2", " :Office 6E (sample):AA\\:BB\\:CC\\:00\\:00\\:06:37:6135:22:WPA3"].join("\n"));
  return { ...netView(socks, owners, wifi, null, now, "thinkpad"), sample: true };
}
