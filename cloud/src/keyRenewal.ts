// A runner's key to Purser Cloud renews itself (checklist X-PLAN-003, P04-017; src/cloudsync/keyRenewal.ts). The runner makes
// the next secret, writes it down, and offers its SHA-256 under the present one. The first request with the next secret
// puts it in the place of the present one, in one statement: from then on the old one opens nothing, and the key lives
// another 90 days. Until then both open, so a lost answer locks nobody out.
//
// Only a key that may sync and nothing that changes the company, only one with a runner's own key pinned to it
// (./syncChannel.ts: the offer is signed by that key), and only for itself: a stolen key without the runner's own renews
// nothing. A revoked or expired key renews nothing either, and a key made by another key never outlives that one.
import { z } from "zod";
import { sameString, sha256Hex } from "./crypto.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const KEY_RENEWALS_TABLE = "CREATE TABLE IF NOT EXISTS key_renewals (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, secret_sha256 TEXT NOT NULL, offered_at TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id))";
const table = oncePerDb([KEY_RENEWALS_TABLE]);
/** How long a renewed key lives: what a new key gets (./auth.ts KEY_DEFAULT_DAYS). */
export const KEY_RENEWED_DAYS = 90;
export const KeyRenewal = z.object({ next_secret_sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
/** What a key that renews itself may hold: the sync, and reading. */
const MAY = new Set(["sync", "read"]);

export class RenewalRefused extends Error { constructor(readonly status: 403 | 409, message: string) { super(message); } }

/** Keeps the next secret's hash for this very key. `signed`: the request carried the pinned runner key's proof. */
export async function offerKeyRenewal(sql: Sql, a: { tenantId: string; keyId: string; scopes: ReadonlySet<string>; purpose: string | null; signed: boolean; next: string; now: Date }): Promise<void> {
  if (a.purpose !== null || !a.scopes.has("sync") || [...a.scopes].some((s) => !MAY.has(s))) throw new RenewalRefused(403, "only a runner's own sync key renews itself: a key that may do more is made anew by a person");
  if (!a.signed) throw new RenewalRefused(403, "this key has no runner key pinned to it, so it cannot renew itself (POST /v1/keys/{id}/pq-channel)");
  const held = await sql.first<{ secret_sha256: string }>("SELECT secret_sha256 FROM api_keys WHERE tenant_id = ? AND id = ?", [a.tenantId, a.keyId]);
  if (!held || held.secret_sha256 === a.next) throw new RenewalRefused(409, "the next secret is the present one: make a new one");
  await table(sql);
  await sql.run("INSERT INTO key_renewals (tenant_id, key_id, secret_sha256, offered_at) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id, key_id) DO UPDATE SET secret_sha256 = excluded.secret_sha256, offered_at = excluded.offered_at", [a.tenantId, a.keyId, a.next, a.now.toISOString()]);
}

type KeyRow = { tenant_id: string; id: string; secret_sha256: string; parent_key: string | null };

/** Whether this secret is the one offered for the key; asked only after the present secret did not match (./auth.ts liveKey). */
export async function offeredFor(sql: Sql, key: KeyRow, given: string): Promise<boolean> {
  await table(sql);
  const next = await sql.first<{ secret_sha256: string }>("SELECT secret_sha256 FROM key_renewals WHERE tenant_id = ? AND key_id = ?", [key.tenant_id, key.id]);
  return !!next && sameString(next.secret_sha256, await sha256Hex(given));
}

/** The offered secret takes the present one's place, once every other check of the key has passed; the key's new end. */
export async function takeRenewal(sql: Sql, key: KeyRow, now: Date): Promise<string | null> {
  let until = new Date(now.getTime() + KEY_RENEWED_DAYS * 86_400_000).toISOString();
  if (key.parent_key) {
    const p = await sql.first<{ expires_at: string | null }>("SELECT expires_at FROM api_keys WHERE tenant_id = ? AND id = ?", [key.tenant_id, key.parent_key]);
    if (p?.expires_at && p.expires_at < until) until = p.expires_at;
  }
  // Only over the secret that was read, and only while the key is live; the offer goes in the same batch.
  const mine = "(SELECT secret_sha256 FROM key_renewals WHERE tenant_id = ? AND key_id = ?)";
  await sql.batch([
    { sql: `UPDATE api_keys SET secret_sha256 = ${mine}, expires_at = ? WHERE tenant_id = ? AND id = ? AND secret_sha256 = ? AND revoked_at IS NULL AND expires_at > ? AND ${mine} IS NOT NULL`,
      params: [key.tenant_id, key.id, until, key.tenant_id, key.id, key.secret_sha256, now.toISOString(), key.tenant_id, key.id] },
    { sql: "DELETE FROM key_renewals WHERE tenant_id = ? AND key_id = ? AND secret_sha256 = (SELECT secret_sha256 FROM api_keys WHERE tenant_id = ? AND id = ?)", params: [key.tenant_id, key.id, key.tenant_id, key.id] },
  ]);
  return until;
}
