// Changes an API key proposed and a person confirms (controls A4f, 5 Dec 2026; ASVS V1.2.4). An API key, whatever its
// scopes, no longer makes a key, a person, a person's passkey enrolment or an erasure on its own (./stepUp.ts
// PROPOSE_ONLY_ROUTES): the router stores what it asked, exactly (the route, its path parameters and
// its body, checked against the route's own schema first), answers 202 with the change's id, and tells every owner. A
// signed-in owner then confirms it with a fresh passkey ASSERTION (POST /v1/changes/{id}/confirm: session only, never a
// key; ./stepUp.ts ASSERTION_ROUTES), and only then does the route run, as that owner, with the body that was proposed.
// What it answers (a new key's secret, an invite link) goes to the owner who confirmed it, never to the key that asked.
//
//   - one use: a change is taken from pending to confirmed in one conditional UPDATE, so two confirmations run it once;
//   - a day: a change not confirmed within PENDING_CHANGE_TTL_MS expires and runs never;
//   - refused: any owner, or the key that proposed it, may refuse it (POST /v1/changes/{id}/reject): it runs never;
//   - void: once the key that proposed it is revoked or expired, it can no longer be confirmed;
//   - the body is stored as proposed, capped (MAX_BODY), and its SHA-256 is kept beside it and checked before it runs;
//   - every proposal, confirmation and refusal is a security event every owner reads, and goes to the alert webhook.
// Every query carries the tenant id (./tenant.ts TenantDb): a company sees and confirms its own changes only.

import { randomToken, sha256Hex } from "./crypto.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** How long a proposed change waits for a person: a day. */
export const PENDING_CHANGE_TTL_MS = 24 * 60 * 60 * 1000;
/** The largest body a proposal keeps (the routes it covers take small JSON bodies). */
export const MAX_BODY = 8_000;
/** Proposals a company may have waiting at once: a key cannot fill the table. */
export const MAX_OPEN = 50;

export type ChangeStatus = "pending" | "confirmed" | "rejected" | "expired";

export interface ChangeRow {
  id: string; route: string; params_json: string; body: string; body_sha256: string;
  proposed_by: string; proposed_by_user: string | null; proposed_at: string; expires_at: string;
  status: ChangeStatus; decided_by: string | null; decided_at: string | null; result_status: number | null;
}

/** What a program or a person reads of a change: the route and what it asked, never more than was proposed. */
export interface ChangeView {
  id: string; route: string; params: string[]; body: unknown; proposed_by: string; proposed_at: string; expires_at: string;
  status: ChangeStatus; decided_by: string | null; decided_at: string | null; result_status: number | null;
}

export class ChangeRefused extends Error {
  constructor(readonly status: 404 | 409 | 413 | 429, readonly code: string, message: string) { super(message); this.name = "ChangeRefused"; }
}

const newId = () => `pc_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;

export function viewOf(r: ChangeRow, now: Date): ChangeView {
  let body: unknown;
  try { body = r.body ? JSON.parse(r.body) as unknown : null; } catch { body = null; }
  let params: string[];
  try { params = JSON.parse(r.params_json) as string[]; } catch { params = []; }
  const status: ChangeStatus = r.status === "pending" && r.expires_at <= now.toISOString() ? "expired" : r.status;
  return { id: r.id, route: r.route, params, body, proposed_by: r.proposed_by, proposed_at: r.proposed_at, expires_at: r.expires_at, status, decided_by: r.decided_by, decided_at: r.decided_at, result_status: r.result_status };
}

/** Stores a key's proposal: the route ("METHOD pattern"), its parameters and its body as sent. */
export async function proposeChange(sql: Sql, a: { tenantId: string; route: string; params: string[]; body: string; by: string; byUser: string | null; now: Date }): Promise<ChangeView> {
  if (a.body.length > MAX_BODY) throw new ChangeRefused(413, "too_large", `a proposed change's body is at most ${MAX_BODY} characters`);
  const db = new TenantDb(sql, a.tenantId);
  const iso = a.now.toISOString();
  const open = await db.count("pending_changes", { status: "pending", expires_at: { op: ">", v: iso } });
  if (open >= MAX_OPEN) throw new ChangeRefused(429, "too_many_pending_changes", `this company has ${MAX_OPEN} changes waiting for an owner: confirm or refuse some first`);
  const row: ChangeRow = {
    id: newId(), route: a.route, params_json: JSON.stringify(a.params), body: a.body, body_sha256: await sha256Hex(a.body),
    proposed_by: a.by, proposed_by_user: a.byUser, proposed_at: iso, expires_at: new Date(a.now.getTime() + PENDING_CHANGE_TTL_MS).toISOString(),
    status: "pending", decided_by: null, decided_at: null, result_status: null,
  };
  await db.apply([db.insert("pending_changes", { ...row })]);
  return viewOf(row, a.now);
}

/** The company's changes, newest first (at most 100). */
export async function listChanges(sql: Sql, tenantId: string, now: Date): Promise<ChangeView[]> {
  const rows = await new TenantDb(sql, tenantId).select<ChangeRow>("pending_changes", {}, { order: ["proposed_at"], desc: true, limit: 100 });
  return rows.map((r) => viewOf(r, now));
}

/**
 * Takes a pending change for a person to run: one conditional UPDATE from pending to confirmed, so it runs once. Its
 * stored body must still hash to what was kept beside it. 404 for no such change (or another company's), 409 for one
 * already confirmed, refused or expired.
 */
export async function takeChange(sql: Sql, tenantId: string, id: string, by: string, now: Date): Promise<ChangeRow> {
  const db = new TenantDb(sql, tenantId);
  const r = await db.one<ChangeRow>("pending_changes", { id });
  if (!r) throw new ChangeRefused(404, "not_found", "no such change");
  const iso = now.toISOString();
  if (r.status !== "pending" || r.expires_at <= iso) throw new ChangeRefused(409, "change_not_pending", `this change is ${viewOf(r, now).status}: it can no longer be confirmed`);
  if ((await sha256Hex(r.body)) !== r.body_sha256) throw new ChangeRefused(409, "change_tampered", "this change's stored body no longer matches what was proposed: it is not run");
  // The key that proposed it must still be live: revoking a key voids what it proposed (an owner who revoked a leaked
  // key never confirms its proposals by mistake afterwards).
  const k = await db.one<{ revoked_at: string | null; expires_at: string | null }>("api_keys", { id: r.proposed_by });
  if (!k || k.revoked_at || !k.expires_at || k.expires_at <= iso) {
    await db.change(db.update("pending_changes", { id, status: "pending" }, { status: "rejected", decided_by: "purser:proposer_key_gone", decided_at: iso }));
    throw new ChangeRefused(409, "proposer_key_revoked", "the key that proposed this change was revoked or expired: the change is void");
  }
  const n = await db.change(db.update("pending_changes", { id, status: "pending", expires_at: { op: ">", v: iso } }, { status: "confirmed", decided_by: by, decided_at: iso }));
  if (n !== 1) throw new ChangeRefused(409, "change_not_pending", "this change was confirmed, refused or expired meanwhile");
  return { ...r, status: "confirmed", decided_by: by, decided_at: iso };
}

/** What the route answered when it ran, for the record. */
export async function noteResult(sql: Sql, tenantId: string, id: string, status: number): Promise<void> {
  const db = new TenantDb(sql, tenantId);
  await db.apply([db.update("pending_changes", { id }, { result_status: status })]);
}

/** Refuses a pending change: it runs never. */
export async function rejectChange(sql: Sql, tenantId: string, id: string, by: string, now: Date): Promise<ChangeView> {
  const db = new TenantDb(sql, tenantId);
  const r = await db.one<ChangeRow>("pending_changes", { id });
  if (!r) throw new ChangeRefused(404, "not_found", "no such change");
  const iso = now.toISOString();
  const n = r.status === "pending" ? await db.change(db.update("pending_changes", { id, status: "pending" }, { status: "rejected", decided_by: by, decided_at: iso })) : 0;
  if (n !== 1) throw new ChangeRefused(409, "change_not_pending", `this change is ${viewOf(r, now).status}: it can no longer be refused`);
  return viewOf({ ...r, status: "rejected", decided_by: by, decided_at: iso }, now);
}
