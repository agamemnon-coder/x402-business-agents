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
//
// Partners (4 December 2026): npm run pq-tls-partners [-- --json] [--out <file>] measures the hosts the runner talks
// to (PARTNERS: Airwallex's sandbox, the Anthropic API, Alta's testnet API, facilitator and RPC host, Sigstore's Rekor). They are not behind
// our Cloudflare, so there is no trace: each gets two handshakes, nothing sent over either. One offers X25519MLKEM768
// alone: completing it with a certificate that verifies against Node's root store means the host chose it (a TLS 1.3
// server can only pick a group the client offered). The other, the control, offers classical X25519 and P-256 alone:
// when the hybrid one is refused and the control completes, verified, the host is reachable end to end and offers no
// ML-KEM. Anything else is "unmeasured", said with why. Informational: the run exits 0 whatever the partners offer
// (their TLS is theirs), 1 only on a broken invocation.
//
// The certificate chain (4 December 2026): Chrome will stop trusting CA keys that are ECDSA P-256 from 15 March 2027 and
// show a full-page interstitial for a site whose chain has one (https://blog.google/security/keeping-https-connections-safe-in-chrome/,
// 3 Dec 2026): on our hosts that is the page where the CFO approves with Face ID. Each handshake now reads the chain
// Node built and verified (the leaf, the intermediates the host served and the root it verified against; a
// cross-signature is followed to its own issuer) and records every certificate's key type and curve. Own hosts: a CA
// certificate (any after the leaf) with an ECDSA P-256 key FAILS the run, whatever the key exchange; a P-256 leaf alone
// passes, with a note (the leaf's own key is not what Chrome distrusts). Partners: recorded, informational.
//
// The crypto-agility switch (src/config/cryptoAgility.ts, kind tls-group) says which group counts as post-quantum: a
// group taken off it is never a pass, and the reason names the switch.

import { X509Certificate } from "node:crypto";
import { connect as netConnect } from "node:net";
import { pathToFileURL } from "node:url";
import { connect as tlsConnect, rootCertificates, type PeerCertificate, type TLSSocket } from "node:tls";
import type * as Agility from "../src/config/cryptoAgility.js";

// The switch, loaded by its file name: this script also runs under plain node (type stripping, no build), which does not
// map a ".js" import to its ".ts" file. A type-only import above for its shape.
const agility = (await import(new URL("../src/config/cryptoAgility.ts", import.meta.url).href)) as typeof Agility;

export const PQ_GROUP = "X25519MLKEM768";
export const HOSTS = ["kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"] as const;
/** The control handshake's groups: classical only. */
export const CLASSICAL_GROUPS = "X25519:P-256";

/** The partner hosts the runner's code calls, and where in the code. */
export const PARTNERS = [
  { host: "api.sandbox.airwallex.com", partner: "Airwallex", what: "sandbox API (src/airwallex/client.ts SANDBOX_BASE)" },
  { host: "files.sandbox.airwallex.com", partner: "Airwallex", what: "sandbox file uploads (src/airwallex/client.ts SANDBOX_FILES_BASE)" },
  { host: "api.anthropic.com", partner: "Anthropic", what: "Claude API (@anthropic-ai/sdk default; src/nightly/agentsNight.ts)" },
  { host: "x402-testnet.metalntwx.com", partner: "Alta (formerly Metal)", what: "testnet x402 facilitator (src/metal/network.ts FACILITATOR_ROOT)" },
  { host: "testnet.metalntwx.com", partner: "Alta (formerly Metal)", what: "testnet API and explorer host (src/metal/*: https://testnet.metalntwx.com)" },
  { host: "rekor.sigstore.dev", partner: "Sigstore", what: "Rekor transparency log (docs/transparency: each published statement's entry)" },
  { host: "rpc-testnet.metalntwx.com", partner: "Alta (formerly Metal)", what: "testnet RPC host (METAL_RPC_URL is a credential and not in the repository; this is the host of its shape in the tests, the path and key are never sent)" },
] as const;

/** One certificate of the chain a handshake verified: where it stands, whose it is, and its key. */
export interface ChainCert {
  /** 0 is the leaf; every one after it is a CA certificate. */
  position: number;
  subject: string;
  issuer: string;
  /** "ec", "rsa", "ed25519"... */
  key: string;
  /** An EC key's named curve as OpenSSL names it (prime256v1 is P-256, secp384r1 P-384); null otherwise. */
  curve: string | null;
  /** An RSA key's modulus length; null otherwise. */
  bits: number | null;
}

/** The date from which Chrome distrusts ECDSA P-256 CA keys (Google, 3 Dec 2026). */
export const P256_CA_DISTRUST = "2027-03-15";

const dn = (s: string) => s.split("\n").filter(Boolean).join(", ");

/** A certificate (DER or PEM) as the chain record names it. */
export function describeCert(raw: Buffer | string, position: number): ChainCert {
  const x = new X509Certificate(raw);
  const d = x.publicKey.asymmetricKeyDetails ?? {};
  return { position, subject: dn(x.subject), issuer: dn(x.issuer), key: x.publicKey.asymmetricKeyType ?? "unknown", curve: d.namedCurve ?? null, bits: d.modulusLength ?? null };
}

/** The certificates of a PEM file, in order (a chain as a server sends it, leaf first). */
export function pemChain(text: string): ChainCert[] {
  return (text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).map((pem, i) => describeCert(pem, i));
}

/** The chain Node verified for this connection, leaf first, each certificate once. */
export function chainOf(sock: TLSSocket): ChainCert[] {
  const out: ChainCert[] = [];
  const seen = new Set<string>();
  let c: PeerCertificate | undefined = sock.getPeerCertificate(true);
  while (c && c.raw && !seen.has(c.fingerprint256)) {
    seen.add(c.fingerprint256);
    try { out.push(describeCert(c.raw, out.length)); } catch { break; }
    c = (c as PeerCertificate & { issuerCertificate?: PeerCertificate }).issuerCertificate;
  }
  return out;
}

export const isP256 = (c: Pick<ChainCert, "key" | "curve">): boolean => c.key === "ec" && (c.curve === "prime256v1" || c.curve === "secp256r1" || c.curve === "P-256");
const keyWords = (c: ChainCert) => (c.key === "ec" ? `EC ${c.curve === "prime256v1" ? "P-256" : c.curve === "secp384r1" ? "P-384" : c.curve === "secp521r1" ? "P-521" : c.curve ?? "?"}` : c.key === "rsa" ? `RSA ${c.bits ?? "?"}` : c.key);

export type CaResult = "ok" | "p256-ca" | "unmeasured";

/**
 * Whether a chain has an ECDSA P-256 CA key (any certificate after the leaf): Chrome distrusts them from 15 March 2027.
 * A P-256 leaf alone passes, with a note.
 */
export function caVerdict(chain: ChainCert[]): { result: CaResult; why: string; note: string | null; keys: string[] } {
  const keys = chain.map((c) => `${c.position === 0 ? "leaf" : "CA"} ${c.subject.replace(/^.*CN=/, "")}: ${keyWords(c)}`);
  if (!chain.length) return { result: "unmeasured", why: "no certificate chain was read", note: null, keys };
  const leaf = chain[0]!;
  const note = isP256(leaf) ? `the leaf's own key is ECDSA P-256: Chrome's distrust from ${P256_CA_DISTRUST} is of CA keys, so this passes (Google also asks sites to move their own keys off P-256)` : null;
  const bad = chain.slice(1).filter(isP256);
  if (bad.length) {
    return { result: "p256-ca", note, keys, why: `CA key(s) ECDSA P-256 in the chain: ${bad.map((c) => c.subject).join("; ")}. Chrome distrusts P-256 CA keys from ${P256_CA_DISTRUST} and shows a full-page interstitial: get a certificate from a CA without one` };
  }
  return { result: "ok", note, keys, why: chain.length > 1 ? `no ECDSA P-256 CA key: ${keys.slice(1).join("; ")}` : "only the leaf was seen: no CA key to judge" };
}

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
  /** The chain the handshake verified, leaf first (empty when none was read). */
  chain?: ChainCert[];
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
  const off = agility.cryptoRefusal("tls-group", PQ_GROUP);
  if (off) return { result: "classical", why: `${PQ_GROUP} was negotiated, but ${off}` };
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
      // The certificate is verified against the public roots (30 Nov, CodeQL): a proxy's re-terminated handshake now
      // fails here as an error, never a pass; nothing is sent but a GET of a public trace page.
      sock = tlsConnect({ socket: raw.socket, servername: host, ecdhCurve: PQ_GROUP, minVersion: "TLSv1.3", maxVersion: "TLSv1.3", ca: [...rootCertificates], rejectUnauthorized: true, ALPNProtocols: ["http/1.1"] });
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
      const at = { ...base, handshake: "ok" as const, verified: sock.authorized, issuer, protocol: sock.getProtocol(), error: sock.authorized ? null : String(sock.authorizationError), chain: chainOf(sock) };
      let body = "";
      sock.on("data", (d: Buffer) => { body += d.toString("utf8"); });
      sock.once("end", () => done({ ...at, trace: parseTrace(body.split("\r\n\r\n").slice(1).join("\r\n\r\n")) }));
      sock.write(`GET /cdn-cgi/trace HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: pq-tls-check\r\nConnection: close\r\n\r\n`);
    });
  });
}

/** One handshake offering `groups` and nothing else; nothing is sent over it. */
export interface Handshake {
  groups: string;
  handshake: "ok" | "refused" | "error";
  /** Whether the certificate verified against Node's own root store. */
  verified: boolean;
  issuer: string | null;
  protocol: string | null;
  /** The group Node reports (classical groups only: it reports nothing for X25519MLKEM768). */
  group: string | null;
  error: string | null;
  /** The chain the handshake verified, leaf first (informational for a partner). */
  chain?: ChainCert[];
}

export interface PartnerProbe {
  host: string;
  partner: string;
  what: string;
  direct: boolean;
  pq: Handshake;
  control: Handshake;
}

/** Why a handshake failed: a refusal of the groups offered, or anything else. */
export function refusal(message: string): boolean {
  return /handshake failure|no shared|NO_SUITABLE|unsupported|wrong curve|bad key share|illegal parameter/i.test(message);
}

/** What a partner's two handshakes show. Never a pass without a verified certificate. */
export function partnerVerdict(p: Pick<PartnerProbe, "pq" | "control" | "direct">): { result: Result; why: string } {
  const via = p.direct ? "" : " (through an HTTPS proxy's CONNECT tunnel, end to end)";
  if (p.pq.handshake === "ok") {
    if (!p.pq.verified) return { result: "unmeasured", why: `the certificate (${p.pq.issuer ?? "no issuer"}) did not verify against Node's root store${p.direct ? "" : ": a proxy re-terminates TLS"}, so the handshake measured is not the host's` };
    const off = agility.cryptoRefusal("tls-group", PQ_GROUP);
    if (off) return { result: "classical", why: `completed offering ${PQ_GROUP} alone, but ${off}` };
    return { result: "pq-hybrid", why: `${p.pq.protocol ?? "TLS"} completed offering ${PQ_GROUP} alone, certificate by ${p.pq.issuer ?? "?"} verified against Node's root store${via}` };
  }
  if (p.pq.handshake === "error") return { result: "unmeasured", why: `the connection failed: ${p.pq.error ?? "unknown"}` };
  // Refused: classical only if the same host, end to end, completes a classical handshake.
  if (p.control.handshake === "ok" && p.control.verified) {
    return { result: "classical", why: `refused a handshake offering ${PQ_GROUP} alone (${p.pq.error ?? "no shared group"}); offering ${CLASSICAL_GROUPS} it completed with ${p.control.group ?? "a classical group"}, certificate by ${p.control.issuer ?? "?"} verified${via}` };
  }
  return { result: "unmeasured", why: `refused ${PQ_GROUP} alone, but the classical control did not verify end to end either (${p.control.error ?? p.control.handshake}), so the refusal may not be the host's` };
}

/** One handshake to host:443 offering `groups` only, through the HTTPS proxy's CONNECT when one is set. */
export async function handshake(host: string, groups: string, timeoutMs = 15_000): Promise<{ direct: boolean; h: Handshake }> {
  const base: Handshake = { groups, handshake: "error", verified: false, issuer: null, protocol: null, group: null, error: null };
  let raw;
  try { raw = await tcp(host, timeoutMs); } catch (e) { return { direct: proxyUrl() === null, h: { ...base, error: (e as Error).message } }; }
  const direct = raw.direct;
  return new Promise((resolve) => {
    let sock: TLSSocket | undefined;
    const done = (h: Handshake) => { clearTimeout(timer); sock?.destroy(); raw.socket.destroy(); resolve({ direct, h }); };
    const timer = setTimeout(() => done({ ...base, error: "timed out" }), timeoutMs);
    try {
      // Verified against the public roots only, never an extra CA; nothing is written over the connection.
      sock = tlsConnect({ socket: raw.socket, servername: host, ecdhCurve: groups, minVersion: "TLSv1.3", maxVersion: "TLSv1.3", ca: [...rootCertificates], rejectUnauthorized: true, ALPNProtocols: ["http/1.1"] });
    } catch (e) {
      done({ ...base, error: `this Node cannot offer ${groups} (${(e as Error).message}; Node ${process.versions.node}, OpenSSL ${process.versions.openssl})` });
      return;
    }
    const s = sock;
    s.once("error", (e: Error & { code?: string }) => {
      const msg = `${e.code ?? ""} ${e.message}`.trim();
      done({ ...base, handshake: refusal(msg) ? "refused" : "error", error: msg });
    });
    s.once("secureConnect", () => {
      const cert = s.getPeerCertificate();
      const issuer = cert && cert.issuer ? `${String(cert.issuer.O ?? "")} / ${String(cert.issuer.CN ?? "")}` : null;
      const info = s.getEphemeralKeyInfo() as { name?: string } | null;
      done({ ...base, handshake: "ok", verified: s.authorized, issuer, protocol: s.getProtocol(), group: info?.name ?? null, error: s.authorized ? null : String(s.authorizationError), chain: chainOf(s) });
    });
  });
}

/** A partner host: the hybrid handshake, then the classical control. */
export async function probePartner(p: { host: string; partner: string; what: string }): Promise<PartnerProbe> {
  const pq = await handshake(p.host, PQ_GROUP);
  const control = await handshake(p.host, CLASSICAL_GROUPS);
  return { host: p.host, partner: p.partner, what: p.what, direct: pq.direct, pq: pq.h, control: control.h };
}

async function partners(argv: string[]): Promise<void> {
  const json = argv.includes("--json");
  const outAt = argv.indexOf("--out");
  const out = outAt >= 0 ? argv[outAt + 1] : undefined;
  if (outAt >= 0 && !out) { console.error("--out needs a file"); process.exit(1); }
  const at = new Date().toISOString();
  const results = [];
  for (const p of PARTNERS) {
    const probe = await probePartner(p);
    const v = partnerVerdict(probe);
    // The chain's CA keys, informational for a partner (Node, not Chrome, talks to them; their certificates are theirs).
    const ca = caVerdict(probe.pq.chain?.length ? probe.pq.chain : probe.control.chain ?? []);
    results.push({ ...probe, ...v, ca });
    if (json) console.log(JSON.stringify({ at, ...probe, ...v, ca }));
    else console.log(`${v.result.padEnd(10)} ${p.host} (${p.partner}): ${v.why}; chain ${ca.keys.join(", ") || "not read"}`);
  }
  if (!json) console.log(`[${at}; Node ${process.versions.node}, OpenSSL ${process.versions.openssl}${results[0]?.direct === false ? "; via an HTTPS proxy's CONNECT tunnel" : ""}; informational: a partner without ML-KEM does not fail the run]`);
  if (out) {
    const { writeFileSync } = await import("node:fs");
    const record = {
      what: "Post-quantum key exchange offered by the partner hosts Purser's runner calls (npm run pq-tls-partners, scripts/pq-tls-check.ts)",
      at, node: process.versions.node, openssl: process.versions.openssl,
      method: `two TLS 1.3 handshakes per host, nothing sent over either: one offering ${PQ_GROUP} alone, one (the control) offering ${CLASSICAL_GROUPS} alone; certificates verified against Node's root store only; each chain's key types recorded (ca), informational`,
      via: results[0]?.direct === false ? "an HTTPS proxy's CONNECT tunnel (a byte pipe: a certificate that verifies against the public roots shows the handshake is the host's own)" : "direct",
      results,
    };
    writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
  }
  process.exit(0);
}

async function main(argv: string[]): Promise<void> {
  if (argv.includes("--partners")) return partners(argv);
  const hosts = argv.filter((a) => !a.startsWith("--"));
  const json = argv.includes("--json");
  const allowUnmeasured = argv.includes("--allow-unmeasured");
  const at = new Date().toISOString();
  let failed = false;
  for (const host of hosts.length ? hosts : HOSTS) {
    const p = await probe(host);
    const v = verdict(p);
    // The chain (4 Dec): a P-256 CA key fails our host whatever its key exchange; a chain not read follows the verdict.
    const ca = p.handshake === "ok" && p.verified ? caVerdict(p.chain ?? []) : { result: "unmeasured" as const, why: "no verified handshake, so no chain", note: null, keys: [] };
    if (v.result === "classical" || (v.result === "unmeasured" && !allowUnmeasured) || ca.result === "p256-ca" || (ca.result === "unmeasured" && v.result === "pq-hybrid")) failed = true;
    // The record leaves out the trace's ip (this client's own address, as Cloudflare saw it): nothing about the host.
    const trace = Object.fromEntries(Object.entries(p.trace).filter(([k]) => k !== "ip"));
    if (json) console.log(JSON.stringify({ at, ...p, trace, ...v, ca, node: process.versions.node, openssl: process.versions.openssl }));
    else {
      console.log(`${v.result.padEnd(10)} ${host}: ${v.why}  [${at}; Node ${process.versions.node}, OpenSSL ${process.versions.openssl}${p.direct ? "" : "; via an HTTPS proxy's CONNECT tunnel"}${p.trace.colo ? `; Cloudflare colo ${p.trace.colo}` : ""}]`);
      console.log(`${(ca.result === "ok" ? "ca-ok" : ca.result).padEnd(10)} ${host}: ${ca.why}${ca.note ? ` (note: ${ca.note})` : ""}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
