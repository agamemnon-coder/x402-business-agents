// npm run pq-tls-check: do Purser's public hosts negotiate a hybrid post-quantum key exchange (X25519MLKEM768: X25519
// with ML-KEM-768, FIPS 203) in TLS 1.3? Nightly in .github/workflows/pq-tls.yml; the result is recorded in
// docs/security/post-quantum.md.
//
// For each host: a TLS 1.3 handshake that offers ONE group, X25519MLKEM768 (Node's ecdhCurve; Node 22.20+ and 24 carry
// OpenSSL 3.5, which has it; Node does not report the hybrid group itself: getEphemeralKeyInfo() is empty for it). A
// server without it has no group to choose and the handshake fails; one that completes has negotiated it. The
// certificate is checked against Node's own root store only (tls.rootCertificates, never an extra CA): a TLS proxy that
// re-terminates the connection cannot pass that, so its handshake is never read as the host's; through an HTTPS
// proxy's CONNECT tunnel that verifies, the handshake is the host's own (the tunnel only carries bytes). Over the same
// connection, Cloudflare's /cdn-cgi/trace says which group it negotiated with this client (kex=). A host passes only
// when both say X25519MLKEM768.
//
//   npm run pq-tls-check [-- <host> ...] [--json] [--allow-unmeasured]
//
// Exit 0 when every host passes; 1 when one does not; with --allow-unmeasured, a host that could not be measured
// directly (a proxy in the way) does not fail the run, and is said so.

import { connect as netConnect } from "node:net";
import { pathToFileURL } from "node:url";
import { connect as tlsConnect, rootCertificates, type TLSSocket } from "node:tls";

export const PQ_GROUP = "X25519MLKEM768";
export const HOSTS = ["kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"] as const;

export interface HostProbe {
  host: string;
  /** Whether the TLS connection went to the host itself (false: through an HTTPS proxy's CONNECT tunnel). */
  direct: boolean;
  /** Whether the certificate verified against Node's own root store (a re-terminating proxy's does not). */
  verified: boolean;
  /** The certificate's issuer (organisation / common name). */
  issuer: string | null;
  /** ok: completed offering X25519MLKEM768 alone; refused: the server would not (no shared group); error: anything else. */
  handshake: "ok" | "refused" | "error";
  protocol: string | null;
  /** Cloudflare's /cdn-cgi/trace over the same connection, key by key. */
  trace: Record<string, string>;
  error: string | null;
}

export type Result = "pq-hybrid" | "classical" | "unmeasured";

/** Cloudflare's trace: key=value lines. */
export function parseTrace(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = /^([a-z_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

/** What a probe shows. Never a pass through a proxy or without a verified certificate. */
export function verdict(p: HostProbe): { result: Result; why: string } {
  if (p.handshake === "error") return { result: "unmeasured", why: `the connection failed: ${p.error ?? "unknown"}` };
  if (!p.verified && p.handshake === "ok") {
    return { result: "unmeasured", why: `the certificate (${p.issuer ?? "no issuer"}) did not verify against Node's root store${p.direct ? "" : ": a proxy re-terminates TLS"}, so the handshake measured is not the host's${p.trace.kex ? ` (Cloudflare saw kex=${p.trace.kex} from whatever connected to it)` : ""}` };
  }
  if (p.handshake === "refused") return { result: "classical", why: `the host refused a handshake offering ${PQ_GROUP} alone (${p.error ?? "no shared group"})` };
  if (p.trace.kex !== PQ_GROUP) return { result: "classical", why: `the handshake completed, but Cloudflare's trace says kex=${p.trace.kex ?? "(none)"}` };
  return { result: "pq-hybrid", why: `${p.protocol ?? "TLS"} with ${PQ_GROUP} offered alone, certificate by ${p.issuer ?? "?"} verified against Node's root store${p.direct ? "" : " (through an HTTPS proxy's CONNECT tunnel, end to end)"}, and Cloudflare's trace says kex=${PQ_GROUP}` };
}

const proxyUrl = (): URL | null => {
  const v = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  return v ? new URL(v) : null;
};

/** A TCP socket to host:443, through the HTTPS proxy's CONNECT when one is set. */
function tcp(host: string, timeoutMs: number): Promise<{ socket: import("node:net").Socket; direct: boolean }> {
  const proxy = proxyUrl();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), timeoutMs);
    if (!proxy) {
      const s = netConnect({ host, port: 443 }, () => { clearTimeout(timer); resolve({ socket: s, direct: true }); });
      s.once("error", (e) => { clearTimeout(timer); reject(e); });
      return;
    }
    const s = netConnect({ host: proxy.hostname, port: Number(proxy.port || 80) }, () => s.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`));
    let head = "";
    const onData = (d: Buffer) => {
      head += d.toString("latin1");
      if (!head.includes("\r\n\r\n")) return;
      s.off("data", onData);
      clearTimeout(timer);
      if (/^HTTP\/1\.[01] 200/.test(head)) resolve({ socket: s, direct: false });
      else reject(new Error(`the proxy answered ${head.split("\r\n")[0]}`));
    };
    s.on("data", onData);
    s.once("error", (e) => { clearTimeout(timer); reject(e); });
  });
}

/** One host: the handshake offering X25519MLKEM768 alone, then GET /cdn-cgi/trace over it. */
export async function probe(host: string, timeoutMs = 15_000): Promise<HostProbe> {
  const base: HostProbe = { host, direct: proxyUrl() === null, verified: false, issuer: null, handshake: "error", protocol: null, trace: {}, error: null };
  let raw;
  try { raw = await tcp(host, timeoutMs); } catch (e) { return { ...base, error: (e as Error).message }; }
  base.direct = raw.direct;
  return new Promise((resolve) => {
    let sock: TLSSocket;
    const done = (p: HostProbe) => { clearTimeout(timer); sock?.destroy(); raw.socket.destroy(); resolve(p); };
    const timer = setTimeout(() => done({ ...base, error: "timed out" }), timeoutMs);
    try {
      // rejectUnauthorized false only so a proxy's re-terminated handshake can be told apart (verified: false) instead
      // of failing alike; nothing is sent but a GET of a public trace page, and a pass needs verified: true.
      sock = tlsConnect({ socket: raw.socket, servername: host, ecdhCurve: PQ_GROUP, minVersion: "TLSv1.3", maxVersion: "TLSv1.3", ca: [...rootCertificates], rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] });
    } catch (e) {
      done({ ...base, error: `this Node cannot offer ${PQ_GROUP} (${(e as Error).message}; it needs OpenSSL 3.5: Node ${process.versions.node}, OpenSSL ${process.versions.openssl})` });
      return;
    }
    sock.once("error", (e: Error & { code?: string }) => {
      const refused = /handshake failure|no shared|NO_SUITABLE|unsupported/i.test(`${e.code ?? ""} ${e.message}`);
      done({ ...base, handshake: refused ? "refused" : "error", error: `${e.code ?? ""} ${e.message}`.trim() });
    });
    sock.once("secureConnect", () => {
      const cert = sock.getPeerCertificate();
      const issuer = cert && cert.issuer ? `${String(cert.issuer.O ?? "")} / ${String(cert.issuer.CN ?? "")}` : null;
      const at = { ...base, handshake: "ok" as const, verified: sock.authorized, issuer, protocol: sock.getProtocol(), error: sock.authorized ? null : String(sock.authorizationError) };
      let body = "";
      sock.on("data", (d: Buffer) => { body += d.toString("utf8"); });
      sock.once("end", () => done({ ...at, trace: parseTrace(body.split("\r\n\r\n").slice(1).join("\r\n\r\n")) }));
      sock.write(`GET /cdn-cgi/trace HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: pq-tls-check\r\nConnection: close\r\n\r\n`);
    });
  });
}

async function main(argv: string[]): Promise<void> {
  const hosts = argv.filter((a) => !a.startsWith("--"));
  const json = argv.includes("--json");
  const allowUnmeasured = argv.includes("--allow-unmeasured");
  const at = new Date().toISOString();
  let failed = false;
  for (const host of hosts.length ? hosts : HOSTS) {
    const p = await probe(host);
    const v = verdict(p);
    if (v.result === "classical" || (v.result === "unmeasured" && !allowUnmeasured)) failed = true;
    if (json) console.log(JSON.stringify({ at, ...p, ...v, node: process.versions.node, openssl: process.versions.openssl }));
    else console.log(`${v.result.padEnd(10)} ${host}: ${v.why}  [${at}; Node ${process.versions.node}, OpenSSL ${process.versions.openssl}${p.direct ? "" : "; via an HTTPS proxy's CONNECT tunnel"}${p.trace.colo ? `; Cloudflare colo ${p.trace.colo}` : ""}]`);
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
