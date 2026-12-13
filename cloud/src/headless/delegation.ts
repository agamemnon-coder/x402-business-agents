// Delegation (docs/headless.md): the CFO signs, with the passkey, a time-boxed delegation to one deputy: at most an
// amount in one currency, until an end date. Within it, and only within it, the deputy's own passkey stands where the
// CFO's first approval of an agent ask does (cloud/src/agentPassRoutes.ts approveAsk); a second, different person still
// approves every ask. Outside it (expired, over the amount, another currency, revoked, another company) the deputy is
// refused as any non-CFO is.
//
// The CFO signs SHA-256("purser/delegate/v1" || terms_sha256) over the delegation's exact terms, a challenge of its own:
// a delegation's signature is never a payment approval, and a payment approval is never a delegation. Every row through
// the tenant-scoped data layer (invariant 4); every body parsed with zod (invariant 6); public keys and hashes only.

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { verifyAssertion } from "../../../worker/src/webauthn.js";
import { canonicalJson } from "../../../src/lib/canonicalJson.js";
import type { Caller } from "../auth.js";
import { TenantDb } from "../tenant.js";
import { HeadlessRefused } from "./asks.js";

const DELEGATE_TAG = "purser/delegate/v1";
export const DELEGATION_SCHEMA = "purser.delegation/v1" as const;
/** How long a draft's terms may wait for the CFO's passkey. */
export const DRAFT_MINUTES = 15;
export const MAX_DELEGATION_DAYS = 30;

export const delegationChallenge = (sha: string): string => {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error("a terms hash is 64 lowercase hex characters");
  return createHash("sha256").update(DELEGATE_TAG).update(Buffer.from(sha, "hex")).digest("base64url");
};

const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/).max(4000);
const ISO = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
export const DelegationTerms = z.strictObject({
  schema: z.literal(DELEGATION_SCHEMA), tenant: z.string().regex(/^t_[A-Za-z0-9_-]{6,64}$/), cfo: z.string().min(1).max(80), deputy: z.string().min(1).max(80),
  max_cents: z.number().int().positive().max(100_000_000), currency: z.enum(["EUR", "GBP", "USD"]), starts_at: ISO, ends_at: ISO, nonce: z.string().regex(/^[0-9a-f]{32}$/),
});
export type DelegationTerms = z.infer<typeof DelegationTerms>;
export const DraftBody = z.strictObject({ deputy: z.string().min(1).max(80), max_cents: z.number().int().positive().max(100_000_000), currency: z.enum(["EUR", "GBP", "USD"]), days: z.number().int().min(1).max(MAX_DELEGATION_DAYS) });
export const IssueBody = z.strictObject({ terms: DelegationTerms, credential_id: B64U, assertion: z.strictObject({ authenticatorData: B64U, clientDataJSON: B64U, signature: B64U }) });

export const termsSha = (t: DelegationTerms): string => createHash("sha256").update(canonicalJson(t)).digest("hex");

export interface DelegationRow { id: string; deputy_user: string; max_cents: number; currency: string; starts_at: string; ends_at: string; terms_json: string; terms_sha256: string; cfo_user: string; credential_id: string; signed_at: string; revoked_at: string | null; revoked_by: string | null }

function cfoOnly(caller: Caller | null): Caller & { user: string } {
  if (!caller || caller.kind !== "session" || !caller.user) throw new HeadlessRefused(403, "session_only", "a delegation is the signed-in CFO's, with the passkey; an API key cannot");
  if (caller.role !== "cfo") throw new HeadlessRefused(403, "cfo_only", "only the CFO delegates the CFO's approval");
  return caller as Caller & { user: string };
}

/** The terms the CFO would sign and their challenge; stores nothing. */
export async function draftDelegation(db: TenantDb, caller: Caller | null, b: z.infer<typeof DraftBody>, now: Date) {
  const who = cfoOnly(caller);
  if (b.deputy === who.user) throw new HeadlessRefused(400, "self", "the CFO cannot delegate to themselves");
  const deputy = await db.one<{ id: string; erased_at: string | null; role: string }>("users", { id: b.deputy });
  if (!deputy || deputy.erased_at) throw new HeadlessRefused(404, "no_deputy", "no such person in this company");
  if (deputy.role === "viewer") throw new HeadlessRefused(400, "viewer", "a viewer reads only; choose an accountant, a clerk or an owner as deputy");
  const terms: DelegationTerms = { schema: DELEGATION_SCHEMA, tenant: db.tenantId, cfo: who.user, deputy: b.deputy, max_cents: b.max_cents, currency: b.currency,
    starts_at: now.toISOString(), ends_at: new Date(now.getTime() + b.days * 86_400_000).toISOString(), nonce: randomBytes(16).toString("hex") };
  const sha = termsSha(terms);
  return { terms, terms_sha256: sha, challenge: delegationChallenge(sha), signs: `SHA-256("${DELEGATE_TAG}" || terms_sha256)`, note: "a delegation, never a payment approval" };
}

/** The CFO's passkey over exactly these terms, checked against the CFO's own enrolled passkey; then kept. */
export async function issueDelegation(db: TenantDb, caller: Caller | null, b: z.infer<typeof IssueBody>, env: { origin: string; rpId: string }, now: Date) {
  const who = cfoOnly(caller);
  const t = b.terms;
  if (t.tenant !== db.tenantId || t.cfo !== who.user) throw new HeadlessRefused(403, "not_yours", "these terms are not this CFO's in this company");
  const age = now.getTime() - Date.parse(t.starts_at);
  if (age < 0 || age > DRAFT_MINUTES * 60_000) throw new HeadlessRefused(409, "stale_draft", `a draft is signed within ${DRAFT_MINUTES} minutes; ask for a new one`);
  if (Date.parse(t.ends_at) - Date.parse(t.starts_at) > MAX_DELEGATION_DAYS * 86_400_000 || Date.parse(t.ends_at) <= Date.parse(t.starts_at)) throw new HeadlessRefused(400, "bad_window", `a delegation lasts 1 to ${MAX_DELEGATION_DAYS} days`);
  const deputy = await db.one<{ id: string; erased_at: string | null; role: string }>("users", { id: t.deputy });
  if (!deputy || deputy.erased_at || t.deputy === who.user) throw new HeadlessRefused(404, "no_deputy", "no such deputy in this company");
  if (deputy.role === "viewer") throw new HeadlessRefused(400, "viewer", "a viewer reads only; a viewer cannot be a deputy");
  const cred = await db.one<{ credential_id: string; user_id: string; x: string; y: string; counter: number }>("credentials", { credential_id: b.credential_id });
  if (!cred || cred.user_id !== who.user) throw new HeadlessRefused(403, "not_your_passkey", "that passkey is not one of yours");
  const sha = termsSha(t);
  const v = await verifyAssertion(b.assertion, { x: cred.x, y: cred.y }, { challenge: delegationChallenge(sha), origin: env.origin, rpId: env.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new HeadlessRefused(403, "cfo_signature", `the passkey did not sign these exact terms (${v.why})`);
  if (await db.one("headless_delegations", { terms_sha256: sha })) throw new HeadlessRefused(409, "replayed", "this delegation was signed already");
  const at = now.toISOString();
  const row: DelegationRow = { id: `dg_${randomBytes(16).toString("hex")}`, deputy_user: t.deputy, max_cents: t.max_cents, currency: t.currency, starts_at: t.starts_at, ends_at: t.ends_at,
    terms_json: canonicalJson(t), terms_sha256: sha, cfo_user: who.user, credential_id: cred.credential_id, signed_at: at, revoked_at: null, revoked_by: null };
  await db.apply([db.insert("headless_delegations", { ...row }), db.callerGuard(who, at), db.update("credentials", { credential_id: cred.credential_id, counter: { op: "<=", v: v.counter } }, { counter: v.counter })]);
  return delegationView(row, now);
}

export function delegationView(r: DelegationRow, now: Date) {
  const status = r.revoked_at ? "revoked" : Date.parse(r.ends_at) <= now.getTime() ? "expired" : "active";
  return { id: r.id, deputy: r.deputy_user, max_cents: r.max_cents, currency: r.currency, starts_at: r.starts_at, ends_at: r.ends_at, terms_sha256: r.terms_sha256, cfo: r.cfo_user, credential_id: r.credential_id, signed_at: r.signed_at, revoked_at: r.revoked_at, status };
}

/** An owner or the CFO, signed in, revokes a delegation for good. */
export async function revokeDelegation(db: TenantDb, caller: Caller | null, id: string, now: Date) {
  if (!caller || caller.kind !== "session" || !caller.user || (caller.role !== "cfo" && caller.role !== "owner")) throw new HeadlessRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, revokes a delegation");
  if (!/^dg_[0-9a-f]{32}$/.test(id)) throw new HeadlessRefused(404, "not_found", "no such delegation");
  const n = await db.change(db.update("headless_delegations", { id, revoked_at: null }, { revoked_at: now.toISOString(), revoked_by: caller.user }));
  if (n !== 1) throw new HeadlessRefused(409, "not_active", "no delegation with that id that is not revoked");
  return { id, status: "revoked" };
}

/**
 * The delegation under which this person may stand in for the CFO's first approval of exactly this amount, or null:
 * this company's (the data layer adds its id), this deputy's, not revoked, started, not ended, the same currency and at
 * most its amount. Read at the moment of the approval, never cached.
 */
export async function deputyCovers(db: TenantDb, user: string, amountCents: number, currency: string, now: Date): Promise<DelegationRow | null> {
  const rows = await db.select<DelegationRow>("headless_delegations", { deputy_user: user, revoked_at: null }, { limit: 50 });
  const at = now.getTime();
  const hit = rows.find((r) => Date.parse(r.starts_at) <= at && at < Date.parse(r.ends_at) && r.currency === currency && Number.isInteger(amountCents) && amountCents > 0 && amountCents <= r.max_cents) ?? null;
  if (!hit) return null;
  // Read again at the moment of approval: the deputy is still in this company and not a viewer, and the CFO who signed
  // is still this company's CFO (not erased, not demoted); otherwise the delegation stands for nothing.
  const people = await db.select<{ id: string; role: string; erased_at: string | null }>("users", { id: { in: [user, hit.cfo_user] } }, { limit: 2 });
  const dep = people.find((p) => p.id === user), cfo = people.find((p) => p.id === hit.cfo_user);
  if (!dep || dep.erased_at || dep.role === "viewer") return null;
  if (!cfo || cfo.erased_at || cfo.role !== "cfo") return null;
  return hit;
}
