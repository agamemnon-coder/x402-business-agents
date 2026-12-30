// What Cloudflare's edge does for the Worker before a request reaches it, done here for a server on the open internet.
// The Worker trusts some headers because its edge sets them and overwrites a client's own (cf-connecting-ip above all: the
// rate limits, a key's allowed addresses and the security log go by it). Here nobody has done that yet, so:
//   the address of the request   is this server's ORIGIN and the path; the Host header and an absolute address are not read
//   headers that name an address, a country, a scheme or a login (cf-*, x-forwarded-* and the like)   are all dropped
//   cf-connecting-ip             is set here, from the connection itself, or from the proxies the settings name (clientAddress)
//   the body                     is passed on as it comes in, and cut off above a limit
//   the answer                   goes out as it is made, at the pace the client reads it, and is let go of when the client does not
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP, type BlockList, type Socket } from "node:net";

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
export function incoming(req: IncomingMessage, o: { origin: string; client: string | null; maxBody?: number }): { request: Request; tooLarge: () => boolean } {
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
    if (o.client) headers.set("cf-connecting-ip", o.client);
    const parts = limited();
    const body = () => new ReadableStream<Uint8Array>({ pull: async (c) => { const { value, done } = await parts.next(); if (done) c.close(); else c.enqueue(value); }, cancel: async () => { await parts.return(undefined); } }, { highWaterMark: 0 });
    const init = { method, headers, ...(hasBody ? { body: body(), duplex: "half" } : {}) };
    return { request: new Request(url, init as RequestInit), tooLarge: () => over };
  } catch { throw new EdgeRefused(400, "not a request this server can read"); }
}

const ONE_CONNECTION = new Set(["connection", "keep-alive", "transfer-encoding", "set-cookie"]);

/**
 * What to do when a connection closes. Many requests can wait in line on one connection, and Node tells only the first of
 * them that it is gone: the others would wait for ever. One listener per connection, whatever waits on it.
 */
const waiting = new WeakMap<Socket, Set<() => void>>();
function whenGone(socket: Socket, act: () => void): () => void {
  let acts = waiting.get(socket);
  if (!acts) {
    const all = acts = new Set<() => void>();
    waiting.set(socket, all);
    socket.once("close", () => { for (const f of [...all]) f(); });
  }
  acts.add(act);
  if (socket.destroyed) act();
  return () => { acts.delete(act); };
}

/** A part of an answer is sent in pieces of this size: each has to be read by the client in the time it is given. */
const PIECE = 64 * 1024;
export const STALL_MS = 30_000;

/**
 * Sends the Worker's answer, a part at a time. Throws, and lets go of the answer, when the connection closed, or when the
 * client read nothing of it for stallMs. The time the Worker takes to make it does not count, nor an answer before it in line.
 */
export async function outgoing(res: Response, req: IncomingMessage, out: ServerResponse, stallMs = STALL_MS): Promise<void> {
  for (const [name, v] of res.headers) if (!ONE_CONNECTION.has(name)) out.setHeader(name, v);
  const cookies = res.headers.getSetCookie();
  if (cookies.length) out.setHeader("set-cookie", cookies);
  // A body nobody read is not waited for: this connection ends with the answer.
  if (!req.complete) out.setHeader("connection", "close");
  out.statusCode = res.status;
  if (!res.body || req.method === "HEAD") { await res.body?.cancel(); out.end(); return; }

  const reader = res.body.getReader(), at: { over: Error | null; tell: ((e: Error) => void) | null } = { over: null, tell: null };
  const end = (why: string): void => {
    at.over ??= new Error(why);
    at.tell?.(at.over);
    void reader.cancel(at.over).catch(() => undefined);
  };
  const forget = whenGone(req.socket, () => { end("the client went away"); });
  const until = (event: "drain" | "finish"): Promise<void> => new Promise((ok, no) => {
    let timer: ReturnType<typeof setTimeout>;
    const done = (e?: Error): void => { clearTimeout(timer); out.off(event, fine); out.off("error", done); at.tell = null; if (e) no(e); else ok(); };
    const fine = (): void => { done(); };
    // Without a connection of its own yet, it waits for the answer before it and not for the client.
    const look = (): void => { timer = setTimeout(() => { if (out.socket) end("the client did not read its answer"); else look(); }, stallMs); };
    out.on(event, fine); out.on("error", done);
    at.tell = done;
    look();
    if (at.over) done(at.over);
  });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (at.over) throw at.over;
      if (done) break;
      for (let i = 0; i < value.byteLength; i += PIECE) if (!out.write(value.subarray(i, i + PIECE))) await until("drain");
    }
    const sent = until("finish");
    out.end();
    await sent;
  } catch (e) {
    void reader.cancel(e).catch(() => undefined);
    throw e;
  } finally { forget(); }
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
