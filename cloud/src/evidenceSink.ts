// The company's external evidence sink (30 Nov, zero-trust: "a Cloudflare-account attacker rewriting history quietly").
// Everything Purser Cloud keeps about a company's history (its engine's ledger and signed audit checkpoints in a Durable
// Object, its security events in D1) lives in one Cloudflare account. Whoever holds that account can change it all and
// re-sign what they changed. An owner can therefore give Purser a place OUTSIDE that account where every new audit
// checkpoint and every security event is written as it happens, and which Purser can add to but never change:
//
//   the bucket   S3-compatible (Amazon S3, Cloudflare R2 in another account, Backblaze B2, MinIO...), named by its https
//                endpoint, bucket, region and a key prefix, with credentials the company makes for Purser that may only
//                PUT objects under that prefix (an IAM policy with s3:PutObject alone: no read, no delete, no list).
//                Meant for a bucket with Object Lock in compliance mode, in an account Purser has no part in.
//   an object    one per event: {v, tenant, seq, prev, kind, at, data, sig} as JSON. `prev` is the SHA-256 of the object
//                before it (the chain: a missing object shows), `sig` an HMAC-SHA256 over the rest with the sink's own
//                signing secret (shown to the owner once, kept sealed). A checkpoint also carries its Ed25519 signature.
//   its key      <prefix><tenant>/<kind>/<day>/<SHA-256 of the object>.json: content-addressed, so the same event written
//                twice is the same object, and a different one never lands on an existing key.
//   never over   every PUT carries If-None-Match: * (S3 conditional writes; R2 too): an object already there is never
//                replaced, and 412 means it is (the same bytes, by its key). With Object Lock nothing can delete it either.
//   the outbox   the engine (in its Durable Object) puts each new checkpoint in evidence_outbox in D1; the Worker sends
//                it, with the security events past the sink's cursor, after each request of the company (waitUntil) and
//                in the daily job. A PUT that fails is tried again next time with the same bytes; nothing is skipped.
//   heartbeat    the daily job writes sink.heartbeat with the company's latest checkpoint anchor once a day, so silence
//                (a sink removed in D1 behind the owners' backs, a Worker that stopped writing) shows as a missing day.
//
// Setting or removing it is an owner's act like an alert target (cloud/src/app.ts): a signed-in owner with a fresh passkey
// assertion, never a key; every owner is told; a new sink writes nothing before its activation ends (./activation.ts,
// evidence.main), unless a second owner confirms it. Then it receives everything since it was set.
//
// Other credentials for the same place replace the old ones only after they wrote one object of the chain there
// (replaceSinkCredentials); until then, and when they fail, the old ones go on. Nothing queued is lost.
//
// The signed webhook (./monitor.ts) gets the same security events, in batches (security.events), next to the
// audit.checkpoint events it already gets; its cursor is webhook.events.
//
// What it does NOT defeat is in docs/zero-trust.md: an attacker in the account from then on (they can stop the writes,
// or write new objects: they hold what Purser holds), a sink whose credentials can delete or overwrite (no Object Lock),
// and anything before the sink was set.

import { z } from "zod";
import { dropActivation, pendingUntil, startActivation, TARGET_ACTIVATION_HOURS } from "./activation.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { egressProblem } from "./egress.js";
import { logEvent } from "./log.js";
import { notify, type Outbound } from "./monitor.js";
import { openFieldOrNull, sealField } from "./sealedFields.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export const EVIDENCE_SCHEMA = "purser.evidence/v1";
/** Objects written per forwarding run (the next run goes on), and security events per security.events webhook event. */
export const SINK_BATCH = 100;
export const WEBHOOK_BATCH = 50;
/** security.events to the webhook: at most one per this many minutes, in a cap of its own per hour. */
export const WEBHOOK_EVENTS_EVERY_MIN = 5;
export const WEBHOOK_EVENTS_PER_HOUR = 12;

export class SinkRefused extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string) { super(message); }
}

export const NewSink = z.object({
  endpoint: z.string().min(8).max(300),
  bucket: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, "an S3 bucket name: 3 to 63 lower-case letters, digits, dots and dashes"),
  region: z.string().regex(/^[a-z0-9-]{2,30}$/).default("us-east-1"),
  prefix: z.string().regex(/^[A-Za-z0-9!_.*'()/-]{0,200}$/, "letters, digits and / - _ . ! * ' ( ) only").default(""),
  access_key_id: z.string().regex(/^[A-Za-z0-9/+=_-]{8,128}$/),
  secret_access_key: z.string().min(16).max(256),
}).strict();
export type NewSink = z.infer<typeof NewSink>;

interface SinkRow { endpoint: string; bucket: string; region: string; prefix: string; access_key_id: string; credential: string; created_at: string; created_by: string; seq: number; head: string | null; last_attempt_at: string | null; last_status: number | null; last_key: string | null; consecutive_failures: number }
/** What is sealed in `credential`: the bucket's secret access key, and the secret every object is signed with. */
interface Credential { secret_access_key: string; signing_secret: string }

/** The endpoint as Purser will call it: https, a public host name (./egress.ts), no path, query or fragment. */
export function sinkEndpoint(raw: string): string {
  const problem = egressProblem(raw.trim());
  if (problem) throw new SinkRefused(400, `the bucket's endpoint: ${problem}`);
  const u = new URL(raw.trim());
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) throw new SinkRefused(400, "the bucket's endpoint is its https origin only, like https://s3.eu-central-1.amazonaws.com (the bucket goes in bucket)");
  return u.origin;
}

const cleanPrefix = (p: string) => (p === "" || p.endsWith("/") ? p : `${p}/`).replace(/^\/+/, "");

/** Where a sink writes, in one line: its host, bucket and prefix (./looseningWait.ts compares it). */
export const sinkPlace = (s: { endpoint: string; bucket: string; prefix?: string | undefined }): string => `${new URL(sinkEndpoint(s.endpoint)).host}/${s.bucket}/${cleanPrefix(s.prefix ?? "")}`;

/** Sets the company's evidence sink, or moves it to another place (the same place: replaceSinkCredentials). Its signing secret is answered once; the bucket's secret never. */
export async function setSink(sql: Sql, tenantId: string, s: NewSink, by: string, now: Date, delayHours: number = TARGET_ACTIVATION_HOURS): Promise<{ endpoint: string; bucket: string; prefix: string; signing_secret: string; active_from: string | null }> {
  const db = new TenantDb(sql, tenantId);
  const endpoint = sinkEndpoint(s.endpoint);
  const prefix = cleanPrefix(s.prefix ?? "");
  const signing = `evsec_${randomToken(32).replace(/[^A-Za-z0-9_-]/g, "x")}`;
  // Sealed before anything is written: without the sealing key nothing is stored (./sealedFields.ts).
  const credential = await sealField("evidence_sinks", tenantId, "main", JSON.stringify({ secret_access_key: s.secret_access_key, signing_secret: signing } satisfies Credential));
  const iso = now.toISOString();
  // A new sink starts its chain afresh and hears from now on: security events past the newest one now, checkpoints the
  // engine signs from now on. Its wait starts before the row exists, so it is never live in between (./activation.ts).
  const activeFrom = await startActivation(sql, tenantId, "evidence.main", by, now, delayHours);
  const top = await sql.first<{ n: number | null }>("SELECT MAX(rowid) AS n FROM security_events WHERE tenant_id = ?", [tenantId]);
  const row = { endpoint, bucket: s.bucket, region: s.region ?? "us-east-1", prefix, access_key_id: s.access_key_id, credential, created_at: iso, created_by: by, seq: 0, head: null, last_attempt_at: null, last_status: null, last_key: null, consecutive_failures: 0 };
  const had = await db.one("evidence_sinks", { id: "main" });
  await sql.batch([
    { sql: "DELETE FROM evidence_outbox WHERE tenant_id = ?", params: [tenantId] },
    { sql: "INSERT INTO evidence_cursors (tenant_id, dest, upto, at) VALUES (?, 'sink.events', ?, ?) ON CONFLICT(tenant_id, dest) DO UPDATE SET upto = excluded.upto, at = excluded.at", params: [tenantId, top?.n ?? 0, iso] },
  ]);
  await db.apply([had ? db.update("evidence_sinks", { id: "main" }, row) : db.insert("evidence_sinks", { id: "main", ...row })]);
  logEvent("info", "evidence_sink.set", { tenant: tenantId, host: new URL(endpoint).host, bucket: s.bucket });
  return { endpoint, bucket: s.bucket, prefix, signing_secret: signing, active_from: activeFrom };
}

/**
 * Other credentials for the place the sink already writes to. They must first put the chain's next object in the bucket
 * (sink.credentials: when, by whom, the key's last four); only then do they take the old ones' place, in one write. That
 * test object is the one thing written while a new sink still waits its day: an owner asked for it, to that same place.
 * If the sink moved on meanwhile, the credentials are not used and the test object stays in the bucket beside the chain
 * (Purser cannot delete there): the number it has is carried by the chain's own object too, and the answer says so.
 * Refused, everything stays: the old credentials, what is queued, how far the sink came, its wait if it has one. The
 * signing secret stays too, unless it can no longer be opened: then a new one is answered, once.
 */
export async function replaceSinkCredentials(env: { sql: Sql; out: Outbound | undefined; now: Date }, tenantId: string, s: NewSink, by: string): Promise<{ endpoint: string; bucket: string; prefix: string; signing_secret: string | null; active_from: string | null }> {
  const { sql } = env, db = new TenantDb(sql, tenantId), iso = env.now.toISOString();
  const r = await db.one<SinkRow>("evidence_sinks", { id: "main" });
  if (!r || sinkPlace(r) !== sinkPlace(s)) throw new SinkRefused(409, "the evidence sink changed meanwhile: look again");
  const opened = await openFieldOrNull("evidence_sinks", tenantId, "main", r.credential, sql);
  const kept = opened === null ? null : (JSON.parse(opened) as Credential).signing_secret;
  const signing = kept ?? `evsec_${randomToken(32).replace(/[^A-Za-z0-9_-]/g, "x")}`;
  const credential = await sealField("evidence_sinks", tenantId, "main", JSON.stringify({ secret_access_key: s.secret_access_key, signing_secret: signing } satisfies Credential));
  const o = await evidenceObject({ v: EVIDENCE_SCHEMA, tenant: tenantId, seq: r.seq + 1, prev: r.head, kind: "sink.credentials", at: iso, data: { by, access_key_id: `…${s.access_key_id.slice(-4)}` } }, signing, r.prefix);
  const status = env.out ? await putObject(env.out, { endpoint: r.endpoint, bucket: r.bucket, region: s.region, accessKeyId: s.access_key_id, secretAccessKey: s.secret_access_key }, o.key, o.text, env.now) : 0;
  if (!(status >= 200 && status < 300)) {
    logEvent("warn", "evidence_sink.credentials_refused", { tenant: tenantId, status });
    throw new SinkRefused(409, `the bucket did not take a test object with these credentials (${status ? `it answered ${status}` : "no answer"}): nothing changed, and the ones you had go on`);
  }
  const moved = await db.change(db.update("evidence_sinks", { id: "main", seq: r.seq, credential: r.credential }, { region: s.region, access_key_id: s.access_key_id, credential, seq: r.seq + 1, head: o.sha256, last_key: o.key, last_attempt_at: iso, last_status: status, consecutive_failures: 0 }));
  if (moved !== 1) throw new SinkRefused(409, `Purser wrote to the bucket at the same moment, so the credentials you had stay in use: try again. One test object of the new ones stays in the bucket, outside the chain (${o.key})`);
  return { endpoint: r.endpoint, bucket: r.bucket, prefix: r.prefix, signing_secret: kept ? null : signing, active_from: await pendingUntil(sql, tenantId, "evidence.main", env.now) };
}

/** Removes the sink (what it holds stays in the bucket: Purser cannot delete it). */
export async function removeSink(sql: Sql, tenantId: string): Promise<boolean> {
  const db = new TenantDb(sql, tenantId);
  if (!(await db.one("evidence_sinks", { id: "main" }))) return false;
  await dropActivation(sql, tenantId, "evidence.main");
  await db.apply([db.delete("evidence_sinks", { id: "main" })]);
  await sql.batch([{ sql: "DELETE FROM evidence_outbox WHERE tenant_id = ?", params: [tenantId] }, { sql: "DELETE FROM evidence_cursors WHERE tenant_id = ? AND dest LIKE 'sink.%'", params: [tenantId] }]);
  return true;
}

/** The sink for its owners: where it writes and how it is doing; never a secret. Null when none is set. */
export async function sinkOf(sql: Sql, tenantId: string, now: Date): Promise<Record<string, unknown> | null> {
  const r = await new TenantDb(sql, tenantId).one<SinkRow>("evidence_sinks", { id: "main" });
  if (!r) return null;
  return {
    endpoint: r.endpoint, bucket: r.bucket, region: r.region, prefix: r.prefix, access_key_id: `…${r.access_key_id.slice(-4)}`,
    created_at: r.created_at, created_by: r.created_by, active_from: await pendingUntil(sql, tenantId, "evidence.main", now),
    objects_written: r.seq, head: r.head, last_key: r.last_key, last_attempt_at: r.last_attempt_at, last_status: r.last_status, consecutive_failures: r.consecutive_failures,
  };
}

/**
 * The engine's step (./engine/checkpoints.ts): a new checkpoint waits in D1 for the Worker to send it to the sink. Only
 * while the company has a sink; never throws (a checkpoint that cannot be queued is logged: the next carries prev).
 */
export async function queueEvidence(sql: Sql, tenantId: string, kind: "audit.checkpoint" | "audit.anchor", ref: string, at: string, data: Record<string, string>): Promise<void> {
  try {
    if (!(await sql.first("SELECT 1 AS x FROM evidence_sinks WHERE tenant_id = ? AND id = 'main'", [tenantId]))) return;
    await sql.run("INSERT OR IGNORE INTO evidence_outbox (tenant_id, kind, ref, at, data_json) VALUES (?, ?, ?, ?, ?)", [tenantId, kind, ref, at, JSON.stringify(data)]);
  } catch (e) {
    logEvent("warn", "evidence_not_queued", { tenant: tenantId, kind, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
  }
}

// --- The objects -----------------------------------------------------------------------------------------------------

export interface EvidenceBody { v: typeof EVIDENCE_SCHEMA; tenant: string; seq: number; prev: string | null; kind: string; at: string; data: Record<string, unknown> }
export interface EvidenceObject extends EvidenceBody { sig: string }

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const enc = new TextEncoder();
async function hmac(key: Uint8Array<ArrayBuffer> | string, message: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", typeof key === "string" ? enc.encode(key) : key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(message));
}

/** One object's bytes: the body in a fixed key order, its HMAC under the signing secret, and its content-addressed key. */
export async function evidenceObject(b: EvidenceBody, signingSecret: string, prefix: string): Promise<{ text: string; sha256: string; key: string }> {
  const body: EvidenceBody = { v: b.v, tenant: b.tenant, seq: b.seq, prev: b.prev, kind: b.kind, at: b.at, data: b.data };
  const sig = `hmac-sha256:${hex(await hmac(signingSecret, JSON.stringify(body)))}`;
  const text = JSON.stringify({ ...body, sig } satisfies EvidenceObject);
  const sha256 = await sha256Hex(text);
  return { text, sha256, key: `${prefix}${b.tenant}/${b.kind}/${b.at.slice(0, 10)}/${sha256}.json` };
}

/** Whether an object is Purser's under that signing secret (what the company checks, with npm run verify or a few lines). */
export async function evidenceValid(text: string, signingSecret: string): Promise<boolean> {
  let o: EvidenceObject;
  try { o = JSON.parse(text) as EvidenceObject; } catch { return false; }
  const { sig, ...rest } = o;
  const body: EvidenceBody = { v: rest.v, tenant: rest.tenant, seq: rest.seq, prev: rest.prev, kind: rest.kind, at: rest.at, data: rest.data };
  return sig === `hmac-sha256:${hex(await hmac(signingSecret, JSON.stringify(body)))}`;
}

// --- S3: AWS Signature Version 4, a PUT that never overwrites --------------------------------------------------------

/** RFC 3986 encoding as SigV4 wants it for an S3 path: every byte but A-Z a-z 0-9 - _ . ~ (and / between segments). */
export const s3Path = (path: string) => path.split("/").map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");

/**
 * The Authorization header for a request (SigV4, service s3): `headers` are the ones signed (lower-case names), host
 * among them; the payload's SHA-256 goes in x-amz-content-sha256, as S3 requires.
 */
export async function sigV4(r: { method: string; path: string; query?: string; headers: Record<string, string>; payloadSha256: string; accessKeyId: string; secretAccessKey: string; region: string; amzDate: string }): Promise<string> {
  const names = Object.keys(r.headers).map((h) => h.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k.toLowerCase(), v]));
  const canonical = [r.method, r.path, r.query ?? "", ...names.map((n) => `${n}:${String(lower[n]).trim().replace(/\s+/g, " ")}`), "", names.join(";"), r.payloadSha256].join("\n");
  const day = r.amzDate.slice(0, 8);
  const scope = `${day}/${r.region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", r.amzDate, scope, await sha256Hex(canonical)].join("\n");
  let k = new Uint8Array(await hmac(`AWS4${r.secretAccessKey}`, day));
  for (const part of [r.region, "s3", "aws4_request"]) k = new Uint8Array(await hmac(k, part));
  return `AWS4-HMAC-SHA256 Credential=${r.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${hex(await hmac(k, toSign))}`;
}

const b64 = (hexText: string) => btoa(String.fromCharCode(...(hexText.match(/../g) ?? []).map((h) => parseInt(h, 16))));
const amzDateOf = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** One object PUT to the bucket, never over an existing one: the HTTP status (0 when nothing answered). */
export async function putObject(out: Outbound, s: { endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string }, key: string, text: string, now: Date): Promise<number> {
  const url = new URL(s.endpoint);
  const path = s3Path(`/${s.bucket}/${key}`);
  const sha = await sha256Hex(text);
  const amzDate = amzDateOf(now);
  // Signed: the host, the content's hash and checksum (Object Lock buckets ask for a checksum), the time, and that it must not exist.
  const signed = { host: url.host, "content-type": "application/json", "if-none-match": "*", "x-amz-checksum-sha256": b64(sha), "x-amz-content-sha256": sha, "x-amz-date": amzDate, "x-amz-sdk-checksum-algorithm": "SHA256" };
  const authorization = await sigV4({ method: "PUT", path, headers: signed, payloadSha256: sha, accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey, region: s.region, amzDate });
  const headers: Record<string, string> = { ...signed };
  delete headers.host;
  try {
    const signal = typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(8000) : undefined;
    return (await out(`${url.origin}${path}`, { method: "PUT", redirect: "manual", headers: { ...headers, authorization }, body: text, ...(signal ? { signal } : {}) })).status;
  } catch { return 0; }
}

// --- Forwarding ------------------------------------------------------------------------------------------------------

export interface ForwardEnv { sql: Sql; out: Outbound | undefined; now: Date; retryDelayMs?: number | undefined }
export interface ForwardResult { webhook: { sent: number; status: "sent" | "nothing" | "waiting" | "failed" | "no_webhook" }; sink: { written: number; status: "ok" | "nothing" | "none" | "pending" | "unopenable" | "failed"; http_status?: number } }

async function cursor(sql: Sql, tenantId: string, dest: string): Promise<number> {
  return (await sql.first<{ upto: number }>("SELECT upto FROM evidence_cursors WHERE tenant_id = ? AND dest = ?", [tenantId, dest]))?.upto ?? 0;
}
const moveCursor = (tenantId: string, dest: string, upto: number, at: string) => ({ sql: "INSERT INTO evidence_cursors (tenant_id, dest, upto, at) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id, dest) DO UPDATE SET upto = excluded.upto, at = excluded.at WHERE excluded.upto > evidence_cursors.upto", params: [tenantId, dest, upto, at] });

interface EventRow { rid: number; id: string; at: string; kind: string; actor: string; detail_json: string }
const eventsAfter = (sql: Sql, tenantId: string, after: number, limit: number) =>
  sql.all<EventRow>("SELECT rowid AS rid, id, at, kind, actor, detail_json FROM security_events WHERE tenant_id = ? AND rowid > ? ORDER BY rowid LIMIT ?", [tenantId, after, limit]);
const detailOf = (j: string): unknown => { try { return JSON.parse(j); } catch { return j; } };

/** The company's security events since the webhook's cursor, as one signed security.events event (ids and times; never a secret). */
async function forwardToWebhook(env: ForwardEnv, tenantId: string): Promise<ForwardResult["webhook"]> {
  const { sql, now } = env;
  const hook = await sql.first<{ disabled_at: string | null }>("SELECT disabled_at FROM webhooks WHERE tenant_id = ? AND id = 'main'", [tenantId]);
  const after = await cursor(sql, tenantId, "webhook.events");
  const rows = await eventsAfter(sql, tenantId, after, WEBHOOK_BATCH);
  if (!rows.length) return { sent: 0, status: "nothing" };
  // No webhook (or one switched off): nothing to tell; the cursor moves on, so a webhook set later is not flooded.
  if (!hook || hook.disabled_at || !env.out) {
    await sql.batch([moveCursor(tenantId, "webhook.events", rows.at(-1)!.rid, now.toISOString())]);
    return { sent: 0, status: "no_webhook" };
  }
  if (await pendingUntil(sql, tenantId, "webhook.main", now)) return { sent: 0, status: "waiting" };
  const last = await sql.first<{ at: string }>("SELECT at FROM evidence_cursors WHERE tenant_id = ? AND dest = 'webhook.events'", [tenantId]);
  if (rows.length < WEBHOOK_BATCH && last && now.getTime() - Date.parse(last.at) < WEBHOOK_EVENTS_EVERY_MIN * 60_000) return { sent: 0, status: "waiting" };
  const events = rows.map((r) => ({ id: r.id, at: r.at, kind: r.kind, actor: r.actor, detail: detailOf(r.detail_json) }));
  const ok = await notify(sql, tenantId, "security.events", { count: String(events.length), first_at: rows[0]!.at, last_at: rows.at(-1)!.at, events: JSON.stringify(events) }, now, env.out, env.retryDelayMs ?? 500, { bucket: "hookev", max: WEBHOOK_EVENTS_PER_HOUR });
  if (!ok) return { sent: 0, status: "failed" };
  await sql.batch([moveCursor(tenantId, "webhook.events", rows.at(-1)!.rid, now.toISOString())]);
  return { sent: events.length, status: "sent" };
}

/** The next things for the sink, oldest first: checkpoints the engine queued, then security events past the cursor. */
async function pendingForSink(sql: Sql, tenantId: string, limit: number): Promise<{ kind: string; at: string; data: Record<string, unknown>; done: { sql: string; params: (string | number)[] } }[]> {
  const queued = await sql.all<{ kind: string; ref: string; at: string; data_json: string }>("SELECT kind, ref, at, data_json FROM evidence_outbox WHERE tenant_id = ? ORDER BY rowid LIMIT ?", [tenantId, limit]);
  const out: Awaited<ReturnType<typeof pendingForSink>> = queued.map((q) => ({ kind: q.kind, at: q.at, data: JSON.parse(q.data_json) as Record<string, unknown>,
    done: { sql: "DELETE FROM evidence_outbox WHERE tenant_id = ? AND kind = ? AND ref = ?", params: [tenantId, q.kind, q.ref] } }));
  if (out.length < limit) {
    for (const r of await eventsAfter(sql, tenantId, await cursor(sql, tenantId, "sink.events"), limit - out.length)) {
      out.push({ kind: "security.event", at: r.at, data: { id: r.id, kind: r.kind, actor: r.actor, detail: detailOf(r.detail_json) }, done: moveCursor(tenantId, "sink.events", r.rid, r.at) });
    }
  }
  return out;
}

/**
 * Writes what waits for the company's sink, one object at a time, in order; stops at the first that fails (tried again,
 * with the same bytes, next time). `heartbeat`: the daily job's, when nothing was written today.
 */
async function forwardToSink(env: ForwardEnv, tenantId: string, heartbeat: boolean): Promise<ForwardResult["sink"]> {
  const { sql, now } = env;
  const db = new TenantDb(sql, tenantId);
  const s = await db.one<SinkRow>("evidence_sinks", { id: "main" });
  if (!s) return { written: 0, status: "none" };
  if (await pendingUntil(sql, tenantId, "evidence.main", now)) return { written: 0, status: "pending" };
  if (!env.out) return { written: 0, status: "failed" };
  const opened = await openFieldOrNull("evidence_sinks", tenantId, "main", s.credential, sql);
  if (opened === null) return { written: 0, status: "unopenable" };
  const cred = JSON.parse(opened) as Credential;
  const items = await pendingForSink(sql, tenantId, SINK_BATCH);
  if (heartbeat && !items.length && (!s.last_attempt_at || s.last_attempt_at.slice(0, 10) < now.toISOString().slice(0, 10) || s.seq === 0)) {
    const anchor = await sql.first<{ n: number; checkpoint_id: string; key_id: string; at: string }>("SELECT n, checkpoint_id, key_id, at FROM engine_checkpoint_anchors WHERE tenant_id = ?", [tenantId]).catch(() => null);
    const events = await sql.first<{ n: number; top: number | null }>("SELECT COUNT(*) AS n, MAX(rowid) AS top FROM security_events WHERE tenant_id = ?", [tenantId]);
    items.push({ kind: "sink.heartbeat", at: `${now.toISOString().slice(0, 10)}T00:00:00.000Z`, data: { checkpoint_anchor: anchor ?? null, security_events: events?.n ?? 0 }, done: { sql: "SELECT 1", params: [] } });
  }
  let seq = s.seq, head = s.head, written = 0, status = 0;
  for (const item of items) {
    const o = await evidenceObject({ v: EVIDENCE_SCHEMA, tenant: tenantId, seq: seq + 1, prev: head, kind: item.kind, at: item.at, data: item.data }, cred.signing_secret, s.prefix);
    status = await putObject(env.out, { endpoint: s.endpoint, bucket: s.bucket, region: s.region, accessKeyId: s.access_key_id, secretAccessKey: cred.secret_access_key }, o.key, o.text, now);
    // 412: an object is already at this key, which is these bytes (the key is their hash): written before, its answer lost.
    const ok = (status >= 200 && status < 300) || status === 412;
    const iso = now.toISOString();
    if (!ok) {
      await sql.run("UPDATE evidence_sinks SET last_attempt_at = ?, last_status = ?, consecutive_failures = consecutive_failures + 1 WHERE tenant_id = ? AND id = 'main'", [iso, status, tenantId]);
      logEvent("warn", "evidence_sink.failed", { tenant: tenantId, kind: item.kind, status, seq: seq + 1 });
      return { written, status: "failed", http_status: status };
    }
    // The chain moves only from where this run read it (two runs at once: the second's update finds it moved, and stops).
    const done = item.done.sql === "SELECT 1" ? [] : [item.done];
    const moved = await sql.run("UPDATE evidence_sinks SET seq = ?, head = ?, last_key = ?, last_attempt_at = ?, last_status = ?, consecutive_failures = 0 WHERE tenant_id = ? AND id = 'main' AND seq = ?", [seq + 1, o.sha256, o.key, iso, status, tenantId, seq]);
    if (moved.changes !== 1) return { written, status: "ok", http_status: status };
    if (done.length) await sql.batch(done);
    seq += 1; head = o.sha256; written += 1;
  }
  return { written, status: written ? "ok" : "nothing", ...(status ? { http_status: status } : {}) };
}

/**
 * Everything new about the company to its outside copies: security events to the signed webhook (security.events), and
 * checkpoints and security events to the evidence sink. Never throws: a failure is logged and tried again next time.
 */
export async function forwardEvidence(env: ForwardEnv, tenantId: string, o: { heartbeat?: boolean } = {}): Promise<ForwardResult> {
  const res: ForwardResult = { webhook: { sent: 0, status: "nothing" }, sink: { written: 0, status: "none" } };
  try { res.webhook = await forwardToWebhook(env, tenantId); } catch (e) {
    res.webhook = { sent: 0, status: "failed" };
    logEvent("warn", "security_events_not_forwarded", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
  }
  try { res.sink = await forwardToSink(env, tenantId, o.heartbeat ?? false); } catch (e) {
    res.sink = { written: 0, status: "failed" };
    logEvent("warn", "evidence_sink.error", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
  }
  return res;
}

/** The daily job: every open company with a sink or a webhook, with the sink's heartbeat. A closed one is written to no more. */
export async function forwardAllEvidence(env: ForwardEnv): Promise<{ companies: number; written: number; failed: number }> {
  const ids = await env.sql.all<{ tenant_id: string }>("SELECT id AS tenant_id FROM tenants WHERE closed_at IS NULL AND id IN (SELECT tenant_id FROM evidence_sinks UNION SELECT tenant_id FROM webhooks)");
  let written = 0, failed = 0;
  for (const { tenant_id } of ids) {
    // As many runs as it takes to empty a backlog, within reason.
    for (let i = 0; i < 20; i++) {
      const r = await forwardEvidence(env, tenant_id, { heartbeat: i === 0 });
      written += r.sink.written;
      if (r.sink.status === "failed") failed++;
      if (r.sink.written < SINK_BATCH) break;
    }
  }
  await env.sql.run("DELETE FROM evidence_outbox WHERE tenant_id NOT IN (SELECT tenant_id FROM evidence_sinks)");
  return { companies: ids.length, written, failed };
}
