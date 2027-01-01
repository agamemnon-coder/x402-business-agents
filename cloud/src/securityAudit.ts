// Which requests are security events, and what each one records (cloud/src/securityLog.ts writes them). Decided once,
// after the answer, from the route's pattern, its status and what the request found out about the caller: so every
// refusal is logged however deep in a route it was decided, and no route can forget to.
//
// - 401: auth.failure (a passkey route: passkey.failure; a platform route: admin.auth_failure; an inbound webhook:
//   webhook.signature_failure). 403: access.denied. 429: rate.limited.
// - A platform admin's request that succeeded: admin.action.
// - The successes that change who can do what (sign-ins, passkeys, keys, people, settings) and bulk reads (exports):
//   their own kinds below. Passkey and key changes are also told to the company's owners: a security event they read in
//   the console (GET /v1/security/events) and an event to the company's alert webhook when one is set.
// - Each read of personal or financial data (ASVS V8.3.5): data.access, with who, which route and from which network;
//   never what was read.
import { alarmsSeen, sendAlarmPushes } from "./alarmPush.js";
import { credentialOf } from "./dpop.js";
import { logEvent } from "./log.js";
import { bump, keyIdOf } from "./auth.js";
import { endAllSessions } from "./sessions.js";
import { windowStart } from "../../src/lib/securityEvents.js";
import type { CloudEnv } from "./app.js";
import { tellEveryOwner } from "./ownerNotice.js";
import { recordSecurityEvent } from "./securityLog.js";
import { alarmRules, type SecurityKind } from "../../src/lib/securityEvents.js";

type CloudEnvLike = Pick<CloudEnv, "sql" | "outbound" | "retryDelayMs" | "waitUntil" | "securityAlarms" | "operatorNtfy" | "operatorSecond" | "plantedTokens" | "honeytokenIds"> & { alerts?: CloudEnv["alerts"] };

/** What a request found out on its way, for its security event: the caller, the platform admin key, and what a route adds. */
export interface Audit {
  /** Turned away by Cloudflare's address limit, before anything else: counted, not written one by one (./securityLog.ts refusedAtEdge). */
  atEdge?: true;
  tenant?: string | null;
  actor?: string | null;
  /** The platform admin key that made the request (its id; "legacy" for the old single token). */
  admin?: string | null;
  /** The admin came in with a code by e-mail (./adminMail.ts): only what that may do. */
  adminByMail?: boolean;
  /** Whether the route needs the platform admin (set from the route table). */
  platform?: boolean;
  detail?: Record<string, unknown>;
  /** A tamper alarm: a pushed record that changed or a broken chain, or the runner newly reporting tampered terms. */
  tamper?: boolean;
  /** The calling key's expiry, for its renewal header (./keyExpiry.ts). */
  keyExpiresAt?: string | null;
  /** Why this event is logged but counted toward no alarm (in its detail as `alarm`); unset for almost every request. */
  noAlarm?: string;
  /** A planted honeytoken's id, when the request carried one (X-PLAN-051). */
  honeytoken?: string;
  /** An approval that was answered (200) and refused: the signature was not a right one of a right key, or anything else. "unread": decided already, so nobody looked at the signature. */
  refused?: "signature" | "other" | "unread";
  /** The person whose own live session made the request (P08-033: only their failures can sign them out). */
  sessionUser?: string | null;
}

/** Failed passkey checks by one person's own session that sign them out everywhere (P08-033), within this window. */
export const AUTO_REVOKE_FAILURES = 5;
export const AUTO_REVOKE_WINDOW_SEC = 15 * 60;

/**
 * A /try test company's own session that expired or whose company was swept (./try/gate.ts): a token this cloud signed
 * itself, which nobody can forge, sent by the page's poller that outlived it (2 Dec). Logged as auth.failure, no alarm.
 */
export const TRY_SESSION_NO_ALARM = "no: a /try test company's own session expired";

/** Successful requests that are security events, by "METHOD pattern". */
export const SECURITY_ROUTES: Record<string, SecurityKind> = {
  "POST /v1/auth/login": "passkey.success",
  "POST /v1/auth/step-up": "passkey.success",
  "POST /v1/engine/proposals/{id}/approve": "passkey.success",
  "POST /v1/auth/guest": "auth.success",
  "POST /v1/auth/enrol": "passkey.enrolled",
  "POST /v1/engine/passkey/finish": "passkey.enrolled",
  "POST /v1/engine/security-key/finish": "passkey.enrolled",
  "DELETE /v1/users/{id}/passkeys/{credential}": "passkey.removed",
  "POST /v1/keys": "key.created",
  "DELETE /v1/keys/{id}": "key.revoked",
  // An auditor's link opens the approvals record to its holder: the owners hear of one made or ended, as of a key.
  "POST /v1/headless/auditor-links": "key.created",
  "POST /v1/headless/auditor-links/{id}/revoke": "key.revoked",
  "POST /v1/claude/connectors": "key.created",
  "DELETE /v1/claude/connectors/{id}": "key.revoked",
  "DELETE /v1/users/{id}/identities/{provider}": "access.change",
  "POST /v1/users": "access.change",
  "POST /v1/users/{id}/enrolment": "access.change",
  "POST /v1/users/{id}/erase": "access.change",
  // 21 Dec 2026 (GDPR Art. 16): an owner's correction of a person's name or e-mail is a change to who is reached.
  "POST /v1/users/{id}/profile": "access.change",
  "POST /v1/users/{id}/deactivate": "access.change",
  "POST /v1/auth/cfo-stop": "access.change",
  "POST /v1/users/{id}/reactivate": "access.change",
  "POST /v1/users/{id}/role": "access.change",
  "GET /v1/access-review.csv": "data.export", "POST /v1/records/proof": "data.export",
  // 21 Dec 2026 (GDPR Arts. 15, 20): a person downloading their own data.
  "GET /v1/me/data": "data.export",
  "GET /v1/users/{id}/data": "data.export",
  "POST /v1/connect/{provider}/finish": "access.change",
  "DELETE /v1/connect/{provider}": "access.change",
  "POST /v1/close": "access.change",
  "POST /v1/offboarding": "access.change",
  "DELETE /v1/sessions/{id}": "access.change",
  // 31 Dec 2026: who can be paid. A supplier that takes a signature is in the approval's own row (signed_for, payees).
  "POST /v1/engine/invoices/{id}/practice-supplier": "access.change",
  "POST /v1/webhook": "policy.change",
  "DELETE /v1/webhook": "policy.change",
  "POST /v1/webhook/secret": "policy.change",
  "POST /v1/headless/channels": "policy.change",
  "POST /v1/headless/channels/{id}/remove": "policy.change",
  "POST /v1/headless/email-senders": "policy.change",
  "POST /v1/headless/email-senders/{id}/remove": "policy.change",
  "POST /v1/security/settings": "policy.change",
  "POST /v1/security/guard/{id}/undo": "policy.change",
  "POST /v1/alerts/targets": "policy.change",
  "DELETE /v1/alerts/targets/{id}": "policy.change",
  "POST /v1/alerts/pending/{id}/confirm": "policy.change",
  "POST /v1/engine/proposals/{id}/release": "policy.change",
  "POST /v1/engine/policy/second-key": "policy.change",
  "POST /v1/engine/emergency-stop": "policy.change",
  "POST /v1/engine/payment-stop": "policy.change",
  "POST /v1/company": "policy.change",
  "POST /v1/company/pages": "policy.change",
  "GET /v1/export": "data.export",
  "POST /v1/export/staged": "data.export",
  "GET /v1/export/csv/{format}/{kind}": "data.export",
  "GET /v1/invoices/{id}/ubl": "data.export",
  "POST /v1/books/files": "data.export",
  "GET /v1/books/files/{n}/file": "data.export",
  "GET /v1/export/download/{id}/{part}": "data.export",
  // Everything in one file: the register, and the engine's whole record (22 Dec 2026; data.access before, see monthlyDigest.ts).
  "GET /v1/transactions/export.csv": "data.export",
  "GET /v1/engine/export": "data.export",
  "GET /v1/engine/export.pdf": "data.export",
  "GET /v1/sandbox/report.pdf": "data.export",
  "GET /v1/sandbox/accountant.pdf": "data.export",
  "GET /v1/sandbox/time.pdf": "data.export",
  "GET /v1/sandbox/end.pdf": "data.export",
  "GET /v1/incident/{id}/register.csv": "data.export",
  ...Object.fromEntries([
    "/v1/users", "/v1/users/{id}/passkeys", "/v1/vendors", "/v1/invoices", "/v1/invoices/{id}", "/v1/invoices/{id}/document", "/v1/payments",
    "/v1/transactions", "/v1/transactions/{id}", "/v1/ledger/entries", "/v1/reports/{name}",
    "/v1/books/bookings", "/v1/books/invoices/{id}/journal", "/v1/documents/{sha256}", "/v1/mail", "/v1/mail/{id}/raw", "/v1/mail/mailbox/{id}", "/v1/mail/no-invoice", "/v1/mail/{id}/summary",
    "/v1/engine/invoices", "/v1/engine/suppliers", "/v1/engine/vault", "/v1/engine/vault/file", "/v1/engine/proposals/{id}/dossier",
    "/v1/engine/purchase-orders", "/v1/engine/stopped-files", "/v1/engine/bill-calls", "/v1/engine/bill-calls/{id}", "/v1/engine/bill-calls/{id}/withdrawal", "/v1/engine/bill-calls/{id}/statement", "/v1/engine/approval-log",
    "/v1/incidents", "/v1/statements/{id}",
  ].map((p) => [`GET ${p}`, "data.access" as const])),
  // A Claude connector's tools read the same records (cloud/src/claude/).
  "POST /mcp": "data.access",
};

/** Routes whose 401 is a passkey that did not verify, and inbound webhooks whose 401 is a bad signature. */
const PASSKEY_ROUTES = new Set(["POST /v1/auth/login", "POST /v1/auth/cfo-stop", "POST /v1/its-me/answer/{id}", "POST /v1/auth/enrol", "POST /v1/auth/step-up", "POST /v1/engine/proposals/{id}/approve", "POST /v1/engine/proposals/{id}/lines/{line}/remove", "POST /v1/engine/passkey/finish", "POST /v1/engine/security-key/finish"]);
const WEBHOOK_ROUTES = new Set(["POST /v1/airwallex/webhook", "POST /v1/connect/airwallex/webhook"]);
/** Told to the company's owners (ASVS V2.2.3, V2.5.5): a passkey or a key added or taken away. */
const TOLD_TO_OWNERS = new Set<SecurityKind>(["passkey.enrolled", "passkey.removed", "key.created", "key.revoked"]);
/** Routes that tell every owner themselves, with what changed (cloud/src/engine/routes.ts): not told twice here. */
const TELLS_ITSELF = new Set(["POST /v1/engine/passkey/finish", "POST /v1/engine/security-key/finish",
  // An auditor's link is no API key: owners are told of it in its own words (./headless/routes.ts).
  "POST /v1/headless/auditor-links", "POST /v1/headless/auditor-links/{id}/revoke"]);

/** The same for the routes a host adds to these, which are not on the API's own list: the tab in Teams, the pane in Office and the proof of a payment, on Azure (cloud/node-host/azure/). */
const HOST_ROUTES: Record<string, SecurityKind> = { "GET /v1/teams/mine": "data.access", "GET /v1/teams/mine/{id}": "data.access",
  "GET /v1/teams/outlook/open": "data.access", "GET /v1/teams/outlook/cells": "data.access", "GET /v1/teams/outlook/letters": "data.access", "GET /v1/teams/outlook/month": "data.access", "POST /v1/teams/outlook/statement": "data.access",
  "GET /v1/evidence-ledger/{id}/proof": "data.access" };

/** What kind of token a request carried (never the token): for an auth failure. */
function tokenKind(authorization: string | null): string {
  const t = credentialOf(authorization).token;
  if (!t) return authorization ? "malformed" : "none";
  return t.startsWith("pck_") ? "api_key" : t.startsWith("pcs.") ? "session" : t.startsWith("pca.") ? "access_token" : t.startsWith("pak_") ? "admin_key" : "other";
}

/** The kind of security event a request is, or null. */
export function securityKindOf(method: string, pattern: string, status: number, audit: Audit): SecurityKind | null {
  const key = `${method} ${pattern}`;
  if (audit.tamper) return "tamper.alarm";
  if (audit.honeytoken) return "honeytoken.used";
  if (status === 401) return audit.platform ? "admin.auth_failure" : WEBHOOK_ROUTES.has(key) ? "webhook.signature_failure" : PASSKEY_ROUTES.has(key) ? "passkey.failure" : "auth.failure";
  if (status === 403) return PASSKEY_ROUTES.has(key) && /passkey|signature|assertion/i.test(String(audit.detail?.reason ?? "")) ? "passkey.failure" : "access.denied";
  if (status === 429) return "rate.limited";
  // An API key's proposal (./pendingChanges.ts, A4f): nothing changed yet, so not the route's own kind (a key created,
  // a person added); the route's kind is recorded when an owner confirms it.
  if (status === 202 && typeof audit.detail?.pending_change === "string" && typeof audit.detail?.proposed === "string") return "access.change";
  if (status === 200 && audit.refused === "unread") return null;
  if (status === 200 && audit.refused) return audit.refused === "signature" ? "passkey.failure" : "access.denied";
  if (status >= 200 && status < 300) return audit.platform ? "admin.action" : SECURITY_ROUTES[key] ?? HOST_ROUTES[key] ?? null;
  return null;
}

/** Records the request's security event, if it is one; never throws. */
export async function auditRequest(env: CloudEnvLike, req: Request, res: Response, pattern: string, audit: Audit, now: Date, times = 1): Promise<void> {
  // A platform admin signed in with their passkey: the alarms on their phone have been seen (./alarmPush.ts). The answer
  // names the admin the passkey belongs to; the request cannot.
  if (req.method === "POST" && pattern === "/v1/admin/signin" && res.status === 200) {
    const admin = await res.clone().json().then((b: unknown) => (b as { admin?: unknown } | null)?.admin, () => null);
    if (typeof admin === "string" && admin) await alarmsSeen(env.sql, admin, now);
  }
  const kind = securityKindOf(req.method, pattern, res.status, audit);
  if (!kind) return;
  // Claude's connector first asks /mcp without a token to learn where to sign in: that is the protocol, not a failure.
  if (kind === "auth.failure" && (pattern === "/mcp" || pattern === "/mcp/airwallex") && !req.headers.get("authorization")) return;
  const detail: Record<string, unknown> = { method: req.method, ...(audit.detail ?? {}) };
  // P20-002: the id the response and the request line carry (./app.ts withRequestId), so one request is found in all three.
  const requestId = res.headers.get("x-request-id");
  if (requestId) detail.request_id = requestId.slice(0, 64);
  if (audit.honeytoken) detail.honeytoken_id = audit.honeytoken;
  // Where a passkey was used or added, by country only (Cloudflare's cf-ipcountry; never more than the address already
  // logged): what Sentinel Guard's impossible-travel detector reads (src/guard/detectors.ts, 21 Dec 2026).
  // Since 24 Dec 2026 also where an API key read or exported from: a key used from two countries is an early sign of a
  // leak (src/breach/signs.ts). The country only, and never of a person's own reading.
  const byKey = (kind === "data.access" || kind === "data.export") && /^k[A-Za-z0-9]{12}$/.test(audit.actor ?? "");
  if (kind === "passkey.success" || kind === "passkey.enrolled" || byKey) {
    const cc = req.headers.get("cf-ipcountry");
    if (cc && /^[A-Z]{2}$/.test(cc) && cc !== "XX" && cc !== "T1") detail.country = cc;
  }
  if (kind.endsWith("failure") || kind === "access.denied" || kind === "rate.limited") {
    detail.credential_kind = tokenKind(req.headers.get("authorization"));
    const keyId = keyIdOf(credentialOf(req.headers.get("authorization")).token);
    if (keyId) detail.key_id = keyId;
    try { const body = await res.clone().json() as { error?: unknown; code?: unknown }; if (typeof body.error === "string") detail.reason = body.error; } catch { /* not JSON */ }
  }
  const actor = audit.admin ? `platform:${audit.admin}` : audit.actor ?? null;
  // An id of the reserved shape that the operator did plant (HONEYTOKEN_IDS) is told apart from a made-up one.
  const planted = audit.honeytoken && (env.honeytokenIds ?? "").split(/[\s,]+/).includes(audit.honeytoken) ? audit.honeytoken : null;
  if (planted) detail.planted = true;
  const event = { kind, tenant: audit.tenant ?? null, actor, ip: req.headers.get("cf-connecting-ip"), route: `${req.method} ${pattern}`, status: res.status, detail, times,
    // Only a key the owner planted, by their own list, reaches their phone.
    ...(audit.honeytoken && !(env.plantedTokens ?? "").split(/[\s,]+/).includes(audit.honeytoken) ? { quiet: true } : {}), ...(planted ? { planted } : {}) };
  if (audit.honeytoken && !env.plantedTokens?.trim()) logEvent("error", "alarm_push_off", { rule: "honeytoken", note: "no push was sent: PLANTED_HONEYTOKENS lists no planted key" }, now);
  if (audit.noAlarm) detail.alarm = audit.noAlarm;
  const work = (async () => {
    await recordSecurityEvent(env.sql, event, now, audit.noAlarm ? [] : alarmRules(env.securityAlarms));
    if (kind === "tamper.alarm" || kind === "honeytoken.used" || kind === "admin.action") await sendAlarmPushes(env, now);
    if (TOLD_TO_OWNERS.has(kind) && audit.tenant && !TELLS_ITSELF.has(`${req.method} ${pattern}`)) await tellOwners(env, audit.tenant, kind, actor, pattern, audit.detail, now);
    if (kind === "passkey.failure" && audit.tenant && audit.sessionUser) await autoRevoke(env, audit.tenant, audit.sessionUser, now);
  })();
  if (env.waitUntil) env.waitUntil(work); else await work;
}

/**
 * A passkey or key change, told to every owner of the company (./ownerNotice.ts): a security event in the console, the
 * alert webhook if set, and an e-mail to each owner with an address when the alert e-mail provider is set.
 */
async function tellOwners(env: CloudEnvLike, tenantId: string, kind: SecurityKind, actor: string | null, pattern: string, detail: Record<string, unknown> | undefined, now: Date): Promise<void> {
  // ids, and the change a key proposed (A4f); person: whose passkey it was, so they are told too when not an owner.
  const ids = Object.fromEntries(["credential_id", "key_id", "enrolment_id", "pending_change"].filter((k) => typeof detail?.[k] === "string").map((k) => [k, String(detail![k]).slice(0, 40)]));
  // The person whose passkey it was (ASVS V2.5.5): named by the route (detail.person), or, for a new passkey, whoever
  // enrolled it.
  const person = typeof detail?.person === "string" ? detail.person : kind === "passkey.enrolled" && actor && !actor.startsWith("platform:") ? actor : null;
  // A removed passkey's event names whose it was: ./deciders.ts counts who could still look within the last day.
  await tellEveryOwner(env, tenantId, { kind, actor: actor ?? "unknown", detail: { route: pattern, ...ids, ...(kind === "passkey.removed" && person ? { person } : {}) }, hook: `security.${kind}`, person }, now);
}

/**
 * P08-033: a person whose own session keeps failing passkey checks (AUTO_REVOKE_FAILURES within AUTO_REVOKE_WINDOW_SEC)
 * is signed out everywhere at once, and every owner is told. A failure without that person's session (a sign-in in
 * their name) never counts, so no one can sign another out by failing.
 */
async function autoRevoke(env: CloudEnvLike, tenantId: string, userId: string, now: Date): Promise<void> {
  const n = await bump(env.sql, `autorevoke:${tenantId}:${userId}`, windowStart(now, AUTO_REVOKE_WINDOW_SEC), 1);
  if (n !== AUTO_REVOKE_FAILURES) return;
  await endAllSessions(env.sql, tenantId, userId, now);
  await tellEveryOwner(env, tenantId, { kind: "security.sessions_ended", actor: "purser", detail: { person: userId, reason: "passkey_failures", failures: String(AUTO_REVOKE_FAILURES), window_minutes: String(AUTO_REVOKE_WINDOW_SEC / 60) }, hook: "security.sessions_ended", person: userId }, now);
}
