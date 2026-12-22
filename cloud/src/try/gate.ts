// The try-only gate (cloud/src/app.ts route()): a session of a visitor's test company (tenant id t_try_...) may call
// only the routes listed here, one by one, by method and path; there is no wildcard. Everything else answers 403
// try_only. The visitor's own file upload is in the list only while the switch own_upload is on (a missing switch is
// off); the runner's push (POST /v1/engine/sync) is never in it. A company past its 24 hours answers 410 on every route.
//
// And a try session's 401: a session token the cloud signed itself, for a try company, that no longer works (it expired,
// or its company was swept) is counted against that company, never against the caller's address: one phone that wakes
// up with an old session must not turn away a room on the same Wi-Fi. Forged and unknown tokens are counted per
// address, as for every other caller.
import { signedPayload } from "../crypto.js";
import type { Sql } from "../store.js";
import { isTryTenant, TryRefused } from "./start.js";
import { on, readSwitches } from "./switches.js";
import { isPilotFive } from "./pilotFiveCompany.js";

export const TRY_ROUTES: readonly string[] = [
  "POST /v1/auth/logout",
  "GET /v1/me",
  // The read model.
  "GET /v1/invoices",
  "GET /v1/invoices/{id}",
  "GET /v1/payments",
  "GET /v1/transactions",
  "GET /v1/ledger/entries",
  // The engine.
  "GET /v1/engine",
  "GET /v1/engine/invoices",
  "POST /v1/engine/invoices/{id}/pay",
  // 14 Nov (owner): the sandbox override of a possible duplicate, and Reject (cloud/src/try/engineRoutes.ts).
  "POST /v1/engine/invoices/{id}/clear",
  "POST /v1/engine/invoices/{id}/reject",
  "GET /v1/engine/proposals/{id}",
  "POST /v1/engine/passkey/start",
  "POST /v1/engine/passkey/finish",
  // 4 Dec: the post-quantum leg beside the passkey (src/passkey/pqLeg.ts), bound and removed with its own signature.
  "POST /v1/engine/passkey/pq/start",
  "POST /v1/engine/passkey/pq/finish",
  "GET /v1/engine/passkey/pq/wraps",
  "POST /v1/engine/passkey/pq/{credential}/revoke",
  "POST /v1/engine/proposals/{id}/approve",
  "POST /v1/engine/proposals/{id}/retry",
  "GET /v1/engine/events",
  "GET /v1/engine/vault",
  "GET /v1/engine/vault/file",
  // The hands-on demo's own engine routes.
  "GET /v1/engine/samples",
  "POST /v1/engine/samples/{key}",
  "GET /v1/engine/suppliers",
  "POST /v1/engine/compose",
  // The demo extras (./extraEngineRoutes.ts), each behind its own switch.
  "GET /v1/try/books/effect",
  "GET /v1/try/scenarios/{seed}",
  "POST /v1/try/scenarios/{seed}",
  // /try/negotiate (./negotiateRoutes.ts): the agents' negotiation, before the agreed terms are filed and signed.
  "POST /v1/try/negotiate",
  // The agreed terms on the visitor's own invoice: filed, the original superseded (15 Nov).
  "POST /v1/try/negotiate/agreed",
  "GET /v1/engine/proposals/{id}/terms",
  "POST /v1/engine/proposals/{id}/pay",
  "POST /v1/engine/proposals/{id}/payout/simulate",
  "GET /v1/engine/export",
  "GET /v1/engine/export.pdf",
  // 12 Dec 2026: agent to agent (./agentsDemo.ts), the passport demo in the visitor's own test company.
  "GET /v1/try/agents",
  "POST /v1/try/agents/passport/draft",
  "POST /v1/try/agents/passport",
  "POST /v1/try/agents/pay",
  "POST /v1/try/agents/pay/again",
  "POST /v1/try/agents/asks/{id}/approve",
  // 13 Dec 2026: the second approver from another browser session (its invite), and the CFO-alone rule of a test company.
  // The second session's own calls (POST /v1/try/second/open, /approve) are public: they carry no session at all.
  "POST /v1/try/agents/asks/{id}/invite",
  "POST /v1/try/agents/rule",
];
/** In the list only while the switch own_upload is on, or for a pilot company (./pilotFiveCompany.ts). */
export const UPLOAD_ROUTE = "POST /v1/engine/documents";
/**
 * The pilot in 5 minutes (21 Dec 2026, ./pilotFive.ts): a pilot company's own routes, and the upload of its own
 * invoices, for a pilot company's session only; any other test company is refused them (403 try_only).
 */
export const PILOT_FIVE_ROUTES: readonly string[] = ["GET /v1/pilot/state", "POST /v1/pilot/reader", "POST /v1/pilot/standin", "POST /v1/pilot/share", "POST /v1/pilot/delete"];

/**
 * Whether a try company's session may call this route (its method and its pattern in the route table), and whether the
 * company is still there. Throws the refusal; returns when the call may go on.
 */
export async function tryGate(sql: Sql, tenantId: string, method: string, pattern: string, now: Date): Promise<void> {
  const row = await sql.first<{ expires_at: string; wiped_at: string | null }>("SELECT expires_at, wiped_at FROM try_companies WHERE tenant_id = ?", [tenantId]);
  if (!row || row.wiped_at || row.expires_at <= now.toISOString()) throw new TryRefused(410, "gone", "Your test company was deleted: its time was up, or it was deleted on request.");
  const route = `${method} ${pattern}`;
  if (TRY_ROUTES.includes(route)) return;
  if ((route === UPLOAD_ROUTE || PILOT_FIVE_ROUTES.includes(route)) && (await isPilotFive(sql, tenantId))) return;
  if (route === UPLOAD_ROUTE) {
    let upload: boolean;
    try { upload = on(await readSwitches(sql), "own_upload"); } catch { upload = false; }
    if (upload) return;
  }
  throw new TryRefused(403, "try_only", "A test company can use the hands-on demo's own routes only.");
}

/**
 * The try company a bearer token names when it is a session token this cloud signed (its HMAC is valid), else null.
 * Used only after the token was refused, to count the failure against the company instead of the address.
 */
export async function signedTrySession(secret: string, authorization: string | null): Promise<string | null> {
  const token = /^Bearer (pcs\.\S+)$/.exec(authorization ?? "")?.[1];
  if (!token) return null;
  const p = await signedPayload(secret, "pcs", token, Infinity) as { t?: unknown } | null;
  return p && typeof p.t === "string" && isTryTenant(p.t) ? p.t : null;
}
