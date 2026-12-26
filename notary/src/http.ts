// The notary's HTTP face, behind Caddy (TLS). Its routes, by role (NOTARY_ROLE):
//   owner (N1, N2, N3: the default)
//     POST /v1/notarize        a payment's terms, hash, request id and passkey assertions -> the hybrid co-signature
//     POST /v1/enrol           a later version of a company's enrolment, signed by the keys already trusted
//     POST /v1/bank-key/release   this notary's share of the company's bank key, sealed to the executor's one-use key,
//                              for exactly one payment's terms (./bankKey.ts; only with a bank key installed on the console)
//     GET  /v1/bank-key/key    the X-Wing key the owner seals this notary's share to (pin it from the console's output)
//   partner (a bank or payment partner's notary, docs/security/partner-notaries.md; partner.ts)
//     POST /v1/partner/cosign  a tenant reference, terms hash, band, request id and passkey assertions (never the terms)
//     POST /v1/partner/enrol   a later version of a tenant's partner enrolment, signed by the keys already trusted
//   both
//     GET  /v1/keys            the notary's public keys (pin them from the console's output, not from here)
//     GET  /healthz            up, with the key id and the role; "log":"lost" once a log line could not be written
// A route of the other role answers 404: a partner notary never takes a payment's terms.
// With a notary link hub (NOTARY_DIALOUT_LISTEN, notary/src/dialoutHub.ts), also the routes of each linked notary
// under /peer/<name>/..., relayed over that notary's outbound link: its answers are its own, signed with its own key.
// Bodies are JSON, at most 256 KiB; requests are rate limited per client address and in total (429);
// who sent a genuine request before has a total of its own, which strangers cannot use up. Every request is
// logged as one JSON line: the route, the outcome, the company, the terms hash and request id, never the terms or a
// signature. `handle` is the same logic without a socket: the tests call it in-process.

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Writable } from "node:stream";
import { HEX64, REQUEST_ID } from "./canonical.js";
import { publicKeys } from "./keys.js";
import { enrolUpdate, notarize, type NotaryDeps } from "./notarize.js";
import { partnerCosign, partnerEnrolUpdate, type PartnerStore } from "./partner.js";
import { linkPublicKey, openLinkRequest, sealLinkResponse, type LinkKem, type PurserPin } from "./link.js";
import { releaseShare, type BankKeyNotary } from "./bankKey.js";
import type { TrustListHolder } from "./trustList.js";

export type NotaryRole = "owner" | "partner";


/**
 * The post-quantum link (./link.ts): POST /v1/link carries a sealed, signed /v1/notarize, /v1/enrol or
 * /v1/bank-key/release, answered sealed. `required`: those plaintext routes are refused (403 link_required), so this
 * notary answers Purser only over the link.
 */
export interface LinkConfig { kem: LinkKem; purser: PurserPin; required: boolean }

/** The routes the link carries, and the plaintext routes `required` refuses. */
export const LINKED_ROUTES: readonly string[] = ["/v1/notarize", "/v1/enrol", "/v1/bank-key/release", "/v1/trust-list"];

export const MAX_BODY = 256 * 1024;

export interface Limits { perClientPerMinute: number; totalPerMinute: number }
export const DEFAULT_LIMITS: Limits = { perClientPerMinute: 30, totalPerMinute: 300 };

export interface Answer { status: number; body: Record<string, unknown> }
/** `lost`: whether its output has failed since the start (jsonLog); /healthz then says so. */
export interface Log { (line: Record<string, unknown>): void; lost?: () => boolean }
/** One JSON line per event on `out`. A pipe that closed or a full disk reports itself as an event on the stream, which
 *  ends the process when nobody listens: the notary goes on without that log (its decisions are in its own store). */
export function jsonLog(out: Writable): Log {
  let lost = false;
  out.on("error", () => { lost = true; });
  return Object.assign((line: Record<string, unknown>) => { out.write(`${JSON.stringify(line)}\n`); }, { lost: () => lost });
}

/** Who a client is for a limit: an IPv4 address, or an IPv6 address's /64 (one machine holds all of those). */
export function networkOf(client: string): string {
  // One a hub passed on over the link (./dialoutClient.ts): the same, and never the same client as one that came directly.
  if (client.startsWith("link:")) return `link:${networkOf(client.slice(5))}`;
  if (!client.includes(":") || /^::ffff:\d/i.test(client)) return client;
  const head = client.toLowerCase().split("%")[0]!.split("::")[0]!.split(":").filter(Boolean);
  return `${[0, 1, 2, 3].map((i) => (head[i] ?? "0").replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** How long, and how many, senders of a genuine request are remembered. */
const GENUINE_DAYS = 30, GENUINE_MAX = 1_000;

/**
 * A fixed one-minute window per client and in total. What a client sends past its own limit does not count in the total,
 * and a sender whose request was genuine (`genuine`: signed, and answered) has a total of its own, so strangers who
 * use up theirs do not keep Purser's payment waiting. `counted` false (health): the client's own limit only.
 */
export function rateLimiter(limits: Limits, now: () => Date) {
  let window = 0, strangers = 0, senders = 0;
  const perClient = new Map<string, number>(), known = new Map<string, number>();
  const allow = (client: string, counted = true): boolean => {
    const t = now().getTime(), w = Math.floor(t / 60_000), who = networkOf(client);
    if (w !== window) { window = w; strangers = 0; senders = 0; perClient.clear(); }
    const n = (perClient.get(who) ?? 0) + 1;
    perClient.set(who, n);
    if (n > limits.perClientPerMinute) return false;
    if (!counted) return true;
    return (t - (known.get(who) ?? -Infinity) < GENUINE_DAYS * 86_400_000 ? ++senders : ++strangers) <= limits.totalPerMinute;
  };
  const genuine = (client: string): void => {
    const who = networkOf(client);
    known.delete(who); // the latest last, so the oldest goes first
    known.set(who, now().getTime());
    if (known.size > GENUINE_MAX) known.delete(known.keys().next().value!);
  };
  return Object.assign(allow, { genuine });
}

const str = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : undefined);

/** Answers one request. `body` is the raw body text (or null for GET). */
export function handler(d: NotaryDeps, o: { log: Log; limits?: Limits; role?: NotaryRole; partners?: PartnerStore; link?: LinkConfig; bankKey?: BankKeyNotary; trust?: TrustListHolder }) {
  const allow = rateLimiter(o.limits ?? DEFAULT_LIMITS, d.now);
  const role: NotaryRole = o.role ?? "owner";
  if (role === "partner" && !o.partners) throw new Error("a partner notary needs its partner store");
  const seen = new Map<string, number>();
  return function handle(method: string, path: string, body: string | null, client: string, viaLink = false): Answer {
    const started = Date.now();
    const done = (route: string, a: Answer, extra: Record<string, unknown> = {}): Answer => {
      if (method === "POST" && a.status < 300) allow.genuine(client); // every POST answered so was signed by Purser or the CFO
      o.log({ ts: d.now().toISOString(), level: a.status >= 500 ? "error" : a.status >= 400 ? "warn" : "info", route, status: a.status, client, ms: Date.now() - started, ...extra });
      return a;
    };
    if (!viaLink && !allow(client, path !== "/healthz")) return done(path, { status: 429, body: { ok: false, code: "rate_limited", reason: "too many requests; try again in a minute" } });
    if (method === "GET" && path === "/v1/link-key") return o.link ? done(path, { status: 200, body: { ok: true, key_id: d.keys.keyId, ...linkPublicKey(o.link.kem) } }) : done(path, { status: 404, body: { ok: false, code: "no_link" } });
    if (method === "POST" && path === "/v1/link") {
      if (!o.link) return done(path, { status: 404, body: { ok: false, code: "no_link", reason: "this notary has no link key configured" } });
      const r = openLinkRequest(body ?? "", { kem: o.link.kem, purser: o.link.purser, seen, now: d.now() });
      if (!r.ok) return done(path, { status: r.code === "replay" || r.code === "stale" ? 409 : 400, body: { ok: false, code: `link_${r.code}`, reason: r.reason } }, { outcome: "link_refused", code: r.code });
      if (!LINKED_ROUTES.includes(r.req.path)) return done(path, { status: 400, body: { ok: false, code: "link_route", reason: `the link carries ${LINKED_ROUTES.join(", ")} only` } });
      const inner = handle("POST", r.req.path, r.req.body, client, true);
      return done(path, { status: 200, body: JSON.parse(sealLinkResponse(d.keys, r.req, inner.status, JSON.stringify(inner.body), d.now())) as Record<string, unknown> }, { outcome: "link", inner_status: inner.status });
    }
    if (o.link?.required && !viaLink && method === "POST" && LINKED_ROUTES.includes(path)) return done(path, { status: 403, body: { ok: false, code: "link_required", reason: "this notary answers only over the post-quantum link (POST /v1/link)" } });
    if (method === "GET" && path === "/healthz") return { status: 200, body: { ok: true, key_id: d.keys.keyId, scheme: "ed25519+ml-dsa-65", role, ...(o.log.lost?.() ? { log: "lost" } : {}) } };
    if (method === "GET" && path === "/v1/keys") return done(path, { status: 200, body: { ok: true, ...publicKeys(d.keys) } });
    if (role === "owner" && method === "GET" && path === "/v1/bank-key/key") return o.bankKey ? done(path, { status: 200, body: { ok: true, key_id: d.keys.keyId, kem_kid: o.bankKey.kem.kid, x_wing: Buffer.from(o.bankKey.kem.publicKey).toString("base64url") } }) : done(path, { status: 404, body: { ok: false, code: "no_bank_key" } });
    if (role === "owner" && method === "POST" && path === "/v1/bank-key/release") {
      if (!o.bankKey) return done(path, { status: 404, body: { ok: false, code: "no_bank_key", reason: "this notary holds no bank-key share" } });
      let json: unknown;
      try { json = JSON.parse(body ?? ""); } catch { return done(path, { status: 400, body: { ok: false, code: "bad_json", reason: "the body is not JSON" } }); }
      const j = (json ?? {}) as Record<string, unknown>;
      // Logged: the company, the hash, the request id and the outcome; never the terms, a share or a signature.
      const ids = { company: str(j.company, /^[A-Za-z0-9._:-]{1,64}$/), terms_sha256: str(j.terms_sha256, HEX64), request_id: str(j.request_id, REQUEST_ID) };
      let r: ReturnType<typeof releaseShare>;
      try { r = releaseShare(d, o.bankKey, json); } catch (e) {
        return done(path, { status: 500, body: { ok: false, code: "notary_error", reason: "the notary could not decide; nothing was released" } }, { ...ids, error: (e as Error).message.slice(0, 200) });
      }
      if (!r.ok) return done(path, { status: r.status, body: { ok: false, code: r.code, reason: r.reason } }, { ...ids, outcome: "release_refused", code: r.code, reason: r.reason.slice(0, 200) });
      // A legacy vault (its manifest pins no ML-DSA-65 executor key): released on the executor's Ed25519 signature alone. Said
      // at every release, so the owner seals the bank key again with both keys.
      if (r.legacy) o.log({ ts: d.now().toISOString(), level: "warn", route: path, client, ...ids, outcome: "released_legacy_executor_key", reason: "the installed bank-key manifest pins no ML-DSA-65 executor key: this share was released on an Ed25519 signature alone; seal the bank key again with both keys" });
      return done(path, { status: 200, body: { ok: true, release: r.release, log: r.log } }, { ...ids, outcome: "released", key_id: r.release.key_id, log_seq: r.log.seq, ...(r.legacy ? { legacy_executor_key: true } : {}) });
    }
    if (role === "owner" && method === "POST" && path === "/v1/trust-list") {
      if (!o.trust) return done(path, { status: 404, body: { ok: false, code: "no_trust_list", reason: "this notary keeps no trust list" } });
      const r = o.trust.take(body ?? "");
      if (!r.ok) return done(path, { status: r.code === "trust_list_back" || r.code === "trust_list_old" ? 409 : 400, body: { ok: false, code: r.code, reason: r.reason } }, { outcome: "refused", code: r.code, reason: r.reason.slice(0, 200) });
      return done(path, { status: 200, body: { ok: true, number: r.number, key_id: d.keys.keyId } }, { outcome: "trust_list", number: r.number });
    }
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

export function notaryServer(d: NotaryDeps, o: { log: Log; limits?: Limits; trustProxy: boolean; role?: NotaryRole; partners?: PartnerStore; relay?: Relay; link?: LinkConfig; bankKey?: BankKeyNotary; trust?: TrustListHolder }): Server {
  const handle = handler(d, o);
  // Relayed requests count against this server's own rate limit first (then against the linked notary's).
  const allowRelay = rateLimiter(o.limits ?? DEFAULT_LIMITS, d.now);
  return createServer((req, res) => {
    const send = (a: Answer) => {
      const text = JSON.stringify(a.body);
      res.writeHead(a.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-length": Buffer.byteLength(text) });
      res.end(text);
    };
    // Every request is answered and none ends the process: an error anywhere in handling one (its own, the relay's, the
    // log's or the answer's) is a 500 that says nothing of it, and a line in the log when the log still takes one.
    const tooLarge = () => send({ status: 413, body: { ok: false, code: "too_large" } });
    const failed = (e: unknown) => {
      try { o.log({ ts: new Date().toISOString(), level: "error", route: "server", status: 500, client, error: String((e as Error | null)?.message ?? e).slice(0, 200) }); } catch { /* the answer below still goes out */ }
      try {
        if (res.headersSent) res.destroy();
        else send({ status: 500, body: { ok: false, code: "notary_error", reason: "the notary could not answer" } });
      } catch { res.destroy(); }
    };
    const forwarded = o.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0]?.trim() : "";
    const client = forwarded || req.socket.remoteAddress || "unknown";
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    const method = req.method ?? "GET";
    if (method === "POST" && !String(req.headers["content-type"] ?? "").startsWith("application/json")) return send({ status: 415, body: { ok: false, code: "json_only" } });
    // Whatever a request makes the code throw, this request is answered and the process goes on: a throw left unhandled in
    // a promise ends Node, and a notary that is down holds up every payment that needs it.
    const answered = (fn: () => Promise<Answer> | Answer, status: number, code: string) => Promise.resolve().then(fn).catch((e: unknown): Answer => {
      // The kind of error only: its message can quote the body.
      o.log({ ts: d.now().toISOString(), level: "error", route: path, status, client, outcome: code, error: e instanceof Error ? e.name : "unknown" });
      return { status, body: { ok: false, code, reason: "this request could not be answered; the notary goes on" } };
    });
    const peer = o.relay ? PEER_PATH.exec(path) : null;
    if (peer && o.relay) {
      const relay = o.relay;
      return readBody(req).then(async (body) => {
        if (!allowRelay(client, peer[2] !== "/healthz")) return send({ status: 429, body: { ok: false, code: "rate_limited", reason: "too many requests; try again in a minute" } });
        const a = await answered(() => relay(peer[1]!, method, peer[2]!, method === "POST" ? body : null, client), 502, "relay_error");
        if (method === "POST" && a.status < 300) allowRelay.genuine(client);
        o.log({ ts: d.now().toISOString(), level: a.status >= 500 ? "warn" : "info", route: "relay", peer: peer[1], path: peer[2], status: a.status, client });
        send(a);
      }, tooLarge).catch(failed);
    }
    readBody(req).then(async (body) => send(await answered(() => handle(method, path, method === "POST" ? body : null, client), 500, "notary_error")), tooLarge).catch(failed);
  });
}
