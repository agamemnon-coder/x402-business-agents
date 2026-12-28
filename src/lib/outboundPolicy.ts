// The outbound trust policy beyond the start gate (P02-023; docs/security/requirements.md, "Outbound TLS"). The start
// gate (src/ops/startGate.ts tlsTrustCheck) keeps Node's certificate checks on and TLS at 1.2 or above; this module
// covers what a single call can still get wrong, whichever module makes it:
//
//   1. Plain http:// (and ws://) leaves the machine only for a loopback address or the cloud metadata service, which
//      is link-local and has no certificate (src/crypto/signer/gcpKms.ts). Anything else goes over TLS, where the
//      trust store and the 1.2 floor apply.
//   2. No credentials in a URL (https://user:pass@host): they end up in logs and redirects. Keys go in headers.
//   3. Only http(s) and ws(s): no file:, data:, ftp: or a scheme a URL from untrusted text could carry.
//   4. Nothing goes out while this process's TLS defaults are switched off, by whatever module (./tlsPolicy.ts): asked
//      before every call and every hop, not only at the start.
//
// enforceOutboundPolicy wraps the runtime's fetch once (as src/lib/tlsFailures.ts does): a call to a URL that breaks a
// rule throws before it is made, and the refusal is logged with the host and the rule, never the path or a header. A
// refusal is never a pass: a URL that cannot be parsed is refused.
//
// Redirects are held to the same rules before they are followed, not after: a GET or HEAD is followed hop by hop here
// (redirect: "manual"), each Location checked first, at most MAX_HOPS, the Authorization, Cookie and
// Proxy-Authorization headers dropped when a hop changes origin (as fetch itself does); any other method is sent with
// redirect: "error", so a payment's POST is never replayed to another address. A caller that chose its own redirect
// mode ("manual" or "error") keeps it. A hop from a host off the machine to loopback or the metadata service is refused
// (12 Dec), and a Request's signal (its timeout) holds on every hop.

import { tlsSwitchedOff } from "./tlsPolicy.js";

/** Hosts reached over plain HTTP on purpose: the machine itself and the link-local metadata service. */
const PLAIN_HTTP_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "metadata.google.internal", "169.254.169.254"]);

const isLoopback = (host: string): boolean => PLAIN_HTTP_HOSTS.has(host) || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);

/** Why an outbound call to this URL is refused, or null when it may go. */
export function outboundUrlRefusal(input: string | URL): string | null {
  let u: URL;
  try { u = input instanceof URL ? input : new URL(input); } catch { return "the URL cannot be parsed"; }
  const host = u.hostname.toLowerCase();
  if (u.username || u.password) return `credentials in the URL for ${host}: send them in a header`;
  if (u.protocol === "https:" || u.protocol === "wss:") return null;
  if (u.protocol === "http:" || u.protocol === "ws:") {
    return isLoopback(host) ? null : `plain ${u.protocol.slice(0, -1)} to ${host}: outbound calls leave this machine over TLS only`;
  }
  return `the scheme ${u.protocol} is not an outbound protocol (http, https, ws, wss only)`;
}

/** Thrown for a refused call, before anything is sent. */
export class OutboundRefused extends Error {
  constructor(readonly host: string, readonly rule: string) {
    super(`outbound call refused: ${rule}`);
    this.name = "OutboundRefused";
  }
}

const urlOf = (input: unknown): string => (typeof input === "string" ? input : input instanceof URL ? input.href : String((input as { url?: unknown })?.url ?? ""));
const hostOf = (s: string): string => { try { return new URL(s).host.slice(0, 120); } catch { return "unknown"; } };

type Log = (event: "backend.outbound_refused", fields: { host: string; rule: string }) => void;
const ENFORCED = Symbol.for("purser.outboundPolicy");

export const MAX_HOPS = 10;
const REDIRECT = new Set([301, 302, 303, 307, 308]);
const DROP_CROSS_ORIGIN = ["authorization", "cookie", "proxy-authorization"];

/** Wraps globalThis.fetch once (a second call is a no-op); returns whether it wrapped. */
export function enforceOutboundPolicy(log: Log, g: { fetch: typeof fetch } = globalThis, tlsOff: () => string | null = tlsSwitchedOff): boolean {
  const current = g.fetch as typeof fetch & { [ENFORCED]?: true };
  if (!current || current[ENFORCED]) return false;
  const refuse = (url: string, rule: string): never => {
    const host = hostOf(url);
    try { log("backend.outbound_refused", { host, rule }); } catch { /* logging never turns a refusal into a pass */ }
    throw new OutboundRefused(host, rule);
  };
  const wrapped = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = urlOf(input);
    const rule = outboundUrlRefusal(url) ?? tlsOff();
    if (rule) refuse(url, rule);
    const req = typeof input === "object" && input !== null && "method" in input ? input as Request : null;
    const method = String(init?.method ?? req?.method ?? "GET").toUpperCase();
    const mode = init?.redirect ?? req?.redirect ?? "follow";
    if (mode !== "follow") return current(input, init);
    if (method !== "GET" && method !== "HEAD") return current(input, { ...init, redirect: "error" });
    // GET and HEAD: followed here, each hop checked before it is made.
    let res = await current(input, { ...init, redirect: "manual" });
    let at = url;
    const headers = new Headers(init?.headers ?? req?.headers);
    for (let hop = 0; REDIRECT.has(res.status) && res.headers.get("location"); hop++) {
      let next: string;
      try { next = new URL(res.headers.get("location")!, at).href; } catch { return refuse(at, "redirected: the Location cannot be parsed"); }
      const why = outboundUrlRefusal(next) ?? tlsOff();
      if (why) refuse(next, `redirected: ${why}`);
      if (hop >= MAX_HOPS) refuse(next, `redirected more than ${MAX_HOPS} times`);
      // A server off the machine never sends us to the machine itself or the metadata service (SSRF by redirect);
      // a call that started on loopback may move within it.
      if (isLoopback(new URL(next).hostname.toLowerCase()) && !isLoopback(new URL(url).hostname.toLowerCase())) {
        refuse(next, `redirected: to the machine itself or the metadata service from ${hostOf(url)}`);
      }
      if (new URL(next).origin !== new URL(at).origin) for (const h of DROP_CROSS_ORIGIN) headers.delete(h);
      at = next;
      res = await current(next, { ...init, method, headers, body: undefined, redirect: "manual", signal: init?.signal ?? req?.signal ?? null });
    }
    return res;
  }) as typeof fetch & { [ENFORCED]?: true };
  wrapped[ENFORCED] = true;
  g.fetch = wrapped;
  return true;
}
