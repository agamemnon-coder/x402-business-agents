/**
 * Purser VPN: NetworkManager's VPN and WireGuard connections (nmcli, as the desktop user, which NetworkManager allows
 * for the active local session): which exist, which is up, up and down by UUID. Importing a WireGuard file adds a
 * route for traffic, so it is asked on the secure screen first (PIN and key, purser-gated "vpn.import"). No secret
 * from a connection is read or shown.
 */
import { spawnSync } from "node:child_process";
import { isIP } from "node:net";
import { z } from "zod";

export const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
export interface Conn { name: string; uuid: string; type: "vpn" | "wireguard"; device: string; active: boolean }
/** nmcli -t: fields split on ':' with '\:' and '\\' escaped. */
function fields(line: string): string[] { const out: string[] = []; let cur = ""; for (let i = 0; i < line.length; i++) { const c = line[i]!; if (c === "\\" && i + 1 < line.length) { cur += line[++i]; continue; } if (c === ":") { out.push(cur); cur = ""; continue; } cur += c; } out.push(cur); return out; }
export function parseConnections(text: string): Conn[] {
  return text.split("\n").filter(Boolean).flatMap((l) => { const [name, uuid, type, device, state] = fields(l); if (!Uuid.safeParse(uuid).success || (type !== "vpn" && type !== "wireguard")) return []; return [{ name: (name ?? "").slice(0, 80), uuid: uuid!, type, device: (device ?? "").slice(0, 16), active: state === "activated" }]; });
}
/** A WireGuard file's name becomes the interface's name: at most 15 characters, letters, digits, - and _. */
export const wireguardName = (file: string) => /^[A-Za-z0-9_-]{1,15}\.conf$/.test(file) ? file.slice(0, -5) : null;

type Run = (args: string[]) => { status: number | null; stdout: string };
export function vpnControl(run: Run = (a) => { const r = spawnSync("nmcli", a, { encoding: "utf8", timeout: 20_000 }); return { status: r.status, stdout: r.stdout ?? "" }; }) {
  return {
    list() { const r = run(["-t", "-f", "NAME,UUID,TYPE,DEVICE,STATE", "connection", "show"]); return { connections: r.status === 0 ? parseConnections(r.stdout) : [], note: r.status === 0 ? null : "NetworkManager did not answer (nmcli)" }; },
    up(uuid: unknown) { const u = Uuid.parse(uuid); return run(["connection", "up", "uuid", u]).status === 0; },
    down(uuid: unknown) { const u = Uuid.parse(uuid); return run(["connection", "down", "uuid", u]).status === 0; },
    importWireguard(path: string) { return run(["connection", "import", "type", "wireguard", "file", path]).status === 0; },
  };
}

/** A WireGuard file's [Peer] endpoints: host (IPv4, [IPv6] or a name) and port. */
export function parseEndpoints(conf: string): { host: string; port: number }[] {
  return [...conf.matchAll(/^\s*Endpoint\s*=\s*(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]{1,253}):(\d{1,5})\s*$/gm)].map((m) => ({ host: m[1]!.replace(/^\[|\]$/g, ""), port: Number(m[2]) })).filter((e) => e.port > 0 && e.port < 65536).slice(0, 16);
}

const Endpoint = z.object({ ip: z.string().refine((x) => isIP(x) !== 0, "not an IP address"), port: z.number().int().min(1).max(65535) });
/**
 * The kill switch (nftables, loaded by purser-vpn-killswitch.service as root): traffic leaves only through the loopback
 * and VPN interfaces (wg*, tun*), plus DHCP to get an address and the VPN's own servers to reach them. Nothing else, and
 * no exception for connections already open: when the VPN drops, the machine goes quiet until it is back.
 */
export function killswitchRules(endpoints: unknown): string {
  const eps = z.array(Endpoint).min(1).max(16).parse(endpoints);
  const lines = [
    "table inet purser_vpn_killswitch {",
    "  chain out {",
    "    type filter hook output priority filter; policy drop;",
    '    oifname "lo" accept',
    '    oifname "wg*" accept',
    '    oifname "tun*" accept',
    "    udp sport 68 udp dport 67 accept",
    "    udp sport 546 udp dport 547 accept",
    "    icmpv6 type { nd-router-solicit, nd-neighbor-solicit, nd-neighbor-advert } accept",
    ...eps.map((e) => `    ${isIP(e.ip) === 6 ? "ip6" : "ip"} daddr ${e.ip} udp dport ${e.port} accept`),
    "  }",
    "}",
  ];
  return `${lines.join("\n")}\n`;
}

/** https://www.cloudflare.com/cdn-cgi/trace: the address the internet sees, its country, WARP or not. */
export function parseTrace(text: string): { ip: string; country: string | null; warp: boolean } {
  const f = Object.fromEntries(text.split("\n").map((l) => l.split("=")).filter((x) => x.length === 2).map(([k, v]) => [k!.trim(), v!.trim()]));
  const ip = z.string().refine((x) => isIP(x) !== 0).parse(f.ip);
  return { ip, country: /^[A-Z]{2}$/.test(f.loc ?? "") ? f.loc! : null, warp: f.warp === "on" || f.warp === "plus" };
}
