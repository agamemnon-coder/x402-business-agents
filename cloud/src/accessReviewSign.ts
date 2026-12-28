// The access review with a recorded sign-off (22 Dec 2026, governance). An owner sees everyone who can reach the company
// (people with their role, passkeys and last sign-in; its API keys with their last use; outside agents: the AI
// connector tokens and the agent passports; since 24 Dec 2026 every link that works without a sign-in, and everywhere
// the company's data goes, ./accessWays.ts) and signs it off with a passkey over that very list: the server issues a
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
import { randomToken, sha256Hex } from "./crypto.js";
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import { ACCESS_REVIEW_TAG, accessReviewChallengeOf } from "../../src/lib/challengeDomain.js";
import { logEvent } from "./log.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { liveLinks, outlets, type ReviewLink, type ReviewOutlet } from "./accessWays.js";
import { accessReview, type AccessRow } from "./people.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";
import { claudeChoice, receivers, type Receiver } from "./yourData.js";

export const REVIEW_EVERY_DAYS = 90;
const DAY_MS = 86_400_000;
export const SIGNED_KIND = "access_review.signed";
export const DUE_KIND = "access_review.due";

export interface ReviewKey { id: string; name: string; purpose: string | null; scopes: string; created_by: string | null; created_at: string; expires_at: string | null; last_used_at: string | null }
export interface ReviewAgent { kind: "connector" | "passport" | "supplier_agent"; id: string; name: string; can: string; since: string; until: string | null; last_used_at: string | null }
/** A person's sign-in means: each passkey's id and when it was made, each linked outside account's provider. */
export interface ReviewPerson extends AccessRow { credentials: { id: string; since: string }[]; linked: { provider: string; account: string; since: string }[] }
export interface AccessList { people: ReviewPerson[]; keys: ReviewKey[]; agents: ReviewAgent[]; links: ReviewLink[]; outlets: ReviewOutlet[]; receivers: Receiver[] }
/** links and outlets: null on a sign-off from before 24 Dec 2026, whose list did not hold them. */
export interface SignOff { at: string; by: string; fingerprint: string; people: number; keys: number; agents: number; links: number | null; outlets: number | null }

const CONNECTOR = new Set(["claude", "claude-propose", "claude-submit"]);
/** What a connector token may do, in words (./claude.ts: read; read and propose; submit test invoices only). */
const CAN: Record<string, string> = { claude: "read", "claude-propose": "read, propose", "claude-submit": "submit test invoices" };
/** A supplier's agent key for agent-to-agent asks (./a2aCounterparty.ts): purpose "a2a-supplier:<supplier>". */
const SUPPLIER_AGENT = /^a2a-supplier:/;

/**
 * Everyone and everything that can reach the company now: every live key (not revoked, not past its expiry), whatever
 * its purpose (a recovery key, a new company's starter key, an auditor's, a supplier agent's and the company's own),
 * every person with their passkeys and linked sign-in accounts, the AI connectors and the agent passports, the links
 * that work without a sign-in, everywhere someone here sends the company's data (./accessWays.ts), and the services of
 * Purser's own register that get it (./yourData.ts).
 */
export async function accessList(sql: Sql, tenantId: string, now: Date): Promise<AccessList> {
  const t = new TenantDb(sql, tenantId);
  const iso = now.toISOString();
  const rows = await accessReview(sql, tenantId);
  const creds = await t.select<{ credential_id: string; user_id: string; created_at: string }>("credentials", {}, { order: ["created_at", "credential_id"] });
  const links = await t.select<{ provider: string; issuer: string; subject: string; user_id: string; account: string | null; email: string | null; linked_at: string }>("identity_links", {}, { order: ["linked_at", "provider"] });
  const people: ReviewPerson[] = rows.map((p) => ({ ...p,
    credentials: creds.filter((c) => c.user_id === p.id).map((c) => ({ id: c.credential_id, since: c.created_at })),
    linked: links.filter((l) => l.user_id === p.id).map((l) => ({ provider: l.provider, account: `${l.issuer}|${l.subject}`, since: l.linked_at })) }));
  const names = new Map(people.map((p) => [p.id, p.person]));
  const keys = (await t.select<{ id: string; name: string; scopes: string; purpose: string | null; created_by_user: string | null; created_at: string; expires_at: string | null; revoked_at: string | null; last_used_at: string | null }>("api_keys", { revoked_at: null }, { order: ["created_at", "id"] }))
    .filter((k) => !k.expires_at || k.expires_at > iso);
  const own = keys.filter((k) => !(k.purpose && (CONNECTOR.has(k.purpose) || SUPPLIER_AGENT.test(k.purpose)))).map((k) => ({ id: k.id, name: k.name, purpose: k.purpose, scopes: k.scopes, created_by: k.created_by_user ? names.get(k.created_by_user) ?? k.created_by_user : null, created_at: k.created_at, expires_at: k.expires_at, last_used_at: k.last_used_at }));
  const connectors = keys.filter((k) => k.purpose && CONNECTOR.has(k.purpose)).map((k) => ({ kind: "connector" as const, id: k.id, name: k.name, can: CAN[k.purpose!]!, since: k.created_at, until: k.expires_at, last_used_at: k.last_used_at }));
  const suppliers = keys.filter((k) => k.purpose && SUPPLIER_AGENT.test(k.purpose)).map((k) => ({ kind: "supplier_agent" as const, id: k.id, name: k.name, can: `ask as ${k.purpose!.slice("a2a-supplier:".length).slice(0, 60)}`, since: k.created_at, until: k.expires_at, last_used_at: k.last_used_at }));
  const passports = (await t.select<{ passport_id: string; agent_id: string; issued_at: string; revoked_at: string | null; body_json: string }>("agent_passports", { revoked_at: null }, { order: ["issued_at", "passport_id"] }))
    .map((p) => {
      let until: string | null;
      try { const v = (JSON.parse(p.body_json) as { mandate?: { valid_until?: unknown } }).mandate?.valid_until; until = typeof v === "string" ? v : null; } catch { until = null; }
      return { kind: "passport" as const, id: p.passport_id, name: p.agent_id, can: "pay within its passport's limits", since: p.issued_at, until, last_used_at: null };
    })
    // A passport past its end date reaches nothing any more.
    .filter((p) => !p.until || p.until > iso);
  return { people, keys: own, agents: [...connectors, ...suppliers, ...passports], links: await liveLinks(sql, tenantId, names, now), outlets: await outlets(sql, tenantId, names, now), receivers: receivers(await claudeChoice(sql, tenantId)) };
}

/**
 * SHA-256 of who has access and how, in a fixed order: each person's role, status, passkey ids and linked accounts;
 * each key's purpose, scopes and expiry; each outside agent and its end; each link and each place data goes to, by its
 * id and dates (never the address as stored: it is sealed, and a key rotation changes it); each service of the register
 * that gets company data, with the company's own say over Claude. Not when each was last used.
 */
export async function fingerprintOf(l: AccessList): Promise<string> {
  const canon = {
    people: l.people.map((p) => [p.id, p.role, p.status, p.credentials.map((c) => c.id), p.linked.map((x) => [x.provider, x.account])]),
    keys: l.keys.map((k) => [k.id, k.purpose, k.scopes, k.expires_at]),
    agents: l.agents.map((a) => [a.kind, a.id, a.can, a.until]),
    links: l.links.map((x) => [x.kind, x.id, x.mark]),
    outlets: l.outlets.map((x) => [x.kind, x.id, x.mark]),
    receivers: l.receivers.map((x) => [x.id, x.always, x.company ?? null]),
  };
  return sha256Hex(JSON.stringify(canon));
}

/** The last sign-off on record, or null. */
export async function lastSignOff(sql: Sql, tenantId: string): Promise<SignOff | null> {
  const row = (await new TenantDb(sql, tenantId).select<{ at: string; actor: string; detail_json: string }>("security_events", { kind: SIGNED_KIND }, { order: ["at"], desc: true, limit: 1 }))[0];
  if (!row) return null;
  const d = JSON.parse(row.detail_json) as Partial<SignOff>;
  return { at: row.at, by: row.actor, fingerprint: String(d.fingerprint ?? ""), people: Number(d.people ?? 0), keys: Number(d.keys ?? 0), agents: Number(d.agents ?? 0), links: d.links ?? null, outlets: d.outlets ?? null };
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

const LIST_CHANGED = "the list changed since it was shown (someone was added, removed or given another role, or a key, a link or a place where data goes changed, or Claude was turned on or off): look at it again, then sign";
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
  const s: SignOff = { at: iso, by: a.userId, fingerprint: fingerprint!, people: list.people.length, keys: list.keys.length, agents: list.agents.length, links: list.links.length, outlets: list.outlets.length };
  // The statement and the signature beside the row: anyone with the owner's public key can check the sign-off later.
  const counted = await t.applySigned(a.credentialId, v.counter, [t.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: iso, kind: SIGNED_KIND, actor: a.userId, detail_json: JSON.stringify({
      fingerprint: s.fingerprint, people: s.people, keys: s.keys, agents: s.agents, links: s.links, outlets: s.outlets, by_name: a.name.slice(0, 80), statement, signed_at: at, credential_id: a.credentialId,
      assertion: { authenticatorData: a.assertion.authenticatorData, clientDataJSON: a.assertion.clientDataJSON, signature: a.assertion.signature },
      next_due: new Date(a.now.getTime() + REVIEW_EVERY_DAYS * DAY_MS).toISOString() }) })]);
  if (!counted) throw new ReviewRefused(401, "the passkey's signature is not over this list (counter)", "signature");
  return s;
}

/** Each company whose sign-off is due: its owners told once for that due date (the job runs daily). Returns how many. */
export async function remindDueReviews(env: OwnerNoticeEnv, now: Date): Promise<number> {
  const tenants = await env.sql.all<{ id: string }>("SELECT id FROM tenants WHERE closed_at IS NULL ORDER BY id").catch(() => env.sql.all<{ id: string }>("SELECT id FROM tenants ORDER BY id"));
  let told = 0;
  // Each company on its own (review a6246): one whose rows cannot be read is logged and passed by, the others are told.
  for (const { id } of tenants) {
    try {
      const last = await lastSignOff(env.sql, id);
      const due = await dueAt(env.sql, id, last);
      if (Date.parse(due) > now.getTime()) continue;
      // The due notice itself is the lasting marker (a security event, kept with the company): once per due date, however
      // often the job runs and whatever the housekeeping clears.
      const before = await new TenantDb(env.sql, id).select<{ detail_json: string }>("security_events", { kind: DUE_KIND }, { order: ["at"], desc: true, limit: 20 });
      if (before.some((r) => { try { return (JSON.parse(r.detail_json) as { due?: unknown }).due === due; } catch { return false; } })) continue;
      await tellEveryOwner(env, id, { kind: DUE_KIND, actor: "purser", hook: "security.access_review_due", detail: { due, last_signed: last?.at ?? null, where: "Records, Access" }, say: "The access review is due: look at who can reach the company and sign it off (Records, Access)." }, now);
      told++;
    } catch (e) {
      logEvent("error", "access_review_reminder_failed", { tenant: id, error: e instanceof Error ? e.message : String(e) }, now);
    }
  }
  return told;
}
