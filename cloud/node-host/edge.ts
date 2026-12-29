// What Cloudflare's edge does for the Worker before a request reaches it, done here for a server on the open internet.
// The Worker trusts some headers because its edge sets them and overwrites a client's own (cf-connecting-ip above all: the
// rate limits, a key's allowed addresses and the security log go by it). Here nobody has done that yet, so:
//   the address of the request   is this server's ORIGIN and the path; the Host header and an absolute address are not read
//   headers that name an address, a country, a scheme or a login (cf-*, x-forwarded-* and the like)   are all dropped
//   cf-connecting-ip             is set here, from the connection itself, or from the proxies the settings name (clientAddress)
//   the body                     is passed on as it comes in, and cut off above a limit
//   the answer                   goes out as it is made, at the pace the client reads it
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP, type BlockList } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeStream } from "node:stream/web";

/** The largest body a route of the cloud takes is 22 MB (cloud/src/engine/routes.ts UPLOAD_BODY_MAX_BYTES). */
export const MAX_BODY_BYTES = 25 * 1024 * 1024;

/** Headers of a proxy, a cloud or a login in front of a server, and the ones that belong to one connection only. */
const DROPPED = /^(?:cf-|x-forwarded|x-original-|x-rewrite-|x-real-|x-client-|x-cluster-|x-envoy-|x-ms-|x-azure-|x-appgw-|x-arr-|x-waws-|x-k8se-|proxy-|cdn-)|^(?:forwarded|true-client-ip|fastly-client-ip|client-ip|via|host|connection|keep-alive|transfer-encoding|te|trailer|upgrade|expect|http2-settings|x-http-method-override|x-host)$/;

/** An address as Cloudflare writes it: no port, no brackets, IPv4 as IPv4. null: not an address. */
function plainAddress(raw: string | undefined): string | null {
  let s = raw?.trim() ?? "";
  const withPort = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(s) ?? /^([\d.]+):\d{1,5}$/.exec(s);
  if (withPort) s = withPort[1]!;
  s = s.replace(/^::ffff:(?=[\d.]+$)/i, "");
  return isIP(s) && !s.includes("%") ? s.toLowerCase() : null;
}

/**
 * Who is calling. Without a trusted proxy: the other end of the connection. Behind one: each proxy writes at the end of
 * x-forwarded-for who called it, so the list is read from the end, past the proxies that are trusted, and the first
 * address that is not one of them is the client. What stands before it the client wrote itself. null where that is not
 * an address: the Worker then treats the caller as unknown, and lets no key with an address list in.
 */
export function clientAddress(peer: string | undefined, forwarded: string | undefined, trusted: BlockList | null): string | null {
  let at = plainAddress(peer);
  const isProxy = (ip: string) => trusted?.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4") === true;
  const hops = (forwarded ?? "").split(",");
  while (at !== null && isProxy(at) && hops.length) {
    const next = hops.pop()!;
    if (!next.trim() && !hops.length) return null;
    at = plainAddress(next);
  }
  // Still a proxy: it did not say for whom it called.
  return at !== null && isProxy(at) ? null : at;
}

/** A request this server answers itself, before the Worker sees anything of it. */
export class EdgeRefused extends Error {
  constructor(readonly status: 400 | 413, message: string) { super(message); }
}

/** The request as the Worker gets it. `tooLarge` turns true when its body went over the limit while it was read. */
export function incoming(req: IncomingMessage, o: { origin: string; trusted: BlockList | null; maxBody?: number }): { request: Request; tooLarge: () => boolean } {
  const max = o.maxBody ?? MAX_BODY_BYTES, path = req.url ?? "", method = req.method ?? "";
  if (!path.startsWith("/")) throw new EdgeRefused(400, "ask for a path on this server");
  let url: URL;
  try { url = new URL(o.origin + path); } catch { throw new EdgeRefused(400, "not a path"); }
  if (url.origin !== o.origin || url.username || url.password) throw new EdgeRefused(400, "not a path on this server");

  if (Number(req.headers["content-length"] ?? 0) > max) throw new EdgeRefused(413, `a request is at most ${max} bytes`);
  const headers = new Headers();
  let over = false;
  // Not closed when it is left halfway: the answer still has to go out over the same connection.
  async function* limited(): AsyncGenerator<Uint8Array> {
    let n = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      n += chunk.byteLength;
      if (n > max) { over = true; throw new EdgeRefused(413, `a request is at most ${max} bytes`); }
      yield new Uint8Array(chunk);
    }
  }
  const hasBody = method !== "GET" && method !== "HEAD" && (req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0);
  try {
    for (const [name, v] of Object.entries(req.headers)) if (v !== undefined && !DROPPED.test(name)) headers.set(name, Array.isArray(v) ? v.join(", ") : v);
    const client = clientAddress(req.socket.remoteAddress, req.headers["x-forwarded-for"] as string | undefined, o.trusted);
    if (client) headers.set("cf-connecting-ip", client);
    const parts = limited();
    const body = () => new ReadableStream<Uint8Array>({ pull: async (c) => { const { value, done } = await parts.next(); if (done) c.close(); else c.enqueue(value); }, cancel: async () => { await parts.return(undefined); } }, { highWaterMark: 0 });
    const init = { method, headers, ...(hasBody ? { body: body(), duplex: "half" } : {}) };
    return { request: new Request(url, init as RequestInit), tooLarge: () => over };
  } catch { throw new EdgeRefused(400, "not a request this server can read"); }
}

const ONE_CONNECTION = new Set(["connection", "keep-alive", "transfer-encoding", "set-cookie"]);

/** Sends the Worker's answer, a part at a time. Throws when the client went away or the answer broke off. */
export async function outgoing(res: Response, req: IncomingMessage, out: ServerResponse): Promise<void> {
  for (const [name, v] of res.headers) if (!ONE_CONNECTION.has(name)) out.setHeader(name, v);
  const cookies = res.headers.getSetCookie();
  if (cookies.length) out.setHeader("set-cookie", cookies);
  // A body nobody read is not waited for: this connection ends with the answer.
  if (!req.complete) out.setHeader("connection", "close");
  out.statusCode = res.status;
  if (!res.body || req.method === "HEAD") { await res.body?.cancel(); out.end(); return; }
  await pipeline(Readable.fromWeb(res.body as unknown as NodeStream), out);
}

/**
 * Cloudflare's own count of requests per address (the binding EDGE_LIMIT, ../wrangler.jsonc "ratelimits"), kept in this one
 * process: asked by the Worker before it reads anything. At most `keep` addresses are remembered, the oldest go first.
 */
export function edgeLimit(o: { limit: number; periodMs: number; keep?: number; now?: () => number }): { limit(q: { key: string }): Promise<{ success: boolean }> } {
  const seen = new Map<string, { n: number; until: number }>(), now = o.now ?? (() => performance.now()), keep = o.keep ?? 50_000;
  return {
    limit: async ({ key }) => {
      const t = now();
      let at = seen.get(key);
      if (!at || at.until <= t) {
        seen.delete(key);
        if (seen.size >= keep) seen.delete(seen.keys().next().value!);
        seen.set(key, (at = { n: 0, until: t + o.periodMs }));
      }
      return { success: ++at.n <= o.limit };
    },
  };
}
