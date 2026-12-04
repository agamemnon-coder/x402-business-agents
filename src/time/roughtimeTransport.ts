// How a Roughtime request reaches a server (secure time, 4 Dec): one packet out, one packet back (RFC 10049 5).
//   udpTransport     Node's dgram: the transport every pinned server publishes. The runner and the notary use it.
//   tcpTransport     Node's net: RFC 10049 5 lets a client fall back to TCP (servers SHOULD answer on it).
//   socketTransport  any TCP socket with WHATWG streams, such as Cloudflare Workers' connect() from "cloudflare:sockets"
//                    (TCP only: Workers cannot send UDP). Handed in by the caller, so this module imports nothing
//                    Workers-only and the runner never loads it.
// Each answers the first whole packet and nothing else; a timeout or a malformed frame is an error, and an error is
// counted as no answer from that server (it never counts as agreement).

import { createSocket } from "node:dgram";
import { connect } from "node:net";
import type { RoughtimeServer, RoughtimeTransport } from "./roughtime.js";

const MAX_PACKET = 64 * 1024;

function hostPort(address: string): { host: string; port: number } {
  const m = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(address);
  if (!m || Number(m[2]) > 65535) throw new Error(`not host:port: ${address}`);
  return { host: m[1]!, port: Number(m[2]) };
}

function addressOf(server: RoughtimeServer, protocol: "udp" | "tcp"): { host: string; port: number } {
  const a = server.addresses.find((x) => x.protocol === protocol);
  if (!a) throw new Error(`${server.name} has no ${protocol} address`);
  return hostPort(a.address);
}

/** One UDP datagram out, the first datagram from that host and port back. */
export function udpTransport(timeoutMs = 3000): RoughtimeTransport {
  return (server, request) => new Promise<Uint8Array>((resolve, reject) => {
    const { host, port } = addressOf(server, "udp");
    const socket = createSocket(host.includes(":") ? "udp6" : "udp4");
    const done = (e: Error | null, b?: Uint8Array) => {
      clearTimeout(timer);
      socket.close();
      if (e) reject(e); else resolve(b!);
    };
    const timer = setTimeout(() => done(new Error(`${server.name}: no UDP answer within ${timeoutMs} ms`)), timeoutMs);
    socket.on("error", (e) => done(e));
    socket.on("message", (msg, rinfo) => {
      if (rinfo.port !== port) return;
      done(null, new Uint8Array(msg));
    });
    socket.send(request, port, host, (e) => { if (e) done(e); });
  });
}

/** Reads one framed packet (12-byte header with its length, then the message) from a byte stream. */
class Framer {
  private buf = new Uint8Array(0);
  push(chunk: Uint8Array): Uint8Array | null {
    const next = new Uint8Array(this.buf.length + chunk.length);
    next.set(this.buf);
    next.set(chunk, this.buf.length);
    this.buf = next;
    if (this.buf.length < 12) return null;
    const len = new DataView(this.buf.buffer).getUint32(8, true);
    if (len > MAX_PACKET) throw new Error("a Roughtime packet larger than any answer we accept");
    return this.buf.length >= 12 + len ? this.buf.slice(0, 12 + len) : null;
  }
}

/** One request over a TCP connection, the first whole packet back. */
export function tcpTransport(timeoutMs = 3000): RoughtimeTransport {
  return (server, request) => new Promise<Uint8Array>((resolve, reject) => {
    const { host, port } = addressOf(server, "tcp");
    const framer = new Framer();
    const socket = connect({ host, port });
    const done = (e: Error | null, b?: Uint8Array) => {
      clearTimeout(timer);
      socket.destroy();
      if (e) reject(e); else resolve(b!);
    };
    const timer = setTimeout(() => done(new Error(`${server.name}: no TCP answer within ${timeoutMs} ms`)), timeoutMs);
    socket.on("error", (e) => done(e));
    socket.on("connect", () => socket.write(request));
    socket.on("data", (chunk: Buffer) => {
      try {
        const p = framer.push(new Uint8Array(chunk));
        if (p) done(null, p);
      } catch (e) { done(e as Error); }
    });
  });
}

/** The shape of Cloudflare Workers' connect() (cloudflare:sockets), and of any socket with WHATWG streams. */
export type StreamConnect = (address: { hostname: string; port: number }) => {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
};

/** One request over a stream socket (Workers: pass connect from "cloudflare:sockets"), the first whole packet back. */
export function socketTransport(open: StreamConnect, timeoutMs = 3000): RoughtimeTransport {
  return async (server, request) => {
    const { host, port } = addressOf(server, "tcp");
    const socket = open({ hostname: host, port });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${server.name}: no TCP answer within ${timeoutMs} ms`)), timeoutMs); });
    const exchange = (async () => {
      const w = socket.writable.getWriter();
      await w.write(request);
      w.releaseLock();
      const r = socket.readable.getReader();
      const framer = new Framer();
      for (;;) {
        const { value, done } = await r.read();
        if (done) throw new Error(`${server.name}: the connection closed before a whole packet`);
        const p = framer.push(value);
        if (p) return p;
      }
    })();
    try {
      return await Promise.race([exchange, timeout]);
    } finally {
      clearTimeout(timer);
      void socket.close().catch(() => {});
    }
  };
}

/** UDP first, TCP when UDP gave nothing (RFC 10049 5: "SHOULD attempt to use the TCP transport mode"). */
export function udpThenTcp(udp: RoughtimeTransport = udpTransport(), tcp: RoughtimeTransport = tcpTransport()): RoughtimeTransport {
  return async (server, request) => {
    try { return await udp(server, request); } catch (e) {
      if (!server.addresses.some((a) => a.protocol === "tcp")) throw e;
      return tcp(server, request);
    }
  };
}
