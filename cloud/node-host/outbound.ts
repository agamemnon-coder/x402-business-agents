// Where this server may call out to. A company sets addresses for Purser to call (alert webhooks, a Claude client's
// document), and cloud/src/egress.ts checks the name. What it cannot see is a public name whose DNS points at a private
// address: on Cloudflare that leads nowhere, here it would lead to this machine, its network or the cloud's metadata
// service, which gives out logins. So every connection of this process's fetch is held to the address it really goes to,
// after the name was looked up, on each redirect too.
import { BlockList, connect as tcp, isIP, type NetConnectOpts, type Socket } from "node:net";
import { connect as tls } from "node:tls";

/** This machine, private networks, link-local (the metadata service), carrier-grade NAT, test and multicast ranges. */
export const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["168.63.129.16", 32], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) PRIVATE.addSubnet(net, bits, "ipv6");

type Done = (e: Error | null, socket: Socket | null) => void;
interface To { hostname: string; port?: string; protocol: string; servername?: string }

/** Opens one connection, for the fetch of Node itself: refused (ERR_IP_BLOCKED) before a packet goes to an address on the list. */
export function connector(blockList: BlockList, connectMs = 10_000) {
  return (to: To, done: Done): void => {
    const secure = to.protocol === "https:", host = to.hostname.replace(/^\[(.+)\]$/, "$1");
    const socket = tcp({ host, port: Number(to.port) || (secure ? 443 : 80), blockList, noDelay: true, keepAlive: true } as NetConnectOpts);
    const name = to.servername || host;
    let told = false;
    const tell = (e: Error | null, made: Socket = socket): void => { if (told) return; told = true; clearTimeout(timer); if (e) { socket.destroy(); done(e, null); } else done(null, made); };
    const timer = setTimeout(() => { tell(new Error("no connection in time")); }, connectMs);
    socket.once("error", tell);
    // TLS begins on a connection that is there. A name with two addresses gets a new connection under the same socket when the
    // first does not answer, or is refused here; with TLS already on it, that ends the whole process (Node 22, a segmentation
    // fault), and anybody can give his name two addresses.
    socket.once("connect", () => {
      if (!secure) { tell(null); return; }
      const s = tls({ socket, ...(isIP(name) ? {} : { servername: name }), host: name, rejectUnauthorized: true, minVersion: "TLSv1.2", ALPNProtocols: ["http/1.1"] });
      s.once("secureConnect", () => { tell(null, s); });
      s.once("error", tell);
    });
  };
}

/** Node's fetch keeps the thing that makes its connections under this name; there is no other way to it without a package. */
const AGENT = Symbol.for("undici.globalDispatcher.1");

/**
 * Puts every fetch of this process behind that, and tries it: a call to `probe`, over plain http and over TLS, has to be
 * refused by this very rule. Throws where this Node has no such place or does not keep to it: then nothing starts.
 */
export async function onlyPublicAddresses(blockList: BlockList = PRIVATE, probe: string | null = "127.0.0.1:65535"): Promise<void> {
  // The first fetch puts it there; this one asks nobody.
  await (await fetch("data:,")).arrayBuffer();
  const g = globalThis as unknown as Record<symbol, { constructor: new (o: object) => object } | undefined>;
  const Agent = g[AGENT]?.constructor;
  if (Agent?.name !== "Agent") throw new Error("this version of Node does not let this server choose where its calls go; it does not start");
  g[AGENT] = new Agent({ connect: connector(blockList) }) as never;
  if (probe !== null) for (const scheme of ["http", "https"]) {
    const said = await fetch(`${scheme}://${probe}/`, { signal: AbortSignal.timeout(5_000) }).then(() => null, (e: unknown) => (e as { cause?: { code?: unknown } }).cause?.code);
    if (said !== "ERR_IP_BLOCKED") throw new Error("this version of Node does not keep this server's calls away from this machine; it does not start");
  }
}
