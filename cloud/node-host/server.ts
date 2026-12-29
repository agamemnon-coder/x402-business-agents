// The HTTP server of the Node host: answers while the program waits for the lease, hands requests to the Worker once it
// has them to give, and stops without cutting off what is under way (./main.ts starts and stops it).
//   GET /-/live    200 as long as this process answers: {"state":"waiting"|"ready"|"stopping"}. 503 and "failed" once only a
//                  restart helps: the disk under one of its files failed (./ledgerFile.ts FileLatch)
//   GET /-/ready   200 only while it serves; 503 while it waits for the lease, starts, stops, or has failed
// Neither path is one of the Worker's. TLS ends at the proxy in front of it.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, BlockList } from "node:net";
import { logEvent } from "../src/log.js";
import { edgeKey } from "../src/netKey.js";
import { clientAddress, EdgeRefused, incoming, outgoing } from "./edge.js";

/** What answers a request: the static files and the Worker (./main.ts). */
export type Handler = (req: Request) => Promise<Response>;

export interface ServerOptions {
  port: number;
  address: string;
  origin: string;
  trusted: BlockList | null;
  maxBody?: number;
  /** Requests under way together; one more is told to come back. */
  maxAtOnce?: number;
  /** And how many of them one client may have, so that one cannot take them all. */
  maxPerClient?: number;
  /** An answer of which the client reads nothing for this long is let go of, its connection with it. */
  stallMs?: number;
}

const say = (status: number, body: { error?: string; code?: string; state?: string }, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-length": String(Buffer.byteLength(JSON.stringify(body))), "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });

export class HttpHost {
  private handler: Handler | null = null;
  private alive: () => Promise<unknown> = async () => undefined;
  private stopping = false;
  private broken = false;
  private readonly under = new Set<Promise<void>>();
  /** The places in use. A health check or a refusal takes none: in line behind an answer nobody reads it would keep one from everybody else. */
  private taken = 0;
  private readonly clients = new Map<string, number>();
  private readonly server: Server;

  constructor(private readonly o: ServerOptions) {
    this.server = createServer({
      // A client that sends its headers or its body slowly holds a connection no longer than this.
      headersTimeout: 15_000, requestTimeout: 120_000, connectionsCheckingInterval: 5_000,
      // Longer than a proxy keeps one of its own open, so it never sends a request into one that closes.
      keepAliveTimeout: 250_000,
    }, (req, out) => { this.take(req, out); });
    this.server.maxConnections = 2_000;
  }

  async listen(): Promise<number> {
    await new Promise<void>((ok, no) => { this.server.once("error", no); this.server.listen(this.o.port, this.o.address, () => { this.server.off("error", no); ok(); }); });
    return (this.server.address() as AddressInfo).port;
  }

  /** From here on requests are served. `alive` throws when this host may not go on (its lease). */
  serve(handler: Handler, alive: () => Promise<unknown>): void {
    this.alive = alive;
    this.handler = handler;
  }

  /** Only a restart helps from here on: both health checks say so. What can still be answered is, meanwhile. */
  failed(): void { this.broken = true; }

  /** Takes no new request and waits for those under way, not longer than graceMs. */
  async quiet(graceMs: number): Promise<void> {
    this.stopping = true;
    this.server.close();
    this.server.closeIdleConnections();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([(async () => { while (this.under.size) await Promise.allSettled([...this.under]); })(), new Promise((ok) => { timer = setTimeout(ok, graceMs); })]);
    clearTimeout(timer);
  }

  private take(req: IncomingMessage, out: ServerResponse): void {
    const run = this.answer(req, out).catch((e: unknown) => {
      // The client went away or does not read, or the answer broke off halfway: nothing more can be said on this connection.
      if (!req.socket.destroyed) logEvent("warn", "answer_broke_off", { error: e });
      out.destroy();
      req.socket.destroy();
    }).finally(() => { this.under.delete(run); });
    this.under.add(run);
  }

  private async answer(req: IncomingMessage, out: ServerResponse): Promise<void> {
    const send = (r: Response) => outgoing(r, req, out, this.o.stallMs);
    if (this.stopping) out.setHeader("connection", "close");
    if (req.url?.startsWith("/-/")) return send(await this.health(req));
    const handler = this.handler;
    if (!handler || this.stopping) return send(say(503, { error: "Purser is starting or stopping here; try again in a moment", code: "not_ready" }, { "retry-after": "5" }));
    const client = clientAddress(req.socket.remoteAddress, req.headers["x-forwarded-for"] as string | undefined, this.o.trusted);
    const who = client === null ? "unknown" : edgeKey(client), has = this.clients.get(who) ?? 0;
    if (this.taken >= (this.o.maxAtOnce ?? 256) || has >= (this.o.maxPerClient ?? 32)) return send(say(503, { error: "too many requests at once; try again in a moment", code: "busy" }, { "retry-after": "2" }));
    this.clients.set(who, has + 1);
    this.taken++;
    try { await send(await this.ask(handler, req, client)); } finally {
      this.taken--;
      const left = this.clients.get(who)! - 1;
      if (left) this.clients.set(who, left); else this.clients.delete(who);
    }
  }

  /** The Worker's answer, or this server's own where the request does not reach it or it throws. */
  private async ask(handler: Handler, req: IncomingMessage, client: string | null): Promise<Response> {
    let res: Response;
    try {
      const { request, tooLarge } = incoming(req, { origin: this.o.origin, client, ...(this.o.maxBody === undefined ? {} : { maxBody: this.o.maxBody }) });
      try { res = await handler(request); } catch (e) {
        if (!tooLarge()) throw e;
        res = say(413, { error: "the request is too large", code: "too_large" });
      }
      // The Worker's own words for a body that broke off are about a body it could not read; this says why.
      if (tooLarge() && res.status >= 400) { await res.body?.cancel(); res = say(413, { error: "the request is too large", code: "too_large" }); }
    } catch (e) {
      if (e instanceof EdgeRefused) res = say(e.status, { error: e.message, code: e.status === 413 ? "too_large" : "bad_request" });
      else {
        logEvent("error", "request_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" });
        res = say(500, { error: "something went wrong here; nothing is known of what was done, so look before you try again", code: "internal" });
      }
    }
    return res;
  }

  private async health(req: IncomingMessage): Promise<Response> {
    if (req.method !== "GET" && req.method !== "HEAD") return say(405, { error: "use GET" }, { allow: "GET, HEAD" });
    let state = this.stopping ? "stopping" : this.broken ? "failed" : this.handler ? "ready" : "waiting";
    if (req.url === "/-/live") return say(state === "failed" ? 503 : 200, { state });
    if (req.url !== "/-/ready") return say(404, { error: "no such path" });
    if (state === "ready") try { await this.alive(); } catch { state = "stopping"; }
    return say(state === "ready" ? 200 : 503, { state });
  }
}
