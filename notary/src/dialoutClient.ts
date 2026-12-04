// The notary's end of the notary link (notary/src/dialout.ts): it dials the hub, proves itself with its hybrid key, checks
// the hub's pinned key, then answers each relayed request with the notary's own handler (notary/src/http.ts `handler`,
// the same decision code the HTTP server runs). It opens no listening socket. After a drop it dials again, with a
// growing pause (1 s doubling to 60 s, with jitter), and the pause starts over after a link that authenticated.

import { connect, type PeerCertificate, type TLSSocket } from "node:tls";
import type { Answer, Log } from "./http.js";
import type { NotaryKeys } from "./keys.js";
import { frame, FrameReader, Handshake, EXPORTER_LABEL, LinkRefusal, parseFrame, pingSchema, reqSchema, RequestIds, TLS_OPTIONS } from "./dialout.js";
import { certDer, certPem, certSha256 } from "./selfCert.js";

export interface LinkStatus { state: "connecting" | "authenticated" | "down"; since: string; hub_key_id: string; last_error?: string; served: number }

export interface LinkClientOptions {
  keys: NotaryKeys;
  /** keySha256: the hub's hybrid key (dialout.ts keySha256); cert: the hub's TLS certificate (PEM), pinned. */
  hub: { host: string; port: number; keySha256: string; cert: string };
  /** The notary's own request handler (http.ts `handler`). */
  handle: (method: string, path: string, body: string | null, client: string) => Answer;
  log: Log;
  now?: () => Date;
  backoff?: { minMs: number; maxMs: number };
  /** How often this end pings, and how long it waits without any frame from the hub before it drops the link. */
  pingMs?: number;
  idleMs?: number;
  handshakeMs?: number;
  onStatus?: (s: LinkStatus) => void;
}

export interface LinkClient { stop(): Promise<void>; status(): LinkStatus }

export function startLinkClient(o: LinkClientOptions): LinkClient {
  const now = o.now ?? (() => new Date());
  const { minMs, maxMs } = o.backoff ?? { minMs: 1_000, maxMs: 60_000 };
  const pingMs = o.pingMs ?? 25_000, idleMs = o.idleMs ?? 75_000, handshakeMs = o.handshakeMs ?? 15_000;
  const hubKeyId = o.hub.keySha256.slice(0, 16);
  const pinnedDer = certDer(o.hub.cert);
  if (pinnedDer.length < 64) throw new Error("the hub's pinned TLS certificate is not a certificate");
  const pinnedPem = certPem(pinnedDer), pinnedSha = certSha256(pinnedDer);
  let status: LinkStatus = { state: "connecting", since: now().toISOString(), hub_key_id: hubKeyId, served: 0 };
  const set = (s: Partial<LinkStatus>) => { status = { ...status, ...s }; o.onStatus?.(status); };
  let stopped = false;
  let socket: TLSSocket | undefined;
  let retry: NodeJS.Timeout | undefined;
  let delay = minMs;

  const dial = () => {
    if (stopped) return;
    set({ state: "connecting", since: now().toISOString() });
    let authed = false;
    let pinger: NodeJS.Timeout | undefined;
    let idle: NodeJS.Timeout | undefined;
    // Certificate validation stays on: the pinned certificate is the only trust anchor (ca), and the one presented must
    // be exactly it (its SHA-256). The hub's address is an IP literal its certificate does not name, so the name check
    // is this comparison. A man in the middle with another certificate fails the TLS handshake, before any frame.
    const s = connect({
      host: o.hub.host, port: o.hub.port, ...TLS_OPTIONS, rejectUnauthorized: true, ca: [pinnedPem],
      checkServerIdentity: (_host: string, cert: PeerCertificate) => (cert.raw && certSha256(cert.raw) === pinnedSha ? undefined : new Error("not the pinned hub certificate")),
    });
    socket = s;
    const fail = (code: string, why: string) => {
      o.log({ ts: now().toISOString(), level: "warn", event: "link.closed", code, reason: why.slice(0, 200), hub_key_id: hubKeyId });
      set({ last_error: `${code}: ${why}`.slice(0, 200) });
      s.destroy();
    };
    const bump = () => { clearTimeout(idle); idle = setTimeout(() => fail("idle", `nothing from the hub for ${idleMs} ms`), idleMs); };
    const handshakeTimer = setTimeout(() => { if (!authed) fail("handshake_timeout", "the hub did not complete the handshake"); }, handshakeMs);
    s.setNoDelay(true);
    s.setKeepAlive(true, 15_000);
    s.on("secureConnect", () => {
      if (s.getProtocol() !== "TLSv1.3") return fail("not_tls13", String(s.getProtocol()));
      const hs = new Handshake({ role: "notary", keys: o.keys, exporter: s.exportKeyingMaterial(32, EXPORTER_LABEL, Buffer.alloc(0)), pinned: (sha) => (sha === o.hub.keySha256 ? "hub" : undefined) });
      const ids = new RequestIds();
      const reader = new FrameReader();
      let hello = false;
      s.write(frame(hs.hello()));
      bump();
      s.on("data", (chunk: Buffer) => {
        try {
          for (const f of reader.push(chunk)) {
            bump();
            if (!authed) {
              if (!hello) { s.write(frame(hs.onHello(f))); hello = true; continue; }
              hs.onAuth(f);
              authed = true;
              clearTimeout(handshakeTimer);
              delay = minMs;
              set({ state: "authenticated", since: now().toISOString(), last_error: undefined });
              o.log({ ts: now().toISOString(), level: "info", event: "link.authenticated", hub_key_id: hubKeyId });
              pinger = setInterval(() => s.write(frame({ t: "ping", id: Date.now() })), pingMs);
              continue;
            }
            const t = (f as { t?: unknown } | null)?.t;
            if (t === "ping") { const p = parseFrame(pingSchema, f, "ping"); s.write(frame({ t: "pong", id: p.id })); continue; }
            if (t === "pong") { parseFrame(pingSchema, f, "pong"); continue; }
            const r = parseFrame(reqSchema, f, "request");
            ids.accept(r.id);
            let a: Answer;
            try { a = o.handle(r.method, r.path, r.method === "POST" ? r.body : null, `link:${r.client}`); } catch {
              a = { status: 500, body: { ok: false, code: "notary_error", reason: "the notary could not decide" } };
            }
            s.write(frame({ t: "res", id: r.id, status: a.status, body: a.body }));
            set({ served: status.served + 1 });
          }
        } catch (e) {
          fail(e instanceof LinkRefusal ? e.code : "error", (e as Error).message);
        }
      });
    });
    s.on("error", (e) => set({ last_error: `tls: ${e.message}`.slice(0, 200) }));
    s.on("close", () => {
      clearTimeout(handshakeTimer); clearTimeout(idle); clearInterval(pinger);
      if (stopped) return;
      set({ state: "down", since: now().toISOString() });
      const wait = Math.round(delay * (0.75 + Math.random() * 0.5));
      delay = Math.min(maxMs, delay * 2);
      retry = setTimeout(dial, wait);
    });
  };
  dial();
  return {
    status: () => status,
    stop: () => new Promise<void>((resolve) => {
      stopped = true;
      clearTimeout(retry);
      if (!socket || socket.destroyed) return resolve();
      socket.once("close", () => resolve());
      socket.destroy();
    }),
  };
}
