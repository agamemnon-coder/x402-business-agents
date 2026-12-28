// The notary's end of the notary link (notary/src/dialout.ts): it dials the hub, proves itself with its hybrid key, checks
// the hub's pinned key, then answers each relayed request with the notary's own handler (notary/src/http.ts `handler`,
// the same decision code the HTTP server runs). It opens no listening socket. After a drop it dials again, with a
// growing pause (1 s doubling to 60 s, with jitter), and the pause starts over after a link that authenticated.

import { connect, type PeerCertificate, type TLSSocket } from "node:tls";
import type { Answer, Log } from "./http.js";
import type { NotaryKeys } from "./keys.js";
import { attestReqSchema, frame, FrameReader, Handshake, EXPORTER_LABEL, LinkRefusal, lostSchema, parseFrame, pingSchema, reqSchema, RequestIds, TLS_OPTIONS } from "./dialout.js";
import { hubCertRefusal, LINK_PKI_ALPN, parseRoots, pkiSchema, type CrlMemory, type Pki } from "./linkPki.js";
import { certDer, certPem, certSha256 } from "./selfCert.js";

/** id-ml-dsa-65 (2.16.840.1.101.3.4.3.18) as DER, the AlgorithmIdentifier's OID of an ML-DSA-65 certificate. */
const ML_DSA_65_ALG_OID = Buffer.from("0609608648016503040312", "hex");

export interface LinkStatus { state: "connecting" | "authenticated" | "down"; since: string; hub_key_id: string; last_error?: string; served: number;
  /** Under the private CA: when the hub's certificate ends, and until when its revocation list counts. */
  cert_ends?: string; crl_until?: string }

export interface LinkClientOptions {
  keys: NotaryKeys;
  /** keySha256: the hub's hybrid key (dialout.ts keySha256). Its TLS certificate: `cert`, that one pinned (PEM), or `ca`,
   *  any certificate for the hub under the pinned roots, with a current revocation list (./linkPki.ts). */
  hub: { host: string; port: number; keySha256: string } & ({ cert: string; ca?: undefined } | { cert?: undefined; ca: HubCa });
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
  /** This machine's attestation evidence for the hub's nonce (on Purser OS: purser-attest, a TPM quote). Absent or
   *  failing: the answer is null, and a hub that requires attestation relays nothing here. */
  attest?: (nonce: Buffer) => Promise<Record<string, unknown> | null>;
  /** A lost-laptop report the hub forwarded: data, handed to the device's own check (purser-lost-check verifies it
   *  with the owner's pinned passkeys before anything is wiped). */
  onLost?: (notice: Record<string, unknown>) => void;
}

/** The private CA as N2 pins it: the roots file's text, read at every dial (a root added in a rollover needs no restart). */
export interface HubCa { pem: () => string; name: string; memory: CrlMemory; /** How often an open link is checked again (an hour). */ recheckMs?: number }

export interface LinkClient { stop(): Promise<void>; status(): LinkStatus }

export function startLinkClient(o: LinkClientOptions): LinkClient {
  const now = o.now ?? (() => new Date());
  const { minMs, maxMs } = o.backoff ?? { minMs: 1_000, maxMs: 60_000 };
  const pingMs = o.pingMs ?? 25_000, idleMs = o.idleMs ?? 75_000, handshakeMs = o.handshakeMs ?? 15_000;
  const hubKeyId = o.hub.keySha256.slice(0, 16);
  // HUB_CERT is the hub's certificate, or (Purser's private CA, npm run pq-ca) the hub's certificate followed by the CA
  // certificate that issued it: then the CA is the trust anchor and the hub's own certificate is still the pinned one.
  // With HUB_CA_FILE (o.hub.ca) the CA's root is what is pinned, and any certificate it issued for the hub is taken,
  // while a current revocation list clears it (./linkPki.ts): short-lived certificates, renewed without touching N2.
  const ca = o.hub.ca;
  const blocks = ca ? [] : o.hub.cert.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [o.hub.cert];
  const pinnedDer = ca ? Buffer.alloc(0) : certDer(blocks[0]!);
  if (!ca && pinnedDer.length < 64) throw new Error("the hub's pinned TLS certificate is not a certificate");
  const pinnedSha = certSha256(pinnedDer);
  const pinnedAnchors = blocks.map((b) => certPem(certDer(b)));
  // A hub certificate from Purser's private CA is ML-DSA-65 (src/crypto/pqCa.ts, npm run pq-ca): then the hub's
  // CertificateVerify must be an ML-DSA-65 signature too (OpenSSL 3.5 and later), so the TLS layer itself is
  // post-quantum authenticated. An Ed25519 certificate (selfCert.ts) keeps the default list.
  const pinnedMlDsa = ca !== undefined || pinnedDer.includes(ML_DSA_65_ALG_OID);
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
    let recheck: NodeJS.Timeout | undefined;
    let roots: Buffer[] = [];
    try { if (ca) roots = parseRoots(ca.pem()); } catch (e) {
      // A CA file that cannot be read trusts nobody: said, and looked at again after the pause.
      o.log({ ts: now().toISOString(), level: "warn", event: "link.closed", code: "bad_ca_file", reason: (e as Error).message.slice(0, 200), hub_key_id: hubKeyId });
      set({ state: "down", since: now().toISOString(), last_error: `bad_ca_file: ${(e as Error).message}`.slice(0, 200) });
      delay = Math.min(maxMs, delay * 2);
      retry = setTimeout(dial, delay);
      return;
    }
    let presented: Buffer | undefined;
    // Certificate validation stays on: the pinned certificate is the only trust anchor (ca), and the one presented must
    // be exactly it (its SHA-256). The hub's address is an IP literal its certificate does not name, so the name check
    // is this comparison. A man in the middle with another certificate fails the TLS handshake, before any frame.
    const s = connect({
      host: o.hub.host, port: o.hub.port, ...TLS_OPTIONS, ...(pinnedMlDsa ? { sigalgs: "mldsa65" } : {}), rejectUnauthorized: true, ca: ca ? roots.map(certPem) : pinnedAnchors,
      ...(ca ? { ALPNProtocols: [LINK_PKI_ALPN] } : {}),
      checkServerIdentity: (_host: string, cert: PeerCertificate) => {
        presented = cert.raw;
        // Under a CA the certificate is checked below with the hub's lists, before this notary signs anything.
        return cert.raw && (ca || certSha256(cert.raw) === pinnedSha) ? undefined : new Error("not the pinned hub certificate");
      },
    });
    socket = s;
    const fail = (code: string, why: string) => {
      o.log({ ts: now().toISOString(), level: "warn", event: "link.closed", code, reason: why.slice(0, 200), hub_key_id: hubKeyId });
      // Down from this moment, not from the socket's close event a turn later: nobody reads "authenticated" of a link that ended.
      set({ state: "down", since: now().toISOString(), last_error: `${code}: ${why}`.slice(0, 200) });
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
      let cleared = !ca;
      let cross: string[] = [];
      /** Whether the hub's certificate still stands with these lists; otherwise the link ends. */
      const clear = (p: Pki | null) => {
        if (p) cross = p.cross;
        const v = hubCertRefusal(presented ?? Buffer.alloc(0), { crls: (p?.crls ?? []).map((x) => Buffer.from(x, "base64")), cross: cross.map((x) => Buffer.from(x, "base64")) }, { roots, name: ca!.name, memory: ca!.memory }, now());
        if (!v.ok) throw new LinkRefusal("hub_certificate", v.reason);
        cleared = true;
        set({ cert_ends: new Date(v.notAfter).toISOString(), crl_until: new Date(v.crlUntil).toISOString() });
      };
      const staples = s.alpnProtocol === LINK_PKI_ALPN;
      try {
        // A hub that hands over no lists (an older one): the list this notary kept decides, or nothing does.
        if (ca && !staples) clear(null);
        s.write(frame(hs.hello()));
      } catch (e) { return fail(e instanceof LinkRefusal ? e.code : "error", (e as Error).message); }
      bump();
      s.on("data", (chunk: Buffer) => {
        try {
          for (const f of reader.push(chunk)) {
            bump();
            if (staples && (f as { t?: unknown } | null)?.t === "pki") { clear(parseFrame(pkiSchema, f, "pki")); continue; }
            if (!cleared) throw new LinkRefusal("hub_certificate", "the hub said something before its revocation lists");
            if (!authed) {
              if (!hello) { s.write(frame(hs.onHello(f))); hello = true; continue; }
              hs.onAuth(f);
              authed = true;
              clearTimeout(handshakeTimer);
              delay = minMs;
              set({ state: "authenticated", since: now().toISOString(), last_error: undefined });
              o.log({ ts: now().toISOString(), level: "info", event: "link.authenticated", hub_key_id: hubKeyId });
              pinger = setInterval(() => s.write(frame({ t: "ping", id: Date.now() })), pingMs);
              // An open link asks again: a certificate revoked, a list gone stale or an end reached stops it too.
              if (ca) recheck = setInterval(() => { try { roots = parseRoots(ca.pem()); if (staples) s.write(frame({ t: "pki-req" })); clear(null); } catch (e) { fail(e instanceof LinkRefusal ? e.code : "error", (e as Error).message); } }, ca.recheckMs ?? 3_600_000);
              continue;
            }
            const t = (f as { t?: unknown } | null)?.t;
            if (t === "ping") { const p = parseFrame(pingSchema, f, "ping"); s.write(frame({ t: "pong", id: p.id })); continue; }
            if (t === "pong") { parseFrame(pingSchema, f, "pong"); continue; }
            if (t === "attest-req") {
              const q = parseFrame(attestReqSchema, f, "attest-req");
              const answer = (evidence: Record<string, unknown> | null) => { if (!s.destroyed) s.write(frame({ t: "attest", nonce: q.nonce, evidence })); };
              if (!o.attest) { answer(null); continue; }
              // Evidence that does not fit a frame is no evidence (null), like a helper that fails: the hub decides.
              o.attest(Buffer.from(q.nonce, "base64url")).then((e) => answer(e && typeof e === "object" ? e : null)).catch((e: unknown) => {
                o.log({ ts: now().toISOString(), level: "warn", event: "link.no_evidence", hub_key_id: hubKeyId, reason: String((e as Error | null)?.message ?? e).slice(0, 200) });
                answer(null);
              }).catch(() => fail("error", "the attestation could not be answered"));
              continue;
            }
            if (t === "lost") {
              const l = parseFrame(lostSchema, f, "lost");
              o.log({ ts: now().toISOString(), level: "warn", event: "link.lost_report", hub_key_id: hubKeyId });
              try { o.onLost?.(l.notice); } catch { /* the device's check decides; a failing handler changes nothing here */ }
              continue;
            }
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
    s.on("error", (e) => set({ state: "down", since: now().toISOString(), last_error: `tls: ${e.message}`.slice(0, 200) }));
    s.on("close", () => {
      clearTimeout(handshakeTimer); clearTimeout(idle); clearInterval(pinger); clearInterval(recheck);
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
