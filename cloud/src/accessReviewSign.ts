// The access review with a recorded sign-off (22 Dec 2026, governance). An owner sees everyone who can reach the company
// (people with their role, passkeys and last sign-in; its API keys with their last use; outside agents: the AI
// connector tokens and the agent passports) and signs it off with a passkey over that very list: the server issues a
// statement (src/lib/challengeDomain.ts ACCESS_REVIEW_TAG; the company, the owner, the list's fingerprint, the time, a
// one-time nonce), the passkey signs SHA-256(tag ‖ SHA-256(statement)), the server verifies it against the owner's own
// passkey and keeps the statement and the signature in the row of the company's audit trail (security_events, kind
// access_review.signed). A list that changed meanwhile is refused (409); a challenge serves once, for its company and
// its owner only; its tag is its own, so it is never a payment approval, a sign-in or a step-up. 90 days after the last
// sign-off, or 90 days after the company began when there was none, every owner is reminded once.
//
// The fingerprint covers who has access and how (ids, roles, status, passkey counts, scopes, expiry, revocation), not
// when each was last used: a key used between the look and the signature does not change who has access.
// Every query carries the tenant id (TenantDb). Nothing here approves, pays or changes anyone's access.
import { bump } from "./auth.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import { ACCESS_REVIEW_TAG, accessReviewChallengeOf } from "../../src/lib/challengeDomain.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { accessReview, type AccessRow } from "./people.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export const REVIEW_EVERY_DAYS = 90;
const DAY_MS = 86_400_000;
export const SIGNED_KIND = "access_review.signed";
export const DUE_KIND = "access_review.due";

export interface ReviewKey { id: string; name: string; scopes: string; created_by: string | null; created_at: string; expires_at: string | null; last_used_at: string | null }
export interface ReviewAgent { kind: "connector" | "passport"; id: string; name: string; can: string; since: string; until: string | null; last_used_at: string | null }
export interface AccessList { people: AccessRow[]; keys: ReviewKey[]; agents: ReviewAgent[] }
export interface SignOff { at: string; by: string; fingerprint: string; people: number; keys: number; agents: number }

const CONNECTOR = new Set(["claude", "claude-propose", "claude-submit"]);
/** What a connector token may do, in words (./claude.ts: read; read and propose; read, propose and submit). */
const CAN: Record<string, string> = { claude: "read", "claude-propose": "read, propose", "claude-submit": "submit test invoices" };

/** Everyone and everything that can reach the company now: live keys only (not revoked, not past their expiry). */
export async function accessList(sql: Sql, tenantId: string, now: Date): Promise<AccessList> {
  const t = new TenantDb(sql, tenantId);
  const iso = now.toISOString();
  const people = await accessReview(sql, tenantId);
  const names = new Map(people.map((p) => [p.id, p.person]));
  const keys = (await t.select<{ id: string; name: string; scopes: string; purpose: string | null; created_by_user: string | null; created_at: string; expires_at: string | null; revoked_at: string | null; last_used_at: string | null }>("api_keys", { revoked_at: null }, { order: ["created_at", "id"] }))
    .filter((k) => !k.expires_at || k.expires_at > iso);
  const own = keys.filter((k) => !k.purpose).map((k) => ({ id: k.id, name: k.name, scopes: k.scopes, created_by: k.created_by_user ? names.get(k.created_by_user) ?? k.created_by_user : null, created_at: k.created_at, expires_at: k.expires_at, last_used_at: k.last_used_at }));
  const connectors = keys.filter((k) => k.purpose && CONNECTOR.has(k.purpose)).map((k) => ({ kind: "connector" as const, id: k.id, name: k.name, can: CAN[k.purpose!]!, since: k.created_at, until: k.expires_at, last_used_at: k.last_used_at }));
  const passports = (await t.select<{ passport_id: string; agent_id: string; issued_at: string; revoked_at: string | null }>("agent_passports", { revoked_at: null }, { order: ["issued_at", "passport_id"] }))
    .map((p) => ({ kind: "passport" as const, id: p.passport_id, name: p.agent_id, can: "pay within its passport's limits", since: p.issued_at, until: null, last_used_at: null }));
  return { people, keys: own, agents: [...connectors, ...passports] };
}

/** SHA-256 of who has access and how, in a fixed order (not when each was last used). */
export async function fingerprintOf(l: AccessList): Promise<string> {
  const canon = {
    people: l.people.map((p) => [p.id, p.role, p.status, p.passkeys]),
    keys: l.keys.map((k) => [k.id, k.scopes, k.expires_at]),
    agents: l.agents.map((a) => [a.kind, a.id, a.can, a.until]),
  };
  return sha256Hex(JSON.stringify(canon));
}

/** The last sign-off on record, or null. */
export async function lastSignOff(sql: Sql, tenantId: string): Promise<SignOff | null> {
  const row = (await new TenantDb(sql, tenantId).select<{ at: string; actor: string; detail_json: string }>("security_events", { kind: SIGNED_KIND }, { order: ["at"], desc: true, limit: 1 }))[0];
  if (!row) return null;
  const d = JSON.parse(row.detail_json) as Partial<SignOff>;
  return { at: row.at, by: row.actor, fingerprint: String(d.fingerprint ?? ""), people: Number(d.people ?? 0), keys: Number(d.keys ?? 0), agents: Number(d.agents ?? 0) };
}

/** When the next sign-off is due: 90 days after the last one, or after the company began. */
export async function dueAt(sql: Sql, tenantId: string, last: SignOff | null): Promise<string> {
  const from = last?.at ?? (await sql.first<{ created_at: string }>("SELECT created_at FROM tenants WHERE id = ?", [tenantId]))?.created_at ?? new Date(0).toISOString();
  return new Date(Date.parse(from) + REVIEW_EVERY_DAYS * DAY_MS).toISOString();
}

export class ReviewRefused extends Error { constructor(readonly status: number, message: string, readonly code: string) { super(message); } }

const CHALLENGE_TTL_MS = 5 * 60_000;
const MAX_OPEN = 20;

/** The statement an owner's passkey signs: one line each, so no field can run into the next. */
export const statementOf = (a: { tenantId: string; userId: string; fingerprint: string; at: string; nonce: string }): string =>
  [ACCESS_REVIEW_TAG, a.tenantId, a.userId, a.fingerprint, a.at, a.nonce].join("\n");

/** A one-time challenge for an owner to sign the list they are shown: refused when the list changed since (409). */
export async function reviewChallenge(sql: Sql, a: { tenantId: string; userId: string; fingerprint: string; now: Date }): Promise<{ challenge_id: string; statement: string }> {
  if (!/^[0-9a-f]{64}$/.test(a.fingerprint)) throw new ReviewRefused(400, "fingerprint is the SHA-256 (64 hex) the access review showed", "bad_fingerprint");
  if ((await fingerprintOf(await accessList(sql, a.tenantId, a.now))) !== a.fingerprint) throw new ReviewRefused(409, LIST_CHANGED, "list_changed");
  const iso = a.now.toISOString();
  await sql.run("DELETE FROM challenges WHERE tenant_id = ? AND expires_at <= ?", [a.tenantId, iso]);
  const open = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges WHERE tenant_id = ? AND used_at IS NULL AND id LIKE 'r%'", [a.tenantId]))?.n ?? 0;
  if (open >= MAX_OPEN) throw new ReviewRefused(429, "too many sign-offs are open for this company; try again in a few minutes", "busy");
  const statement = statementOf({ tenantId: a.tenantId, userId: a.userId, fingerprint: a.fingerprint, at: iso, nonce: randomToken(16) });
  // "r…": an access review's challenge, taken only here (a sign-in's is "c…", a step-up's "u…", cloud/src/auth.ts).
  const id = `r${randomToken(12)}`;
  await sql.run("INSERT INTO challenges (id, tenant_id, challenge, expires_at) VALUES (?, ?, ?, ?)", [id, a.tenantId, statement, new Date(a.now.getTime() + CHALLENGE_TTL_MS).toISOString()]);
  return { challenge_id: id, statement };
}

const LIST_CHANGED = "the list changed since it was shown (someone was added, removed or given another role, or a key changed): look at it again, then sign";
const UNKNOWN = "the sign-off challenge is unknown, used or expired: start the sign-off again";

/**
 * Records an owner's sign-off: their own passkey's signature over the statement of a challenge issued to them, for this
 * company, once, while the list is still the one it names. The caller has checked that a signed-in owner asks.
 */
export async function signOff(env: OwnerNoticeEnv, a: { tenantId: string; userId: string; name: string; challengeId: string; credentialId: string; assertion: AssertionB64; rpId: string; origin: string; now: Date }): Promise<SignOff> {
  const iso = a.now.toISOString();
  if (!/^r[A-Za-z0-9_-]{8,40}$/.test(a.challengeId)) throw new ReviewRefused(401, UNKNOWN, "challenge");
  const taken = await env.sql.run("UPDATE challenges SET used_at = ? WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND expires_at > ?", [iso, a.challengeId, a.tenantId, iso]);
  if (taken.changes !== 1) throw new ReviewRefused(401, UNKNOWN, "challenge");
  const statement = (await env.sql.first<{ challenge: string }>("SELECT challenge FROM challenges WHERE id = ? AND tenant_id = ?", [a.challengeId, a.tenantId]))!.challenge;
  const [tag, tenant, user, fingerprint, at] = statement.split("\n");
  if (tag !== ACCESS_REVIEW_TAG || tenant !== a.tenantId) throw new ReviewRefused(401, UNKNOWN, "challenge");
  if (user !== a.userId) throw new ReviewRefused(403, "this sign-off was started by another owner: start your own", "not_yours");
  const t = new TenantDb(env.sql, a.tenantId);
  const cred = await t.one<{ user_id: string; x: string; y: string; counter: number }>("credentials", { credential_id: a.credentialId });
  if (!cred || cred.user_id !== a.userId) throw new ReviewRefused(403, "a sign-off needs your own passkey", "not_your_passkey");
  const v = await verifyAssertion(a.assertion, { x: cred.x, y: cred.y }, { challenge: await accessReviewChallengeOf(statement), origin: a.origin, rpId: a.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new ReviewRefused(401, `the passkey's signature is not over this list (${v.why})`, "signature");
  const list = await accessList(env.sql, a.tenantId, a.now);
  if ((await fingerprintOf(list)) !== fingerprint) throw new ReviewRefused(409, LIST_CHANGED, "list_changed");
  const s: SignOff = { at: iso, by: a.userId, fingerprint: fingerprint!, people: list.people.length, keys: list.keys.length, agents: list.agents.length };
  // The statement and the signature beside the row: anyone with the owner's public key can check the sign-off later.
  await t.apply([t.update("credentials", { credential_id: a.credentialId, counter: { op: "<=", v: v.counter } }, { counter: v.counter }),
    t.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: iso, kind: SIGNED_KIND, actor: a.userId, detail_json: JSON.stringify({
      fingerprint: s.fingerprint, people: s.people, keys: s.keys, agents: s.agents, by_name: a.name.slice(0, 80), statement, signed_at: at, credential_id: a.credentialId,
      assertion: { authenticatorData: a.assertion.authenticatorData, clientDataJSON: a.assertion.clientDataJSON, signature: a.assertion.signature },
      next_due: new Date(a.now.getTime() + REVIEW_EVERY_DAYS * DAY_MS).toISOString() }) })]);
  return s;
}

/** Each company whose sign-off is due: its owners told once for that due date (the job runs daily). Returns how many. */
export async function remindDueReviews(env: OwnerNoticeEnv, now: Date): Promise<number> {
  const tenants = await env.sql.all<{ id: string }>("SELECT id FROM tenants WHERE closed_at IS NULL ORDER BY id").catch(() => env.sql.all<{ id: string }>("SELECT id FROM tenants ORDER BY id"));
  let told = 0;
  for (const { id } of tenants) {
    const last = await lastSignOff(env.sql, id);
    const due = await dueAt(env.sql, id, last);
    if (Date.parse(due) > now.getTime()) continue;
    if ((await bump(env.sql, `accessreview:${id}:${due.slice(0, 10)}`, Math.floor(Date.parse(due) / 1000), 1)) !== 1) continue;
    await tellEveryOwner(env, id, { kind: DUE_KIND, actor: "purser", hook: "security.access_review_due", detail: { due, last_signed: last?.at ?? null, where: "Records, Access" }, say: "The access review is due: look at who can reach the company and sign it off (Records, Access)." }, now);
    told++;
  }
  return told;
}
