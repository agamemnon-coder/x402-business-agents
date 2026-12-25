// Self-audit (Security Center, "Self-audit"; ROADMAP P2 275, 276, 287): this machine, and only this machine, seen the
// way an attacker on its networks would see it, from what its own configuration proves.
//
//   - Listening sockets (ss -Htulnp) and the firewall's zones (firewall-cmd --list-all-zones), per interface (ip -j addr):
//     what is bound where, what the zone of that interface lets in, and so what can reach this machine from there.
//   - Set-uid and set-gid programs (find -perm /6000) and file capabilities (getcap -r), against Fedora's known list.
//   - SELinux: its mode (getenforce) and the denials the audit records (AVC lines from the journal).
//   - USBGuard's history: every device it saw, allowed, blocked or rejected (its daemon's audit lines in the journal).
//   - The honeyfiles: where the decoys are, the reads the guard saw, and planting them again.
//   - An attack-surface score that counts only what a parsed answer proves; an answer that is missing or does not parse
//     is "not proven", lowers the confidence and is listed, never counted as a pass (Sentinel's "unknown is not green").
//
// Every parser refuses output it does not recognise as a whole (a malformed line makes the whole answer "not proven"),
// because a half-read answer would show a machine safer than it is. Nothing here targets another host: selfProbe takes
// only loopback or one of this machine's own addresses (assertLocalTarget) and refuses anything else before a socket
// is opened.
import { isIP } from "node:net";
import { z } from "zod";

export type Parsed<T> = { ok: true; data: T } | { ok: false; reason: string };
const refuse = <T>(reason: string): Parsed<T> => ({ ok: false, reason: reason.slice(0, 200) });
const lines = (t: string) => t.split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l.trim() !== "");
const MAX = 4000;

// ---------------------------------------------------------------------------------------------------------------
// Addresses: loopback, wildcard, or one of this machine's.
export const isLoopback = (ip: string) => /^127\./.test(ip) || ip === "::1" || ip === "localhost";
export const isWildcard = (ip: string) => ip === "0.0.0.0" || ip === "::" || ip === "*";

export interface Iface { name: string; up: boolean; addrs: string[] }
const IpAddr = z.array(z.object({
  ifname: z.string().regex(/^[A-Za-z0-9_.:@-]{1,32}$/),
  operstate: z.string().max(20).optional(),
  flags: z.array(z.string().max(40)).max(40).optional(),
  addr_info: z.array(z.object({ family: z.string().max(10), local: z.string().max(64) }).passthrough()).max(64).default([]),
}).passthrough()).max(256);
/** `ip -j addr show`: the interfaces and their addresses. */
export function parseIpAddr(text: string): Parsed<Iface[]> {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return refuse("ip -j addr: not JSON"); }
  const p = IpAddr.safeParse(raw);
  if (!p.success) return refuse("ip -j addr: not the shape ip writes");
  const out: Iface[] = [];
  for (const i of p.data) {
    const addrs = i.addr_info.map((a) => a.local.replace(/%.*$/, ""));
    if (addrs.some((a) => !isIP(a))) return refuse(`ip -j addr: ${i.ifname} has an address that is not one`);
    out.push({ name: i.ifname, up: i.operstate === "UP" || i.operstate === "UNKNOWN" || (i.flags ?? []).includes("UP"), addrs });
  }
  return { ok: true, data: out };
}

/** The guard against aiming any of these tools elsewhere: loopback, or an address this machine itself holds. */
export function assertLocalTarget(target: string, own: readonly Iface[]): string {
  const t = target.trim().replace(/^\[|\]$/g, "");
  if (t === "localhost") return "127.0.0.1";
  if (!isIP(t)) throw new Error("only this machine: give 127.0.0.1, ::1 or one of its own addresses (no names, no other hosts)");
  if (isLoopback(t)) return t;
  if (own.some((i) => i.addrs.includes(t))) return t;
  throw new Error(`${t.slice(0, 64)} is not this machine: the self-audit never reaches another host`);
}

// ---------------------------------------------------------------------------------------------------------------
// Listening sockets: ss -H -t -u -l -n -p (Netid State Recv-Q Send-Q Local:Port Peer:Port [Process]).
export interface Listener { proto: "tcp" | "udp"; addr: string; port: number; iface: string | null; process: string | null; pid: number | null; scope: "loopback" | "wildcard" | "address" }
const SS = /^(tcp|udp|tcp6|udp6)\s+(LISTEN|UNCONN)\s+\d+\s+\d+\s+(\S+):(\d{1,5}|\*)\s+(\S+):(\*|\d{1,5})(?:\s+(.*))?$/;
export function parseSs(text: string): Parsed<Listener[]> {
  const out: Listener[] = [];
  const ls = lines(text);
  if (ls.length > MAX) return refuse("ss: more lines than any workstation has");
  for (const l of ls) {
    const m = SS.exec(l.trim());
    if (!m) return refuse(`ss: a line that is not a socket: ${l.slice(0, 60)}`);
    if (m[4] === "*") continue; // a socket with no port yet
    const port = Number(m[4]);
    if (port < 1 || port > 65535) return refuse("ss: a port out of range");
    let host = m[3]!.replace(/^\[|\]$/g, "");
    const pct = /^(.*)%([A-Za-z0-9_.:@-]{1,32})$/.exec(host);
    const iface = pct ? pct[2]! : null;
    if (pct) host = pct[1]!.replace(/^\[|\]$/g, "");
    if (!isWildcard(host) && !isIP(host)) return refuse(`ss: an address that is not one: ${host.slice(0, 40)}`);
    const proc = m[7] ? /users:\(\("([^"]{1,64})",pid=(\d{1,8})/.exec(m[7]) : null;
    if (m[7] && !proc && !/^users:/.test(m[7])) return refuse("ss: a process column that is not ss's");
    out.push({ proto: m[1]!.startsWith("tcp") ? "tcp" : "udp", addr: host === "*" ? "0.0.0.0" : host, port, iface, process: proc ? proc[1]! : null, pid: proc ? Number(proc[2]) : null, scope: isLoopback(host) ? "loopback" : isWildcard(host) ? "wildcard" : "address" });
  }
  return { ok: true, data: out };
}

// ---------------------------------------------------------------------------------------------------------------
// firewalld: firewall-cmd --list-all-zones (each zone a header line, then "  key: value" lines).
export interface Zone { name: string; default: boolean; active: boolean; target: string; interfaces: string[]; sources: string[]; services: string[]; ports: string[]; rich: number }
const ZONE_KEYS = new Set(["target", "ingress-priority", "egress-priority", "icmp-block-inversion", "interfaces", "sources", "services", "ports", "protocols", "forward", "masquerade", "forward-ports", "source-ports", "icmp-blocks", "rich rules"]);
export function parseZones(text: string): Parsed<Zone[]> {
  const out: Zone[] = [];
  let z: Zone | null = null, inRich = false;
  const ls = lines(text);
  if (!ls.length) return refuse("firewall-cmd: no answer");
  if (ls.length > MAX) return refuse("firewall-cmd: more lines than any zone list has");
  for (const l of ls) {
    const head = /^([A-Za-z0-9_-]{1,40})(?: \(([a-z, ]{1,40})\))?$/.exec(l);
    if (head) { z = { name: head[1]!, default: /default/.test(head[2] ?? ""), active: /active/.test(head[2] ?? ""), target: "", interfaces: [], sources: [], services: [], ports: [], rich: 0 }; out.push(z); inRich = false; continue; }
    if (!z) return refuse("firewall-cmd: a setting before any zone");
    if (inRich && /^\t\s*rule /.test(l)) { z.rich++; continue; }
    const kv = /^ {1,4}([a-z -]{2,30}): ?(.*)$/.exec(l);
    if (!kv || !ZONE_KEYS.has(kv[1]!)) return refuse(`firewall-cmd: a line it does not write: ${l.slice(0, 60)}`);
    const v = kv[2]!.trim(), list = v ? v.split(/\s+/) : [];
    inRich = kv[1] === "rich rules";
    if (kv[1] === "target") { if (!/^(default|ACCEPT|DROP|REJECT|%%REJECT%%)$/.test(v)) return refuse("firewall-cmd: an unknown target"); z.target = v; }
    if (kv[1] === "interfaces") z.interfaces = list;
    if (kv[1] === "sources") z.sources = list;
    if (kv[1] === "services") z.services = list;
    if (kv[1] === "ports") { if (list.some((p) => !/^\d{1,5}(-\d{1,5})?\/(tcp|udp|sctp|dccp)$/.test(p))) return refuse("firewall-cmd: a port that is not one"); z.ports = list; }
  }
  if (out.some((x) => !x.target)) return refuse("firewall-cmd: a zone without a target");
  return { ok: true, data: out };
}

/** The ports firewalld's services open (the ones a workstation meets); an unknown service opens "some port". */
export const SERVICE_PORTS: Readonly<Record<string, string[]>> = {
  "dhcpv6-client": ["546/udp"], ssh: ["22/tcp"], mdns: ["5353/udp"], "samba-client": ["137/udp", "138/udp"], samba: ["139/tcp", "445/tcp"], cockpit: ["9090/tcp"],
  kdeconnect: ["1714-1764/tcp", "1714-1764/udp"], http: ["80/tcp"], https: ["443/tcp"], "ipp-client": ["631/udp"], ipp: ["631/tcp"], vnc: ["5900-5903/tcp"], rdp: ["3389/tcp"], "llmnr": ["5355/tcp", "5355/udp"],
};
const inRange = (spec: string, proto: string, port: number) => { const m = /^(\d+)(?:-(\d+))?\/(\w+)$/.exec(spec); return !!m && m[3] === proto && port >= Number(m[1]) && port <= Number(m[2] ?? m[1]); };

export interface Reach { iface: string; up: boolean; addrs: string[]; zone: string | null; target: string | null; allows: string[]; unknownServices: string[]; reachable: Listener[]; boundButDropped: Listener[] }
/** Per interface: the zone that guards it, what that zone lets in, and the listeners an outside host could reach. */
export function whatCanReachMe(ifaces: readonly Iface[], listeners: readonly Listener[], zones: readonly Zone[]): Reach[] {
  const dflt = zones.find((z) => z.default) ?? null;
  return ifaces.filter((i) => i.name !== "lo").map((i) => {
    const zone = zones.find((z) => z.interfaces.includes(i.name)) ?? dflt;
    const allows = zone ? [...zone.services.flatMap((s) => SERVICE_PORTS[s] ?? []), ...zone.ports] : [];
    const unknownServices = zone ? zone.services.filter((s) => !SERVICE_PORTS[s]) : [];
    const bound = listeners.filter((l) => l.scope === "wildcard" ? (l.iface === null || l.iface === i.name) : l.scope === "address" && i.addrs.includes(l.addr));
    const open = (l: Listener) => zone !== null && (zone.target === "ACCEPT" || allows.some((a) => inRange(a, l.proto, l.port)));
    // An interface without an address cannot be reached at all (the vault's tap before it has one, a down link).
    const reachable = i.addrs.length ? bound.filter(open) : [];
    return { iface: i.name, up: i.up, addrs: i.addrs, zone: zone?.name ?? null, target: zone?.target ?? null, allows, unknownServices, reachable, boundButDropped: bound.filter((l) => !reachable.includes(l)) };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Set-uid/set-gid programs: find / -xdev -perm /6000 -type f -printf '%m %u %g %p\n'; file capabilities: getcap -r.
export interface Suid { mode: string; user: string; group: string; path: string; setuid: boolean; setgid: boolean; expected: boolean }
/** What Fedora (Silverblue, Workstation) ships set-uid or set-gid. Anything else is listed for the owner to judge. */
export const KNOWN_SUID = new Set([
  "/usr/bin/chage", "/usr/bin/chfn", "/usr/bin/chsh", "/usr/bin/crontab", "/usr/bin/fusermount", "/usr/bin/fusermount3", "/usr/bin/gpasswd", "/usr/bin/mount", "/usr/bin/newgrp", "/usr/bin/passwd",
  "/usr/bin/pkexec", "/usr/bin/su", "/usr/bin/sudo", "/usr/bin/umount", "/usr/bin/write", "/usr/bin/at", "/usr/bin/vmware-user-suid-wrapper", "/usr/bin/newuidmap", "/usr/bin/newgidmap", "/usr/bin/locate", "/usr/bin/plocate",
  "/usr/sbin/grub2-set-bootflag", "/usr/sbin/pam_timestamp_check", "/usr/sbin/unix_chkpwd", "/usr/sbin/userhelper", "/usr/sbin/mount.nfs", "/usr/sbin/usernetctl",
  "/usr/libexec/dbus-1/dbus-daemon-launch-helper", "/usr/lib/polkit-1/polkit-agent-helper-1", "/usr/libexec/polkit-1/polkit-agent-helper-1", "/usr/libexec/openssh/ssh-keysign", "/usr/libexec/Xorg.wrap", "/usr/libexec/utempter/utempter", "/usr/libexec/spice-gtk-x86_64/spice-client-glib-usb-acl-helper", "/usr/libexec/qemu-bridge-helper", "/usr/libexec/cockpit-session",
]);
/** Fedora's set-uid programs the image build strips (rootfs/usr/lib/purser/workstation/suid-strip.list, ROADMAP.md 795):
 *  one found set-uid or set-gid again is unexpected, whatever Fedora ships. */
export const STRIPPED_SUID: ReadonlySet<string> = new Set([
  "/usr/bin/chage", "/usr/bin/chfn", "/usr/bin/chsh", "/usr/bin/gpasswd", "/usr/bin/newgrp", "/usr/bin/at", "/usr/bin/crontab", "/usr/bin/write", "/usr/bin/vmware-user-suid-wrapper",
  "/usr/sbin/pam_timestamp_check", "/usr/sbin/userhelper", "/usr/sbin/usernetctl", "/usr/sbin/mount.nfs",
  "/usr/libexec/Xorg.wrap", "/usr/libexec/openssh/ssh-keysign", "/usr/libexec/qemu-bridge-helper", "/usr/libexec/spice-gtk-x86_64/spice-client-glib-usb-acl-helper",
]);
export function parseSuid(text: string): Parsed<Suid[]> {
  const out: Suid[] = [];
  const ls = lines(text);
  if (ls.length > MAX) return refuse("find: more set-uid files than any image has");
  for (const l of ls) {
    const m = /^([0-7]{3,4}) ([a-z_][a-z0-9_-]{0,31}|\d{1,10}) ([a-z_][a-z0-9_-]{0,31}|\d{1,10}) (\/[^\0]{1,400})$/.exec(l);
    if (!m) return refuse(`find: a line that is not mode, owner, group and path: ${l.slice(0, 60)}`);
    const mode = parseInt(m[1]!, 8);
    if (!(mode & 0o6000)) return refuse(`find: ${m[4]!.slice(0, 60)} is neither set-uid nor set-gid`);
    if (/\/\.\.?(\/|$)/.test(m[4]!) || [...m[4]!].some((c) => c.charCodeAt(0) < 32)) return refuse("find: a path that is not plain");
    const path = m[4]!.replace(/^\/(bin|sbin|lib|lib64)\//, "/usr/$1/");
    out.push({ mode: m[1]!, user: m[2]!, group: m[3]!, path: m[4]!, setuid: !!(mode & 0o4000), setgid: !!(mode & 0o2000), expected: KNOWN_SUID.has(path) && !STRIPPED_SUID.has(path) });
  }
  return { ok: true, data: out };
}

export interface Cap { path: string; caps: string; expected: boolean }
export const KNOWN_CAPS = new Set(["/usr/bin/newuidmap", "/usr/bin/newgidmap", "/usr/bin/gnome-keyring-daemon", "/usr/bin/gnome-shell", "/usr/sbin/clockdiff", "/usr/bin/clockdiff", "/usr/sbin/arping", "/usr/bin/arping", "/usr/sbin/mtr-packet", "/usr/bin/mtr-packet", "/usr/libexec/gstreamer-1.0/gst-ptp-helper", "/usr/bin/ping", "/usr/sbin/ping", "/usr/bin/dumpcap", "/usr/bin/rlogin", "/usr/bin/rsh", "/usr/sbin/suexec"]);
export function parseGetcap(text: string): Parsed<Cap[]> {
  const out: Cap[] = [];
  const ls = lines(text);
  if (ls.length > MAX) return refuse("getcap: more lines than any image has");
  for (const l of ls) {
    // libcap 2.4x writes "/path cap_x,cap_y=ep"; older writes "/path = cap_x+ep".
    const m = /^(\/[^\s\0]{1,400}) (?:= )?((?:cap_[a-z_]+|all)(?:,cap_[a-z_]+)*[=+-][eip]{1,3}(?:[ ,](?:cap_[a-z_]+(?:,cap_[a-z_]+)*)?[=+-][eip]{1,3})*)$/.exec(l);
    if (!m) return refuse(`getcap: a line that is not a path and its capabilities: ${l.slice(0, 60)}`);
    out.push({ path: m[1]!, caps: m[2]!, expected: KNOWN_CAPS.has(m[1]!) });
  }
  return { ok: true, data: out };
}

// ---------------------------------------------------------------------------------------------------------------
// SELinux: getenforce, and the AVC denials in the journal (journalctl _TRANSPORT=audit -o json, MESSAGE lines).
export function parseGetenforce(text: string): Parsed<"Enforcing" | "Permissive" | "Disabled"> {
  const t = text.trim();
  return t === "Enforcing" || t === "Permissive" || t === "Disabled" ? { ok: true, data: t } : refuse("getenforce: not one of its three answers");
}
export interface Avc { at: string; perms: string[]; comm: string; scontext: string; tcontext: string; tclass: string; permissive: boolean }
const AVC = /avc: {1,2}denied {1,2}\{ ([a-z_ ]{1,200}) \} for {1,2}pid=\d{1,8} comm="([^"]{1,64})".*? scontext=([a-z0-9_:.,-]{1,200}) tcontext=([a-z0-9_:.,-]{1,200}) tclass=([a-z0-9_]{1,40}) permissive=([01])/;
export function parseAvc(entries: readonly { at: string; message: string }[]): Parsed<Avc[]> {
  const out: Avc[] = [];
  for (const e of entries.slice(0, MAX)) {
    if (!/avc:/.test(e.message)) continue; // the audit transport carries other records too
    if (/avc: {1,2}granted/.test(e.message)) continue;
    const m = AVC.exec(e.message);
    if (!m) return refuse(`an AVC line that is not the kernel's: ${e.message.slice(0, 60)}`);
    out.push({ at: e.at, perms: m[1]!.trim().split(/\s+/), comm: m[2]!, scontext: m[3]!, tcontext: m[4]!, tclass: m[5]!, permissive: m[6] === "1" });
  }
  return { ok: true, data: out };
}
/** The denials, grouped by who was denied what: the few lines that matter out of a burst. */
export function avcSummary(avcs: readonly Avc[]) {
  const m = new Map<string, { comm: string; scontext: string; tcontext: string; tclass: string; perms: Set<string>; n: number; last: string; permissive: boolean }>();
  for (const a of avcs) {
    const k = `${a.comm}|${a.scontext}|${a.tcontext}|${a.tclass}`;
    const g = m.get(k) ?? { comm: a.comm, scontext: a.scontext, tcontext: a.tcontext, tclass: a.tclass, perms: new Set<string>(), n: 0, last: "", permissive: a.permissive };
    for (const p of a.perms) g.perms.add(p);
    g.n++; if (a.at > g.last) g.last = a.at;
    m.set(k, g);
  }
  return [...m.values()].map((g) => ({ ...g, perms: [...g.perms].sort() })).sort((a, b) => b.n - a.n).slice(0, 50);
}

// ---------------------------------------------------------------------------------------------------------------
// USBGuard's history: its daemon's audit lines (journalctl -u usbguard -o json).
export interface UsbEvent { at: string; id: string; name: string; target: "allow" | "block" | "reject"; type: string; port: string }
export function parseUsbHistory(entries: readonly { at: string; message: string }[]): Parsed<UsbEvent[]> {
  const out: UsbEvent[] = [];
  for (const e of entries.slice(0, MAX)) {
    if (!/\btype='[A-Za-z.]+'/.test(e.message) || !/device\.rule='/.test(e.message)) continue; // the daemon's other lines
    const type = /\btype='([A-Za-z.]{3,40})'/.exec(e.message)?.[1] ?? "";
    const rule = /device\.rule='([^']{1,2000})'/.exec(e.message)?.[1] ?? "";
    const target = (/\btarget(?:\.new)?='(allow|block|reject)'/.exec(e.message)?.[1] ?? /^(allow|block|reject) /.exec(rule)?.[1]) as UsbEvent["target"] | undefined;
    const id = /\bid ([0-9a-f]{4}:[0-9a-f]{4})\b/.exec(rule)?.[1];
    if (!target || !id || !type) return refuse(`a USBGuard line without its device, verdict or kind: ${e.message.slice(0, 60)}`);
    out.push({ at: e.at, id, name: (/\bname "([^"]{0,80})"/.exec(rule)?.[1] ?? "").replace(/[^\w .:+-]/g, ""), target, type, port: /\bvia-port "([\w.-]{1,20})"/.exec(rule)?.[1] ?? "" });
  }
  return { ok: true, data: out };
}
/** Every device seen, with each verdict it got and when it was first and last seen. */
export function usbHistory(events: readonly UsbEvent[]) {
  const m = new Map<string, { id: string; name: string; first: string; last: string; allow: number; block: number; reject: number; ports: string[] }>();
  for (const e of events) {
    const g = m.get(e.id) ?? { id: e.id, name: e.name, first: e.at, last: e.at, allow: 0, block: 0, reject: 0, ports: [] };
    g[e.target]++; if (e.at < g.first) g.first = e.at; if (e.at > g.last) g.last = e.at; if (e.name && !g.name) g.name = e.name;
    if (e.port && !g.ports.includes(e.port)) g.ports.push(e.port);
    m.set(e.id, g);
  }
  return [...m.values()].sort((a, b) => (a.last < b.last ? 1 : -1)).slice(0, 200);
}

// ---------------------------------------------------------------------------------------------------------------
// The honeyfiles. The decoys sit in /etc/purser/honey (root only, 0700); the audit watches every read there, and a
// read is an alarm: so this page never lists that directory or opens a decoy (that would be a read). It names them from
// the plant script itself, shows the plant unit's state, and the reads the guard has seen.
export const HONEY_DIR = "/etc/purser/honey";
export const HONEY_PLANT = "/usr/libexec/purser/purser-honey-plant";
export const HONEY_REPLANT_UNIT = "purser-honey-replant.service";
/** The decoys' names, as the plant script writes them (`plant <name> …`). */
export function honeyNames(script: string | null): string[] {
  if (!script) return [];
  return [...new Set([...script.matchAll(/^plant ([A-Za-z0-9._-]{1,64}) /gm)].map((m) => m[1]!))];
}
/** `systemctl show -p ActiveState,Result,ExecMainExitTimestamp,ConditionResult` of the plant unit. */
export function parseUnitShow(text: string): Parsed<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const l of lines(text)) {
    const m = /^([A-Za-z]{2,40})=(.{0,200})$/.exec(l);
    if (!m) return refuse("systemctl show: a line that is not Key=value");
    out[m[1]!] = m[2]!;
  }
  return { ok: true, data: out };
}
export function honeyView(o: { script: string | null; plantUnit: Parsed<Record<string, string>>; reads: readonly { at: string; summary: string; severity: string }[] }) {
  const names = honeyNames(o.script);
  const u = o.plantUnit.ok ? o.plantUnit.data : null;
  const planted = u ? (u.ConditionResult === "no" ? "planted (the marker is there, so the unit skipped)" : u.Result === "success" && u.ExecMainExitTimestamp ? `planted ${u.ExecMainExitTimestamp}` : u.Result && u.Result !== "success" ? `the plant unit failed: ${u.Result}` : "not planted yet") : "unknown: systemd did not answer";
  return {
    dir: HONEY_DIR, decoys: names.map((n) => `${HONEY_DIR}/${n}`), planted,
    watched: "auditd: -w /etc/purser/honey/ -p r -k purser-honey; purser-guard turns a read into a critical finding, locks every session and proposes dropping the link",
    reads: o.reads.slice(0, 50),
    replant: { unit: HONEY_REPLANT_UNIT, how: "New decoys with fresh honeytokens, replacing the old ones: run0 systemctl start purser-honey-replant.service, in a terminal that asks for the administrator's password.", never: "This page never lists or opens the decoys: that read would be the alarm." },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The attack-surface score: 100 less what a parsed answer proves. Each input that did not answer or did not parse is
// "not proven": not counted either way, and the confidence says how much of the machine the score covers.
export interface SurfaceInputs {
  ip: Parsed<Iface[]>; ss: Parsed<Listener[]>; zones: Parsed<Zone[]>; suid: Parsed<Suid[]>; caps: Parsed<Cap[]>;
  selinux: Parsed<"Enforcing" | "Permissive" | "Disabled">; avc: Parsed<Avc[]>; usb: Parsed<UsbEvent[]>;
}
export interface Deduction { points: number; what: string; proof: string }
export function attackSurface(i: SurfaceInputs) {
  const d: Deduction[] = [];
  const notProven = (Object.entries(i) as [keyof SurfaceInputs, Parsed<unknown>][]).filter(([, v]) => !v.ok).map(([k, v]) => ({ input: k, why: (v as { reason: string }).reason }));
  if (i.ip.ok && i.ss.ok && i.zones.ok) {
    const zonesSeen = new Set<string>();
    for (const r of whatCanReachMe(i.ip.data, i.ss.data, i.zones.data)) {
      // The DHCPv6 client's port is let in by design (the zone's one service), so the machine can get an address.
      for (const l of r.reachable.filter((x) => !(x.proto === "udp" && x.port === 546))) d.push({ points: 15, what: `${l.proto}/${l.port} (${l.process ?? "unknown program"}) can be reached on ${r.iface}`, proof: `ss: bound to ${l.addr}; firewalld zone ${r.zone ?? "none"} lets it in` });
      if (r.zone === null) { if (r.addrs.length) d.push({ points: 10, what: `${r.iface} has no firewall zone`, proof: "firewalld: no zone names it and there is no default" }); continue; }
      // What a zone opens is counted once per zone, however many interfaces it guards.
      if (zonesSeen.has(r.zone)) continue;
      zonesSeen.add(r.zone);
      if (r.target === "ACCEPT") d.push({ points: 20, what: `the zone ${r.zone} (${r.iface}) accepts everything`, proof: "firewalld: target ACCEPT" });
      for (const s of r.unknownServices) d.push({ points: 5, what: `the zone ${r.zone} (${r.iface}) lets in the service ${s}`, proof: `firewalld: services ${s}` });
      for (const p of r.allows.filter((a) => a !== "546/udp")) d.push({ points: 3, what: `the zone ${r.zone} (${r.iface}) opens ${p}`, proof: `firewalld zone ${r.zone}` });
    }
    const wild = i.ss.data.filter((l) => l.scope === "wildcard");
    for (const l of wild) d.push({ points: 1, what: `${l.proto}/${l.port} (${l.process ?? "unknown"}) listens on every address (the firewall drops it; loopback would be enough)`, proof: "ss: bound to the wildcard" });
  }
  if (i.selinux.ok && i.selinux.data !== "Enforcing") d.push({ points: 20, what: `SELinux is ${i.selinux.data}`, proof: "getenforce" });
  if (i.suid.ok) for (const s of i.suid.data.filter((x) => !x.expected)) d.push({ points: 5, what: `${s.path} is set-${s.setuid ? "uid" : "gid"} ${s.setuid ? s.user : s.group} and not in Fedora's list`, proof: `find: mode ${s.mode}` });
  if (i.caps.ok) for (const c of i.caps.data.filter((x) => !x.expected)) d.push({ points: 3, what: `${c.path} holds ${c.caps}`, proof: "getcap" });
  if (i.avc.ok) { const live = i.avc.data.filter((a) => a.permissive); if (live.length) d.push({ points: 5, what: `${live.length} SELinux denial(s) were only logged (a permissive domain)`, proof: "AVC permissive=1" }); }
  if (i.usb.ok) { const let_in = usbHistory(i.usb.data).filter((u) => u.allow && (u.block || u.reject)); for (const u of let_in.slice(0, 5)) d.push({ points: 2, what: `USB ${u.id} ${u.name} was blocked and later let in`, proof: "USBGuard's history" }); }
  const total = Object.keys(i).length, answered = total - notProven.length;
  const lost = Math.min(100, d.reduce((n, x) => n + x.points, 0));
  return {
    score: answered ? 100 - lost : null,
    confidence: `${answered} of ${total} inputs answered`,
    answered, total,
    deductions: d.sort((a, b) => b.points - a.points).slice(0, 100),
    notProven,
    rule: "100 less each deduction a parsed answer proves; an input that did not answer or did not parse counts neither way and lowers the confidence",
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The probe: from this machine, to this machine's own addresses only, which ports answer. A connect from here to its
// own address goes over loopback (the firewall's loopback rule lets it in), so this shows what is bound to that
// address, not what the firewall lets in from outside: the page says so.
export type Connect = (host: string, port: number, timeoutMs: number) => Promise<boolean>;
export const PROBE = z.strictObject({ target: z.string().min(1).max(64).default("127.0.0.1"), ports: z.array(z.number().int().min(1).max(65535)).min(1).max(64).optional() });
export async function selfProbe(body: unknown, own: readonly Iface[], listeners: readonly Listener[], connect: Connect) {
  const b = PROBE.parse(body ?? {});
  const host = assertLocalTarget(b.target, own); // throws before any socket for another host
  const ports = b.ports ?? [...new Set(listeners.filter((l) => l.proto === "tcp").map((l) => l.port))].slice(0, 64);
  const out: { port: number; open: boolean }[] = [];
  for (const p of ports) out.push({ port: p, open: await connect(host, p, 400) });
  return { target: host, ports: out, note: "From this machine to itself: it shows what is bound to that address. What an outside host can reach is in \u201cwhat can reach me\u201d, from the firewall's zones." };
}
