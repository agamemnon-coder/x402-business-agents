// Backend TLS connection failures are logged (ASVS 4.0.3 V9.2.5, Level 3; 5 December 2026). instrumentFetch wraps the
// runtime's fetch once, so every outbound call of the process, whichever module makes it, reports a failed TLS
// connection: the runner's Node (undici's error causes: an expired, unknown, self-signed or wrong-name certificate, a
// failed handshake) and Cloudflare's Workers (a thrown TLS or SSL error, or Cloudflare's 525/526 answers for a
// handshake or certificate it refused). The log line names the host and the reason, never the path, query or a header.
// The call itself is not changed: its error or answer goes back to the caller as before.

export type TlsFailure = { kind: "tls" | "connection"; reason: string };

const TLS_CODES = /^(CERT_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|ERR_TLS_|ERR_SSL_|EPROTO$|HOSTNAME_MISMATCH|ERR_OSSL_)/;

/** What a thrown fetch error was: a TLS failure (with its code or message), a connection failure, or null (e.g. abort). */
export function classifyFetchError(e: unknown): TlsFailure | null {
  const err = e as { name?: string; message?: string; code?: string; cause?: { code?: string; message?: string } } | null;
  if (!err || err.name === "AbortError" || err.name === "TimeoutError") return null;
  const code = err.cause?.code ?? err.code ?? "";
  const text = `${err.message ?? ""} ${err.cause?.message ?? ""}`;
  if (TLS_CODES.test(code)) return { kind: "tls", reason: code };
  if (/\b(tls|ssl|certificate|handshake|x509)\b/i.test(text)) return { kind: "tls", reason: text.trim().slice(0, 160) };
  if (code || /fetch failed|network|connection|ECONN|ENOTFOUND|EAI_AGAIN/i.test(text)) return { kind: "connection", reason: (code || text.trim()).slice(0, 160) };
  return null;
}

/** Cloudflare's answers for a TLS failure towards the origin (525: handshake failed, 526: invalid certificate). */
export const TLS_STATUS: Readonly<Record<number, string>> = { 525: "SSL handshake failed (Cloudflare 525)", 526: "invalid SSL certificate (Cloudflare 526)" };

type Log = (event: "backend.tls_failure" | "backend.connection_failure", fields: { host: string; reason: string }) => void;
const hostOf = (input: unknown): string => {
  try { return new URL(typeof input === "string" ? input : input instanceof URL ? input.href : (input as { url: string }).url).host.slice(0, 120); } catch { return "unknown"; }
};

const WRAPPED = Symbol.for("purser.tlsFailures");
const PLAIN = Symbol.for("purser.tlsFailures.plain");

/**
 * The runtime's own fetch, without the failure line: for a call whose host itself must not be in a log. One caller: the
 * Growth desk reading a company's website (worker/src/growthDesk.ts), where the host names the company.
 */
export const fetchWithoutHostLog = (g: { fetch: typeof fetch } = globalThis): typeof fetch => (g.fetch as typeof fetch & { [PLAIN]?: typeof fetch })[PLAIN] ?? g.fetch;

/** Wraps globalThis.fetch once (a second call is a no-op); returns whether it wrapped. */
export function instrumentFetch(log: Log, g: { fetch: typeof fetch } = globalThis): boolean {
  const current = g.fetch as typeof fetch & { [WRAPPED]?: true };
  if (!current || current[WRAPPED]) return false;
  const wrapped = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    let res: Response;
    try {
      res = await current(input, init);
    } catch (e) {
      const f = classifyFetchError(e);
      if (f) { try { log(f.kind === "tls" ? "backend.tls_failure" : "backend.connection_failure", { host: hostOf(input), reason: f.reason }); } catch { /* logging never breaks the call */ } }
      throw e;
    }
    const tls = TLS_STATUS[res.status];
    if (tls) { try { log("backend.tls_failure", { host: hostOf(input), reason: tls }); } catch { /* as above */ } }
    return res;
  }) as typeof fetch & { [WRAPPED]?: true; [PLAIN]?: typeof fetch };
  wrapped[WRAPPED] = true;
  wrapped[PLAIN] = current;
  g.fetch = wrapped;
  return true;
}
