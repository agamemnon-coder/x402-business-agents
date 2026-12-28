// The hub's end of the notary link (notary/src/dialout.ts), run inside N1's notary process when NOTARY_DIALOUT_LISTEN is set
// (notary/src/main.ts). It accepts TLS 1.3 (X25519MLKEM768 only) from the notaries pinned in NOTARY_DIALOUT_PEERS, proves
// itself with N1's own hybrid key, and relays the requests N1's HTTP server receives under /peer/<name>/... to that
// notary over its link (http.ts). The hub cannot forge an answer: Purser checks every co-signature against the key it
// pinned for that notary (src/notary/client.ts), so a hub can only delay or drop, which a quorum already tolerates.
//
// Bounds: at most 8 connections still in the handshake, 15 s to finish it, one live link per peer (a new authenticated
// link replaces the old one: the reconnect after a drop), at most 32 requests waiting per link, 20 s per request.

import { randomBytes } from "node:crypto";
import { createSecureContext, createServer, type TLSSocket } from "node:tls";
import type { Answer, Log } from "./http.js";
import type { NotaryKeys } from "./keys.js";
import { attestSchema, EXPORTER_LABEL, frame, FrameReader, Handshake, LinkRefusal, parseFrame, pingSchema, RELAY_PATHS, resSchema, TLS_OPTIONS } from "./dialout.js";
import { crlsEnd, LINK_PKI_ALPN, pemBlocks, pkiReqSchema } from "./linkPki.js";
import { certEnds, ephemeralCert } from "./selfCert.js";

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
  /** The TLS certificate and key to serve (selfCert.ts linkCert, which N2 pins); absent: an ephemeral one. `crls`: the
   *  private CA's revocation lists (PEM), handed to a notary that pins the CA (./linkPki.ts). */
  tls?: LinkTls;
  /** Where they are read again, every `reloadMs` (a minute): a renewed certificate or a new list is served from the next
   *  link on, with no restart; a pair that does not belong together is not taken (the old one stays). */
  tlsSource?: () => LinkTls;
  reloadMs?: number;
  /**
   * Remote attestation of the notaries' machines (docs/security/purser-os-hardening.md, 7). When set, every peer it
   * requires (each with a device policy) must attest after the handshake and again every `everyMs`: until a passing answer nothing is relayed to it, a failing
   * answer ends its link, and a request that can make it co-sign (any POST) is relayed only while `mayCoSign` says so.
   * The verifier is injected (the notary imports nothing from Purser): src/attest/linkAttestation.ts.
   */
  attestation?: PeerAttestation;
  /** Lost-laptop reports waiting for a peer (src/notary/revocation.ts): sent to it right after its handshake, before
   *  it attests (a tampered laptop fails attestation but must still receive the report that wipes it). */
  lostNotices?: (peer: string) => readonly Record<string, unknown>[];
}

/** What the hub asks of an attestation verifier: structural, so Purser's adapter needs no import from here. */
export interface PeerAttestation {
  /** Whether this peer must attest (it has a device policy). */
  required(peer: string): boolean;
  check(peer: string, evidence: unknown, nonce: Uint8Array): { ok: true } | { ok: false; reason: string };
  mayCoSign(peer: string): { ok: true } | { ok: false; reason: string };
  everyMs?: number;
}

export interface LinkTls { key: string; cert: string; crls?: string }

interface Live { socket: TLSSocket; next: number; pending: Map<number, { resolve: (a: Answer) => void; timer: NodeJS.Timeout }>; attested: boolean; nonce: Buffer | null; again?: NodeJS.Timeout }

export interface LinkHub {
  relay(peer: string, method: string, path: string, body: string | null, client: string): Promise<Answer>;
  /** Authenticated (and, with attestation, attested). */
  connected(peer: string): boolean;
  /** Forward a lost-laptop report to a peer's machine over its live link; false while it is not connected. */
  forwardLost(peer: string, notice: Record<string, unknown>): boolean;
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
  /** Whether this peer must attest: it has a device policy (a laptop); a server notary (N3) is not asked. */
  const must = (peer: string) => o.attestation !== undefined && o.attestation.required(peer);
  const live = new Map<string, Live>();
  let unauthenticated = 0;
  const log = (level: string, event: string, extra: Record<string, unknown>) => o.log({ ts: now().toISOString(), level, event, ...extra });
  let tls: LinkTls = o.tls ?? o.tlsSource?.() ?? ephemeralCert("purser-notary-link-hub");
  /** What a notary that pins the CA checks the certificate with: the lists, and the certificates after the first. */
  const pki = () => frame({ t: "pki", crls: pemBlocks(tls.crls ?? "", "X509 CRL").slice(0, 4).map((x) => x.toString("base64")), cross: pemBlocks(tls.cert, "CERTIFICATE").slice(1, 3).map((x) => x.toString("base64")) });

  const server = createServer({ key: tls.key, cert: tls.cert, ...TLS_OPTIONS, requestCert: false, ALPNProtocols: [LINK_PKI_ALPN] }, (s) => {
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
    const timer = setTimeout(() => {
      if (!peer) fail("handshake_timeout", "no authenticated hello in time");
      else if (must(peer) && live.get(peer)?.socket === s && !live.get(peer)!.attested) fail("not_attested", "no passing attestation in time");
    }, handshakeMs);
    const askAttest = (l: Live) => { l.nonce = randomBytes(32); s.write(frame({ t: "attest-req", nonce: l.nonce.toString("base64url") })); };
    const bump = () => { clearTimeout(idle); idle = setTimeout(() => fail("idle", `nothing for ${idleMs} ms`), idleMs); };
    const hs = new Handshake({ role: "hub", keys: o.keys, exporter: s.exportKeyingMaterial(32, EXPORTER_LABEL, Buffer.alloc(0)), pinned: (sha) => byKey.get(sha) });
    const reader = new FrameReader();
    let hello = false;
    s.setNoDelay(true);
    if (s.alpnProtocol === LINK_PKI_ALPN) s.write(pki());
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
            if (!must(peer)) clearTimeout(timer);
            uncount();
            const old = live.get(peer);
            const l: Live = { socket: s, next: 1, pending: new Map(), attested: !must(peer), nonce: null };
            live.set(peer, l);
            old?.socket.destroy();
            log("info", "link.authenticated", { remote, peer, key_id: who.keyId });
            for (const notice of o.lostNotices?.(peer) ?? []) { s.write(frame({ t: "lost", notice })); log("warn", "link.lost_forwarded", { peer }); }
            if (o.attestation && must(peer)) {
              askAttest(l);
              l.again = setInterval(() => { if (live.get(peer!) === l) askAttest(l); }, o.attestation.everyMs ?? 300_000);
            }
            continue;
          }
          const t = (f as { t?: unknown } | null)?.t;
          if (t === "attest") {
            const a = parseFrame(attestSchema, f, "attest");
            const l = live.get(peer);
            if (!o.attestation || !must(peer) || !l || l.socket !== s || !l.nonce || a.nonce !== l.nonce.toString("base64url")) throw new LinkRefusal("unexpected_frame", "an attestation nobody asked for, or for another nonce");
            const nonce = l.nonce;
            l.nonce = null;
            const v = o.attestation.check(peer, a.evidence, nonce);
            if (!v.ok) { l.attested = false; throw new LinkRefusal("not_attested", v.reason); }
            if (!l.attested) clearTimeout(timer);
            l.attested = true;
            log("info", "link.attested", { peer });
            continue;
          }
          if (t === "pki-req" && s.alpnProtocol === LINK_PKI_ALPN) { parseFrame(pkiReqSchema, f, "pki-req"); s.write(pki()); continue; }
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
      clearInterval(l.again);
      live.delete(peer);
      for (const [, p] of l.pending) { clearTimeout(p.timer); p.resolve({ status: 503, body: { ok: false, code: "peer_unreachable", reason: `notary ${peer}'s link dropped; nothing was decided there that this answer reports` } }); }
      log("warn", "link.down", { peer });
    });
  });
  server.on("tlsClientError", () => undefined);

  // The certificate's end is said in time, once a day, whoever renews it.
  let warnedDay = "";
  const warnEnd = () => {
    const day = now().toISOString().slice(0, 10), ends = certEnds(tls.cert, now());
    // A list counts a week: with two days left nobody renewed it, and a notary that pins the CA will refuse this hub.
    const list = crlsEnd(pemBlocks(tls.crls ?? "", "X509 CRL")), listSoon = list !== null && list - now().getTime() < 2 * 86_400_000;
    if (day === warnedDay || !(ends.soon || listSoon)) return;
    warnedDay = day;
    if (ends.soon) log("warn", "link.certificate_ends", { ends: ends.at, note: "renew it before then: npm run pq-ca -- renew, or a new pair the notaries pin again" });
    if (listSoon) log("warn", "link.revocation_list_ends", { ends: new Date(list).toISOString(), note: "npm run pq-ca -- renew signs a new one; copy it here (link-tls-crl.pem)" });
  };
  const reload = () => {
    try {
      const next = o.tlsSource!();
      if (next.cert !== tls.cert || next.key !== tls.key) {
        createSecureContext({ key: next.key, cert: next.cert, ...TLS_OPTIONS }); // throws when the key is not the certificate's
        server.setSecureContext({ key: next.key, cert: next.cert, ...TLS_OPTIONS });
        log("info", "link.certificate_renewed", { ends: certEnds(next.cert, now()).at });
      }
      tls = next;
      reloadError = "";
    } catch (e) {
      const why = String((e as Error)?.message ?? e).slice(0, 200);
      if (why !== reloadError) log("warn", "link.certificate_not_taken", { reason: why });
      reloadError = why;
    }
    warnEnd();
  };
  let reloadError = "";
  warnEnd();
  const reloading = o.tlsSource ? setInterval(reload, o.reloadMs ?? 60_000) : undefined;
  reloading?.unref();

  const hub: LinkHub = {
    connected: (p) => live.get(p)?.attested === true,
    forwardLost(p, notice) {
      const l = live.get(p);
      if (!l) return false;
      l.socket.write(frame({ t: "lost", notice }));
      log("warn", "link.lost_forwarded", { peer: p });
      return true;
    },
    cert: () => tls.cert,
    port: () => {
      const a = server.address();
      return typeof a === "object" && a ? a.port : 0;
    },
    relay(p, method, path, body, client) {
      const l = live.get(p);
      if (!o.peers[p]) return Promise.resolve({ status: 404, body: { ok: false, code: "not_found" } });
      if (!(RELAY_PATHS as readonly string[]).includes(path) || (method !== "GET" && method !== "POST")) return Promise.resolve({ status: 404, body: { ok: false, code: "not_found" } });
      if (!l) return Promise.resolve({ status: 503, body: { ok: false, code: "peer_unreachable", reason: `notary ${p} is not connected (expected while its machine is off)` } });
      // Fail closed: an unattested machine is relayed nothing; a co-signature request only while mayCoSign holds.
      if (must(p) && !l.attested) return Promise.resolve({ status: 503, body: { ok: false, code: "not_attested", reason: `notary ${p}'s machine has not attested on this link` } });
      if (o.attestation && must(p) && method === "POST") {
        const m = o.attestation.mayCoSign(p);
        if (!m.ok) return Promise.resolve({ status: 403, body: { ok: false, code: "not_attested", reason: m.reason.slice(0, 200) } });
      }
      if (l.pending.size >= 32) return Promise.resolve({ status: 429, body: { ok: false, code: "peer_busy", reason: `too many requests waiting for notary ${p}` } });
      const id = l.next++;
      // The frame first: a request that does not fit one takes no place among those waiting.
      let f: Buffer;
      try { f = frame({ t: "req", id, method, path, body: method === "POST" ? body : null, client: client.replace(/[^0-9A-Za-z.:_-]/g, "_").slice(0, 64) || "unknown" }); } catch {
        return Promise.resolve({ status: 413, body: { ok: false, code: "too_large", reason: "the request does not fit one frame of the link" } });
      }
      return new Promise<Answer>((resolve) => {
        const timer = setTimeout(() => {
          l.pending.delete(id);
          resolve({ status: 504, body: { ok: false, code: "peer_timeout", reason: `notary ${p} did not answer in time; ask again with the same request id` } });
        }, requestMs);
        l.pending.set(id, { resolve, timer });
        l.socket.write(f);
      });
    },
    close: () => new Promise<void>((resolve) => {
      clearInterval(reloading);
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
