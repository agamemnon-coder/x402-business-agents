// The ICC exchange's hybrid wrapper (docs/security/post-quantum.md, "The ICC exchange: RSA-OAEP inside hybrid TLS").
//
// Why RSA remains. Intelligent Commerce Connect's Message-Level Encryption is the service's format, not ours: a request
// is a compact JWE whose content key is wrapped with RSA-OAEP for the service's certificate, and an answer comes wrapped
// with RSA-OAEP-256 for our response key (docs/visa-icc.md, "Authentication"; ./auth.ts). The service opens nothing else,
// so the RSA layer cannot be replaced with X-Wing or ML-KEM from this side: a message sealed any other way is one the
// service cannot read. It stays until the service offers a post-quantum key transport.
//
// What is ours is the channel the JWE travels in. Here every ICC call is made over a TLS 1.3 connection that offers ONE
// key-exchange group, X25519MLKEM768 (ML-KEM-768 + X25519, the hybrid group of draft-ietf-tls-ecdhe-mlkem): a server that
// cannot negotiate it fails the handshake, and then not one byte of the request has been written. So a recording of the
// exchange is opened only by breaking BOTH the hybrid TLS key exchange (ML-KEM-768 and X25519) AND the RSA key transport
// inside it: the JWE is the classical layer, the channel the post-quantum one.
//
// Behind the kill switch (src/config/cryptoAgility.ts, kind icc-mle), in order of preference:
//   purser.icc-mle/rsa-oaep-jwe+tls-x25519mlkem768/v1   the hybrid wrapper above: the default
//   purser.icc-mle/rsa-oaep-jwe/v1                      the JWE over Node's ordinary TLS (classical where the host is): the
//                                                       migration path, listed so that the owner can take the hybrid one
//                                                       off (PURSER_CRYPTO_DISABLE=icc-mle:<hybrid id>) if the test host is
//                                                       measured not to offer it; to be removed once it is measured hybrid
// Neither in force: no ICC call is made (fail closed). The wire format is the same under both, so nothing stored changes
// and answers in both documented forms (RSA-OAEP-256, RSA-OAEP) are still opened (./auth.ts decryptResponse). The ICC run
// record keeps no JWE, key or content (./record.ts), so there is no old ciphertext of ours to re-seal.

import { request as httpsRequest, type RequestOptions } from "node:https";
import type { IncomingMessage } from "node:http";
import type { TLSSocket } from "node:tls";
import { cryptoAllowList, cryptoRefusal } from "../config/cryptoAgility.js";

export const ICC_MLE_HYBRID = "purser.icc-mle/rsa-oaep-jwe+tls-x25519mlkem768/v1" as const;
export const ICC_MLE_CLASSICAL = "purser.icc-mle/rsa-oaep-jwe/v1" as const;
export type IccMleSuite = typeof ICC_MLE_HYBRID | typeof ICC_MLE_CLASSICAL;
/** The one group the hybrid wrapper offers. */
export const ICC_PQ_GROUP = "X25519MLKEM768";
const MAX_ANSWER_BYTES = 1024 * 1024;

/** The ICC host would not complete a TLS 1.3 handshake offering X25519MLKEM768 alone: nothing of the request was sent. */
export class IccPqTlsRefused extends Error {
  constructor(readonly why: string) {
    super(`the ICC host did not complete a TLS 1.3 handshake offering ${ICC_PQ_GROUP} alone (${why}): nothing was sent. The hybrid wrapper is ${ICC_MLE_HYBRID} on the crypto-agility switch`);
    this.name = "IccPqTlsRefused";
  }
}

/** The suite in force for the ICC exchange: the first of the switch's icc-mle list this code knows, or null (none: no call). */
export function iccMleSuite(): IccMleSuite | null {
  let list: readonly string[];
  try { list = cryptoAllowList("icc-mle"); } catch { return null; }
  return (list.find((s) => s === ICC_MLE_HYBRID || s === ICC_MLE_CLASSICAL) as IccMleSuite | undefined) ?? null;
}

/** Why the ICC exchange may not run under `suite` now, or null. */
export const iccMleRefusal = (suite: IccMleSuite): string | null => cryptoRefusal("icc-mle", suite);

export interface PqTlsFetchOptions {
  /** Tests: node:https request, or a stand-in. */
  request?: (o: RequestOptions, cb: (res: IncomingMessage) => void) => ReturnType<typeof httpsRequest>;
  /** Tests: the CA to trust for a loopback server (default: Node's own roots). */
  ca?: string;
}

/**
 * A fetch for the ICC client whose TLS offers X25519MLKEM768 alone, TLS 1.3 only, certificate verification as Node's
 * default. A handshake that does not complete is IccPqTlsRefused (nothing was written); after the handshake, an error
 * is the ordinary network error. One connection per call (no pooled socket made under other settings). Redirects are not
 * followed (a 3xx is returned as it is, as redirect: "error" would refuse it).
 */
export function pqTlsFetch(o: PqTlsFetchOptions = {}): typeof fetch {
  const send = o.request ?? httpsRequest;
  return ((input: string | URL | Request, init: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url);
    if (url.protocol !== "https:") { reject(new TypeError("the ICC exchange is https only")); return; }
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
    const body = typeof init.body === "string" ? init.body : init.body == null ? null : undefined;
    if (body === undefined) { reject(new TypeError("the ICC exchange sends a JSON text body or none")); return; }
    let secured = false, settled = false;
    const fail = (e: unknown) => {
      if (settled) return;
      settled = true;
      reject(secured ? e : e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError") ? e : new IccPqTlsRefused(e instanceof Error ? (e as NodeJS.ErrnoException).code ?? e.message.slice(0, 80) : "handshake failed"));
    };
    const req = send({
      protocol: "https:", hostname: url.hostname, port: url.port || 443, path: `${url.pathname}${url.search}`, method: init.method ?? "GET",
      headers: { ...headers, ...(body === null ? {} : { "content-length": String(Buffer.byteLength(body)) }) },
      agent: false, servername: url.hostname, ecdhCurve: ICC_PQ_GROUP, minVersion: "TLSv1.3", maxVersion: "TLSv1.3", rejectUnauthorized: true,
      ...(o.ca ? { ca: o.ca } : {}),
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => { size += c.length; if (size > MAX_ANSWER_BYTES) { res.destroy(new Error("the answer is too large")); return; } chunks.push(c); });
      res.on("error", fail);
      res.on("end", () => {
        if (settled) return;
        settled = true;
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") h.set(k, v);
        const status = res.statusCode ?? 0;
        resolve(new Response(status === 204 || status === 304 ? null : Buffer.concat(chunks), { status, headers: h }));
      });
    });
    req.on("socket", (s: TLSSocket) => { s.once("secureConnect", () => { secured = true; }); });
    req.on("error", fail);
    const signal = init.signal;
    if (signal) {
      if (signal.aborted) { req.destroy(signal.reason as Error); return; }
      signal.addEventListener("abort", () => req.destroy(signal.reason as Error), { once: true });
    }
    // Written now, sent by Node only once the TLS handshake has completed: a refused handshake writes nothing.
    req.end(body ?? undefined);
  })) as typeof fetch;
}
