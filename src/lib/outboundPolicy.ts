// The outbound trust policy beyond the start gate (P02-023; docs/security/requirements.md, "Outbound TLS"). The start
// gate (src/ops/startGate.ts tlsTrustCheck) keeps Node's certificate checks on and TLS at 1.2 or above; this module
// covers what a single call can still get wrong, whichever module makes it:
//
//   1. Plain http:// (and ws://) leaves the machine only for a loopback address or the cloud metadata service, which
//      is link-local and has no certificate (src/crypto/signer/gcpKms.ts). Anything else goes over TLS, where the
//      trust store and the 1.2 floor apply.
//   2. No credentials in a URL (https://user:pass@host): they end up in logs and redirects. Keys go in headers.
//   3. Only http(s) and ws(s): no file:, data:, ftp: or a scheme a URL from untrusted text could carry.
//
// enforceOutboundPolicy wraps the runtime's fetch once (as src/lib/tlsFailures.ts does): a call that breaks a rule
// throws before any byte is sent, and the refusal is logged with the host and the rule, never the path or a header.
// A refusal is never a pass: a URL that cannot be parsed is refused.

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

/** Wraps globalThis.fetch once (a second call is a no-op); returns whether it wrapped. */
export function enforceOutboundPolicy(log: Log, g: { fetch: typeof fetch } = globalThis): boolean {
  const current = g.fetch as typeof fetch & { [ENFORCED]?: true };
  if (!current || current[ENFORCED]) return false;
  const wrapped = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = urlOf(input);
    const rule = outboundUrlRefusal(url);
    if (rule) {
      const host = hostOf(url);
      try { log("backend.outbound_refused", { host, rule }); } catch { /* logging never turns a refusal into a pass */ }
      throw new OutboundRefused(host, rule);
    }
    const res = await current(input, init);
    // A redirect followed to a URL the rules refuse (https to plain http, say): its answer is not handed back.
    const final = res.redirected && res.url ? outboundUrlRefusal(res.url) : null;
    if (final) {
      const host = hostOf(res.url);
      try { log("backend.outbound_refused", { host, rule: `redirected: ${final}` }); } catch { /* as above */ }
      throw new OutboundRefused(host, `redirected: ${final}`);
    }
    return res;
  }) as typeof fetch & { [ENFORCED]?: true };
  wrapped[ENFORCED] = true;
  g.fetch = wrapped;
  return true;
}
