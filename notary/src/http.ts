// The notary's HTTP face, behind Caddy (TLS). Its routes, by role (NOTARY_ROLE):
//   owner (N1, N2, N3: the default)
//     POST /v1/notarize        a payment's terms, hash, request id and passkey assertions -> the hybrid co-signature
//     POST /v1/enrol           a later version of a company's enrolment, signed by the keys already trusted
//   partner (a bank or payment partner's notary, docs/security/partner-notaries.md; partner.ts)
//     POST /v1/partner/cosign  a tenant reference, terms hash, band, request id and passkey assertions (never the terms)
//     POST /v1/partner/enrol   a later version of a tenant's partner enrolment, signed by the keys already trusted
//   both
//     GET  /v1/keys            the notary's public keys (pin them from the console's output, not from here)
//     GET  /healthz            up, with the key id and the role
// A route of the other role answers 404: a partner notary never takes a payment's terms.
// With a notary link hub (NOTARY_DIALOUT_LISTEN, notary/src/dialoutHub.ts), also the routes of each linked notary
// under /peer/<name>/..., relayed over that notary's outbound link: its answers are its own, signed with its own key.
// Bodies are JSON, at most 256 KiB; requests are rate limited per client address and in total (429). Every request is
// logged as one JSON line: the route, the outcome, the company, the terms hash and request id, never the terms or a
// signature. `handle` is the same logic without a socket: the tests call it in-process.

import { createServer, type IncomingMessage, type Server } from "node:http";
import { HEX64, REQUEST_ID } from "./canonical.js";
import { publicKeys } from "./keys.js";
import { enrolUpdate, notarize, type NotaryDeps } from "./notarize.js";
import { partnerCosign, partnerEnrolUpdate, type PartnerStore } from "./partner.js";

export type NotaryRole = "owner" | "partner";

export const MAX_BODY = 256 * 1024;

export interface Limits { perClientPerMinute: number; totalPerMinute: number }
export const DEFAULT_LIMITS: Limits = { perClientPerMinute: 30, totalPerMinute: 300 };

export interface Answer { status: number; body: Record<string, unknown> }
export type Log = (line: Record<string, unknown>) => void;

/** A fixed one-minute window per client and in total. */
export function rateLimiter(limits: Limits, now: () => Date) {
  let window = 0;
  let total = 0;
  const perClient = new Map<string, number>();
  return (client: string): boolean => {
    const w = Math.floor(now().getTime() / 60_000);
    if (w !== window) { window = w; total = 0; perClient.clear(); }
    const n = (perClient.get(client) ?? 0) + 1;
    perClient.set(client, n);
    total += 1;
    return n <= limits.perClientPerMinute && total <= limits.totalPerMinute;
  };
}

const str = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : undefined);

/** Answers one request. `body` is the raw body text (or null for GET). */
export function handler(d: NotaryDeps, o: { log: Log; limits?: Limits; role?: NotaryRole; partners?: PartnerStore }) {
  const allow = rateLimiter(o.limits ?? DEFAULT_LIMITS, d.now);
  const role: NotaryRole = o.role ?? "owner";
  if (role === "partner" && !o.partners) throw new Error("a partner notary needs its partner store");
  return function handle(method: string, path: string, body: string | null, client: string): Answer {
    const started = Date.now();
    const done = (route: string, a: Answer, extra: Record<string, unknown> = {}): Answer => {
      o.log({ ts: d.now().toISOString(), level: a.status >= 500 ? "error" : a.status >= 400 ? "warn" : "info", route, status: a.status, client, ms: Date.now() - started, ...extra });
      return a;
    };
    if (!allow(client)) return done(path, { status: 429, body: { ok: false, code: "rate_limited", reason: "too many requests; try again in a minute" } });
    if (method === "GET" && path === "/healthz") return { status: 200, body: { ok: true, key_id: d.keys.keyId, scheme: "ed25519+ml-dsa-65", role } };
    if (method === "GET" && path === "/v1/keys") return done(path, { status: 200, body: { ok: true, ...publicKeys(d.keys) } });
    const routes = role === "partner" ? ["/v1/partner/cosign", "/v1/partner/enrol"] : ["/v1/notarize", "/v1/enrol"];
    if (method !== "POST" || !routes.includes(path)) return done(path, { status: 404, body: { ok: false, code: "not_found" } });
    let json: unknown;
    try { json = JSON.parse(body ?? ""); } catch { return done(path, { status: 400, body: { ok: false, code: "bad_json", reason: "the body is not JSON" } }); }
    const j = (json ?? {}) as Record<string, unknown>;
    if (path === "/v1/partner/cosign") {
      // Logged: the tenant reference, the hash, the request id and the band; never a signature.
      const ids = { tenant: str(j.tenant, /^[0-9a-f]{32}$/), terms_sha256: str(j.terms_sha256, HEX64), request_id: str(j.request_id, REQUEST_ID), band: str(j.band, /^[A-Z]{3}>[0-9.]{4,18}$/) };
      let r: ReturnType<typeof partnerCosign>;
      try { r = partnerCosign({ keys: d.keys, partners: o.partners!, now: d.now, enrolDelayMs: d.enrolDelayMs }, json); } catch (e) {
        return done(path, { status: 500, body: { ok: false, code: "notary_error", reason: "the notary could not decide; nothing was co-signed" } }, { ...ids, error: (e as Error).message.slice(0, 200) });
      }
      if (!r.ok) return done(path, { status: r.status, body: { ok: false, code: r.code, reason: r.reason } }, { ...ids, outcome: "refused", code: r.code, reason: r.reason.slice(0, 200) });
      return done(path, { status: 200, body: { ok: true, again: r.again, cosignature: r.cosignature } }, { ...ids, outcome: r.again ? "cosigned_again" : "cosigned", key_id: r.cosignature.key_id });
    }
    if (path === "/v1/partner/enrol") {
      let r: ReturnType<typeof partnerEnrolUpdate>;
      try { r = partnerEnrolUpdate({ keys: d.keys, partners: o.partners!, now: d.now, enrolDelayMs: d.enrolDelayMs }, json); } catch (e) {
        return done(path, { status: 500, body: { ok: false, code: "notary_error", reason: "the notary could not decide; nothing was changed" } }, { error: (e as Error).message.slice(0, 200) });
      }
      if (!r.ok) return done(path, { status: r.status, body: { ok: false, code: r.code, reason: r.reason } }, { outcome: "refused", code: r.code, reason: r.reason.slice(0, 200) });
      return done(path, { status: 202, body: { ...r } }, { outcome: "enrolment_waiting", tenant: r.tenant, version: r.version, terms_sha256: r.terms_sha256, active_from: r.active_from });
    }
    if (path === "/v1/notarize") {
      const ids = { company: str(j.company, /^[A-Za-z0-9._:-]{1,64}$/), terms_sha256: str(j.terms_sha256, HEX64), request_id: str(j.request_id, REQUEST_ID) };
      let r: ReturnType<typeof notarize>;
      try { r = notarize(d, json); } catch (e) {
        return done(path, { status: 500, body: { ok: false, code: "notary_error", reason: "the notary could not decide; nothing was co-signed" } }, { ...ids, error: (e as Error).message.slice(0, 200) });
      }
      if (!r.ok) return done(path, { status: r.status, body: { ok: false, code: r.code, reason: r.reason } }, { ...ids, outcome: "refused", code: r.code, reason: r.reason.slice(0, 200) });
      return done(path, { status: 200, body: { ok: true, again: r.again, cosignature: r.cosignature } }, { ...ids, outcome: r.again ? "cosigned_again" : "cosigned", key_id: r.cosignature.key_id });
    }
    let r: ReturnType<typeof enrolUpdate>;
    try { r = enrolUpdate(d, json); } catch (e) {
      return done(path, { status: 500, body: { ok: false, code: "notary_error", reason: "the notary could not decide; nothing was changed" } }, { error: (e as Error).message.slice(0, 200) });
    }
    if (!r.ok) return done(path, { status: r.status, body: { ok: false, code: r.code, reason: r.reason } }, { outcome: "refused", code: r.code, reason: r.reason.slice(0, 200) });
    return done(path, { status: 202, body: { ...r } }, { outcome: "enrolment_waiting", company: r.company, version: r.version, terms_sha256: r.terms_sha256, active_from: r.active_from });
  };
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c); // past the limit the rest is read and dropped, then refused (413)
    });
    req.on("end", () => (size > MAX_BODY ? reject(new Error("too large")) : resolve(Buffer.concat(chunks).toString("utf8"))));
    req.on("error", reject);
  });
}

/**
 * The server. `trustProxy`: the client address is the first X-Forwarded-For entry (Caddy in front, on the same host or
 * network); otherwise the socket's address.
 */
export type Relay = (peer: string, method: string, path: string, body: string | null, client: string) => Promise<Answer>;
export const PEER_PATH = /^\/peer\/([a-z0-9][a-z0-9-]{0,15})(\/healthz|\/v1\/keys|\/v1\/notarize|\/v1\/enrol|\/v1\/link|\/v1\/link-key)$/;

export function notaryServer(d: NotaryDeps, o: { log: Log; limits?: Limits; trustProxy: boolean; role?: NotaryRole; partners?: PartnerStore; relay?: Relay }): Server {
  const handle = handler(d, o);
  // Relayed requests count against this server's own rate limit first (then against the linked notary's).
  const allowRelay = rateLimiter(o.limits ?? DEFAULT_LIMITS, d.now);
  return createServer((req, res) => {
    const send = (a: Answer) => {
      const text = JSON.stringify(a.body);
      res.writeHead(a.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-length": Buffer.byteLength(text) });
      res.end(text);
    };
    const forwarded = o.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0]?.trim() : "";
    const client = forwarded || req.socket.remoteAddress || "unknown";
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    const method = req.method ?? "GET";
    if (method === "POST" && !String(req.headers["content-type"] ?? "").startsWith("application/json")) return send({ status: 415, body: { ok: false, code: "json_only" } });
    const peer = o.relay ? PEER_PATH.exec(path) : null;
    if (peer && o.relay) {
      const relay = o.relay;
      return readBody(req).then(async (body) => {
        if (!allowRelay(client)) return send({ status: 429, body: { ok: false, code: "rate_limited", reason: "too many requests; try again in a minute" } });
        const a = await relay(peer[1]!, method, peer[2]!, method === "POST" ? body : null, client);
        o.log({ ts: d.now().toISOString(), level: a.status >= 500 ? "warn" : "info", route: "relay", peer: peer[1], path: peer[2], status: a.status, client });
        send(a);
      }, () => send({ status: 413, body: { ok: false, code: "too_large" } }));
    }
    readBody(req).then((body) => send(handle(method, path, method === "POST" ? body : null, client)), () => send({ status: 413, body: { ok: false, code: "too_large" } }));
  });
}
