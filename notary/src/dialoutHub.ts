// The hub's end of the notary link (notary/src/dialout.ts), run inside N1's notary process when NOTARY_DIALOUT_LISTEN is set
// (notary/src/main.ts). It accepts TLS 1.3 (X25519MLKEM768 only) from the notaries pinned in NOTARY_DIALOUT_PEERS, proves
// itself with N1's own hybrid key, and relays the requests N1's HTTP server receives under /peer/<name>/... to that
// notary over its link (http.ts). The hub cannot forge an answer: Purser checks every co-signature against the key it
// pinned for that notary (src/notary/client.ts), so a hub can only delay or drop, which a quorum already tolerates.
//
// Bounds: at most 8 connections still in the handshake, 15 s to finish it, one live link per peer (a new authenticated
// link replaces the old one: the reconnect after a drop), at most 32 requests waiting per link, 20 s per request.

import { createServer, type TLSSocket } from "node:tls";
import type { Answer, Log } from "./http.js";
import type { NotaryKeys } from "./keys.js";
import { EXPORTER_LABEL, frame, FrameReader, Handshake, LinkRefusal, parseFrame, pingSchema, RELAY_PATHS, resSchema, TLS_OPTIONS } from "./dialout.js";
import { ephemeralCert } from "./selfCert.js";

export interface LinkHubOptions {
  keys: NotaryKeys;
  listen: { host: string; port: number };
  /** name -> SHA-256 of that notary's public keys (dialout.ts keySha256). */
  peers: Record<string, string>;
  log: Log;
  now?: () => Date;
  handshakeMs?: number;
  requestMs?: number;
  idleMs?: number;
  /** The TLS certificate and key to serve (selfCert.ts linkCert, which N2 pins); absent: an ephemeral one. */
  tls?: { key: string; cert: string };
}

interface Live { socket: TLSSocket; next: number; pending: Map<number, { resolve: (a: Answer) => void; timer: NodeJS.Timeout }> }

export interface LinkHub {
  relay(peer: string, method: string, path: string, body: string | null, client: string): Promise<Answer>;
  connected(peer: string): boolean;
  port(): number;
  /** The TLS certificate this hub serves (PEM): what a notary pins (HUB_CERT). */
  cert(): string;
  close(): Promise<void>;
}

export const PEER_NAME = /^[a-z0-9][a-z0-9-]{0,15}$/;

export function startLinkHub(o: LinkHubOptions): Promise<LinkHub> {
  const now = o.now ?? (() => new Date());
  const handshakeMs = o.handshakeMs ?? 15_000, requestMs = o.requestMs ?? 20_000, idleMs = o.idleMs ?? 90_000;
  for (const [name, sha] of Object.entries(o.peers)) {
    if (!PEER_NAME.test(name) || !/^[0-9a-f]{64}$/.test(sha)) throw new Error(`link peer ${name}: a name of a-z0-9- and a 64-hex key hash`);
  }
  const byKey = new Map(Object.entries(o.peers).map(([n, sha]) => [sha, n]));
  const live = new Map<string, Live>();
  let unauthenticated = 0;
  const log = (level: string, event: string, extra: Record<string, unknown>) => o.log({ ts: now().toISOString(), level, event, ...extra });
  const { key, cert } = o.tls ?? ephemeralCert("purser-notary-link-hub");

  const server = createServer({ key, cert, ...TLS_OPTIONS, requestCert: false }, (s) => {
    if (unauthenticated >= 8) { s.destroy(); return; }
    unauthenticated += 1;
    let counted = true;
    const uncount = () => { if (counted) { counted = false; unauthenticated -= 1; } };
    const remote = s.remoteAddress ?? "unknown";
    let peer: string | undefined;
    let idle: NodeJS.Timeout | undefined;
    const fail = (code: string, why: string) => {
      log("warn", "link.refused", { remote, peer, code, reason: why.slice(0, 200) });
      s.destroy();
    };
    const timer = setTimeout(() => { if (!peer) fail("handshake_timeout", "no authenticated hello in time"); }, handshakeMs);
    const bump = () => { clearTimeout(idle); idle = setTimeout(() => fail("idle", `nothing for ${idleMs} ms`), idleMs); };
    const hs = new Handshake({ role: "hub", keys: o.keys, exporter: s.exportKeyingMaterial(32, EXPORTER_LABEL, Buffer.alloc(0)), pinned: (sha) => byKey.get(sha) });
    const reader = new FrameReader();
    let hello = false;
    s.setNoDelay(true);
    s.write(frame(hs.hello()));
    bump();
    s.on("data", (chunk: Buffer) => {
      try {
        for (const f of reader.push(chunk)) {
          bump();
          if (!peer) {
            if (!hello) { s.write(frame(hs.onHello(f))); hello = true; continue; }
            const who = hs.onAuth(f);
            peer = who.name;
            clearTimeout(timer);
            uncount();
            const old = live.get(peer);
            live.set(peer, { socket: s, next: 1, pending: new Map() });
            old?.socket.destroy();
            log("info", "link.authenticated", { remote, peer, key_id: who.keyId });
            continue;
          }
          const t = (f as { t?: unknown } | null)?.t;
          if (t === "ping") { const p = parseFrame(pingSchema, f, "ping"); s.write(frame({ t: "pong", id: p.id })); continue; }
          if (t === "pong") { parseFrame(pingSchema, f, "pong"); continue; }
          const r = parseFrame(resSchema, f, "answer");
          const l = live.get(peer);
          const p = l?.socket === s ? l.pending.get(r.id) : undefined;
          if (!p) throw new LinkRefusal("unexpected_frame", `an answer to request ${r.id}, which is not waiting`);
          l!.pending.delete(r.id);
          clearTimeout(p.timer);
          p.resolve({ status: r.status, body: r.body });
        }
      } catch (e) {
        fail(e instanceof LinkRefusal ? e.code : "error", (e as Error).message);
      }
    });
    s.on("error", () => undefined);
    s.on("close", () => {
      clearTimeout(timer); clearTimeout(idle); uncount();
      if (!peer) return;
      const l = live.get(peer);
      if (l?.socket !== s) return;
      live.delete(peer);
      for (const [, p] of l.pending) { clearTimeout(p.timer); p.resolve({ status: 503, body: { ok: false, code: "peer_unreachable", reason: `notary ${peer}'s link dropped; nothing was decided there that this answer reports` } }); }
      log("warn", "link.down", { peer });
    });
  });
  server.on("tlsClientError", () => undefined);

  const hub: LinkHub = {
    connected: (p) => live.has(p),
    cert: () => cert,
    port: () => {
      const a = server.address();
      return typeof a === "object" && a ? a.port : 0;
    },
    relay(p, method, path, body, client) {
      const l = live.get(p);
      if (!o.peers[p]) return Promise.resolve({ status: 404, body: { ok: false, code: "not_found" } });
      if (!(RELAY_PATHS as readonly string[]).includes(path) || (method !== "GET" && method !== "POST")) return Promise.resolve({ status: 404, body: { ok: false, code: "not_found" } });
      if (!l) return Promise.resolve({ status: 503, body: { ok: false, code: "peer_unreachable", reason: `notary ${p} is not connected (expected while its machine is off)` } });
      if (l.pending.size >= 32) return Promise.resolve({ status: 429, body: { ok: false, code: "peer_busy", reason: `too many requests waiting for notary ${p}` } });
      const id = l.next++;
      return new Promise<Answer>((resolve) => {
        const timer = setTimeout(() => {
          l.pending.delete(id);
          resolve({ status: 504, body: { ok: false, code: "peer_timeout", reason: `notary ${p} did not answer in time; ask again with the same request id` } });
        }, requestMs);
        l.pending.set(id, { resolve, timer });
        l.socket.write(frame({ t: "req", id, method, path, body: method === "POST" ? body : null, client: client.replace(/[^0-9A-Za-z.:_-]/g, "_").slice(0, 64) || "unknown" }));
      });
    },
    close: () => new Promise<void>((resolve) => {
      for (const l of live.values()) l.socket.destroy();
      server.close(() => resolve());
    }),
  };
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.listen.port, o.listen.host, () => {
      log("info", "link.listening", { host: o.listen.host, port: hub.port(), peers: Object.keys(o.peers) });
      resolve(hub);
    });
  });
}

/** NOTARY_DIALOUT_PEERS: "name=<64 hex>,name=<64 hex>". */
export function parsePeers(v: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of v.split(",").map((x) => x.trim()).filter(Boolean)) {
    const m = /^([a-z0-9][a-z0-9-]{0,15})=([0-9a-f]{64})$/.exec(part);
    if (!m) throw new Error("NOTARY_DIALOUT_PEERS is name=<SHA-256 of the notary's public keys, 64 hex>, comma-separated");
    out[m[1]!] = m[2]!;
  }
  return out;
}
