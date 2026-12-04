// Step-up for sensitive settings (13 Nov, zero-trust hardening of the console), an owner's choice: OFF by default
// (Max's decision of 13 Nov: signing in is already a passkey, so the sign-in itself is the strong factor). Switched on
// in Settings, Security ("Ask again before sensitive changes"), it guards against a stolen session: a session is a
// bearer token that lives 15 minutes in the browser tab, and a stolen one could change who hears about payments, make a
// connector token, add a person or a key. With it on, on the routes listed here a session must also show a FRESH
// passkey check: either it was
// signed in with the passkey less than five minutes ago, or it carries a step-up token from a passkey assertion made
// less than five minutes ago. The step-up token is bound to the session it was made for (the hash of that session
// token, the person and the company): copied next to any other session it is refused, and it ends with its session.
//
// Keys are not people and cannot make a passkey assertion: on a step-up route an admin key keeps working as before
// (it is scoped, expiring, revocable and logged), except on the SESSION_ONLY routes, which only a signed-in owner may
// call (who hears about payments is a person's decision). test/cloud-step-up.test.ts and test/cloud-route-auth.test.ts
// hold the lists to the route table.

import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import { signInChallengeOf } from "../../src/lib/challengeDomain.js";
import { AuthError, SESSION_TTL_MS, type Caller } from "./auth.js";
import { hmacB64u, sha256Hex, signedPayload, toB64u } from "./crypto.js";
import { randomToken } from "./crypto.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** How long a passkey check counts for sensitive settings: a sign-in, or a step-up. */
export const STEP_UP_TTL_MS = 5 * 60 * 1000;
export const STEP_UP_HEADER = "x-purser-step-up";

/**
 * Sensitive settings: alert targets, the signed webhook, connector tokens (Claude and OAuth connections), API keys, team
 * members and their passkeys, the approval passkey, the company's export, closing and offboarding, its Airwallex account and onboarding link, and its name
 * and language. "METHOD path" as in the route table.
 * Spending limits are not set in Purser Cloud (they live in the CFO's policy on the runner, changed with the CFO's own
 * passkey there): when a route that changes a limit is added here, it belongs on this list.
 */
export const STEP_UP_ROUTES: ReadonlySet<string> = new Set([
  "POST /v1/alerts/targets", "DELETE /v1/alerts/targets/{id}",
  "POST /v1/chat-hooks/{product}", "DELETE /v1/chat-hooks/{product}",
  "POST /v1/webhook", "DELETE /v1/webhook",
  "POST /v1/evidence-sink", "DELETE /v1/evidence-sink",
  // The company's own key (./tenantKeys.ts, 4 Dec): which key seals every secret Purser keeps for it.
  "POST /v1/security/customer-key", "POST /v1/security/customer-key/check",
  // A lost laptop (./deviceLost.ts): revoking its notary and vault keys; the report itself carries the owner's passkey.
  "POST /v1/security/devices/lost/challenge", "POST /v1/security/devices/lost",
  "POST /v1/claude/connectors", "DELETE /v1/claude/connectors/{id}",
  "POST /v1/connect/{provider}/start", "DELETE /v1/connect/{provider}",
  "POST /v1/keys", "DELETE /v1/keys/{id}", "POST /v1/security/posture-keys", "POST /v1/security/device-attest-keys",
  "POST /v1/users", "POST /v1/users/{id}/enrolment", "DELETE /v1/users/{id}/passkeys/{credential}", "POST /v1/users/{id}/erase",
  "POST /v1/export/staged", "POST /v1/close", "POST /v1/offboarding",
  "POST /v1/airwallex/account", "POST /v1/airwallex/onboarding-link", "POST /v1/company",
  "POST /v1/engine/security-key/start", "POST /v1/engine/security-key/finish",
  // The approval passkey itself: enrolling one replaces the person's earlier one (security review, 16 Nov).
  "POST /v1/engine/passkey/start", "POST /v1/engine/passkey/finish",
  // The runner's post-quantum sync proof (./syncChannel.ts, 4 Dec): pinning a runner's key to a sync key, and requiring
  // the proof or not (stopping it also needs a fresh passkey assertion in the route itself, whatever this setting says).
  "POST /v1/keys/{id}/pq-channel", "POST /v1/security/sync-pq",
]);
/**
 * Who hears about payments (security review item 1, 30 Nov): alert targets, chat hooks, the signed webhook, the
 * step-up setting itself and a second owner's confirmation of a waiting target. A session needs a fresh passkey
 * ASSERTION here (a step-up token), always: the five minutes after sign-in do not count, since a stolen session is
 * itself a fresh sign-in. (An admin key may still set the webhook: keys are scoped, expiring and logged; the change is
 * told to every owner and waits out its activation, ./activation.ts.)
 */
export const ASSERTION_ROUTES: ReadonlySet<string> = new Set(["POST /v1/alerts/targets", "DELETE /v1/alerts/targets/{id}", "POST /v1/chat-hooks/{product}", "DELETE /v1/chat-hooks/{product}",
  "POST /v1/webhook", "DELETE /v1/webhook", "POST /v1/security/settings", "POST /v1/alerts/pending/{id}/confirm", "POST /v1/evidence-sink", "DELETE /v1/evidence-sink",
  "POST /v1/security/customer-key",
  // Sentinel Guard (./guard.ts): undoing what it did is a person's, with a fresh passkey assertion.
  "POST /v1/security/guard/{id}/undo",
  // A Sentinel posture key for the workstation's Cloud app (./auth.ts POSTURE_KEY_PURPOSE): an owner's, with a fresh assertion.
  "POST /v1/security/posture-keys",
  // A laptop's device-attest key (./auth.ts DEVICE_ATTEST_PREFIX): an owner's, with a fresh assertion.
  "POST /v1/security/device-attest-keys"]);
/** Step-up routes a key may not call at all: a signed-in owner only. */
export const SESSION_ONLY_ROUTES: ReadonlySet<string> = new Set(["POST /v1/alerts/targets", "DELETE /v1/alerts/targets/{id}", "POST /v1/chat-hooks/{product}", "DELETE /v1/chat-hooks/{product}", "POST /v1/security/settings", "POST /v1/offboarding", "POST /v1/alerts/pending/{id}/confirm", "POST /v1/evidence-sink", "DELETE /v1/evidence-sink", "POST /v1/security/customer-key", "POST /v1/security/guard/{id}/undo", "POST /v1/security/posture-keys", "POST /v1/security/device-attest-keys"]);
/** Routes that need a fresh passkey check whatever the setting says: the setting itself, offboarding the company, and who hears about payments. */
export const ALWAYS_STEP_UP_ROUTES: ReadonlySet<string> = new Set(["POST /v1/security/settings", "POST /v1/offboarding", ...ASSERTION_ROUTES]);

/** Whether the company asks for the passkey again before sensitive changes (off unless an owner switched it on). */
export async function stepUpOn(sql: Sql, tenantId: string): Promise<boolean> {
  const r = await new TenantDb(sql, tenantId).one<{ step_up: number }>("security_settings", { id: "main" });
  return r?.step_up === 1;
}

/** An owner switches it on or off; the change is a security event. */
export async function setStepUp(sql: Sql, tenantId: string, on: boolean, by: string, now: Date): Promise<{ step_up: boolean }> {
  const db = new TenantDb(sql, tenantId);
  const iso = now.toISOString();
  const had = await db.one("security_settings", { id: "main" });
  await db.apply([
    had ? db.update("security_settings", { id: "main" }, { step_up: on ? 1 : 0, updated_at: iso, updated_by: by }) : db.insert("security_settings", { id: "main", step_up: on ? 1 : 0, updated_at: iso, updated_by: by }),
    db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: iso, kind: on ? "security.step_up_on" : "security.step_up_off", actor: by, detail_json: JSON.stringify({ setting: "Ask again before sensitive changes", on }) }),
  ]);
  return { step_up: on };
}

export class StepUpRequired extends Error {
  readonly code = "step_up_required";
  constructor() { super("this setting needs a fresh passkey check: confirm with your passkey (Face ID), then send it again with the step-up token"); }
}

const bearer = (authorization: string | null) => /^Bearer (\S+)$/.exec(authorization ?? "")?.[1] ?? "";
const bindingOf = async (session: string) => (await sha256Hex(`purser-step-up|${session}`)).slice(0, 43);

/** When a session token was issued (its expiry less the session's life); null for anything that is not one. */
export async function sessionIssuedAt(secret: string, token: string): Promise<number | null> {
  if (!token.startsWith("pcs.")) return null;
  const p = await signedPayload(secret, "pcs", token, Infinity) as { exp?: unknown; m?: unknown } | null;
  // A session signed in with Google, Microsoft or Apple was no passkey check (cloud/src/oidc.ts).
  if (p && p.m !== undefined) return null;
  return p && typeof p.exp === "number" ? p.exp - SESSION_TTL_MS : null;
}

/** A step-up token for this session, after a passkey assertion: five minutes, this session only. */
export async function stepUpToken(secret: string, session: string, caller: Caller, now: Date): Promise<{ token: string; expires_at: string }> {
  const exp = now.getTime() + STEP_UP_TTL_MS;
  const body = toB64u(new TextEncoder().encode(JSON.stringify({ t: caller.tenantId, u: caller.principal, s: await bindingOf(session), exp })));
  return { token: `pcu.${body}.${await hmacB64u(`step-up:${secret}`, body)}`, expires_at: new Date(exp).toISOString() };
}

/**
 * Whether this session's last passkey check is fresh: a sign-in, or a step-up token bound to it, under five minutes old.
 * `{ signIn: false }`: only a step-up token counts (ASSERTION_ROUTES).
 */
export async function freshPasskey(secret: string, req: Request, caller: Caller, now: Date, o: { signIn?: boolean } = {}): Promise<boolean> {
  if (caller.kind !== "session") return false;
  const session = bearer(req.headers.get("authorization"));
  const issued = o.signIn === false ? null : await sessionIssuedAt(secret, session);
  if (issued !== null && issued <= now.getTime() && now.getTime() - issued < STEP_UP_TTL_MS) return true;
  const up = req.headers.get(STEP_UP_HEADER) ?? "";
  if (!up.startsWith("pcu.") || up.length > 1000) return false;
  const p = await signedPayload(`step-up:${secret}`, "pcu", up, Infinity) as { t?: unknown; u?: unknown; s?: unknown; exp?: unknown } | null;
  if (!p || typeof p.exp !== "number" || p.exp <= now.getTime() || p.exp - now.getTime() > STEP_UP_TTL_MS) return false;
  return p.t === caller.tenantId && p.u === caller.principal && p.s === (await bindingOf(session));
}

/**
 * The gate the router runs on a step-up route, after the route's scope check. A key never calls a session-only route;
 * a session needs a fresh passkey check on the setting itself always, and on the other sensitive routes when the
 * company switched "Ask again before sensitive changes" on.
 */
export async function requireStepUp(sql: Sql, secret: string, routeKey: string, req: Request, caller: Caller, now: Date): Promise<void> {
  const always = ALWAYS_STEP_UP_ROUTES.has(routeKey);
  if (!STEP_UP_ROUTES.has(routeKey) && !always) return;
  if (caller.kind === "key") {
    if (SESSION_ONLY_ROUTES.has(routeKey)) throw new AuthError(403, "only a signed-in owner changes this, with their passkey; a key cannot");
    return;
  }
  if (!always && !(await stepUpOn(sql, caller.tenantId))) return;
  if (!(await freshPasskey(secret, req, caller, now, { signIn: !ASSERTION_ROUTES.has(routeKey) }))) throw new StepUpRequired();
}

/**
 * The passkey check behind a step-up: the signed-in person's own passkey signs a challenge the company issued (used once,
 * five minutes). A passkey of anyone else in the company is refused.
 */
export async function stepUpAssertion(sql: Sql, a: { caller: Caller; challengeId: string; credentialId: string; assertion: AssertionB64; rpId: string; origin: string; now: Date }): Promise<void> {
  if (a.caller.kind !== "session") throw new AuthError(403, "a step-up is a signed-in person's passkey check; a key has none");
  const iso = a.now.toISOString();
  // Only a step-up challenge ("u…", cloud/src/auth.ts newChallenge): a sign-in challenge is never taken here.
  if (!a.challengeId.startsWith("u")) throw new AuthError(401, "the passkey challenge is unknown, used or expired");
  const taken = await sql.run("UPDATE challenges SET used_at = ? WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND expires_at > ?", [iso, a.challengeId, a.caller.tenantId, iso]);
  if (taken.changes !== 1) throw new AuthError(401, "the passkey challenge is unknown, used or expired");
  const ch = (await sql.first<{ challenge: string }>("SELECT challenge FROM challenges WHERE id = ? AND tenant_id = ?", [a.challengeId, a.caller.tenantId]))!;
  const db = new TenantDb(sql, a.caller.tenantId);
  const cred = await db.one<{ user_id: string; x: string; y: string; counter: number }>("credentials", { credential_id: a.credentialId });
  if (!cred || cred.user_id !== a.caller.principal) throw new AuthError(403, "a step-up needs your own passkey");
// The passkey signs SHA-256("purser/signin/v1" ‖ the challenge issued), derived by the page (30 Nov): never the issued
  // bytes as is, so a sign-in is never an approval and no approval (whose challenge carries the approval tag) signs in.
  const v = await verifyAssertion(a.assertion, { x: cred.x, y: cred.y }, { challenge: await signInChallengeOf(ch.challenge), origin: a.origin, rpId: a.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new AuthError(401, `the passkey check failed (${v.why})`);
  await db.apply([db.update("credentials", { credential_id: a.credentialId, counter: { op: "<=", v: v.counter } }, { counter: v.counter })]);
}
