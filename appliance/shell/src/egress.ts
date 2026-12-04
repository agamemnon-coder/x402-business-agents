// purser-egress: the kiosk's only way out. A CONNECT-only HTTP proxy on 127.0.0.1:8451 (socket-activated) that opens
// a tunnel to exactly one host, the configured Purser Cloud host, on port 443, and to nothing else. Chromium uses it for
// every request (managed policy ProxySettings, fixed_servers); the firewall lets only the approver reach it and only
// this proxy's user out on 443, to that host's addresses (@cloud_host).
//
// Why a proxy and not a per-user nftables rule alone: Purser Cloud runs on a shared CDN edge (Cloudflare), so its IP
// addresses serve many other sites too; an address rule would let the kiosk reach all of them. "Exactly this host" is a
// name, and only something that sees the name can enforce it. The address set is kept as a second fence.
//
// DNS rebinding: the name is resolved here, through the local resolver (DNSSEC, DNS over TLS), and an answer with a
// private, loopback, link-local, shared (CGNAT), multicast or tunnel address is refused: the proxy never connects to
// this machine, the home network or the tunnel because a name said so. TLS stays end to end (Chromium to Purser Cloud);
// the proxy never sees the content. Request lines and headers are data: parsed with fixed limits, never interpreted.
import { lookup as dnsLookup } from "node:dns/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { connect, isIPv4, type Socket } from "node:net";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { HOSTNAME } from "./settings.js";

export type Lookup = (host: string) => Promise<string[]>;
export const systemLookup: Lookup = async (host) => (await dnsLookup(host, { all: true, family: 4, verbatim: true })).map((a) => a.address);

/** Only globally routable unicast IPv4 (RFC 6890 special-purpose blocks refused), and never the tunnel's 10.73.0.0/24. */
export function isPublicIPv4(a: string): boolean {
  if (!isIPv4(a)) return false;
  const [x, y] = a.split(".").map(Number) as [number, number];
  if (x === 0 || x === 10 || x === 127 || x >= 224) return false; // this network, private, loopback, multicast, reserved
  if (x === 100 && y >= 64 && y <= 127) return false; // shared address space (CGNAT)
  if (x === 169 && y === 254) return false; // link-local
  if (x === 172 && y >= 16 && y <= 31) return false; // private
  if (x === 192 && (y === 168 || (y === 0 && /^192\.0\.[02]\./.test(a)))) return false; // private, IETF, TEST-NET-1
  if (x === 198 && (y === 18 || y === 19)) return false; // benchmarking
  if (/^198\.51\.100\.|^203\.0\.113\./.test(a)) return false; // TEST-NET-2, -3
  return true;
}

export function readCloudHost(path = "/etc/purser/egress.conf"): string {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch { return ""; }
  const v = /^CLOUD_HOST=(.*)$/m.exec(text)?.[1]?.trim() ?? "";
  return HOSTNAME.test(v) ? v : "";
}

export interface EgressOptions {
  host: string;
  lookup?: Lookup;
  /** Where to connect (tests point it at a local server); by default the resolved address, port 443. */
  dial?: (address: string, port: number) => Socket;
  state?: string;
  log?: (e: Record<string, unknown>) => void;
}

const AUTHORITY = /^([a-z0-9.-]{1,253}):([0-9]{1,5})$/;

export function createEgress(o: EgressOptions): Server {
  const lookup = o.lookup ?? systemLookup;
  const dial = o.dial ?? ((address: string, port: number) => connect({ host: address, port }));
  const log = o.log ?? ((e) => process.stdout.write(`PURSER_EGRESS_EVENT=${JSON.stringify(e)}\n`));
  const state = { host: o.host, last_ok: "", last_refused: "", refused: 0 };
  const save = () => {
    if (!o.state) return;
    try { mkdirSync(dirname(o.state), { recursive: true }); writeFileSync(`${o.state}.part`, JSON.stringify(state)); renameSync(`${o.state}.part`, o.state); } catch { /* status only */ }
  };
  const refuse = (sock: Socket, code: number, why: string, target: string) => {
    state.last_refused = new Date().toISOString(); state.refused++; save();
    log({ event: "egress.refused", target: target.slice(0, 120), why });
    sock.end(`HTTP/1.1 ${code} ${code === 405 ? "Method Not Allowed" : "Forbidden"}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
  };
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 15_000 }, (req, res) => {
    // Only CONNECT: a plain http:// request through the proxy is refused (the kiosk is HTTPS only).
    state.last_refused = new Date().toISOString(); state.refused++; save();
    log({ event: "egress.refused", target: String(req.url ?? "").slice(0, 120), why: "not CONNECT" });
    res.writeHead(405, { Connection: "close" }).end();
  });
  server.on("connect", (req: IncomingMessage, client: Socket, head: Buffer) => {
    const target = String(req.url ?? "").toLowerCase();
    const m = AUTHORITY.exec(target);
    if (!o.host) return refuse(client, 403, "no Purser Cloud host is configured", target);
    if (!m || m[1] !== o.host || m[2] !== "443") return refuse(client, 403, "not the Purser Cloud host on 443", target);
    lookup(o.host).then((addrs) => {
      const pub = addrs.filter(isPublicIPv4);
      if (!addrs.length || pub.length !== addrs.length) return refuse(client, 403, addrs.length ? "the name answered a private or special address (rebinding refused)" : "the name did not resolve", target);
      const up = dial(pub[0]!, 443);
      up.setTimeout(30_000, () => up.destroy());
      up.once("connect", () => {
        state.last_ok = new Date().toISOString(); save();
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) up.write(head);
        up.pipe(client); client.pipe(up);
      });
      const close = () => { up.destroy(); client.destroy(); };
      up.on("error", () => { if (!client.destroyed) refuse(client, 403, "the host did not answer", target); up.destroy(); });
      client.on("error", close); client.on("close", () => up.destroy());
    }, () => refuse(client, 403, "the name did not resolve", target));
  });
  return server;
}

/** Run as the service: the socket systemd passes (LISTEN_FDS), or 127.0.0.1:8451 for a local try. */
export function main(): void {
  const host = readCloudHost();
  const server = createEgress({ host, state: "/run/purser-egress/state.json" });
  if (process.env.LISTEN_FDS === "1") server.listen({ fd: 3 });
  else server.listen(8451, "127.0.0.1");
}
