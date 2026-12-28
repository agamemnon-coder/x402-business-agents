// HTTPS through a Purser OS egress proxy (CONNECT), for the programs that fetch: purser-fetchd (the repository, the
// releases, Purser Cloud's security answers), the SIEM export. node:http and node:tls only (the bundled programs run
// under node --jitless, where fetch's WebAssembly parser cannot load). TLS is end to end and verified against the
// system's CA store; the proxy only ever sees a host name and a port, and refuses anything its allowlist does not hold.
//
// A redirect is followed only to a host this caller allows (GitHub's release assets move from api.github.com to
// release-assets.githubusercontent.com), at most three times, and never with the Authorization header to another host.
// Bodies are bounded; nothing here logs a header (a token rides in one).
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Socket } from "node:net";
import { connect as tlsConnect, type PeerCertificate, type TLSSocket } from "node:tls";

export interface Reply { status: number; headers: Record<string, string>; body: Buffer; cert: { host: string; valid_to: string; issuer: string } | null }
export interface GetOptions {
  proxy: { host: string; port: number };
  headers?: Record<string, string>;
  /** Hosts a redirect may lead to (the first URL's host is always allowed). */
  allow?: readonly string[];
  maxBytes?: number;
  timeoutMs?: number;
  /** Tests: plain TCP to a local server instead of TLS. */
  insecureForTest?: boolean;
  method?: "GET" | "POST";
  body?: Buffer | string;
}
export type Get = (url: string, o: GetOptions) => Promise<Reply>;

/** Open a CONNECT tunnel through the proxy; resolves with the raw socket once the proxy says 200. */
export function tunnel(proxy: { host: string; port: number }, host: string, port: number, timeoutMs = 20_000): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: proxy.host, port: proxy.port, method: "CONNECT", path: `${host}:${port}`, headers: { Host: `${host}:${port}` }, timeout: timeoutMs });
    req.on("connect", (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); reject(new Error(`the egress proxy refused ${host}:${port} (HTTP ${res.statusCode})`)); return; }
      resolve(socket);
    });
    req.on("timeout", () => req.destroy(new Error("the egress proxy did not answer")));
    req.on("error", (e) => reject(new Error(`no egress proxy: ${e.message}`)));
    req.end();
  });
}

const certOf = (host: string, c: PeerCertificate | null | undefined) => (c && c.valid_to ? { host, valid_to: new Date(c.valid_to).toISOString(), issuer: String(c.issuer?.O ?? c.issuer?.CN ?? "").slice(0, 80) } : null);

export const proxiedRequest: Get = async (url, o) => {
  let target = new URL(url);
  const first = target.host;
  const allow = new Set([first, ...(o.allow ?? [])]);
  for (let hop = 0; hop < 4; hop++) {
    if (target.protocol !== "https:" || !allow.has(target.hostname)) throw new Error(`refused: ${target.protocol}//${target.hostname} is not an allowed host`);
    const port = Number(target.port || 443);
    const raw = await tunnel(o.proxy, target.hostname, port, o.timeoutMs);
    const sock: Socket = o.insecureForTest ? raw : tlsConnect({ socket: raw, servername: target.hostname, minVersion: "TLSv1.2", rejectUnauthorized: true, ALPNProtocols: ["http/1.1"] });
    const headers: Record<string, string> = { "User-Agent": "purser-os", Accept: "application/json", ...(o.headers ?? {}) };
    // Never carry a credential to another host than the first.
    if (target.hostname !== new URL(url).hostname) { delete headers.Authorization; delete headers.authorization; }
    const reply = await new Promise<Reply>((resolve, reject) => {
      const maker = o.insecureForTest ? httpRequest : httpsRequest;
      const req = maker({ host: target.hostname, port, path: target.pathname + target.search, method: o.method ?? "GET", headers, createConnection: () => sock, timeout: o.timeoutMs ?? 30_000, agent: false } as never, (res) => {
        const chunks: Buffer[] = []; let n = 0; const max = o.maxBytes ?? 2 << 20;
        res.on("data", (c: Buffer) => { n += c.length; if (n > max) { req.destroy(new Error(`the answer is over ${max} bytes`)); return; } chunks.push(c); });
        res.on("end", () => {
          const h: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") h[k] = v;
          const cert = o.insecureForTest ? null : certOf(target.hostname, (sock as TLSSocket).getPeerCertificate?.());
          resolve({ status: res.statusCode ?? 0, headers: h, body: Buffer.concat(chunks), cert });
        });
        res.on("error", reject);
      });
      req.on("timeout", () => req.destroy(new Error("no answer in time")));
      req.on("error", reject);
      if (o.body !== undefined) req.write(o.body);
      req.end();
    });
    if ([301, 302, 303, 307, 308].includes(reply.status) && reply.headers.location) { target = new URL(reply.headers.location, target); continue; }
    return reply;
  }
  throw new Error("too many redirects");
};

/** A release file to disk, streamed (an image is too large to hold), with its SHA-256; redirects as proxiedRequest. */
export async function proxiedDownload(url: string, o: GetOptions, toPath: string, maxBytes = 8 * 2 ** 30): Promise<{ status: number; sha256: string; bytes: number }> {
  const { createHash } = await import("node:crypto");
  const { createWriteStream } = await import("node:fs");
  let target = new URL(url);
  const allow = new Set([target.hostname, ...(o.allow ?? [])]);
  for (let hop = 0; hop < 4; hop++) {
    if (target.protocol !== "https:" || !allow.has(target.hostname)) throw new Error(`refused: ${target.hostname} is not an allowed host`);
    const raw = await tunnel(o.proxy, target.hostname, Number(target.port || 443), o.timeoutMs);
    const sock = tlsConnect({ socket: raw, servername: target.hostname, minVersion: "TLSv1.2", rejectUnauthorized: true });
    const headers: Record<string, string> = { "User-Agent": "purser-os", ...(o.headers ?? {}) };
    if (target.hostname !== new URL(url).hostname) { delete headers.Authorization; delete headers.authorization; }
    const r = await new Promise<{ status: number; location?: string; sha256: string; bytes: number }>((resolve, reject) => {
      const req = httpsRequest({ host: target.hostname, path: target.pathname + target.search, headers, createConnection: () => sock, agent: false } as never, (res) => {
        if ((res.statusCode ?? 0) >= 300 && (res.statusCode ?? 0) < 400) { res.resume(); resolve({ status: res.statusCode ?? 0, location: res.headers.location, sha256: "", bytes: 0 }); return; }
        if (res.statusCode !== 200) { res.resume(); resolve({ status: res.statusCode ?? 0, sha256: "", bytes: 0 }); return; }
        const h = createHash("sha256"), out = createWriteStream(toPath, { mode: 0o644 }); let n = 0;
        res.on("data", (c: Buffer) => { n += c.length; if (n > maxBytes) { req.destroy(new Error("file too large")); return; } h.update(c); out.write(c); });
        res.on("end", () => out.end(() => resolve({ status: 200, sha256: h.digest("hex"), bytes: n })));
        res.on("error", reject);
      });
      req.on("error", reject);
      req.end();
    });
    if (r.location) { target = new URL(r.location, target); continue; }
    return r;
  }
  throw new Error("too many redirects");
}
