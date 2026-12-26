// The runner's sync, authenticated post-quantum (docs/security/post-quantum.md, "Our own channels"). Purser Cloud's TLS
// certificate is Cloudflare's and classical, and a Worker sees no TLS exporter, so the proof rides in each request:
// the runner signs the method, path, SHA-256 of the body, the time and a single-use nonce with Ed25519 AND ML-DSA-65
// (src/crypto/pqChannelAuth.ts, the request form, channel "cloud-sync"), under a hybrid key pinned to its sync API key.
// A quantum attacker who forges the certificate and reads the bearer key still cannot push or read the sync, and cannot
// replay a request it recorded.
//
//   POST /v1/keys/{id}/pq-channel   pins a runner's public keys to one of the company's sync keys (admin; once: a new
//                                   runner key means a new API key)
//   the company setting             required (every new company from 4 Dec 2026) or optional (a company made before):
//                                   required, a sync request without a valid proof is refused; optional, a key with a
//                                   pinned runner key must still prove it, a key without one is let through
//
// Every query goes through TenantDb (tenant_id on every read, write and delete). Nonces are kept until they would have
// expired (twice the allowed clock skew) and swept per company on each use.

import { z } from "zod";
import { ChannelRefusal, keySha256, MAX_SKEW_MS, REQUEST_HEADER, verifyRequest, type NonceStore, type PublicKeys } from "../../src/crypto/pqChannelAuth.js";
import { SYNC_PQ_KEY } from "../../src/config/syncPqRule.js";
import { TenantDb, WriteConflict } from "./tenant.js";
import type { Sql } from "./store.js";

/**
 * The routes the proof covers: every route a sync-scoped key can call (cloud/src/app.ts, need "sync"), as the route
 * table names them: the push and the state it reads first, the runner's mail, its health report, the connected
 * account's token and the Airwallex binding. test/cloud-sync-pq.test.ts holds this list to the route table, so a new
 * sync route without the proof fails the build. The signed path is the request's path AND query (a mail page's cursor).
 */
export const PQ_SYNC_ROUTES: ReadonlySet<string> = new Set([
  "POST /v1/sync", "GET /v1/sync/state",
  "GET /v1/mail", "GET /v1/mail/{id}/raw", "POST /v1/mail/{id}/done",
  "POST /v1/health/report",
  "POST /v1/runner/key",
  "POST /v1/runner/ended", "GET /v1/runner/ended", "GET /v1/runner/taken-back",
  "GET /v1/connect/{provider}/token",
  "GET /v1/airwallex/binding",
]);
const PQ_SYNC_PATTERNS = [...PQ_SYNC_ROUTES].map((r) => {
  const [method, path] = r.split(" ") as [string, string];
  return { method, re: new RegExp(`^${path.replace(/\{[a-z]+\}/g, "[^/]+")}$`) };
});
/** Whether a request (its method and path, without the query) is on one of PQ_SYNC_ROUTES: the runner signs it. */
export const isPqSyncRequest = (method: string, pathname: string): boolean =>
  PQ_SYNC_PATTERNS.some((p) => p.method === method.toUpperCase() && p.re.test(pathname));
/** The setting's key in the policy's vocabulary (src/config/syncPqRule.ts, read by src/policy/loosens.ts). */
export { SYNC_PQ_KEY };

const b64u = (n: number) => z.string().length(Math.ceil((n * 4) / 3)).regex(/^[A-Za-z0-9_-]+$/);
export const PinBody = z.object({ ed25519: b64u(32), ml_dsa_65: b64u(1952) }).strict();

/** Whether the company requires the proof on every sync request. No row: a company made before 4 Dec, optional. */
export async function syncPqRequired(sql: Sql, tenantId: string): Promise<boolean> {
  const r = await new TenantDb(sql, tenantId).one<{ required: number }>("sync_channel_settings", { id: "main" });
  return r?.required === 1;
}

/** Sets the requirement and records it as a security event. Callers decide who may (turning it off is a loosening). */
export async function setSyncPqRequired(sql: Sql, tenantId: string, required: boolean, by: string, now: Date, eventId: string): Promise<{ required: boolean }> {
  const db = new TenantDb(sql, tenantId);
  const iso = now.toISOString();
  const had = await db.one("sync_channel_settings", { id: "main" });
  await db.apply([
    had ? db.update("sync_channel_settings", { id: "main" }, { required: required ? 1 : 0, updated_at: iso, updated_by: by }) : db.insert("sync_channel_settings", { id: "main", required: required ? 1 : 0, updated_at: iso, updated_by: by }),
    db.insert("security_events", { id: eventId, at: iso, kind: required ? "security.sync_pq_required" : "security.sync_pq_optional", actor: by, detail_json: JSON.stringify({ setting: SYNC_PQ_KEY, required }) }),
  ]);
  return { required };
}

/** Pins a runner's hybrid public key to one of this company's API keys that has the sync scope. Once per key. */
export async function pinRunnerKey(sql: Sql, tenantId: string, keyId: string, pub: PublicKeys, by: string, now: Date): Promise<{ key_id: string; key_sha256: string }> {
  const db = new TenantDb(sql, tenantId);
  const k = await db.one<{ scopes: string; revoked_at: string | null }>("api_keys", { id: keyId });
  if (!k || k.revoked_at) throw new ChannelPinRefused(404, "no such API key in this company");
  if (!k.scopes.split(/[ ,]/).includes("sync")) throw new ChannelPinRefused(409, "the key has no sync scope: a runner key is pinned to a sync key");
  const sha = keySha256(pub);
  try {
    await db.apply([db.insert("sync_channel_keys", { key_id: keyId, pub_sha256: sha, ed25519: pub.ed25519, ml_dsa_65: pub.ml_dsa_65, pinned_at: now.toISOString(), pinned_by: by })]);
  } catch (e) {
    if (e instanceof WriteConflict) throw new ChannelPinRefused(409, "this key already has a runner key pinned: make a new API key for a new runner key");
    throw e;
  }
  return { key_id: keyId, key_sha256: sha };
}

export class ChannelPinRefused extends Error {
  constructor(readonly status: 404 | 409, message: string) { super(message); }
}

/** Single-use nonces in D1, per company, swept once expired. */
export class D1NonceStore implements NonceStore {
  constructor(private readonly sql: Sql, private readonly tenantId: string) {}
  async seen(key: string, nonce: string, at: Date): Promise<boolean> {
    const db = new TenantDb(this.sql, this.tenantId);
    try {
      // One batch: the sweep of this company's expired nonces, then this one (a duplicate fails the batch: a replay).
      await db.apply([
        db.delete("sync_channel_nonces", { expires_at: { op: "<", v: at.toISOString() } }),
        db.insert("sync_channel_nonces", { pub_sha256: key, nonce, expires_at: new Date(at.getTime() + 2 * MAX_SKEW_MS).toISOString() }),
      ]);
      return false;
    } catch (e) {
      if (e instanceof WriteConflict) return true;
      throw e;
    }
  }
}

/**
 * The check on a sync route, after the caller is authenticated: a key's request carries a valid proof by the runner key
 * pinned to THAT key in THIS company. Refused (throws ChannelRefusal) when required and missing, when a pinned key's
 * proof is missing or wrong, or replayed. A signed-in person (a session) is not a runner and is not asked.
 */
export async function checkSyncChannel(o: { sql: Sql; tenantId: string; caller: { kind: string; principal: string }; method: string; path: string; header: string | null; body: string | null; now: Date }): Promise<{ checked: boolean }> {
  if (o.caller.kind !== "key") return { checked: false };
  const db = new TenantDb(o.sql, o.tenantId);
  const pin = await db.one<{ ed25519: string; ml_dsa_65: string }>("sync_channel_keys", { key_id: o.caller.principal });
  if (!pin) {
    if (await syncPqRequired(o.sql, o.tenantId)) throw new ChannelRefusal("classical_peer", "this company requires a post-quantum proof on every sync request, and no runner key is pinned to this API key (POST /v1/keys/{id}/pq-channel)");
    return { checked: false };
  }
  await verifyRequest({
    channel: "cloud-sync", role: "runner", header: o.header, pinned: { ed25519: pin.ed25519, ml_dsa_65: pin.ml_dsa_65 },
    request: { method: o.method, path: o.path, body: o.body }, nonces: new D1NonceStore(o.sql, o.tenantId), now: o.now,
  });
  return { checked: true };
}

export { REQUEST_HEADER };
