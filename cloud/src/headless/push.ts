// Web Push for the CFO app (docs/headless.md): a phone or a laptop that installed /app subscribes, and Purser tells it
// that something waits for the CFO's Face ID. What it shows is exactly "N waiting for your Face ID": no amount, no
// supplier, no invoice number (the app reads the rest after sign-in). Beside the words it carries the page a tap opens,
// on this origin only: the payment's own when exactly one waits, else the list (24 Dec 2026). Encrypted to the browser's
// key (RFC 8291, aes128gcm) and sent with Purser's VAPID key (RFC 8292). The VAPID public key is a Worker var
// (VAPID_PUBLIC_KEY); the private key is a Worker secret (VAPID_PRIVATE_KEY), never in the database, the code or a log.
// Without both, nothing is sent and the app says push is off.
//
// A subscription's endpoint is the push service's URL for that browser: only https URLs of the known push services
// (Apple, Google, Mozilla, Microsoft) are taken, so a subscription can never point Purser's request anywhere else.

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Caller } from "../auth.js";
import { openFieldOrNull, sealField } from "../sealedFields.js";
import { pushPayloadRefusal } from "../../../src/lib/pushPayload.js";
import { sendTimeout } from "../messageDelivery.js";
import { paymentPage } from "../messageFormats.js";
import type { Outbound } from "../monitor.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import { HeadlessRefused } from "./asks.js";

/** The push services a subscription may name (their hosts; a subdomain of the last three counts). */
export const PUSH_HOSTS: readonly string[] = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "push.apple.com", "notify.windows.com"];
const B64U = z.string().regex(/^[A-Za-z0-9_-]+=*$/);
export const SubscriptionBody = z.strictObject({
  endpoint: z.string().url().max(800).refine((u) => { try { const x = new URL(u); return x.protocol === "https:" && !x.port && PUSH_HOSTS.some((h) => x.hostname === h || x.hostname.endsWith(`.${h}`)); } catch { return false; } }, "a push service's https URL (Apple, Google, Mozilla or Microsoft)"),
  keys: z.strictObject({ p256dh: B64U.max(120), auth: B64U.max(40) }),
});

export const pushText = (n: number): string => `${n} waiting for your Face ID`;
/** The whole payload a device gets: a count, a sentence and the page to open. The test holds that nothing else is in it. */
export const pushPayload = (n: number, invoiceId?: string): string => JSON.stringify({ type: "waiting", title: "Purser", body: pushText(n), url: pushUrl(invoiceId) });
/** The page a tap opens: a payment's when its id is one a link carries plainly, else the list of invoices. */
const pushUrl = (invoiceId?: string): string => paymentPage("", invoiceId);

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const unb64u = (s: string) => new Uint8Array(Buffer.from(s.replace(/=+$/, ""), "base64url"));
const subtle = () => globalThis.crypto.subtle;

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const k = await subtle().importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource }, k, bytes * 8));
}
const cat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
const utf8 = (s: string) => new TextEncoder().encode(s);

/** RFC 8291: the payload encrypted to the browser's key and auth secret, as one aes128gcm record (RFC 8188). */
export async function encryptPush(plain: string, p256dh: string, auth: string, o: { salt?: Uint8Array; ephemeral?: CryptoKeyPair } = {}): Promise<Uint8Array> {
  const ua = unb64u(p256dh), secret = unb64u(auth);
  if (ua.length !== 65 || ua[0] !== 4 || secret.length !== 16) throw new HeadlessRefused(400, "bad_subscription", "the subscription's keys are not a P-256 key and a 16-byte secret");
  const eph = o.ephemeral ?? (await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair);
  const asPub = new Uint8Array(await subtle().exportKey("raw", eph.publicKey));
  const uaKey = await subtle().importKey("raw", ua as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await subtle().deriveBits({ name: "ECDH", public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(secret, shared, cat(utf8("WebPush: info\0"), ua, asPub), 32);
  const salt = o.salt ?? randomBytes(16);
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const key = await subtle().importKey("raw", cek as BufferSource, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, key, cat(utf8(plain), new Uint8Array([2])) as BufferSource));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return cat(salt, rs, new Uint8Array([65]), asPub, ct);
}

/** RFC 8292: the VAPID JWT (ES256) for one push service's origin, twelve hours. */
export async function vapidAuth(endpoint: string, vapid: { publicKey: string; privateKey: string; subject: string }, now: Date): Promise<string> {
  const pub = unb64u(vapid.publicKey);
  if (pub.length !== 65) throw new Error("VAPID_PUBLIC_KEY is not an uncompressed P-256 key");
  const jwk: JsonWebKey = { kty: "EC", crv: "P-256", x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)), d: vapid.privateKey.replace(/=+$/, ""), ext: false };
  const key = await subtle().importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o: unknown) => b64u(utf8(JSON.stringify(o)));
  const head = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + 12 * 3600, sub: vapid.subject })}`;
  const sig = new Uint8Array(await subtle().sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(head)));
  return `vapid t=${head}.${b64u(sig)}, k=${b64u(pub)}`;
}

interface SubRow { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; created_at: string; removed_at: string | null }

/** A signed-in person's device subscribes (an approver: the push says what waits for their Face ID). */
export async function subscribe(db: TenantDb, caller: Caller | null, b: z.infer<typeof SubscriptionBody>, now: Date) {
  if (!caller || caller.kind !== "session" || !caller.user) throw new HeadlessRefused(403, "session_only", "a person's own device subscribes, signed in; an API key cannot");
  const id = `ps_${createHash("sha256").update(b.endpoint).digest("hex").slice(0, 32)}`;
  // A device another person of this company subscribed stays theirs (the money-path review): no taking over its row.
  const there = await db.one<SubRow>("headless_push_subs", { id });
  if (there && there.user_id !== caller.user && !there.removed_at) throw new HeadlessRefused(409, "not_your_device", "that device is another person's; they remove it first");
  // The endpoint and keys are sealed together (SEALED_FIELDS); in the clear only the push service's host, to show.
  const sealed = await sealField("headless_push_subs", db.tenantId, id, JSON.stringify({ endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth }));
  const row = { user_id: caller.user, endpoint: new URL(b.endpoint).host, p256dh: "", auth: sealed, created_at: now.toISOString(), removed_at: null };
  const n = await db.change(db.update("headless_push_subs", { id }, row));
  if (n === 0) await db.apply([db.insert("headless_push_subs", { id, ...row })]);
  return { id, subscribed: true, says: pushText(1).replace(/^1/, "N") };
}

export async function unsubscribe(db: TenantDb, caller: Caller | null, id: string, now: Date) {
  if (!caller || caller.kind !== "session" || !caller.user) throw new HeadlessRefused(403, "session_only", "a person removes their own device, signed in");
  if (!/^ps_[0-9a-f]{32}$/.test(id) || (await db.change(db.update("headless_push_subs", { id, user_id: caller.user, removed_at: null }, { removed_at: now.toISOString() }))) !== 1) throw new HeadlessRefused(404, "not_found", "no such device of yours");
  return { id, subscribed: false };
}

export interface VapidBindings { VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_KEY?: string; VAPID_SUBJECT?: string }
/** The VAPID keys from the Worker's settings, or null (push is off) unless all three are there and the contact is one a push service takes. */
export const vapidOf = (b: VapidBindings): { publicKey: string; privateKey: string; subject: string } | null =>
  (b.VAPID_PUBLIC_KEY && b.VAPID_PRIVATE_KEY && /^(mailto:|https:\/\/)/.test(b.VAPID_SUBJECT ?? "") ? { publicKey: b.VAPID_PUBLIC_KEY, privateKey: b.VAPID_PRIVATE_KEY, subject: b.VAPID_SUBJECT! } : null);

export interface PushEnv { sql: Sql; outbound?: Outbound; vapid?: { publicKey: string; privateKey: string; subject: string } }

/**
 * Tells the company's approvers' devices how many things wait (N waiting for your Face ID), nothing more. Best effort:
 * a device the push service says is gone (404, 410) is removed. No redirect is followed. `invoiceId`: the one payment
 * that waits, whose page a tap opens. Off without the VAPID keys or a way out.
 */
export async function pushWaiting(env: PushEnv, tenantId: string, waiting: number, now: Date, invoiceId?: string): Promise<{ sent: number; removed: number; off?: string }> {
  if (!env.vapid || !env.outbound) return { sent: 0, removed: 0, off: "push is off (VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY unset)" };
  if (waiting < 1) return { sent: 0, removed: 0 };
  // Asked before every send, as the relay does (src/lib/pushPayload.ts): with an id that reads as an amount or an account, the list opens instead.
  let payload = pushPayload(waiting, invoiceId);
  if (pushPayloadRefusal(payload)) payload = pushPayload(waiting);
  const db = new TenantDb(env.sql, tenantId);
  // Never for a closed company, nor to a person an owner deactivated (./people.ts): they cannot sign in, so they get no count either.
  const approvers = new Set((await env.sql.all<{ id: string }>(`SELECT u.id FROM users u JOIN tenants t ON t.id = u.tenant_id AND t.closed_at IS NULL
    WHERE u.tenant_id = ? AND u.role IN ('cfo', 'owner') AND u.erased_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM people_access pa WHERE pa.tenant_id = u.tenant_id AND pa.user_id = u.id AND pa.deactivated_at IS NOT NULL)`, [tenantId])).map((u) => u.id));
  const subs = (await db.select<SubRow>("headless_push_subs", { removed_at: null }, { limit: 50 })).filter((s) => approvers.has(s.user_id));
  let sent = 0, removed = 0;
  for (const s of subs) {
    try {
      const opened = await openFieldOrNull("headless_push_subs", tenantId, s.id, s.auth, env.sql);
      if (!opened) continue;
      const d = JSON.parse(opened) as { endpoint: string; p256dh: string; auth: string };
      const body = await encryptPush(payload, d.p256dh, d.auth);
      const r = await env.outbound(d.endpoint, { method: "POST", redirect: "manual", ...sendTimeout(), headers: { authorization: await vapidAuth(d.endpoint, env.vapid, now), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "3600", urgency: "high" }, body: body as BodyInit });
      if (r.status === 404 || r.status === 410) { await db.change(db.update("headless_push_subs", { id: s.id }, { removed_at: now.toISOString() })); removed++; } else if (r.ok) sent++;
    } catch { /* one device's failure never stops the rest */ }
  }
  return { sent, removed };
}
