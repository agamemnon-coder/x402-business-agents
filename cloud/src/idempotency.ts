// Idempotency-Key on the engine's money routes, and on the routes where an agent asks or sends an invoice (30 Nov; draft-ietf-httpapi-idempotency-key-header): a client that sends
// the header may send the same request again after a timeout or a dropped connection, and the payment, batch or deposit
// is filed once. Per company and key, for 24 hours, in D1 (idempotency_keys) with the request's fingerprint (SHA-256 of
// the method, the path and the body):
//
// - the same key and fingerprint: the first answer's status and body again (Idempotent-Replayed: true); the engine is
//   not asked;
// - the same key with another fingerprint (another body, another route): 422, nothing runs;
// - the same key while the first request still runs: 409, try again shortly;
// - an answer worth trying again (a 5xx, a 429) or a request that threw: not kept, so the same key runs again.
//
// Without the header a route runs as before. The daily job removes keys past their 24 hours (pruneIdempotency).

import { sha256Hex } from "./crypto.js";
import type { Sql } from "./store.js";

/**
 * The routes that take Idempotency-Key: the engine's money routes, and (24 Dec 2026) those where an agent asks or sends
 * an invoice, so an answer lost on its way back never makes a second ask. Their answers hold an ask, its hash and links,
 * a sentence from the company's own records or an invoice's id: no key, no token, nothing shown only once.
 */
export const IDEMPOTENT_ROUTES: ReadonlySet<string> = new Set(["POST /v1/engine/invoices/{id}/pay", "POST /v1/engine/batch", "POST /v1/engine/deposit",
  "POST /v1/headless/asks", "POST /v1/headless/acp/checkout-sessions", "POST /v1/talk", "POST /v1/ai/invoices"]);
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

/** The request's fingerprint: SHA-256 (hex) of its method, its path and its body. */
export const fingerprintOf = (method: string, path: string, body: string): Promise<string> => sha256Hex(`${method} ${path}\n${body}`);

interface Row { fingerprint: string; status: number | null; content_type: string | null; body: string | null; created_at: string; expires_at: string }

/** The answer as it was kept, marked as a replay. */
function replay(r: Row): Response {
  return new Response(r.body ?? "", { status: r.status!, headers: { "content-type": r.content_type ?? "application/json; charset=utf-8", "cache-control": "no-store", "idempotent-replayed": "true" } });
}

/**
 * Runs `run` once per (company, key) for 24 hours: the first request holds the key while it runs and keeps its answer;
 * a later one with the same fingerprint gets that answer back. See the head of this file.
 */
export async function idempotent(sql: Sql, o: { tenantId: string; key: string; route: string; fingerprint: string; now: Date }, run: () => Promise<Response>): Promise<Response> {
  const created = o.now.toISOString(), expires = new Date(o.now.getTime() + IDEMPOTENCY_HOURS * 3_600_000).toISOString();
  for (let attempt = 0; attempt < 2; attempt++) {
    const took = await sql.run("INSERT OR IGNORE INTO idempotency_keys (tenant_id, key, route, fingerprint, status, content_type, body, created_at, expires_at) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?)",
      [o.tenantId, o.key, o.route, o.fingerprint, created, expires]);
    if (took.changes === 1) return keep(sql, o, run);
    const r = await sql.first<Row>("SELECT fingerprint, status, content_type, body, created_at, expires_at FROM idempotency_keys WHERE tenant_id = ? AND key = ?", [o.tenantId, o.key]);
    if (!r) continue;
    const lost = r.status === null && Date.parse(r.created_at) + ABANDONED_MS <= o.now.getTime();
    if (r.expires_at <= created || lost) {
      // Past its 24 hours, or held by a request that never answered: free again (only this very row is removed).
      await sql.run("DELETE FROM idempotency_keys WHERE tenant_id = ? AND key = ? AND created_at = ?", [o.tenantId, o.key, r.created_at]);
      continue;
    }
    if (r.fingerprint !== o.fingerprint) throw new IdempotencyRefused(422, "This Idempotency-Key was used for another request. Use a new key; nothing was made.");
    if (r.status === null) throw new IdempotencyRefused(409, "a request with this Idempotency-Key is still running: try again in a few seconds");
    return replay(r);
  }
  throw new IdempotencyRefused(409, "a request with this Idempotency-Key is still running: try again in a few seconds");
}

/** The first request: run, then keep its answer, or let the key go when the answer is worth trying again. */
async function keep(sql: Sql, o: { tenantId: string; key: string; fingerprint: string }, run: () => Promise<Response>): Promise<Response> {
  const free = () => sql.run("DELETE FROM idempotency_keys WHERE tenant_id = ? AND key = ? AND status IS NULL", [o.tenantId, o.key]);
  let res: Response;
  try { res = await run(); } catch (e) { await free().catch(() => undefined); throw e; }
  if (res.status >= 500 || res.status === 429) { await free(); return res; }
  const text = await res.text();
  await sql.run("UPDATE idempotency_keys SET status = ?, content_type = ?, body = ? WHERE tenant_id = ? AND key = ? AND fingerprint = ?",
    [res.status, res.headers.get("content-type"), text, o.tenantId, o.key, o.fingerprint]);
  return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** The daily job: keys past their 24 hours go. Answers how many. */
export async function pruneIdempotency(sql: Sql, now: Date): Promise<number> {
  return (await sql.run("DELETE FROM idempotency_keys WHERE expires_at <= ?", [now.toISOString()])).changes;
}
