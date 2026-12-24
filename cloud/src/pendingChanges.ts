// Changes an API key proposed and a person confirms (controls A4f, 5 Dec 2026; ASVS V1.2.4). An API key, whatever its
// scopes, no longer makes a key, a person, a person's passkey enrolment or an erasure on its own (./stepUp.ts
// PROPOSE_ONLY_ROUTES): the router stores what it asked, exactly (the route, its path parameters and
// its body, checked against the route's own schema first), answers 202 with the change's id, and tells every owner. A
// signed-in owner then confirms it with a passkey ASSERTION BOUND TO THAT CHANGE: POST /v1/changes/{id}/challenge issues
// a one-time challenge derived from the change's id and MAC and kept on the change's row, and POST /v1/changes/{id}/confirm
// takes an assertion over that challenge only (session only, never a key), so one assertion confirms one change. Only
// then does the route run, as that owner, with the body that was proposed.
// What it answers (a new key's secret, an invite link) goes to the owner who confirmed it, never to the key that asked.
//
//   - one use: a change is taken from pending to confirmed in one conditional UPDATE, so two confirmations run it once;
//   - a day: a change not confirmed within PENDING_CHANGE_TTL_MS expires and runs never;
//   - refused: any owner, or the key that proposed it, may refuse it (POST /v1/changes/{id}/reject): it runs never;
//   - void: once the key that proposed it is revoked or expired, it can no longer be confirmed;
//   - the body is stored as proposed, capped (MAX_BODY), with an HMAC-SHA256 over the change (its id, route, parameters,
//     body and proposing key) under a Worker key (the session secret, never stored): a change or body written into D1
//     by someone without that key is refused (change_tampered) before it runs;
//   - a key's proposal for a key keeps the key's own bounds: no more scope, no later expiry, and the proposing key is its
//     parent (revoked with it), as a key a key made always was (./auth.ts newApiKey onBehalfOf);
//   - forgotten: what was asked names people, so the body goes in the same write that decides the change (24 Dec 2026),
//     the daily job empties one that expired, and erasing a person voids what still waits about them (./privacy.ts
//     eraseUser). The route, who, when and body_mac stay. Under a legal hold nothing is emptied until it is released;
//   - every proposal, confirmation and refusal is a security event every owner reads, and goes to the alert webhook.
// Every query carries the tenant id (./tenant.ts TenantDb): a company sees and confirms its own changes only.

import { hmacB64u, randomToken, sha256Hex, toB64u } from "./crypto.js";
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
  id: string; route: string; params_json: string; body: string; body_mac: string; confirm_challenge: string | null;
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

/**
 * The body as it stays once a change is decided: empty, or as it was while the company is under a legal hold. In the
 * deciding UPDATE itself, so no moment exists in which a decided change still names someone.
 */
const FORGET = "CASE WHEN EXISTS (SELECT 1 FROM legal_holds h WHERE h.tenant_id = pending_changes.tenant_id) THEN body ELSE '' END";
/** `set`, and the body forgotten with it. */
function decided(db: TenantDb, where: Parameters<TenantDb["update"]>[1], set: { status: "confirmed" | "rejected"; decided_by: string; decided_at: string }): ReturnType<TenantDb["update"]> {
  const u = db.update("pending_changes", where, set);
  return { ...u, sql: u.sql.replace(" WHERE ", `, body = ${FORGET} WHERE `) };
}

/** The daily job: every body of a change no one can confirm any more, in every company without a legal hold. */
export async function forgetChanges(sql: Sql, now: Date): Promise<number> {
  return (await sql.run("UPDATE pending_changes SET body = '' WHERE body <> '' AND (status <> 'pending' OR expires_at <= ?) AND tenant_id NOT IN (SELECT tenant_id FROM legal_holds)", [now.toISOString()])).changes;
}

/**
 * The writes that make an erasure cover the changes too: a change about this person (their id, e-mail address or name
 * is a value of what was asked) that still waits is void, and its body goes either way. Refused under a legal hold by
 * the caller, as every erasure is.
 */
export async function forgetPersonInChanges(db: TenantDb, p: { id: string; email: string | null; name: string }, now: Date): Promise<ReturnType<TenantDb["update"]>[]> {
  const same = (v: string) => v.trim().toLowerCase();
  const theirs = new Set([p.id, p.email ?? "", p.name].map(same).filter(Boolean));
  const names = (v: unknown): boolean => typeof v === "string" ? theirs.has(same(v)) : v !== null && typeof v === "object" ? Object.values(v).some(names) : false;
  const read = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return null; } };
  const out: ReturnType<TenantDb["update"]>[] = [];
  // A change with no body of its own (an erasure, an invite) names the person in its path.
  for (const r of await db.select<ChangeRow>("pending_changes")) {
    if ((r.status !== "pending" && !r.body) || (!names(read(r.body)) && !names(read(r.params_json)))) continue;
    out.push(db.update("pending_changes", { id: r.id, status: "pending" }, { status: "rejected", decided_by: "purser:person_erased", decided_at: now.toISOString() }), db.update("pending_changes", { id: r.id }, { body: "" }));
  }
  return out;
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

/** The MAC over everything a change is: under the Worker's key, so a row written into D1 without it does not run. */
export async function changeMac(macKey: string, r: { id: string; route: string; params_json: string; body: string; proposed_by: string }, tenantId: string): Promise<string> {
  return hmacB64u(`purser.pending-change/v1:${macKey}`, JSON.stringify([tenantId, r.id, r.route, r.params_json, r.body, r.proposed_by]));
}

/** Stores a key's proposal: the route ("METHOD pattern"), its parameters and its body as sent. */
export async function proposeChange(sql: Sql, a: { tenantId: string; route: string; params: string[]; body: string; by: string; byUser: string | null; now: Date; macKey: string }): Promise<ChangeView> {
  if (a.body.length > MAX_BODY) throw new ChangeRefused(413, "too_large", `a proposed change's body is at most ${MAX_BODY} characters`);
  const db = new TenantDb(sql, a.tenantId);
  const iso = a.now.toISOString();
  const open = await db.count("pending_changes", { status: "pending", expires_at: { op: ">", v: iso } });
  if (open >= MAX_OPEN) throw new ChangeRefused(429, "too_many_pending_changes", `this company has ${MAX_OPEN} changes waiting for an owner: confirm or refuse some first`);
  const base = { id: newId(), route: a.route, params_json: JSON.stringify(a.params), body: a.body, proposed_by: a.by };
  const row: ChangeRow = {
    ...base, body_mac: await changeMac(a.macKey, base, a.tenantId), confirm_challenge: null,
    proposed_by_user: a.byUser, proposed_at: iso, expires_at: new Date(a.now.getTime() + PENDING_CHANGE_TTL_MS).toISOString(),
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
/** The challenge that confirms exactly this change: derived from a fresh nonce, the change's id and its MAC. */
export async function changeChallenge(sql: Sql, a: { tenantId: string; id: string; macKey: string; now: Date }): Promise<{ challenge_id: string; challenge: string; expires_at: string }> {
  const db = new TenantDb(sql, a.tenantId);
  const r = await db.one<ChangeRow>("pending_changes", { id: a.id });
  if (!r) throw new ChangeRefused(404, "not_found", "no such change");
  const iso = a.now.toISOString();
  if (r.status !== "pending" || r.expires_at <= iso) throw new ChangeRefused(409, "change_not_pending", `this change is ${viewOf(r, a.now).status}: it can no longer be confirmed`);
  if ((await changeMac(a.macKey, r, a.tenantId)) !== r.body_mac) throw new ChangeRefused(409, "change_tampered", "this change no longer matches what was proposed: it is not run");
  // A step-up challenge ("u…": ./stepUp.ts stepUpAssertion takes only those), its bytes bound to this change.
  const challengeId = `u${randomToken(12)}`;
  const challenge = toB64u(new TextEncoder().encode(await sha256Hex(`purser.change-confirm/v1|${randomToken(16)}|${r.id}|${r.body_mac}`)));
  const expires = new Date(a.now.getTime() + 5 * 60_000).toISOString();
  await sql.run("INSERT INTO challenges (id, tenant_id, challenge, expires_at) VALUES (?, ?, ?, ?)", [challengeId, a.tenantId, challenge, expires]);
  await db.apply([db.update("pending_changes", { id: a.id, status: "pending" }, { confirm_challenge: challengeId })]);
  return { challenge_id: challengeId, challenge, expires_at: expires };
}

export async function takeChange(sql: Sql, tenantId: string, id: string, by: string, now: Date, o: { macKey: string; challengeId: string }): Promise<ChangeRow> {
  const db = new TenantDb(sql, tenantId);
  const r = await db.one<ChangeRow>("pending_changes", { id });
  if (!r) throw new ChangeRefused(404, "not_found", "no such change");
  const iso = now.toISOString();
  if (r.status !== "pending" || r.expires_at <= iso) throw new ChangeRefused(409, "change_not_pending", `this change is ${viewOf(r, now).status}: it can no longer be confirmed`);
  if ((await changeMac(o.macKey, r, tenantId)) !== r.body_mac) throw new ChangeRefused(409, "change_tampered", "this change no longer matches what was proposed: it is not run");
  // The assertion was over this change's own challenge (changeChallenge), never one issued for another change.
  if (!r.confirm_challenge || r.confirm_challenge !== o.challengeId) throw new ChangeRefused(409, "change_challenge_mismatch", "this confirmation was signed for another change, or no challenge was issued for this one (POST /v1/changes/{id}/challenge)");
  // The key that proposed it must still be live: revoking a key voids what it proposed (an owner who revoked a leaked
  // key never confirms its proposals by mistake afterwards).
  const k = await db.one<{ revoked_at: string | null; expires_at: string | null }>("api_keys", { id: r.proposed_by });
  if (!k || k.revoked_at || !k.expires_at || k.expires_at <= iso) {
    await db.change(decided(db, { id, status: "pending" }, { status: "rejected", decided_by: "purser:proposer_key_gone", decided_at: iso }));
    throw new ChangeRefused(409, "proposer_key_revoked", "the key that proposed this change was revoked or expired: the change is void");
  }
  const n = await db.change(decided(db, { id, status: "pending", confirm_challenge: o.challengeId, expires_at: { op: ">", v: iso } }, { status: "confirmed", decided_by: by, decided_at: iso }));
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
  const n = r.status === "pending" ? await db.change(decided(db, { id, status: "pending" }, { status: "rejected", decided_by: by, decided_at: iso })) : 0;
  if (n !== 1) throw new ChangeRefused(409, "change_not_pending", `this change is ${viewOf(r, now).status}: it can no longer be refused`);
  return viewOf((await db.one<ChangeRow>("pending_changes", { id })) ?? r, now);
}
