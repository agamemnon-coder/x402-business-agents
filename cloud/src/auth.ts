// Who is calling, and what they may do. Systems use API keys (shown once, stored as a SHA-256 hash, scoped,
// revocable, expiring); people sign in with a passkey and get a short session token. The platform admin token (a Worker
// secret) only creates tenants. Every check fails closed.

import { ownersWait } from "./cfoGone.js";
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import { signInChallengeOf } from "../../src/lib/challengeDomain.js";
import { cryptoRefusal } from "../../src/config/cryptoAgility.js";
import { hmacB64u, randomToken, sameString, sha256Hex, signedPayload, toB64u } from "./crypto.js";
import { offeredFor, takeRenewal } from "./keyRenewal.js";
import { edgeKey } from "./netKey.js";
import type { Sql } from "./store.js";
import { endAllSessions, endSession, recordSession, touchSession } from "./sessions.js";
import { idleWithin, securityChoices } from "./securityChoices.js";
import { signedByEnded, TenantDb, WriteConflict, type Stmt } from "./tenant.js";
import { isDeactivated, noteSignIn } from "./people.js";

/**
 * What a caller may do. "propose" (19 Nov, integrations): file an invoice's payment for the CFO's approval and nothing
 * more, for an agent or an integration that should not hold "admin"; "admin" covers it. "approve" (20 Nov, review
 * finding 5): approve or reject payments with one's own approval passkey, enrol that passkey, and use the signing
 * views; a signed-in person's only, never a key's (SCOPES below is what a key may hold). "admin" does not cover it:
 * the role matrix is docs/security/roles.md. "ap" (30 Nov, the AP clerk): upload supplier invoices and work the held ones
 * (notes, a supplier call-back asked for, a call-back on a number on file recorded); never approve, sign, pay, or change
 * policy, payees or alert targets. A signed-in person's only (a clerk's session); "admin" covers it, as it covers
 * "propose", so an owner and an admin key upload as before. "books" (22 Dec, "Change booking"): the account, the cost
 * centre and the VAT code of a bill, and the company's own list of those codes (./bookRoutes.ts); nothing else: no
 * amount, no payee, no approval, no payment. A signed-in person's only: an owner, the accountant or the AP clerk.
 */
export type Scope = "read" | "sync" | "admin" | "propose" | "approve" | "ap" | "books";
/**
 * A Claude connector token (cloud/src/claude/): an API key with the read scope that works at /mcp only. 'claude' reads;
 * 'claude-propose' also files an invoice's payment for the CFO's approval, which only the CFO's passkey (Face ID) can
 * give. 'claude-submit' (the pilot sandbox, 10 Dec 2026): a sandbox company's own AI submits test invoices into its
 * inbox (submit_invoice at /mcp, or POST /v1/ai/invoices as an OpenAPI action) and reads how one stands; it never
 * proposes, approves or pays. 'claude-demo' is the demo company's public token (no key row).
 */
export type ConnectorPurpose = "claude" | "claude-propose" | "claude-submit";
/**
 * A Sentinel posture key (4 Dec): the workstation's Purser Cloud app shows Purser Sentinel's scores with it. An API key
 * with the read scope that reads GET /v1/security/posture/device and nothing else (POSTURE_KEY_ROUTES; cloud/src/app.ts
 * refuses it every other route before the route's own check), for its own company only. Made only by a signed-in owner
 * after a fresh passkey assertion; revoked like any key (DELETE /v1/keys/{id}).
 */
export const POSTURE_KEY_PURPOSE = "sentinel-posture";
/** The only routes a Sentinel posture key may call ("METHOD path" as in the route table). */
export const POSTURE_KEY_ROUTES: ReadonlySet<string> = new Set(["GET /v1/security/posture/device"]);
/** A posture key lives at most this long: the device asks its owner for a new one. */
export const POSTURE_KEY_MAX_DAYS = 90;
/**
 * An external auditor key (P14-023, 11 Dec 2026): an owner gives an outside reviewer read-only access that ends by
 * itself. The read scope; the /v1 read API's GETs only (cloud/src/app.ts refuses it every other route before the
 * route's own check), for its own company only; at most AUDITOR_KEY_MAX_DAYS. Made only by a signed-in owner after a
 * fresh passkey assertion, every owner told; revoked like any key (DELETE /v1/keys/{id}).
 */
export const AUDITOR_KEY_PURPOSE = "auditor";
/** An auditor key lives at most this long: the owner makes the reviewer a new one. */
export const AUDITOR_KEY_MAX_DAYS = 30;
/**
 * A device-attest key (4 Dec, money-path review finding 4): the key a Purser OS laptop's attestation timer runs with.
 * Bound to ONE device (its purpose is "device-attest:<device>"), with the read scope, it calls only that device's
 * attest-nonce and attest routes (DEVICE_ATTEST_ROUTES; cloud/src/app.ts refuses it every other route, and every other
 * device, before the route's own check), and those routes take no other caller: not an admin key, not a session. Made
 * only by a signed-in owner after a fresh passkey assertion, never for a device reported lost; a lost-laptop report for
 * its device revokes it (cloud/src/deviceLost.ts); revoked like any key (DELETE /v1/keys/{id}).
 */
export const DEVICE_ATTEST_PREFIX = "device-attest:";
export type DeviceAttestPurpose = `device-attest:${string}`;
/** The only routes a device-attest key may call, and only with its own device in the path ("METHOD path"). */
export const DEVICE_ATTEST_ROUTES: ReadonlySet<string> = new Set(["POST /v1/engine/notary/devices/{device}/nonce", "POST /v1/engine/notary/devices/{device}/attest"]);
/** A device-attest key lives at most this long: the owner makes the laptop a new one. */
export const DEVICE_ATTEST_KEY_MAX_DAYS = 90;
/** A device name as the engine's attestation feed takes it (src/notary/deviceFeed.ts). */
export const DEVICE_NAME = /^[a-z0-9-]{1,64}$/;
/** The device a device-attest key is bound to, or null for any other caller. */
export const deviceOfAttestKey = (purpose: string | null | undefined): string | null => {
  if (!purpose?.startsWith(DEVICE_ATTEST_PREFIX)) return null;
  const d = purpose.slice(DEVICE_ATTEST_PREFIX.length);
  return DEVICE_NAME.test(d) ? d : null;
};
/**
 * A laptop's reading key (X-591-119, 25 Dec 2026): what a Purser OS laptop's desk reads Purser Cloud with, the money
 * agents' decisions and the payments that wait. Bound to ONE device (its purpose is "device-read:<device>"), with the
 * read scope, it calls the MCP server's reading tools (POST /mcp, never the tools that propose, never /mcp/headless or
 * /mcp/airwallex), a payment request's exact terms, to show them beside the phone that signs, the last
 * attestation of its own device, and the pilot's progress (DEVICE_READ_ROUTES; cloud/src/app.ts refuses it every other route before
 * the route's own check), for its own company only. It can never approve, pay, propose or change anything. Made only by
 * a signed-in owner after a fresh passkey assertion, never for a device reported lost; a lost-laptop report for its
 * device revokes it (cloud/src/deviceLost.ts); revoked like any key (DELETE /v1/keys/{id}).
 */
export const DEVICE_READ_PREFIX = "device-read:";
export type DeviceReadPurpose = `device-read:${string}`;
/** The only routes a laptop's reading key may call ("METHOD path"). */
export const DEVICE_READ_ROUTES: ReadonlySet<string> = new Set(["POST /mcp", "GET /v1/pilot/progress", "GET /v1/engine/proposals/{id}/terms", "GET /v1/security/device-attestation"]);
/** A laptop's reading key lives at most this long: the owner makes the laptop a new one. */
export const DEVICE_READ_KEY_MAX_DAYS = 90;
/** The device a laptop's reading key is bound to, or null for any other caller. */
export const deviceOfReadKey = (purpose: string | null | undefined): string | null => {
  const d = purpose?.startsWith(DEVICE_READ_PREFIX) ? purpose.slice(DEVICE_READ_PREFIX.length) : "";
  return DEVICE_NAME.test(d) ? d : null;
};
export const isDeviceReadKey = (purpose: string | null | undefined): boolean => purpose?.startsWith(DEVICE_READ_PREFIX) === true;
/**
 * A supplier's agent key (21 Dec 2026, A2A for pilots; cloud/src/a2aCounterparty.ts, docs/integrations/a2a.md): another
 * company's agent, the supplier's, talks to this company's Purser over A2A. Bound to ONE supplier of ONE company (its
 * purpose is "a2a-supplier:<binding>", the SHA-256 of the supplier's exact name in NFC), with the read scope, it calls POST
 * /v1/a2a and nothing else (A2A_SUPPLIER_ROUTES; cloud/src/app.ts refuses it every other route before the route's own
 * check), and that route takes no other caller. It files that supplier's own invoices into the company's inbox (test
 * IBANs, a sandbox or pilot company) and reads how those stand, never another supplier's; it never proposes, approves or
 * pays. Made only by a signed-in owner after a fresh passkey assertion; revoked like any key (DELETE /v1/keys/{id}).
 */
export const A2A_SUPPLIER_PREFIX = "a2a-supplier:";
export type A2aSupplierPurpose = `a2a-supplier:${string}`;
/** The only routes a supplier's agent key may call ("METHOD path"). */
export const A2A_SUPPLIER_ROUTES: ReadonlySet<string> = new Set(["POST /v1/a2a"]);
/** A supplier's agent key lives at most this long: the company makes the supplier a new one. */
export const A2A_SUPPLIER_KEY_MAX_DAYS = 90;
/** A supplier binding: SHA-256 (hex) of the supplier's exact name in NFC (a2aCounterparty.ts supplierBinding); never a lossy slug. */
export const SUPPLIER_BINDING = /^[0-9a-f]{64}$/;
/** The supplier a supplier's agent key is bound to, or null for any other caller. */
export const supplierOfA2aKey = (purpose: string | null | undefined): string | null => {
  if (!purpose?.startsWith(A2A_SUPPLIER_PREFIX)) return null;
  const s = purpose.slice(A2A_SUPPLIER_PREFIX.length);
  return SUPPLIER_BINDING.test(s) ? s : null;
};
/**
 * A flow key (31 Dec 2026, docs/integrations/power-automate.md): what a company's flow in Microsoft Power Automate, or
 * another no-code tool, calls Purser with. The read scope and four routes, FLOW_KEY_ROUTES (./flow.ts): which payments
 * wait for a signature, which invoices are held, what is open, and handing in a file. cloud/src/app.ts refuses it every
 * other route before the route's own check, and those four take no other caller; for its own company only. It can never
 * approve, sign, pay, propose, release what is held, or read or change a setting, a supplier, an account or a key.
 * Narrower than the read key a no-code tool had until now, which reads the whole company, its documents and its books.
 * Made only by a signed-in owner after a fresh passkey assertion, every owner told; revoked like any key (DELETE /v1/keys/{id}).
 */
export const FLOW_KEY_PURPOSE = "flow";
/** The only routes a flow key may call, and only a flow key calls them ("METHOD path"). */
export const FLOW_KEY_ROUTES: ReadonlySet<string> = new Set(["GET /v1/flow/waiting", "GET /v1/flow/held", "GET /v1/flow/open", "POST /v1/flow/documents"]);
/** A flow key lives at most this long, 90 days unless its owner says otherwise: as an ordinary key, which may do more. */
export const FLOW_KEY_MAX_DAYS = 365;
export const isConnector = (purpose: string | null | undefined): boolean => purpose === "claude" || purpose === "claude-propose" || purpose === "claude-submit" || purpose === "claude-demo";
/** The demo company's connector token: public on purpose (read only, made-up data); kept apart from guest.ts so auth needs no seed. */
export const DEMO_CONNECTOR_TOKEN = "purser-demo-read-only";
export const DEMO_CONNECTOR_TENANT = "t_demo_company";
/**
 * The demo company's public read-only API key (30 Nov): public on purpose, so the SDK quickstart runs as pasted against
 * the public demo. Made-up data, no key row. It reads through the /v1 read API only, GET, under its own limit per
 * address (DEMO_API_PER_MINUTE; cloud/src/app.ts); never a write, a payment, the engine, the platform's routes or /mcp.
 */
export const DEMO_API_KEY = "purser-demo-api-read-only";
export const DEMO_API_PURPOSE = "demo-api";
/** Requests per minute the public demo key may make from one address. */
export const DEMO_API_PER_MINUTE = 30;
export type Role = "owner" | "cfo" | "accountant" | "viewer" | "clerk";
export const ROLES: Role[] = ["owner", "cfo", "accountant", "viewer", "clerk"];
/** The scopes an API key may hold: never "approve" (no key approves; a person's passkey does), never "ap" or "books" (a person's). */
export const SCOPES: Scope[] = ["read", "sync", "admin", "propose"];
/**
 * Whether a caller's scopes cover one: "admin" covers "propose" (an owner may file what an integration may), "ap" (an
 * owner may do what the AP clerk does) and "books" (and the accountant); a key is refused both at the route (./stepUp.ts).
 */
export const hasScope = (scopes: Set<Scope>, s: Scope): boolean => scopes.has(s) || ((s === "propose" || s === "ap" || s === "books") && scopes.has("admin"));
/**
 * A payment from the company's own bank carries that account's full number in the terms that are signed
 * (src/payouts/bankFile.ts). A signed-in person who may sign them, or set the account, reads them; no key does, whatever its
 * scopes, and no read-only caller (22 Dec 2026).
 */
export function ownAccountGate(c: Caller, kind: string | undefined): void {
  if (kind === "bank_file_payment" && (c.kind !== "session" || (!c.scopes.has("approve") && !c.scopes.has("admin")))) throw new AuthError(403, "this payment's exact terms hold your company's full bank account number: a signed-in person who approves payments, or an owner, reads them; a key does not");
}

export interface Caller {
  tenantId: string;
  kind: "key" | "session";
  /** The key's id, or the signed-in user's id. */
  principal: string;
  scopes: Set<Scope>;
  role?: Role;
  /** The person behind the call: the signed-in user, or the person a key was made for (inherited down a chain of keys). */
  user: string | null;
  /** An account in Teams that is tied to ask for a key only (./askKey.ts; cloud/node-host/azure/teamsTies.ts): no amount goes to it. */
  asksOnly?: true;
  /** 'first-owner': a new company's starter key, good only for the first owner's passkey (red team round 5). */
  purpose?: string | null;
  /**
   * How a session signed in: "oidc" for Sign in with Google, Microsoft, GitHub or Apple (cloud/src/oidc.ts), which reads only:
   * never admin, never a step-up's "fresh passkey", never an approval. "starter": a sandbox company's pilot key opened to
   * look around before any passkey exists (starterSession below): the same reading, plus practice invoices. Absent: the passkey.
   */
  via?: "oidc" | "starter";
  /** The starter key a look-around session was opened with: it is live only while that key is. */
  starterKey?: string;
  /**
   * Why a signed-in person may approve (docs/security/roles.md): "cfo", or "owner_without_cfo" (an owner of a company
   * that has no CFO who can sign in: the owner approves, and the console says so). Absent: they may not.
   */
  approves?: "cfo" | "owner_without_cfo";
  /** An owner whose company lost its last CFO to an erasure: from when their approval counts (./cfoGone.ts). */
  approvesFrom?: string;
  /**
   * What a part of the server that hands a file in for this person knows of how it came (../node-host/azure/teamsOutlook.ts), and nobody else sets:
   * nobody looked at who sent it, or its mail's own headers say that its sender did not pass. Each only holds the invoice for a person.
   */
  holds?: { unseen?: true; sender?: string };
  /** A key's expiry (ISO), for its renewal notice (./keyExpiry.ts; ASVS V2.3.3). */
  expiresAt?: string | null;
  /** A passkey session's id (./sessions.ts; ASVS V3.3.4), when it has one. */
  sessionId?: string | null;
  /** The key pair this key or access token works with (its RFC 7638 thumbprint; ./dpop.ts), when it is bound to one: a use without its proof is refused. */
  jkt?: string;
  /** This session is somewhere new to its person (./newPlace.ts): a sensitive route takes a passkey check made in it, its sign-in does not count. */
  strange?: boolean;
  /** When this session ends if the person does nothing more (ms since the epoch): its idle end, never past its absolute one. */
  sessionEndsAt?: number;
}

export class AuthError extends Error {
  constructor(readonly status: 401 | 403 | 429, message: string) { super(message); }
}

/**
 * A session signed in with Google, Microsoft, GitHub or Apple asked for something that takes the passkey (21 Dec 2026):
 * 403 passkey_required. The console asks the person's passkey once (POST /v1/auth/step-up), which answers a passkey
 * session (raisedSession), and sends the request again. A key, or a role that may not do it with any sign-in, never gets
 * this answer: it gets the plain refusal.
 */
export class PasskeyRequired extends AuthError {
  readonly code = "passkey_required";
  constructor(what = "change anything") { super(403, `this sign-in reads only: confirm with your passkey to ${what}`); }
}

/**
 * A session without a listed row (the demo's guest, a /try visitor's test company): 15 minutes from its sign-in, never
 * extended. A person's own passkey or OIDC session follows SESSION_IDLE_MS and SESSION_ABSOLUTE_MS instead.
 */
export const SESSION_TTL_MS = 15 * 60 * 1000;
/**
 * How long a person's session may sit idle, by role (12 Dec 2026, docs/cloud.md "Sessions"): each request the person
 * makes moves its end to that long after it, up to SESSION_ABSOLUTE_MS after the sign-in. Whoever approves or manages
 * money and policy (owner, CFO) keeps 15 minutes; who reads or works the payables (accountant, viewer, clerk) 30. This
 * is how long a session lasts, nothing more: a money, policy, role or key change still needs a fresh passkey check
 * (./stepUp.ts), measured from the sign-in or the step-up itself, never from the last request.
 */
export const SESSION_IDLE_MS: Readonly<Record<Role, number>> = { owner: 15 * 60_000, cfo: 15 * 60_000, accountant: 30 * 60_000, viewer: 30 * 60_000, clerk: 30 * 60_000 };
/** The most a session lasts from its sign-in, however active the person is: 8 hours, every role. */
export const SESSION_ABSOLUTE_MS = 8 * 3_600_000;
/** How long `role` may sit idle (a role the code does not know: the shortest). */
export const idleMsOf = (role: string): number => SESSION_IDLE_MS[role as Role] ?? Math.min(...Object.values(SESSION_IDLE_MS));
/** That time in this company: an owner may make it shorter for everyone, never longer (./securityChoices.ts). */
const idleHere = async (sql: Sql, tenantId: string, roleMs: number): Promise<number> => idleWithin(roleMs, (await securityChoices(sql, tenantId)).idle_minutes);
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
/** Sign-in challenges a company may have open (unused, unexpired) at once; and those of passkey sign-ins that name none. */
export const MAX_OPEN_CHALLENGES = 2_000;
/** And of one person: nobody fills a company's with their own (28 Dec 2026: a viewer could, and no owner could confirm a thing). */
export const MAX_OPEN_PER_PERSON = 10;
export const ENROLMENT_TTL_MS = 30 * 60 * 1000;
/** Every key expires: 90 days unless it is made with fewer, at most a year. */
export const KEY_DEFAULT_DAYS = 90;
/** A new company's starter key: a week, and only until the first owner's passkey exists (red team round 5). */
export const STARTER_KEY_DAYS = 7;
/** An owner recovery key: one day, one enrolment of the owner it names. */
export const RECOVERY_KEY_DAYS = 1;
export const KEY_MAX_DAYS = 365;

/**
 * A new API key: its full text is returned once; only the hash of its secret is stored. A key made by a key never has
 * more scope or a later expiry than the key that made it, and is revoked with it (red team round 4: a one-day admin-only
 * key made a year-long read+sync+admin key that outlived its revoke). The insert commits only while the caller is still
 * live (a key minted while its person was being erased outlived the erasure).
 */
export async function newApiKey(db: TenantDb, a: { name: string; scopes: Scope[]; caller: Caller; expiresInDays?: number; purpose?: ConnectorPurpose | typeof POSTURE_KEY_PURPOSE | typeof AUDITOR_KEY_PURPOSE | typeof FLOW_KEY_PURPOSE | DeviceAttestPurpose | DeviceReadPurpose | A2aSupplierPurpose; now: Date; onBehalfOf?: { keyId: string; scopes: Set<Scope> }; /** Bound to this key pair (./dpop.ts). */ jkt?: string }): Promise<{ id: string; key: string; expires_at: string }> {
  if (!a.scopes.length || a.scopes.some((s) => !SCOPES.includes(s))) throw new AuthError(403, `scopes must be some of ${SCOPES.join(", ")}`);
  // A posture key reads and nothing else, and only a signed-in owner makes one (never a key, never a key's key).
  if (a.purpose === POSTURE_KEY_PURPOSE && (a.scopes.join(" ") !== "read" || a.caller.kind !== "session" || a.caller.role !== "owner" || a.caller.via)) throw new AuthError(403, "a Sentinel posture key has the read scope only, and only a signed-in owner makes one");
  // An auditor key reads, ends within 30 days, and only a signed-in owner makes one (never a key, never a key's key).
  if (a.purpose === AUDITOR_KEY_PURPOSE && (a.scopes.join(" ") !== "read" || a.caller.kind !== "session" || a.caller.role !== "owner" || a.caller.via || (a.expiresInDays ?? KEY_DEFAULT_DAYS) > AUDITOR_KEY_MAX_DAYS)) throw new AuthError(403, "an auditor key has the read scope only, lives at most 30 days, and only a signed-in owner makes one");
  // A device-attest key: one device, the read scope, a signed-in owner's (never a key, never a key's key).
  if (a.purpose?.startsWith(DEVICE_ATTEST_PREFIX) && (deviceOfAttestKey(a.purpose) === null || a.scopes.join(" ") !== "read" || a.caller.kind !== "session" || a.caller.role !== "owner" || a.caller.via || (a.expiresInDays ?? KEY_DEFAULT_DAYS) > DEVICE_ATTEST_KEY_MAX_DAYS)) throw new AuthError(403, "a device-attest key is bound to one device, has the read scope only, lives at most 90 days, and only a signed-in owner makes one");
  // A laptop's reading key: one device, the read scope, a signed-in owner's (never a key, never a key's key).
  if (isDeviceReadKey(a.purpose) && (!DEVICE_NAME.test(a.purpose!.slice(DEVICE_READ_PREFIX.length)) || a.scopes.join(" ") !== "read" || a.caller.kind !== "session" || a.caller.role !== "owner" || a.caller.via || (a.expiresInDays ?? KEY_DEFAULT_DAYS) > DEVICE_READ_KEY_MAX_DAYS)) throw new AuthError(403, "a laptop's reading key is bound to one device, has the read scope only, lives at most 90 days, and only a signed-in owner makes one");
  // A supplier's agent key: one supplier, the read scope, a signed-in owner's (never a key, never a key's key).
  if (a.purpose?.startsWith(A2A_SUPPLIER_PREFIX) && (supplierOfA2aKey(a.purpose) === null || a.scopes.join(" ") !== "read" || a.caller.kind !== "session" || a.caller.role !== "owner" || a.caller.via || (a.expiresInDays ?? KEY_DEFAULT_DAYS) > A2A_SUPPLIER_KEY_MAX_DAYS)) throw new AuthError(403, "a supplier's agent key is bound to one supplier, has the read scope only, lives at most 90 days, and only a signed-in owner makes one");
  // A flow key: four routes, the read scope, a signed-in owner's (never a key, never a key's key).
  if (a.purpose === FLOW_KEY_PURPOSE && (a.scopes.join(" ") !== "read" || a.caller.kind !== "session" || a.caller.role !== "owner" || a.caller.via || (a.expiresInDays ?? KEY_DEFAULT_DAYS) > FLOW_KEY_MAX_DAYS)) throw new AuthError(403, "a flow key has the read scope only, lives at most a year, and only a signed-in owner makes one");
  const days = a.expiresInDays ?? KEY_DEFAULT_DAYS;
  let expires_at = new Date(a.now.getTime() + days * 86_400_000).toISOString();
  let parent: string | null = null;
  // A key proposed this key and an owner confirmed it (./pendingChanges.ts, A4f): it is still the proposing key's child,
  // bounded by its scope and expiry and revoked with it, as a key a key made always was.
  const maker = a.caller.kind === "key" ? { keyId: a.caller.principal, scopes: a.caller.scopes } : a.onBehalfOf ?? null;
  if (maker) {
    const more = a.scopes.filter((s) => !hasScope(maker.scopes, s));
    if (more.length) throw new AuthError(403, `a key cannot make a key with more scope than its own (${more.join(", ")})`);
    const p = await db.one<{ expires_at: string | null }>("api_keys", { id: maker.keyId });
    if (p?.expires_at && p.expires_at < expires_at) expires_at = p.expires_at;
    parent = maker.keyId;
  }
  const id = realKeyId();
  const secret = randomToken(32);
  const iso = a.now.toISOString();
  try {
    await db.apply([db.callerGuard(a.caller, iso), db.insert("api_keys", {
      id, name: a.name.slice(0, 80), scopes: a.scopes.join(" "), secret_sha256: await sha256Hex(secret), created_by: a.caller.principal, created_by_user: a.caller.user,
      parent_key: parent, purpose: a.purpose ?? null, created_at: iso, expires_at,
    }), ...(a.jkt ? [{ sql: "INSERT INTO api_key_bindings (tenant_id, key_id, jkt, bound_at) VALUES (?, ?, ?, ?)", params: [db.tenantId, id, a.jkt, iso] }] : [])]);
  } catch (e) {
    if (e instanceof WriteConflict) throw new AuthError(401, "the key or person asking was revoked or erased meanwhile; no key was made");
    throw e;
  }
  return { id, key: `pck_${id}_${secret}`, expires_at };
}

/** A key made outside a request (a new company's first owner key): no caller to guard, no parent. */
export async function firstApiKey(db: TenantDb, a: { name: string; scopes: Scope[]; createdBy: string; createdByUser: string | null; expiresInDays?: number; purpose?: "first-owner" | "recovery"; before?: Stmt[]; after?: Stmt[]; now: Date }): Promise<{ id: string; key: string; expires_at: string }> {
  if (!a.scopes.length || a.scopes.some((s) => !SCOPES.includes(s))) throw new AuthError(403, `scopes must be some of ${SCOPES.join(", ")}`);
  const id = realKeyId();
  const secret = randomToken(32);
  const expires_at = new Date(a.now.getTime() + (a.expiresInDays ?? KEY_DEFAULT_DAYS) * 86_400_000).toISOString();
  await db.apply([...(a.before ?? []), db.insert("api_keys", {
    id, name: a.name.slice(0, 80), scopes: a.scopes.join(" "), secret_sha256: await sha256Hex(secret), created_by: a.createdBy, created_by_user: a.createdByUser,
    purpose: a.purpose ?? null, created_at: a.now.toISOString(), expires_at,
  }), ...(a.after ?? [])]);
  return { id, key: `pck_${id}_${secret}`, expires_at };
}

/**
 * The keys these keys made, and the keys those made, down the chain (for a revoke). The company's keys are read once and
 * walked here: a query per key, or a list of ids in one, would let whoever makes enough keys keep them from being ended.
 */
export async function descendantKeys(db: TenantDb, of: string | readonly string[], all?: readonly { id: string; parent_key: string | null }[]): Promise<string[]> {
  const ids = typeof of === "string" ? [of] : of, made = new Map<string, string[]>();
  for (const k of all ?? await db.select<{ id: string; parent_key: string | null }>("api_keys", {})) {
    if (!k.parent_key) continue;
    const m = made.get(k.parent_key);
    if (m) m.push(k.id); else made.set(k.parent_key, [k.id]);
  }
  const out = new Set<string>(), roots = new Set(ids), next = [...ids];
  for (let id = next.pop(); id !== undefined; id = next.pop()) for (const x of made.get(id) ?? []) if (!out.has(x) && !roots.has(x)) { out.add(x); next.push(x); }
  return [...out];
}

/** The key id a token names, when it has the shape of a Purser API key (to count failures per key). */
export function keyIdOf(token: string | undefined): string | null {
  return /^pck_(k[A-Za-z0-9]{12})_/.exec(token ?? "")?.[1] ?? null;
}

/**
 * Honeytokens (X-PLAN-051): API-key-shaped tokens with a reserved id (kHONEY + 7 characters) that open nothing. The
 * operator plants them where only a thief would look; one in use is refused word for word as an unknown key, and its
 * request is recorded as honeytoken.used (its own alarm, with the caller's address and the token's id, never its secret)
 * in the platform's security log. No real key gets such an id (newApiKey).
 */
export const HONEYTOKEN_ID = /^kHONEY[A-Za-z0-9]{7}$/;
/** A honeytoken was tried: refused exactly as an unknown key is; the request's audit records honeytoken.used. */
export class HoneytokenUsed extends AuthError {
  constructor(readonly tokenId: string) { super(401, "unknown API key"); }
}
export const isHoneytoken = (token: string): boolean => HONEYTOKEN_ID.test(/^pck_(k[A-Za-z0-9]{12})_[A-Za-z0-9_-]{43}$/.exec(token)?.[1] ?? "");
/** A new honeytoken to plant (npx tsx -e 'import("./cloud/src/auth.ts").then(m => console.log(m.newHoneytoken()))'). */
export function newHoneytoken(): string {
  return `pck_kHONEY${randomToken(6).replace(/[^A-Za-z0-9]/g, "x").slice(0, 7)}_${randomToken(32)}`;
}
/** A key id that a real key may have: never a honeytoken's. */
const realKeyId = (): string => {
  for (;;) { const id = `k${randomToken(9)}`.replace(/[^A-Za-z0-9]/g, "x"); if (!HONEYTOKEN_ID.test(id)) return id; }
};

async function fromApiKey(sql: Sql, token: string, now: Date): Promise<Caller> {
  const m = /^pck_(k[A-Za-z0-9]{12})_([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) throw new AuthError(401, "not a Purser API key");
  // Answered word for word as an unknown key (liveKey); the request's security event names it (./securityAudit.ts).
  if (HONEYTOKEN_ID.test(m[1]!)) throw new HoneytokenUsed(m[1]!);
  return liveKey(sql, m[1]!, m[2]!, now);
}

/**
 * A key by its id, with every check a key's use goes through (revoked, expired, its person erased, a key up its chain
 * dead, the company closed). With a secret, the secret must hash to the stored hash; without one (null), the caller
 * already proved the key some other way: an access token Purser signed for this key after its owner pasted it on the
 * consent page (cloud/src/claude/oauth.ts). Either way a revoke ends it at once.
 */
export async function liveKey(sql: Sql, keyId: string, secret: string | null, now: Date): Promise<Caller> {
  const row = await sql.first<{ tenant_id: string; scopes: string; secret_sha256: string; revoked_at: string | null; expires_at: string | null; created_by_user: string | null; parent_key: string | null; purpose: string | null; jkt: string | null }>(
    "SELECT tenant_id, scopes, secret_sha256, revoked_at, expires_at, created_by_user, parent_key, purpose, (SELECT b.jkt FROM api_key_bindings b WHERE b.key_id = api_keys.id) AS jkt FROM api_keys WHERE id = ?", [keyId]);
  if (!row) throw new AuthError(401, "unknown API key");
  // The next secret a runner offered for this key (./keyRenewal.ts) counts as its own, once every check below has passed.
  const offered = secret !== null && !sameString(row.secret_sha256, await sha256Hex(secret));
  const renews = offered ? await offeredFor(sql, { ...row, id: keyId }, secret) : false;
  if (offered && !renews) throw new AuthError(401, "unknown API key");
  if (row.revoked_at) throw new AuthError(401, "this API key was revoked");
  if (!row.expires_at || row.expires_at <= now.toISOString()) throw new AuthError(401, "this API key expired; make a new one");
  // The person behind it erased, or a key up its chain revoked or expired: it is dead too (red team round 4).
  if (row.created_by_user) {
    const u = await sql.first<{ erased_at: string | null; deactivated_at: string | null }>(
      "SELECT u.erased_at, pa.deactivated_at FROM users u LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id WHERE u.tenant_id = ? AND u.id = ?", [row.tenant_id, row.created_by_user]);
    if (!u || u.erased_at) throw new AuthError(401, "the person behind this API key was erased; it no longer works");
    // Deactivated (./people.ts): their keys were revoked then; a key that escaped that write stops here all the same.
    if (u.deactivated_at) throw new AuthError(401, "the person behind this API key was deactivated; it no longer works");
  }
  let parent = row.parent_key;
  for (let depth = 0; parent && depth < 32; depth++) {
    const p = await sql.first<{ revoked_at: string | null; expires_at: string | null; parent_key: string | null }>("SELECT revoked_at, expires_at, parent_key FROM api_keys WHERE tenant_id = ? AND id = ?", [row.tenant_id, parent]);
    if (!p || p.revoked_at || !p.expires_at || p.expires_at <= now.toISOString()) throw new AuthError(401, "the key that made this API key was revoked or expired; it no longer works");
    parent = p.parent_key;
  }
  const tenant = await sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [row.tenant_id]);
  if (!tenant || tenant.closed_at) throw new AuthError(401, "this company's account is closed");
  if (renews) row.expires_at = await takeRenewal(sql, { ...row, id: keyId }, now) ?? row.expires_at;
  await sql.run("UPDATE api_keys SET last_used_at = ? WHERE id = ?", [now.toISOString(), keyId]);
  // Only the scopes a key may hold: a row that says "approve" (written by hand, or by code before 20 Nov) never approves.
  const scopes = row.scopes.split(" ").filter((x): x is Scope => (SCOPES as string[]).includes(x));
  return { tenantId: row.tenant_id, kind: "key", principal: keyId, scopes: new Set(scopes), user: row.created_by_user, purpose: row.purpose, expiresAt: row.expires_at, ...(row.jkt ? { jkt: row.jkt } : {}) };
}

/**
 * A role's scopes (docs/security/roles.md, held to the code by test/cloud-roles.test.ts). The owner manages the company
 * (admin); the CFO reads and approves (approve); a viewer reads; an accountant reads and does the books (books: how a bill
 * is booked); the AP clerk reads, works the payables (ap: upload, notes, call-backs) and does the books, never approving, paying or managing. Separation of duties: an owner does
 * not approve, except in a company with no CFO who can sign in (a non-erased cfo with a passkey), so a company of one
 * owner keeps working; the console shows that note.
 */
/** `waits`: the last CFO was erased and the wait runs (./cfoGone.ts): nobody approves, an owner nor a CFO made since. */
export function scopesOf(role: Role, o: { companyHasCfo: boolean; waits?: boolean }): Set<Scope> {
  if (o.waits && (role === "owner" || role === "cfo")) return new Set<Scope>(role === "owner" ? ["read", "admin"] : ["read"]);
  if (role === "owner") return new Set<Scope>(o.companyHasCfo ? ["read", "admin"] : ["read", "admin", "approve"]);
  if (role === "cfo") return new Set<Scope>(["read", "approve"]);
  if (role === "clerk") return new Set<Scope>(["read", "ap", "books"]);
  if (role === "accountant") return new Set<Scope>(["read", "books"]);
  return new Set<Scope>(["read"]);
}

/** Why a person whose role holds these scopes may approve, or null (Caller.approves). */
const approvesAs = (role: Role, scopes: Set<Scope>): NonNullable<Caller["approves"]> | null => !scopes.has("approve") ? null : role === "cfo" ? "cfo" : "owner_without_cfo";
/** What a role may do with a passkey session: for a page of someone signed in with an account (GET /v1/me raises_to). */
export function raisesTo(role: Role, companyHasCfoNow: boolean, waits = false): { scopes: Scope[]; approves: ReturnType<typeof approvesAs> } {
  const scopes = scopesOf(role, { companyHasCfo: companyHasCfoNow, waits });
  return { scopes: [...scopes], approves: approvesAs(role, scopes) };
}

/** A visitor's test company's id starts so (cloud/src/try/start.ts TRY_PREFIX, held equal by a test). */
export const TRY_TENANT_PREFIX = "t_try_";
/** A test company's whole id (start.ts: TRY_PREFIX and 16 hex); an admin-made company is t_ and 12 letters or digits. */
export const TRY_TENANT_ID = /^t_try_[0-9a-f]{16}$/;
/** The wait after the last CFO was erased (./cfoGone.ts) as every sign-in reads it: a visitor's test company of the hands-on demo has none. */
export async function approvalsWait(sql: Sql, tenantId: string, now: Date): ReturnType<typeof ownersWait> {
  return TRY_TENANT_ID.test(tenantId) ? null : ownersWait(sql, tenantId, now);
}
/** Whether the company has a CFO who can sign in: not erased, with at least one passkey. */
export async function companyHasCfo(sql: Sql, tenantId: string): Promise<boolean> {
  // A visitor's test company of the hands-on demo (t_try_, cloud/src/try/start.ts TRY_PREFIX; test money, deleted after
  // 24 hours) has one person, the visitor, who approves its invoices as its owner. Its agent-to-agent demo gives the
  // same visitor a test CFO account and passkey (cloud/src/try/agentsDemo.ts), which must not take that approval away.
  // The prefix is written out here (start.ts imports this file); test/try-agents-demo.test.ts holds the two equal.
  if (TRY_TENANT_ID.test(tenantId)) return false;
  // A deactivated CFO (./people.ts) still counts (money-path review, 12 Dec 2026): deactivating the CFO must never hand
  // an owner the approval (an owner's old approval key could then approve at once). Nobody else gains approve until the
  // CFO is reactivated, erased, or another CFO enrols a passkey.
  return !!(await sql.first("SELECT 1 AS x FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.tenant_id = ? AND u.role = 'cfo' AND u.erased_at IS NULL LIMIT 1", [tenantId]));
}

/**
 * A session token. `i` is when it was signed in (the passkey check ./stepUp.ts counts from); `exp` its absolute end: for
 * a listed session (sid) SESSION_ABSOLUTE_MS after the sign-in, its idle end kept in its row (./sessions.ts); without one,
 * SESSION_TTL_MS.
 */
export async function sessionToken(secret: string, s: { tenantId: string; userId: string; role: Role; gen: number; via?: "oidc" | "starter"; key?: string; sid?: string }, now: Date): Promise<string> {
  const exp = now.getTime() + (s.sid ? SESSION_ABSOLUTE_MS : SESSION_TTL_MS);
  const body = toB64u(new TextEncoder().encode(JSON.stringify({ t: s.tenantId, u: s.userId, r: s.role, g: s.gen, i: now.getTime(), exp, ...(s.via ? { m: s.via } : {}), ...(s.key ? { k: s.key } : {}), ...(s.sid ? { s: s.sid } : {}) })));
  return `pcs.${body}.${await hmacB64u(secret, body)}`;
}

/** The companies whose sessions have no row (a /try visitor's test company, the demo's guest): every other one must. */
const ROWLESS_SESSIONS = (tenantId: string) => TRY_TENANT_ID.test(tenantId) || tenantId === "t_demo_company" /* ./guest/guest.ts DEMO_TENANT */;

/**
 * A session token's payload under the session secret, or under the previous one while a rotation is under way
 * (SESSION_SECRET_PREVIOUS: set it to the old secret, put the new one in SESSION_SECRET, remove the old after 8 hours).
 * For a planned rotation only: after a leak, rotate WITHOUT it, so every session signed with the leaked secret ends at once.
 */
export async function sessionPayload(secret: string, token: string, previous?: string | null): Promise<unknown> {
  return (await signedPayload(secret, "pcs", token, 4096)) ?? (previous ? await signedPayload(previous, "pcs", token, 4096) : null);
}

async function fromSession(sql: Sql, secret: string, token: string, now: Date, o: { slide: boolean; previous?: string | null }): Promise<Caller> {
  const p = await sessionPayload(secret, token, o.previous) as { t: string; u: string; r: Role; g: number; exp: number; m?: unknown; k?: unknown; s?: unknown; i?: unknown } | null;
  if (!p) throw new AuthError(401, "bad session");
  if (typeof p.exp !== "number" || p.exp <= now.getTime()) throw new AuthError(401, "the session expired; sign in again");
  // MEDIUM audit finding (21 Dec 2026): a token's end is capped by what a session may last, whatever it says: a listed
  // session SESSION_ABSOLUTE_MS from its sign-in, one without a row SESSION_TTL_MS. A token that claims longer is refused.
  const cap = p.s !== undefined ? SESSION_ABSOLUTE_MS : SESSION_TTL_MS;
  if (p.exp > now.getTime() + cap || (typeof p.i === "number" && p.exp - p.i > cap)) throw new AuthError(401, "bad session");
  // And a session without a row is a test company's or the demo guest's only: a person's own session is always listed
  // (./sessions.ts), so it can be ended on its own and sits idle no longer than its role allows.
  if (p.m !== undefined && p.m !== "oidc" && p.m !== "starter") throw new AuthError(401, "bad session");
  if ((p.m === "starter") !== (p.k !== undefined)) throw new AuthError(401, "bad session");
  if (p.s === undefined && !ROWLESS_SESSIONS(String(p.t))) throw new AuthError(401, "this sign-in is no longer valid");
  // A person erased, given another role or signed out since the token was issued, or a closed company: access ends at once.
  const user = await sql.first<{ role: Role; erased_at: string | null; session_gen: number; closed_at: string | null; deactivated_at: string | null }>(
    "SELECT u.role, u.erased_at, u.session_gen, t.closed_at, pa.deactivated_at FROM users u JOIN tenants t ON t.id = u.tenant_id LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id WHERE u.tenant_id = ? AND u.id = ?", [p.t, p.u]);
  // Deactivated (./people.ts) too: their session_gen moved then; this holds even for a token that escaped it.
  if (!user || user.erased_at || user.closed_at || user.deactivated_at || user.role !== p.r || user.session_gen !== p.g) throw new AuthError(401, "this sign-in is no longer valid");
  // A listed session the person ended (./sessions.ts; ASVS V3.3.4) stops at once, a passkey's or an OIDC sign-in's; one
  // idle past its role's limit (SESSION_IDLE_MS) stops too. A request the person makes moves its idle end on; a page's
  // own poll in the background (o.slide false) does not.
  const sid = typeof p.s === "string" ? p.s : null;
  let sessionEndsAt = p.exp;
  if (p.s !== undefined) {
    const live = sid ? await touchSession(sql, { id: sid, tenantId: p.t, userId: p.u, now, idleMs: p.m === "starter" ? STARTER_IDLE_MS : idleMsOf(p.r), absoluteEnd: p.exp, slide: o.slide }) : "ended";
    if (live === "ended") throw new AuthError(401, "this session was ended; sign in again");
    if (live === "idle") throw new AuthError(401, "the session sat idle too long, or reached its 8 hours; sign in again");
    sessionEndsAt = live.endsAt;
  }
  // Signed in with Google, Microsoft, GitHub or Apple: read only, whatever the role (cloud/src/oidc.ts): never admin, never
  // approve (docs/security/roles.md), so no approves either.
  if (p.m === "oidc") return { tenantId: p.t, kind: "session", principal: p.u, scopes: new Set<Scope>(["read"]), role: p.r, user: p.u, via: "oidc", sessionId: sid, sessionEndsAt };
  // A pilot key's look-around (23 Dec 2026): read only too, and live exactly as long as the key it was opened with. The
  // first owner's passkey revokes that key in its own write, as a new start link does, so this session ends with it.
  if (p.m === "starter") {
    const key = await liveKey(sql, String(p.k), null, now);
    if (key.purpose !== "first-owner" || key.tenantId !== p.t || key.user !== p.u) throw new AuthError(401, "bad session");
    return { tenantId: p.t, kind: "session", principal: p.u, scopes: new Set<Scope>(["read"]), role: p.r, user: p.u, via: "starter", starterKey: key.principal, sessionId: sid, sessionEndsAt };
  }
  if (p.m !== undefined) throw new AuthError(401, "bad session");
  const hasCfo = p.r === "owner" ? await companyHasCfo(sql, p.t) : false;
  // The last CFO was erased, sooner than 72 hours after it was asked for: approving waits (./cfoGone.ts). A CFO now was
  // made one since, so the owner who erased the last one could have made them: they wait too.
  const waits = p.r === "cfo" || (p.r === "owner" && !hasCfo) ? await approvalsWait(sql, p.t, now) : null;
  const scopes = scopesOf(p.r, { companyHasCfo: hasCfo, waits: !!waits });
  const approves = approvesAs(p.r, scopes);
  return { tenantId: p.t, kind: "session", principal: p.u, scopes, role: p.r, user: p.u, sessionId: sid, sessionEndsAt, ...(approves ? { approves } : {}), ...(waits ? { approvesFrom: waits.until } : {}) };
}

/** A read-only session for a person who signed in with a linked identity (cloud/src/oidc.ts finishSignIn). */
export async function oidcSession(sql: Sql, secret: string, tenantId: string, userId: string, now: Date, client?: { userAgent: string | null; ip: string | null }): Promise<{ token: string; role: Role; user_id: string; session_id: string; idle_ms: number; absolute_ms: number }> {
  const t = await sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
  const u = await new TenantDb(sql, tenantId).one<{ role: Role; erased_at: string | null; session_gen: number }>("users", { id: userId });
  if (!t || t.closed_at || !u || u.erased_at || (await isDeactivated(sql, tenantId, userId))) throw new AuthError(401, "this person has no access");
  await noteSignIn(sql, tenantId, userId, now);
  // Listed and ended like a passkey's (./sessions.ts; ASVS V3.3.4).
  const idle = await idleHere(sql, tenantId, idleMsOf(u.role));
  const sid = await recordSession(sql, { tenantId, userId, userAgent: client?.userAgent ?? null, ip: client?.ip ?? null, now, expiresAt: new Date(now.getTime() + idle) });
  return { token: await sessionToken(secret, { tenantId, userId, role: u.role, gen: u.session_gen, via: "oidc", sid }, now), role: u.role, user_id: userId, session_id: sid, idle_ms: idle, absolute_ms: SESSION_ABSOLUTE_MS };
}

/** How long a look-around with a pilot key may sit idle: as a person who only reads. */
export const STARTER_IDLE_MS = SESSION_IDLE_MS.viewer;

/**
 * A look around a sandbox company with its pilot key, before any passkey exists (23 Dec 2026, the owner: "first just get
 * into the sandbox after putting in the key"). It reads, makes practice invoices (STARTER_WRITES), and does what the key
 * itself does: the company's name and the first owner's own enrolment (STARTER_AS_KEY). It never signs, approves, pays,
 * files, uploads, makes a key or changes a setting: each of those asks for the passkey first. Only for a sandbox company
 * (the route asks ./pilot.ts) and only from a live starter key.
 */
export async function starterSession(sql: Sql, secret: string, c: Caller, now: Date, client: { userAgent: string | null; ip: string | null }): Promise<{ token: string; role: Role; user_id: string; idle_ms: number; absolute_ms: number }> {
  if (c.kind !== "key" || c.purpose !== "first-owner" || !c.user) throw new AuthError(403, "only a new company's starter key opens a look around");
  const u = await new TenantDb(sql, c.tenantId).one<{ role: Role; erased_at: string | null; session_gen: number }>("users", { id: c.user });
  if (!u || u.erased_at || u.role !== "owner" || (await isDeactivated(sql, c.tenantId, c.user))) throw new AuthError(401, "this person has no access");
  const idle = await idleHere(sql, c.tenantId, STARTER_IDLE_MS);
  const sid = await recordSession(sql, { tenantId: c.tenantId, userId: c.user, ...client, now, expiresAt: new Date(now.getTime() + idle) });
  return { token: await sessionToken(secret, { tenantId: c.tenantId, userId: c.user, role: u.role, gen: u.session_gen, via: "starter", key: c.principal, sid }, now), role: u.role, user_id: c.user, idle_ms: idle, absolute_ms: SESSION_ABSOLUTE_MS };
}

/** What a look around may send that is not a read (a note to the pilot desk too: whoever cannot make a passkey has the most to say); every other write takes the passkey first (PasskeyRequired). */
export const STARTER_WRITES: ReadonlySet<string> = new Set(["POST /v1/sandbox/generate", "POST /v1/sandbox/time", "POST /v1/auth/step-up/start", "POST /v1/auth/logout", "DELETE /v1/sessions/{id}", "POST /v1/ask/company", "POST /v1/feedback"]);
/** What it does as the starter key itself, under that key's own rules (./app.ts): nothing the key could not do alone. */
export const STARTER_AS_KEY: ReadonlySet<string> = new Set(["POST /v1/company", "POST /v1/users/{id}/enrolment"]);
/** The caller a look around acts as on this route: its starter key where that key does it, else itself. */
export async function actingCaller(sql: Sql, c: Caller, routeKey: string, now: Date): Promise<Caller> {
  return c.via === "starter" && c.starterKey && STARTER_AS_KEY.has(routeKey) ? liveKey(sql, c.starterKey, null, now) : c;
}
/** Practice invoices ask for the payables' scope; a look around has only read, and may do this one write of them. */
export const mayAsStarter = (c: Caller, routeKey: string): boolean => c.via === "starter" && (routeKey === "POST /v1/sandbox/generate" || routeKey === "POST /v1/sandbox/time");

/**
 * A person's session right after they made their passkey (23 Dec 2026): the new passkey signed the enrolment's secret a
 * moment ago, with the person verified, which is what a sign-in proves; asking for it again is one prompt too many.
 * The rows of what they had open before their first passkey (a look around, a provider's read-only session) end.
 */
export async function enrolledSession(sql: Sql, secret: string, a: { tenantId: string; userId: string; now: Date; client: { userAgent: string | null; ip: string | null } }): Promise<{ token: string; role: Role; idle_ms: number; absolute_ms: number }> {
  const db = new TenantDb(sql, a.tenantId);
  const u = await db.one<{ role: Role; erased_at: string | null; session_gen: number }>("users", { id: a.userId });
  if (!u || u.erased_at || (await isDeactivated(sql, a.tenantId, a.userId))) throw new AuthError(401, "this person has no access");
  if ((await db.count("credentials", { user_id: a.userId })) === 1) await endAllSessions(sql, a.tenantId, a.userId, a.now);
  await noteSignIn(sql, a.tenantId, a.userId, a.now);
  const idle = await idleHere(sql, a.tenantId, idleMsOf(u.role));
  const sid = await recordSession(sql, { tenantId: a.tenantId, userId: a.userId, ...a.client, now: a.now, expiresAt: new Date(a.now.getTime() + idle) });
  return { token: await sessionToken(secret, { tenantId: a.tenantId, userId: a.userId, role: u.role, gen: u.session_gen, sid }, a.now), role: u.role, idle_ms: idle, absolute_ms: SESSION_ABSOLUTE_MS };
}

/**
 * What a session signed in with a provider's account may send that is not a read (21 Dec 2026): the passkey check that
 * raises it, signing out, ending one of its own sessions, and a question to Ask Purser (which only reads). Everything
 * else that is not a GET takes the passkey first, whatever scope its route asks for: several routes ask for "read" and
 * check the person themselves (the pilot programme, one's own name, an agent's passport).
 */
export const OIDC_WRITES: ReadonlySet<string> = new Set(["POST /v1/auth/step-up/start", "POST /v1/auth/step-up", "POST /v1/auth/logout", "DELETE /v1/sessions/{id}", "POST /v1/ask/company"]);
export function requirePasskeySession(c: Caller, method: string, routeKey: string): void {
  if (c.via && method !== "GET" && method !== "HEAD" && !(c.via === "starter" ? STARTER_WRITES : OIDC_WRITES).has(routeKey)) throw new PasskeyRequired();
}

/**
 * A provider's read-only session raised to a passkey session, after the person's own passkey signed a fresh challenge
 * (./stepUp.ts stepUpAssertion, which refuses anyone else's passkey): what a passkey sign-in gives, no more. The
 * read-only session ends, so one sign-in stays one session in the person's list.
 */
export async function raisedSession(sql: Sql, secret: string, c: Caller, now: Date, client: { userAgent: string | null; ip: string | null }): Promise<{ token: string; role: Role; idle_ms: number; absolute_ms: number }> {
  if (c.kind !== "session" || c.via !== "oidc" || !c.user) throw new AuthError(403, "only a session signed in with a provider's account is raised");
  const u = await new TenantDb(sql, c.tenantId).one<{ role: Role; erased_at: string | null; session_gen: number }>("users", { id: c.user });
  if (!u || u.erased_at || (await isDeactivated(sql, c.tenantId, c.user))) throw new AuthError(401, "this person has no access");
  await noteSignIn(sql, c.tenantId, c.user, now);
  const idle = await idleHere(sql, c.tenantId, idleMsOf(u.role));
  const sid = await recordSession(sql, { tenantId: c.tenantId, userId: c.user, ...client, now, expiresAt: new Date(now.getTime() + idle) });
  const token = await sessionToken(secret, { tenantId: c.tenantId, userId: c.user, role: u.role, gen: u.session_gen, sid }, now);
  if (c.sessionId) await endSession(sql, c.tenantId, c.user, c.sessionId, now);
  return { token, role: u.role, idle_ms: idle, absolute_ms: SESSION_ABSOLUTE_MS };
}

/** How long an access token Purser signs for a connector key lasts (never past the key's own expiry). */
export const ACCESS_TOKEN_TTL_MS = 30 * 86_400_000;

/**
 * An OAuth access token for a Claude connector key (cloud/src/claude/oauth.ts): signed by Purser, naming the key and
 * the client it was issued to, never holding the key's secret. Every use checks the key as a key's own use does, so
 * revoking the key in Purser Cloud ends the token at once.
 */
export async function accessToken(secret: string, a: { keyId: string; clientId: string; expiresAt: number; jkt?: string }): Promise<string> {
  const body = toB64u(new TextEncoder().encode(JSON.stringify({ k: a.keyId, c: a.clientId, exp: a.expiresAt, ...(a.jkt ? { j: a.jkt } : {}) })));
  return `pca.${body}.${await hmacB64u(`access:${secret}`, body)}`;
}

async function fromAccessToken(sql: Sql, secret: string, token: string, now: Date): Promise<Caller> {
  const p = await signedPayload(`access:${secret}`, "pca", token, Infinity) as { k: string; c: string; exp: number; j?: unknown } | null;
  if (!p) throw new AuthError(401, "bad access token");
  if (typeof p.exp !== "number" || p.exp <= now.getTime() || typeof p.k !== "string") throw new AuthError(401, "the access token expired; connect again");
  const c = await liveKey(sql, p.k, null, now);
  if (!isConnector(c.purpose)) throw new AuthError(401, "bad access token");
  // Bound to its client's key pair at the token request (./claude/oauth.ts), or to nothing: never to less than the key is.
  if (p.j !== undefined && typeof p.j !== "string") throw new AuthError(401, "bad access token");
  return typeof p.j === "string" ? { ...c, jkt: p.j } : c;
}

/**
 * The token's format names its MAC (ASVS V6.2.4): a session (pcs.) or access token (pca.) whose format is taken out of
 * the crypto-agility switch (src/config/cryptoAgility.ts, session-mac) is refused before it is checked. Null: allowed.
 */
export function sessionFormatRefusal(token: string): string | null {
  if (!token.startsWith("pcs.") && !token.startsWith("pca.")) return null;
  return cryptoRefusal("session-mac", `${token.slice(0, 3)}/hmac-sha256`);
}

/** Ends every session of one person (sign-out; erasure and closing a company end them too, see privacy.ts). */
export async function endSessions(sql: Sql, tenantId: string, userId: string): Promise<void> {
  await sql.run("UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ? AND id = ?", [tenantId, userId]);
  await endAllSessions(sql, tenantId, userId, new Date());
}

/** `o.slide` false: a page's own poll in the background, which leaves a session's idle end where it was. */
export async function callerOf(sql: Sql, sessionSecret: string, authorization: string | null, now: Date, o: { slide?: boolean; previous?: string | null } = {}): Promise<Caller> {
  const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
  if (!token) throw new AuthError(401, "sign in, or send an API key as Authorization: Bearer");
  if (token.startsWith("pck_")) return fromApiKey(sql, token, now);
  const no = sessionFormatRefusal(token);
  if (no) throw new AuthError(401, `${no}; sign in again`);
  if (token.startsWith("pcs.")) return fromSession(sql, sessionSecret, token, now, { slide: o.slide !== false, previous: o.previous ?? null });
  if (token.startsWith("pca.")) return fromAccessToken(sql, sessionSecret, token, now);
  // The demo company's public connector token: read only, demo data, the same for everyone (docs/connect-claude.md).
  if (token === DEMO_CONNECTOR_TOKEN) return { tenantId: DEMO_CONNECTOR_TENANT, kind: "key", principal: "demo-connector", scopes: new Set<Scope>(["read"]), user: null, purpose: "claude-demo" };
  if (token === DEMO_API_KEY) return { tenantId: DEMO_CONNECTOR_TENANT, kind: "key", principal: "demo-api", scopes: new Set<Scope>(["read"]), user: null, purpose: DEMO_API_PURPOSE };
  throw new AuthError(401, "unknown token type");
}

export function need(c: Caller, scope: Scope): void {
  // What this person's own role may do once their passkey confirms it is them; the refusals below are for everyone else.
  if (c.via && c.role && !hasScope(c.scopes, scope) && hasScope(scopesOf(c.role, { companyHasCfo: false }), scope)) throw new PasskeyRequired(scope === "approve" ? "approve payments" : "do this");
  if (scope === "approve" && !hasScope(c.scopes, scope)) {
    throw new AuthError(403, c.kind === "key" ? "a key never approves: approving is a signed-in CFO's passkey over the exact terms"
      : c.approvesFrom ? `the company's last CFO was erased: ${c.role === "cfo" ? "a new CFO's" : "an owner's"} approval counts from ${c.approvesFrom} (docs/security/approver-continuity.md)`
      : c.role === "owner" ? "this company has a CFO: the CFO approves payments, not an owner (separation of duties; docs/security/roles.md)"
        : "only the CFO approves payments (or an owner, in a company with no CFO)");
  }
  if (!hasScope(c.scopes, scope)) throw new AuthError(403, `this ${c.kind === "key" ? "key" : "sign-in"} may not ${scope === "read" ? "read" : scope === "sync" ? "push data" : scope === "propose" ? "propose payments" : scope === "ap" ? "work the payables (an owner or the AP clerk does)" : scope === "books" ? "do the books (an owner, the accountant or the AP clerk does)" : "manage this company"}`);
}

/** The platform admin's token: only its SHA-256 is configured (a Worker secret). */
export async function isPlatformAdmin(adminTokenSha256: string, authorization: string | null): Promise<boolean> {
  const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
  return !!token && !!adminTokenSha256 && sameString(await sha256Hex(token), adminTokenSha256);
}

// Passkey sign-in: a one-time challenge, then the assertion checked in the Worker against a credential the person
// enrolled in the cloud (its public key, x and y).
/**
 * A challenge's purpose is in its id (final review S6): "c…" signs in, "u…" steps up an existing session. Each is taken
 * only by its own ceremony, so a sign-in challenge never serves as a step-up, nor the other way round.
 */
export async function newChallenge(sql: Sql, tenantId: string, now: Date, purpose: "sign-in" | "step-up" = "sign-in", secret?: string, person?: string): Promise<{ challenge_id: string; challenge: string }> {
  // A sign-in challenge is stateless (HIGH audit finding, 21 Dec 2026): anyone could fill a company's MAX_OPEN_CHALLENGES
  // rows in five minutes and so lock its CFO out of signing in. Its id carries its end, its bytes are an HMAC under the
  // session secret over the company and the id, and nothing is stored until a sign-in takes it (once: passkeyLogin).
  if (purpose === "sign-in" && secret) return statelessChallenge(secret, tenantId, now);
  const own = purpose === "step-up" ? `u${person ? (await sha256Hex(`${tenantId}|${person}`)).slice(0, 16) : ""}` : "c", id = `${own}${randomToken(12)}`;
  const challenge = randomToken(32);
  // Expired challenges go at once, and a company has a bounded number open (red team round 4: every unauthenticated
  // call added a row until the daily housekeeping; from many addresses that was unbounded). Only a signed-in person's
  // step-up makes such a row now: its callers are authenticated.
  await sql.run("DELETE FROM challenges WHERE tenant_id = ? AND expires_at <= ?", [tenantId, now.toISOString()]);
  const open = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges WHERE tenant_id = ? AND used_at IS NULL", [tenantId]))?.n ?? 0;
  const mine = person ? (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges WHERE tenant_id = ? AND used_at IS NULL AND substr(id, 1, 17) = ?", [tenantId, own]))?.n ?? 0 : 0;
  if (mine >= MAX_OPEN_PER_PERSON) throw new AuthError(429, "you started this too often; wait a few minutes and try again");
  if (open >= MAX_OPEN_CHALLENGES) throw new AuthError(429, "too many sign-ins are open for this company; try again in a few minutes");
  await sql.run("INSERT INTO challenges (id, tenant_id, challenge, expires_at) VALUES (?, ?, ?, ?)", [id, tenantId, challenge, new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString()]);
  return { challenge_id: id, challenge };
}

/** A stateless sign-in challenge's id: "c", 16 random characters, ".", its end in milliseconds (base 36). */
export const STATELESS_CHALLENGE_ID = /^c([A-Za-z0-9_-]{16})\.([0-9a-z]{6,12})$/;
const challengeBytes = (secret: string, tenantId: string, id: string) => hmacB64u(`purser/signin-challenge/v1:${secret}`, `${tenantId}|${id}`);

/** A sign-in challenge that is stored nowhere: its bytes are derived from the session secret, the company and its id. */
export async function statelessChallenge(secret: string, tenantId: string, now: Date): Promise<{ challenge_id: string; challenge: string }> {
  const id = `c${randomToken(12)}.${(now.getTime() + CHALLENGE_TTL_MS).toString(36)}`;
  return { challenge_id: id, challenge: await challengeBytes(secret, tenantId, id) };
}

/**
 * The bytes of a stateless sign-in challenge this cloud issued to this company, while it lasts; null for anything else
 * (another company's id, one past its end, one with an end further than a challenge lives, a stored challenge's id).
 */
export async function statelessChallengeBytes(secret: string, tenantId: string, id: string, now: Date): Promise<string | null> {
  const m = STATELESS_CHALLENGE_ID.exec(id);
  if (!m) return null;
  const end = parseInt(m[2]!, 36);
  if (!Number.isSafeInteger(end) || end <= now.getTime() || end > now.getTime() + CHALLENGE_TTL_MS) return null;
  return challengeBytes(secret, tenantId, id);
}

/**
 * What a passkey sign-in that did not work answers, whatever the reason: no such company (or a closed one), a challenge
 * unknown, used or expired, a passkey the company does not know, a signature that does not verify, a person without
 * access. One status (401) and these words, so the answer never tells whether a company exists (production review,
 * 3 Dec: the challenge said 200 or 404, the sign-in "no company"). The reason itself goes to the security log only.
 */
export const SIGN_IN_FAILED = "the sign-in did not work: check the company address and use a passkey made for this company";

/** The challenges of a sign-in that names no company (21 Dec 2026): the passkey itself says which one (companyOfPasskey). */
export const ANY_COMPANY = "";

/** A tenant id no company has: the decoys below ask the database about it, so an unknown company costs the same queries. */
const NO_COMPANY = "";

/**
 * A sign-in challenge for a company that does not exist or is closed: the same shape as newChallenge's (a "c" id of the
 * same length, 32 random bytes) after the same reads, but stored nowhere, so no sign-in can ever take it.
 *
 * What this hides and what it does not: one request, or a few, cannot tell a company from a name that is none (same
 * status, shape and words; the same queries, less the one insert, so the timing is close, not equal). A flood can:
 * a company answers 429 once MAX_OPEN_CHALLENGES of its challenges are open (5 minutes each), a decoy never does.
 * Reaching that takes 200 starts within 5 minutes, past the sign-in limit per address (rate.signInPerMinute), so
 * several addresses; it is left so, rather than store a row for every name anyone types.
 */
export async function decoyChallenge(sql: Sql, now: Date, secret?: string): Promise<{ challenge_id: string; challenge: string }> {
  // Stateless as a company's (newChallenge): the same shape and no write either way, and no cap any more to tell them apart.
  if (secret) return statelessChallenge(secret, NO_COMPANY, now);
  const id = `c${randomToken(12)}`;
  const challenge = randomToken(32);
  await sql.run("DELETE FROM challenges WHERE tenant_id = ? AND expires_at <= ?", [NO_COMPANY, now.toISOString()]);
  await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges WHERE tenant_id = ? AND used_at IS NULL", [NO_COMPANY]);
  return { challenge_id: id, challenge };
}

/**
 * A sign-in for a company that does not exist or is closed: the challenge is "taken" as passkeyLogin would (no row ever
 * matches, decoyChallenge stores none), and it fails with SIGN_IN_FAILED, as every failed sign-in does.
 */
export async function decoyLogin(sql: Sql, challengeId: string, now: Date): Promise<never> {
  const iso = now.toISOString();
  await sql.run("UPDATE challenges SET used_at = ? WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND expires_at > ?", [iso, challengeId, NO_COMPANY, iso]);
  throw new AuthError(401, SIGN_IN_FAILED);
}

/**
 * A passkey enrolment for a company that does not exist or is closed: the enrolment is looked up as enrolPasskey does
 * (no row ever matches) and it fails as an unknown enrolment does, with the same 401 and words. Nothing is created.
 */
export async function decoyEnrol(sql: Sql, enrolmentId: string): Promise<never> {
  await sql.first("SELECT user_id, token_sha256 FROM enrolments WHERE tenant_id = ? AND id = ?", [NO_COMPANY, enrolmentId]);
  throw new AuthError(401, "the enrolment is unknown, used or expired");
}

/**
 * The one open company a passkey was made for, or null: unknown, or the same id in more than one company (someone who
 * registers another person's credential id in a company of their own only sends that person back to typing the company's
 * address). Looked up by the credential's id across companies, as an invite is by its own; the caller learns nothing
 * from it, since the signature is checked next and every failure answers SIGN_IN_FAILED.
 */
export async function companyOfPasskey(sql: Sql, credentialId: string): Promise<string | null> {
  const all = await companiesOfPasskey(sql, credentialId);
  return all.length === 1 ? all[0]! : null;
}
/** The open companies this passkey's id is in, two at most. */
async function companiesOfPasskey(sql: Sql, credentialId: string): Promise<string[]> {
  const rows = await sql.all<{ tenant_id: string }>("SELECT c.tenant_id FROM credentials c JOIN tenants t ON t.id = c.tenant_id AND t.closed_at IS NULL WHERE c.credential_id = ? LIMIT 2", [credentialId]);
  return rows.map((r) => r.tenant_id);
}

/**
 * The bytes of a sign-in challenge issued for `of` (a company, ANY_COMPANY, or a ceremony of its own: ./cfoStop.ts).
 * Used once, whatever the outcome, and taken atomically: the same assertion sent several times at once gets one
 * session (the update succeeds for one request only); a failed attempt cannot be retried with the same challenge.
 */
export async function takeChallenge(sql: Sql, secret: string, of: string, challengeId: string, now: Date): Promise<string> {
  const iso = now.toISOString(), gone = () => new AuthError(401, "the sign-in challenge is unknown, used or expired");
  if (!challengeId.startsWith("c")) throw gone();
  const derived = await statelessChallengeBytes(secret, of, challengeId, now);
  if (derived) {
    // A stateless challenge (newChallenge): taken by writing its row, used at once; a second take of the same id meets
    // the row (its primary key) and is refused. The row goes with the housekeeping once its end is past.
    const end = new Date(parseInt(STATELESS_CHALLENGE_ID.exec(challengeId)![2]!, 36)).toISOString();
    // The rows takes write go once their end is past: anyone may post a sign-in, so none stays for good (review 1.7).
    await sql.run("DELETE FROM challenges WHERE tenant_id = ? AND expires_at <= ?", [of, iso]);
    const taken = await sql.run("INSERT INTO challenges (id, tenant_id, challenge, expires_at, used_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING", [challengeId, of, "stateless", end, iso]);
    if (taken.changes !== 1) throw gone();
    return derived;
  }
  if (STATELESS_CHALLENGE_ID.test(challengeId)) throw gone();
  const taken = await sql.run("UPDATE challenges SET used_at = ? WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND expires_at > ?", [iso, challengeId, of, iso]);
  if (taken.changes !== 1) throw gone();
  return (await sql.first<{ challenge: string }>("SELECT challenge FROM challenges WHERE id = ? AND tenant_id = ?", [challengeId, of]))!.challenge;
}

/** `challengeOf`: the company the challenge was issued for, when the sign-in named none (ANY_COMPANY). */
export async function passkeyLogin(sql: Sql, a: { tenantId: string; challengeOf?: string; challengeId: string; credentialId: string; assertion: AssertionB64; rpId: string; origin: string; secret: string; now: Date; client?: { userAgent: string | null; ip: string | null } }): Promise<{ token: string; role: Role; user_id: string; idle_ms: number; absolute_ms: number }> {
  // The company the challenge was issued for: none when the sign-in named none (ANY_COMPANY).
  const ch = { challenge: await takeChallenge(sql, a.secret, a.challengeOf ?? a.tenantId, a.challengeId, a.now) };
  const db = new TenantDb(sql, a.tenantId);
  const cred = await db.one<{ user_id: string; x: string; y: string; counter: number }>("credentials", { credential_id: a.credentialId });
  if (!cred) throw new AuthError(401, "unknown passkey");
// The passkey signs SHA-256("purser/signin/v1" ‖ the challenge issued), derived by the page (30 Nov): never the issued
  // bytes as is, so a sign-in is never an approval and no approval (whose challenge carries the approval tag) signs in.
  const v = await verifyAssertion(a.assertion, { x: cred.x, y: cred.y }, { challenge: await signInChallengeOf(ch.challenge), origin: a.origin, rpId: a.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new AuthError(401, `the passkey sign-in failed (${v.why})`);
  const user = await db.one<{ role: Role; erased_at: string | null; session_gen: number }>("users", { id: cred.user_id });
  if (!user || user.erased_at || (await isDeactivated(sql, a.tenantId, cred.user_id))) throw new AuthError(401, "this person has no access");
  // The counter only moves forward, and the write decides: of two sign-ins at once with one counter, one signs in.
  if (!(await db.takeCounter(a.credentialId, v.counter))) throw new AuthError(401, "the passkey sign-in failed (counter)");
  // Each sign-in is a listed session the person can end on its own (./sessions.ts; ASVS V3.3.4).
  await noteSignIn(sql, a.tenantId, cred.user_id, a.now);
  const idle = await idleHere(sql, a.tenantId, idleMsOf(user.role));
  const sid = await recordSession(sql, { tenantId: a.tenantId, userId: cred.user_id, userAgent: a.client?.userAgent ?? null, ip: a.client?.ip ?? null, now: a.now, expiresAt: new Date(a.now.getTime() + idle) });
  return { token: await sessionToken(a.secret, { tenantId: a.tenantId, userId: cred.user_id, role: user.role, gen: user.session_gen, sid }, a.now), role: user.role, user_id: cred.user_id, idle_ms: idle, absolute_ms: SESSION_ABSOLUTE_MS };
}

// Passkey enrolment in the cloud (security review of 8 November: a credential pushed with a sync key let it sign in as
// the owner). An owner starts it for one person; the person proves the new passkey by signing the enrolment's secret
// with it. A sync push can no longer bring a credential at all.

/** Starts one person's enrolment: its secret is returned once; single use, 30 minutes. */
export async function startEnrolment(db: TenantDb, caller: Caller, userId: string, now: Date): Promise<{ enrolment_id: string; token: string; expires_at: string; accounts_unlinked?: string[] }> {
  const person = await db.one<{ role: Role; erased_at: string | null }>("users", { id: userId });
  if (!person || person.erased_at) throw new AuthError(403, `no person ${userId} in this company`);
  if ((await db.one<{ deactivated_at: string | null }>("people_access", { user_id: userId }))?.deactivated_at) throw new AuthError(403, `${userId} is deactivated: an owner reactivates them first`);
  // A recovery key (an owner who lost their passkey; the platform issued it after checking who asks) enrols that owner
  // and nobody else, even though the company's owners already have passkeys.
  const recovery = caller.kind === "key" && caller.purpose === "recovery";
  if (recovery && (person.role !== "owner" || caller.user !== userId)) throw new AuthError(403, "a recovery key enrols only the owner it was issued for");
  if (person.role === "owner" && !recovery) {
    // An owner's passkey can do everything: once any owner has one, only a signed-in owner may start another. Before
    // that (a new company) the first owner's key may, or the company could never get its first passkey.
    const owners = (await db.select<{ id: string }>("users", { role: "owner", erased_at: null })).map((u) => u.id);
    const ownerPasskeys = await db.count("credentials", { user_id: { in: owners } });
    if (ownerPasskeys > 0 && !(caller.kind === "session" && caller.role === "owner")) throw new AuthError(403, "only a signed-in owner may enrol an owner's passkey");
  }
  const id = `n${randomToken(9)}`.replace(/[^A-Za-z0-9]/g, "x");
  const token = randomToken(32);
  const iso = now.toISOString();
  const expires_at = new Date(now.getTime() + ENROLMENT_TTL_MS).toISOString();
  // Checked again when it commits (red team round 4: counted before an owner's erasure committed, a key got an owner
  // enrolment): the caller is still live, and for an owner's passkey asked by anyone but a signed-in owner, still no
  // owner has one.
  const byOwner = caller.kind === "session" && caller.role === "owner";
  // No passkey yet: whoever accepted the earlier invite with an account may be somebody else who saw its link (review of
  // 22 Dec 2026). A new invite starts over: the accounts linked by the earlier one stop signing in, and their sessions
  // end. Someone with a passkey keeps their accounts: an owner removes one with DELETE /v1/users/{id}/identities/{provider}.
  // Decided when it commits, as is what the event names: an acceptance that finished a moment before is undone as well.
  const unlinked = `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
  const startsOver = "EXISTS (SELECT 1 FROM identity_links WHERE tenant_id = ? AND user_id = ?) AND NOT EXISTS (SELECT 1 FROM credentials WHERE tenant_id = ? AND user_id = ?)";
  const them = [db.tenantId, userId, db.tenantId, userId];
  const ownerByOther = person.role === "owner" && !byOwner && !recovery;
  try {
    // A new enrolment for a person cancels their unused ones (red team round 5: a re-invite left the first link working).
    await db.apply([db.callerGuard(caller, iso), ...(ownerByOther ? [db.noOwnerPasskeyGuard(iso)] : []),
      db.update("enrolments", { user_id: userId, used_at: null, cancelled_at: null }, { cancelled_at: iso }),
      { sql: `INSERT INTO security_events (id, tenant_id, at, kind, actor, detail_json) SELECT ?, ?, ?, 'identity.unlinked', ?,
          json_object('person', ?, 'providers', json((SELECT json_group_array(provider) FROM (SELECT provider FROM identity_links WHERE tenant_id = ? AND user_id = ? ORDER BY provider))), 'why', 'a new invite') WHERE ${startsOver}`,
        params: [unlinked, db.tenantId, iso, caller.principal, userId, db.tenantId, userId, ...them] },
      { sql: `UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ? AND id = ? AND ${startsOver}`, params: [db.tenantId, userId, ...them] },
      { sql: "DELETE FROM identity_links WHERE tenant_id = ? AND user_id = ? AND NOT EXISTS (SELECT 1 FROM credentials WHERE tenant_id = ? AND user_id = ?)", params: them },
      // An acceptance of an earlier invite that is open at a provider cannot finish afterwards (its invite is cancelled too).
      { sql: "DELETE FROM oidc_states WHERE tenant_id = ? AND user_id = ? AND purpose = 'invite'", params: [db.tenantId, userId] },
      db.insert("enrolments", { id, user_id: userId, token_sha256: await sha256Hex(token), created_by: caller.principal, created_by_kind: caller.kind,
        created_by_user: caller.user, by_owner: byOwner ? 1 : 0, recovery: recovery ? 1 : 0, created_at: iso, expires_at })]);
  } catch (e) {
    if (e instanceof WriteConflict) throw new AuthError(403, "the caller was revoked meanwhile, or an owner now has a passkey: only a signed-in owner may enrol an owner's passkey");
    throw e;
  }
  const event = await db.one<{ detail_json: string }>("security_events", { id: unlinked });
  return { enrolment_id: id, token, expires_at, ...(event ? { accounts_unlinked: (JSON.parse(event.detail_json) as { providers: string[] }).providers } : {}) };
}

/** Finishes an enrolment: the secret matches, it is unused and unexpired, and the new passkey signed the secret. */
export async function enrolPasskey(sql: Sql, a: { tenantId: string; enrolmentId: string; token: string; credentialId: string; x: string; y: string; assertion?: AssertionB64; /** Instead of a signature: the registration itself was checked (./firstKey.ts), for a sandbox company's first owner only. */ registered?: { counter: number }; rpId: string; origin: string; now: Date }): Promise<{ user_id: string; credential_id: string; recovery?: true; accounts_unlinked?: string[] }> {
  const db = new TenantDb(sql, a.tenantId);
  const e = await db.one<{ user_id: string; token_sha256: string; created_by: string; created_by_kind: "key" | "session"; by_owner: number; recovery: number }>("enrolments", { id: a.enrolmentId });
  if (!e || !sameString(e.token_sha256, await sha256Hex(a.token))) throw new AuthError(401, "the enrolment is unknown, used or expired");
  const iso = a.now.toISOString();
  // Taken once, atomically, whatever happens next; a cancelled one (a newer invite, its starter revoked or erased) never.
  const taken = await sql.run("UPDATE enrolments SET used_at = ? WHERE tenant_id = ? AND id = ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?", [iso, a.tenantId, a.enrolmentId, iso]);
  if (taken.changes !== 1) throw new AuthError(401, "the enrolment is unknown, used or expired");
  // The new passkey proves itself by signing the sign-in challenge of the enrolment's secret (30 Nov), as a sign-in does.
  let expected: string;
  try { expected = await signInChallengeOf(a.token); } catch { throw new AuthError(401, "the enrolment is unknown, used or expired"); }
  // Only the invite a starter key started: a recovery's, a colleague's and any other passkey still prove themselves by signing.
  if (a.registered && (e.created_by_kind !== "key" || e.recovery === 1 || a.assertion)) throw new AuthError(401, "this passkey has to sign for itself");
  const v = a.registered ? { ok: true as const, counter: a.registered.counter } : a.assertion ? await verifyAssertion(a.assertion, { x: a.x, y: a.y }, { challenge: expected, origin: a.origin, rpId: a.rpId, lastCounter: 0 }) : { ok: false as const, why: "no signature" };
  if (!v.ok) throw new AuthError(401, `the new passkey's signature does not check (${v.why})`);
  const person = await db.one<{ erased_at: string | null; role: Role; session_gen: number }>("users", { id: e.user_id });
  if (!person || person.erased_at || (await isDeactivated(sql, a.tenantId, e.user_id))) throw new AuthError(401, "this person has no access");
  if (await db.one("credentials", { credential_id: a.credentialId })) throw new AuthError(401, "this passkey is already enrolled");
  // Nor another key under the id of a passkey of another company (28 Dec 2026): ids are public, a key is not, and a sign-in
  // that names no company would not know which of the two is meant.
  for (const other of await companiesOfPasskey(sql, a.credentialId))
    if (await sql.first("SELECT 1 AS x FROM credentials WHERE tenant_id = ? AND credential_id = ? AND (x <> ? OR y <> ?)", [other, a.credentialId, a.x, a.y])) throw new AuthError(401, "this passkey is already enrolled");
  // Nor another key under the id of a CFO's passkey that was removed (./cfoStop.ts); that very passkey may come back.
  if (await sql.first("SELECT 1 AS x FROM cfo_old_passkeys WHERE tenant_id = ? AND credential_id = ? AND (x <> ? OR y <> ?)", [a.tenantId, a.credentialId, a.x, a.y])) throw new AuthError(401, "this passkey is already enrolled");
  // Checked again when the passkey is written (red team round 5: an owner enrolment the starter key started was still
  // good after the first owner's passkey existed and the starter key was revoked): whoever started it is still live
  // (the key not revoked or expired, the signed-in person not erased); and an owner's passkey that no signed-in owner
  // started still needs no owner to have one. The first owner's passkey revokes the starter key in the same write.
  const owner = person.role === "owner";
  if (a.registered && !owner) throw new AuthError(401, "this passkey has to sign for itself");
  // An owner recovery: in the same write as the new passkey, the owner's other passkeys go, their sessions end and the
  // recovery key is spent. Until this commits nothing of the old access changes (a recovery never finished does nothing).
  const recovery = owner && e.recovery === 1 && e.created_by_kind === "key";
  // What changed in the company's access lately, for the owners to check after a recovery (red team 6: a thief of the
  // passkey could add an owner, a key or a webhook before the recovery; the recovery event names them all).
  const recent = recovery ? await recentAccessChanges(db, a.now) : null;
  // The accounts linked to this owner (Google, Microsoft, GitHub, Apple) go too (review of 21 Dec 2026): whoever held the
  // lost passkey could have linked their own and would go on reading. The owner is told which, and links again.
  const linked = recovery ? (await db.select<{ provider: string }>("identity_links", { user_id: e.user_id }, { order: ["provider"] })).map((l) => l.provider) : [];
  try {
    await db.apply([db.callerGuard({ kind: e.created_by_kind, principal: e.created_by }, iso), db.inviteStandsGuard(a.enrolmentId, iso),
      ...(owner && !e.by_owner && !recovery ? [db.noOwnerPasskeyGuard(iso)] : []),
      db.insert("credentials", { credential_id: a.credentialId, user_id: e.user_id, x: a.x, y: a.y, counter: v.counter, created_at: iso }),
      ...(owner ? [db.update("api_keys", { purpose: "first-owner", revoked_at: null }, { revoked_at: iso })] : []),
      ...(recovery ? [
        db.delete("credentials", { user_id: e.user_id, credential_id: { op: "<>", v: a.credentialId } }),
        // Incremented in SQL at commit (red team 6: a session signed in between the read and this write survived a set).
        { sql: "UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ? AND id = ?", params: [a.tenantId, e.user_id] },
        db.update("api_keys", { id: e.created_by }, { revoked_at: iso }),
        // Whoever held the lost passkey could make keys as this owner: every key behind the owner goes, with the keys
        // those keys made (they carry the same person), and every invite the owner or those keys started.
        db.update("api_keys", { created_by_user: e.user_id, revoked_at: null }, { revoked_at: iso }),
        db.update("api_keys", { created_by: e.user_id, revoked_at: null }, { revoked_at: iso }),
        ...db.cancelInvitesOf(e.user_id, iso, a.enrolmentId),
        ...signedByEnded(db, e.user_id, iso),
        db.delete("identity_links", { user_id: e.user_id }),
        // A link or an invite acceptance they had open at a provider cannot finish afterwards.
        { sql: "DELETE FROM oidc_states WHERE tenant_id = ? AND user_id = ?", params: [a.tenantId, e.user_id] },
        db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: iso, kind: "recovery.completed", actor: e.user_id,
          detail_json: JSON.stringify({ owner: e.user_id, recovery_key: e.created_by, new_passkey: a.credentialId.slice(0, 12),
            ended: "the owner's other passkeys and sessions, every key behind the owner (and the keys those made), every open invite the owner or those keys started, and every sign-in account linked to the owner", accounts_unlinked: linked,
            check_these: recent }) }),
      ] : [])]);
  } catch (err) {
    if (err instanceof WriteConflict) throw new AuthError(401, "this enrolment no longer holds: whoever started it lost access, or an owner already has a passkey; ask an owner for a new invite");
    throw err;
  }
  return { user_id: e.user_id, credential_id: a.credentialId, ...(recovery ? { recovery: true as const, accounts_unlinked: linked } : {}) };
}

/** How far back a recovery lists the company's access changes. */
const RECENT_CHANGES_DAYS = 30;

/**
 * The company's access changes of the last 30 days, for the recovery event: owners added, owner passkeys enrolled,
 * keys made (live or not) and webhooks set. Names and ids only; never a secret, never a whole webhook address.
 */
async function recentAccessChanges(db: TenantDb, now: Date): Promise<Record<string, unknown>> {
  const since = new Date(now.getTime() - RECENT_CHANGES_DAYS * 86_400_000).toISOString();
  const owners = await db.select<{ id: string; display_name: string; created_at: string; erased_at: string | null }>("users", { role: "owner", created_at: { op: ">=", v: since } });
  const ownerIds = (await db.select<{ id: string }>("users", { role: "owner" })).map((u) => u.id);
  const passkeys = await db.select<{ user_id: string; created_at: string }>("credentials", { user_id: { in: ownerIds }, created_at: { op: ">=", v: since } });
  const keys = await db.select<{ id: string; name: string; scopes: string; created_by: string; created_by_user: string | null; created_at: string; revoked_at: string | null; purpose: string | null }>("api_keys", { created_at: { op: ">=", v: since } });
  const hooks = await db.select<{ url: string; created_at: string; created_by: string; disabled_at: string | null }>("webhooks", { created_at: { op: ">=", v: since } });
  const host = (u: string) => { try { return new URL(u).host; } catch { return "?"; } };
  return {
    since,
    owners_added: owners.map((o) => ({ id: o.id, name: o.erased_at ? "[erased]" : o.display_name.slice(0, 80), at: o.created_at })),
    owner_passkeys_added: passkeys.map((p) => ({ owner: p.user_id, at: p.created_at })),
    keys_made: keys.filter((k) => k.purpose !== "recovery").map((k) => ({ id: k.id, name: k.name.slice(0, 80), scopes: k.scopes, by: k.created_by, at: k.created_at, revoked: !!k.revoked_at })),
    webhooks_set: hooks.map((h) => ({ host: host(h.url), by: h.created_by, at: h.created_at, off: !!h.disabled_at })),
  };
}

/** Failed authentications from one address in the current minute: at the limit, requests are turned away before any lookup. */
export async function failedAuthBlocked(sql: Sql, ip: string, now: Date, max: number): Promise<boolean> {
  const win = Math.floor(now.getTime() / 60_000) * 60;
  const row = await sql.first<{ count: number }>("SELECT count FROM rate_hits WHERE bucket = ? AND window_start = ?", [`authfail:${edgeKey(ip)}`, win]);
  return (row?.count ?? 0) >= max;
}

export async function noteFailedAuth(sql: Sql, ip: string, keyId: string | null, now: Date): Promise<void> {
  const win = Math.floor(now.getTime() / 60_000) * 60;
  for (const b of [`authfail:${edgeKey(ip)}`, ...(keyId ? [`authfail-key:${keyId}`] : [])]) await bump(sql, b, win, 1);
}

/** A counter in a fixed window that grows by `amount` (the mail quota counts bytes); returns the new count. */
export async function bump(sql: Sql, bucket: string, windowStart: number, amount: number): Promise<number> {
  // One statement that counts and reads back its own count (D1 conformance run, 9 Nov: an upsert and then a separate
  // SELECT let sixty concurrent deliveries all read the final total, so every one of them was refused).
  return (await sql.first<{ count: number }>("INSERT INTO rate_hits (bucket, window_start, count) VALUES (?, ?, ?) ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + ? RETURNING count", [bucket, windowStart, amount, amount]))?.count ?? 0;
}

/** A fixed window per key or session: true when the call is within the limit. */
export async function withinRate(sql: Sql, bucket: string, now: Date, limit: { windowSec: number; max: number }): Promise<boolean> {
  const win = Math.floor(now.getTime() / 1000 / limit.windowSec) * limit.windowSec;
  return (await bump(sql, bucket, win, 1)) <= limit.max;
}

/** What an invite's secret is for, without signing in: the company and the person (red team round 5: the link named its
 * company in plain text, so a link could claim any company). Unknown, used, cancelled or expired: 401. */
export async function inviteInfo(sql: Sql, a: { enrolmentId: string; token: string; now: Date }): Promise<{ tenant: string; company: string; person: string; expires_at: string }> {
  const { tenant, company, person, expires_at } = await openInvite(sql, a);
  return { tenant, company, person, expires_at };
}

/** An invite by its secret, still open: whose it is, for the route that starts accepting it with a provider's account. */
export async function openInvite(sql: Sql, a: { enrolmentId: string; token: string; now: Date }): Promise<{ tenant: string; company: string; person: string; expires_at: string; tenantId: string; userId: string; recovery: boolean }> {
  const e = await sql.first<{ tenant_id: string; user_id: string; token_sha256: string; used_at: string | null; cancelled_at: string | null; expires_at: string; recovery: number }>(
    "SELECT tenant_id, user_id, token_sha256, used_at, cancelled_at, expires_at, recovery FROM enrolments WHERE id = ?", [a.enrolmentId]);
  if (!e || !sameString(e.token_sha256, await sha256Hex(a.token)) || e.used_at || e.cancelled_at || e.expires_at <= a.now.toISOString()) throw new AuthError(401, "this invite is unknown, used, replaced or expired; ask an owner for a new one");
  const t = await sql.first<{ slug: string; name: string; closed_at: string | null }>("SELECT slug, name, closed_at FROM tenants WHERE id = ?", [e.tenant_id]);
  const u = await sql.first<{ display_name: string; erased_at: string | null }>("SELECT display_name, erased_at FROM users WHERE tenant_id = ? AND id = ?", [e.tenant_id, e.user_id]);
  if (!t || t.closed_at || !u || u.erased_at) throw new AuthError(401, "this invite is unknown, used, replaced or expired; ask an owner for a new one");
  return { tenant: t.slug, company: t.name, person: u.display_name, expires_at: e.expires_at, tenantId: e.tenant_id, userId: e.user_id, recovery: e.recovery === 1 };
}
