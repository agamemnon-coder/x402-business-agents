// Idempotency-Key on the engine's money routes (30 Nov; draft-ietf-httpapi-idempotency-key-header): a client that sends
// the header may send the same request again after a timeout or a dropped connection, and the payment, batch or deposit
// is filed once. Per company and key, for 24 hours, in D1 (idempotency_keys) with the request's fingerprint (an HMAC of
// the method, the path and the body, under a key of the company's own, since 24 Dec 2026: a plain SHA-256 of a body
// that can be guessed would tell it):
//
// - the same key and fingerprint: the first answer's status and body again (Idempotent-Replayed: true); the engine is
//   not asked;
// - the same key with another fingerprint (another body, another route): 422, nothing runs;
// - the same key while the first request still runs: 409, try again shortly;
// - an answer worth trying again (a 5xx, a 429) or a request that threw: not kept, so the same key runs again.
//
// The answer names suppliers and amounts, so it is kept sealed under the company's data key (./sealedFields.ts), bound to
// its company, key, fingerprint, status, type and time: another row's answer does not open here. That a request was
// handled is written BEFORE its answer is sealed and never undone by it: when sealing fails, or a kept answer does not
// open, the same key answers 409 "already handled" and the engine is not asked. An answer that cannot be shown is a
// question to read the invoice; a key let go would be a second payment.
//
// A row from before (its fingerprint the plain SHA-256, its answer plain) is read as it is until its 24 hours are over.
//
// Without the header a route runs as before. The daily job removes keys past their 24 hours (pruneIdempotency).

import { hmacB64u, sha256Hex } from "./crypto.js";
import { logEvent } from "./log.js";
import { openText, SEALED_ANSWER, sealText } from "./sealedFields.js";
import type { Sql } from "./store.js";

/** The routes that take Idempotency-Key: the engine's money routes. */
export const IDEMPOTENT_ROUTES: ReadonlySet<string> = new Set(["POST /v1/engine/invoices/{id}/pay", "POST /v1/engine/batch", "POST /v1/engine/deposit"]);
export const IDEMPOTENCY_HEADER = "idempotency-key";
export const IDEMPOTENCY_HOURS = 24;
/** A request that has held its key this long without an answer is taken as lost (its Worker ended), and the key is free again. */
const ABANDONED_MS = 5 * 60_000;
/** A key: 1 to 255 printable characters without spaces (a UUID, a ULID, a hash), optionally quoted (an sf-string). */
const KEY = /^"?([\x21\x23-\x7e]{1,255})"?$/;

export class IdempotencyRefused extends Error {
  constructor(readonly status: 400 | 409 | 422, message: string) { super(message); }
}

/** The key the request names, null when it names none; a 400 when the header is there and is not a key. */
export function idempotencyKeyOf(req: Request): string | null {
  const raw = req.headers.get(IDEMPOTENCY_HEADER);
  if (raw === null) return null;
  const m = KEY.exec(raw.trim());
  if (!m) throw new IdempotencyRefused(400, "Idempotency-Key is 1 to 255 printable characters without spaces, such as a UUID");
  return m[1]!;
}

/**
 * The request's fingerprint, as it is written, and every other one the same request may stand under: under the session
 * secret before a rotation, and the plain SHA-256 of a row from before 24 Dec 2026.
 */
export interface Fingerprint { now: string; before: string[] }
const KEYED = "h1:";
export async function fingerprintOf(o: { tenantId: string; secret: string; previous?: string }, method: string, path: string, body: string): Promise<Fingerprint> {
  const request = `${method} ${path}\n${body}`;
  const keyed = async (secret: string) => `${KEYED}${await hmacB64u(await hmacB64u(secret, `purser/idempotency-fingerprint/v1|${o.tenantId}`), request)}`;
  return { now: await keyed(o.secret), before: [...(o.previous ? [await keyed(o.previous)] : []), await sha256Hex(request)] };
}

interface Row { fingerprint: string; status: number | null; content_type: string | null; body: string | null; created_at: string; expires_at: string }

/** What a kept answer is bound to: every other part of its row. */
const boundTo = (o: { tenantId: string; key: string }, r: Pick<Row, "fingerprint" | "status" | "content_type" | "created_at">) =>
  JSON.stringify(["purser-idempotency/v1", o.tenantId, o.key, r.fingerprint, r.status, r.content_type, r.created_at]);

/** The answer as it was kept, marked as a replay; a 409 when it is not there or does not open. Never a reason to run again. */
async function replay(o: { tenantId: string; key: string }, r: Row): Promise<Response> {
  let body: string | null = null;
  if (!r.fingerprint.startsWith(KEYED)) body = r.body ?? "";
  else if (r.body?.startsWith(SEALED_ANSWER)) {
    try { body = await openText(o.tenantId, boundTo(o, r), r.body.slice(SEALED_ANSWER.length)); } catch (e) { cannot("open", o.tenantId, e); }
  }
  if (body === null) throw new IdempotencyRefused(409, "this request was already handled, and its answer can no longer be shown: nothing ran again. Read the invoice, the batch or the deposit for how it stands; do not send it under a new key before you have");
  return new Response(body, { status: r.status!, headers: { "content-type": r.content_type ?? "application/json; charset=utf-8", "cache-control": "no-store", "idempotent-replayed": "true" } });
}
/** Told to the log: which company, sealing or opening, and the kind of error; never the key a client chose or the answer. */
const cannot = (what: "seal" | "open", tenant: string, e: unknown) => logEvent("error", "idempotency_answer_not_kept", { tenant, what, error: e instanceof Error ? e.name : "unknown" });

/**
 * Runs `run` once per (company, key) for 24 hours: the first request holds the key while it runs and keeps its answer;
 * a later one with the same fingerprint gets that answer back. See the head of this file.
 */
export async function idempotent(sql: Sql, o: { tenantId: string; key: string; route: string; fingerprint: Fingerprint; now: Date }, run: () => Promise<Response>): Promise<Response> {
  const created = o.now.toISOString(), expires = new Date(o.now.getTime() + IDEMPOTENCY_HOURS * 3_600_000).toISOString();
  for (let attempt = 0; attempt < 2; attempt++) {
    const took = await sql.run("INSERT OR IGNORE INTO idempotency_keys (tenant_id, key, route, fingerprint, status, content_type, body, created_at, expires_at) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?)",
      [o.tenantId, o.key, o.route, o.fingerprint.now, created, expires]);
    if (took.changes === 1) return keep(sql, o, run);
    const r = await sql.first<Row>("SELECT fingerprint, status, content_type, body, created_at, expires_at FROM idempotency_keys WHERE tenant_id = ? AND key = ?", [o.tenantId, o.key]);
    if (!r) continue;
    const expired = r.expires_at <= created, lost = !expired && r.status === null && Date.parse(r.created_at) + ABANDONED_MS <= o.now.getTime();
    if (expired || lost) {
      // Past its 24 hours, or held by a request that never answered: free again (only this very row is removed). A
      // request that answered since the row was read is handled: its row stays, and is read again.
      await sql.run(`DELETE FROM idempotency_keys WHERE tenant_id = ? AND key = ? AND created_at = ?${lost ? " AND status IS NULL" : ""}`, [o.tenantId, o.key, r.created_at]);
      continue;
    }
    if (r.fingerprint !== o.fingerprint.now && !o.fingerprint.before.includes(r.fingerprint)) throw new IdempotencyRefused(422, "this Idempotency-Key was used for another request (another body or route) in the last 24 hours: use a new key for a new request");
    if (r.status === null) throw new IdempotencyRefused(409, "a request with this Idempotency-Key is still running: try again in a few seconds");
    return replay(o, r);
  }
  throw new IdempotencyRefused(409, "a request with this Idempotency-Key is still running: try again in a few seconds");
}

/** The first request: run, then keep its answer, or let the key go when the answer is worth trying again. */
async function keep(sql: Sql, o: { tenantId: string; key: string; fingerprint: Fingerprint; now: Date }, run: () => Promise<Response>): Promise<Response> {
  const own = "WHERE tenant_id = ? AND key = ? AND fingerprint = ? AND created_at = ?", mine = [o.tenantId, o.key, o.fingerprint.now, o.now.toISOString()];
  // Its own hold only: a request that took over after ABANDONED_MS keeps the key while it runs.
  const free = () => sql.run(`DELETE FROM idempotency_keys ${own} AND status IS NULL`, mine);
  let res: Response;
  try { res = await run(); } catch (e) { await free().catch(() => undefined); throw e; }
  if (res.status >= 500 || res.status === 429) { await free(); return res; }
  const text = await res.text();
  // Handled, first and alone: from here on the key is never let go, whatever becomes of the answer.
  const row = { fingerprint: o.fingerprint.now, status: res.status, content_type: res.headers.get("content-type"), created_at: o.now.toISOString() };
  const handled = () => sql.run(`UPDATE idempotency_keys SET status = ?, content_type = ? ${own}`, [row.status, row.content_type, ...mine]);
  await handled().catch(handled); // once more: a row left without it is let go after ABANDONED_MS
  try {
    const sealed = SEALED_ANSWER + await sealText(o.tenantId, boundTo(o, row), text);
    await sql.run(`UPDATE idempotency_keys SET body = ? ${own} AND status = ?`, [sealed, ...mine, row.status]);
  } catch (e) { cannot("seal", o.tenantId, e); }
  return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** The daily job: keys past their 24 hours go. Answers how many. */
export async function pruneIdempotency(sql: Sql, now: Date): Promise<number> {
  return (await sql.run("DELETE FROM idempotency_keys WHERE expires_at <= ?", [now.toISOString()])).changes;
}
