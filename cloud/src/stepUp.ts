// Step-up for sensitive settings (13 Nov, zero-trust hardening of the console). Since 5 Dec 2026 (controls A4f, ASVS
// V1.2.4) it is ON by default, for new companies and existing ones: "Ask again before sensitive changes" holds unless an
// owner switched it off (with a fresh passkey assertion) since: that choice is stored as step_up -1 (STEP_UP_OFF_CHOSEN).
// A row that says 0, the old default's off (or a choice made under it), is read as on (cloud/migrations/
// 0021_access_hardening.sql sets those to 1 in D1 as well). Before that day it
// was off by default (Max's decision of 13 Nov: signing in is already a passkey). It guards against a stolen session: a
// session is a bearer token that lives in the browser tab (15 or 30 minutes idle by role, 8 hours at most: ./auth.ts), and a stolen one could change who hears about
// payments, make a connector token, add a person or a key. On the routes listed here a session must also show a FRESH
// passkey check: either it was
// signed in with the passkey less than five minutes ago, or it carries a step-up token from a passkey assertion made
// less than five minutes ago. The step-up token is bound to the session it was made for (the hash of that session
// token, the person and the company): copied next to any other session it is refused, and it ends with its session.
//
// CONTROL_ROUTES (5 Dec, A4f): a policy, limit, payee, role or key change needs that fresh check ALWAYS, whatever the
// setting says. Keys are not people and cannot make a passkey assertion: on PROPOSE_ONLY_ROUTES an API key (admin scope
// or not) no longer makes the change at all, it only PROPOSES it (./pendingChanges.ts), and a signed-in owner's fresh
// passkey assertion confirms it. The tighten-only and already-signed paths stay as they were: a key still revokes a key
// (DELETE /v1/keys/{id}: it only takes away), and a key may still propose the CFO's rules (policy/second-key,
// policy/cooldown), which are policy changes the CFO signs with the passkey before anything changes. The SESSION_ONLY
// routes are a signed-in owner's alone (who hears about payments is a person's decision). test/cloud-step-up.test.ts,
// test/cloud-access-hardening.test.ts and test/cloud-route-auth.test.ts hold the lists to the route table.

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
 * An owner's "off" chosen since step-up became the default (A4f, 5 Dec 2026). The old "off" (0) reads as on: it was the
 * old default, or a choice made under it, and the D1 migration 0021 writes it to 1.
 */
export const STEP_UP_OFF_CHOSEN = -1;
/** A /try visitor's test company (./try/start.ts TRY_PREFIX; not imported, to keep this module free of /try). */
const TRY_TENANT_PREFIX = "t_try_";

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
  "POST /v1/webhook", "DELETE /v1/webhook", "POST /v1/webhook/secret",
  "POST /v1/evidence-sink", "DELETE /v1/evidence-sink",
  // The company's own key (./tenantKeys.ts, 4 Dec): which key seals every secret Purser keeps for it.
  "POST /v1/security/customer-key", "POST /v1/security/customer-key/check",
  // A lost laptop (./deviceLost.ts): revoking its notary and vault keys; the report itself carries the owner's passkey.
  "POST /v1/security/devices/lost/challenge", "POST /v1/security/devices/lost",
  "POST /v1/claude/connectors", "DELETE /v1/claude/connectors/{id}",
  "POST /v1/connect/{provider}/start", "DELETE /v1/connect/{provider}",
  // A supplier's agent key for A2A (./a2aCounterparty.ts, 21 Dec 2026): an owner's, with a fresh assertion.
  "POST /v1/a2a/counterparties",
  "POST /v1/keys", "DELETE /v1/keys/{id}", "POST /v1/security/posture-keys", "POST /v1/security/auditor-keys", "POST /v1/security/flow-keys", "POST /v1/security/device-attest-keys", "POST /v1/security/device-read-keys",
  "POST /v1/users", "POST /v1/users/{id}/enrolment", "DELETE /v1/users/{id}/passkeys/{credential}", "DELETE /v1/users/{id}/identities/{provider}", "POST /v1/users/{id}/erase", "POST /v1/users/{id}/profile",
  // A person's lifecycle (./people.ts, 12 Dec 2026): deactivating, reactivating, a role, and the access review.
  "POST /v1/users/{id}/deactivate", "POST /v1/users/{id}/reactivate", "POST /v1/users/{id}/role", "GET /v1/access-review.csv", "GET /v1/access-review", "POST /v1/records/proof", "GET /v1/users/{id}/data", "POST /v1/records/digest-mail",
  "GET /v1/export", "POST /v1/export/staged", "GET /v1/export/staged/{id}", "POST /v1/close", "POST /v1/offboarding",
  "POST /v1/airwallex/account", "POST /v1/airwallex/onboarding-link", "POST /v1/company",
  // Which pages the company's menu shows (./consolePages.ts): a company setting like its name and language.
  "POST /v1/company/pages",
  "POST /v1/engine/security-key/start", "POST /v1/engine/security-key/finish",
  // The approval passkey itself: enrolling one replaces the person's earlier one (security review, 16 Nov).
  "POST /v1/engine/passkey/start", "POST /v1/engine/passkey/finish",
  "POST /v1/engine/supplier-contacts", "POST /v1/engine/callbacks/accounts/{id}/phone", "POST /v1/engine/supplier-contacts/{id}/erase",
  // The runner's post-quantum sync proof (./syncChannel.ts, 4 Dec): pinning a runner's key to a sync key, and requiring
  // the proof or not (stopping it also needs a fresh passkey assertion in the route itself, whatever this setting says).
  "POST /v1/keys/{id}/pq-channel", "POST /v1/security/sync-pq",
  // The per-company IP allowlist for the company's API keys (./keyNetwork.ts, A8).
  "POST /v1/security/ip-allowlist",
  // The models of authenticator approval keys are enrolled from (./passkeyAaguid.ts, P08-006).
  "POST /v1/security/passkey-aaguids",
]);
/**
 * A policy, limit, payee, role or key change (A4f, 5 Dec 2026): a fresh passkey check always, whatever the company's
 * setting. Policy and limits are the CFO's passkey-signed proposals (the engine's policy routes); a payee is added only
 * through the CFO's passkey too (POST /v1/engine/invoices/{id}/supplier): both stay as they were for a key, and a
 * session filing them needs the fresh check. Not here: POST /v1/engine/invoices/{id}/practice-supplier (29 Dec 2026, the
 * owner: "sign once and done"). It takes a published test account of a sandbox company and nothing else, pays nothing, and
 * the first payment to it is always signed (src/policy/testSupplier.ts awaitsFirstSignature), so that signature is the
 * passkey a second question would only ask twice. Roles are people and their passkeys; keys are API keys, the runner's
 * pinned sync key and the network they may call from.
 */
export const CONTROL_ROUTES: ReadonlySet<string> = new Set([
  "POST /v1/keys", "DELETE /v1/keys/{id}", "POST /v1/keys/{id}/pq-channel",
  "POST /v1/users", "POST /v1/users/{id}/enrolment", "DELETE /v1/users/{id}/passkeys/{credential}", "DELETE /v1/users/{id}/identities/{provider}", "POST /v1/users/{id}/erase", "POST /v1/users/{id}/profile",
  "POST /v1/security/ip-allowlist", "POST /v1/security/passkey-aaguids", "POST /v1/users/{id}/deactivate", "POST /v1/users/{id}/reactivate", "POST /v1/users/{id}/role",
  "POST /v1/engine/policy/second-key", "POST /v1/engine/policy/cooldown", "POST /v1/engine/invoices/{id}/supplier",
  // The Security settings area (src/policy/securitySettings.ts): a tightening at once after this check; a loosening
  // also needs a fresh passkey ASSERTION in the route itself, then the CFO's passkey over the exact change.
  "POST /v1/engine/policy/security",
  // The practice limit of a sandbox company (./sandboxRoutes.ts, 23 Dec 2026): from then on small practice payments go
  // out without a signature. A limit, so the same check, though it is the approver's own switch and never the CFO's policy.
  "POST /v1/sandbox/practice-limit",
]);
/**
 * What an API key may only PROPOSE (A4f): the change waits for a signed-in owner's fresh passkey assertion
 * (POST /v1/changes/{id}/challenge, then .../confirm with an assertion over it: ./pendingChanges.ts). A starter key (first-owner) and an owner recovery key keep their
 * one enrolment: there is no owner passkey yet, or none left, to confirm it (both are held to that one call in the router).
 * Pinning a runner's post-quantum key to a sync key (POST /v1/keys/{id}/pq-channel) stays a key's: it is done once per
 * key, refused when one is pinned, and only ever adds a proof that key must then carry (a tightening).
 */
export const PROPOSE_ONLY_ROUTES: ReadonlySet<string> = new Set(["POST /v1/keys", "POST /v1/users", "POST /v1/users/{id}/enrolment", "POST /v1/users/{id}/erase"]);
/** Key purposes held to one enrolment by the router, which a key-proposal would only stall: the bootstrap and the recovery. */
export const PROPOSE_EXEMPT_PURPOSES: ReadonlySet<string> = new Set(["first-owner", "recovery"]);
/**
 * Who hears about payments (security review item 1, 30 Nov): alert targets, chat hooks, the signed webhook, the
 * step-up setting itself and a second owner's confirmation of a waiting target. A session needs a fresh passkey
 * ASSERTION here (a step-up token), always: the five minutes after sign-in do not count, since a stolen session is
 * itself a fresh sign-in. (An admin key may still set the webhook: keys are scoped, expiring and logged; the change is
 * told to every owner and waits out its activation, ./activation.ts.)
 */
export const ASSERTION_ROUTES: ReadonlySet<string> = new Set(["POST /v1/alerts/targets", "DELETE /v1/alerts/targets/{id}", "POST /v1/chat-hooks/{product}", "DELETE /v1/chat-hooks/{product}",
  "POST /v1/webhook", "DELETE /v1/webhook", "POST /v1/webhook/secret", "POST /v1/security/settings", "POST /v1/alerts/pending/{id}/confirm", "POST /v1/evidence-sink", "DELETE /v1/evidence-sink",
  "POST /v1/security/customer-key",
  // Sentinel Guard (./guard.ts): undoing what it did is a person's, with a fresh passkey assertion.
  "POST /v1/security/guard/{id}/undo",
  // Letting go a signed payment that no alert channel was told of (./engine/routes.ts): the approver's, with a fresh
  // assertion. The hold exists because the page itself may be false, so a tap in it is too little. It approves no terms.
  "POST /v1/engine/proposals/{id}/release",
  // A Sentinel posture key for the workstation's Cloud app (./auth.ts POSTURE_KEY_PURPOSE): an owner's, with a fresh assertion.
  "POST /v1/security/posture-keys",
  // An outside auditor's link (./headless/auditor.ts, 24 Dec 2026): whoever has it reads the company's approvals record
  // for up to 30 days, so a stolen session must not make one.
  "POST /v1/headless/auditor-links",
  // A person's e-mail address is where security notices go (24 Dec 2026): a stolen session must not turn them away.
  "POST /v1/users/{id}/profile",
  // An external auditor key (./auth.ts AUDITOR_KEY_PURPOSE): an owner's, with a fresh assertion.
  "POST /v1/security/auditor-keys",
  // A flow key for Power Automate or another no-code tool (./auth.ts FLOW_KEY_PURPOSE): an owner's, with a fresh assertion.
  "POST /v1/security/flow-keys",
  // Who may talk to the company from Slack, Teams or by ask mail (./headless/routes.ts): an owner's, with a fresh
  // assertion, as a chat hook is. Unlinking only tightens and takes the session alone.
  "POST /v1/headless/channels", "POST /v1/headless/email-senders",
  // A file the malware scan refused, let in by an owner (25 Dec 2026, src/ap/fileQuarantine.ts): with a fresh assertion,
  // so a stolen session cannot walk a file past the scan. Its invoice is held all the same.
  "POST /v1/engine/stopped-files/{id}/let-in",
  // A supplier's agent key for A2A (./a2aCounterparty.ts): an owner's, with a fresh assertion.
  "POST /v1/a2a/counterparties",
  // A laptop's device-attest key (./auth.ts DEVICE_ATTEST_PREFIX): an owner's, with a fresh assertion.
  "POST /v1/security/device-attest-keys",
  // A laptop's reading key (./auth.ts DEVICE_READ_PREFIX): an owner's, with a fresh assertion.
  "POST /v1/security/device-read-keys",
  // The IP allowlist for keys (A8): an owner's, with a fresh assertion. (Confirming what a key proposed takes its own
  // assertion over that change's challenge: ./pendingChanges.ts.)
  "POST /v1/security/ip-allowlist",
  // The AAGUID allowlist for approval keys (./passkeyAaguid.ts, P08-006): an owner's, with a fresh assertion.
  "POST /v1/security/passkey-aaguids",
  // A supplier contact in the master data (X-PLAN-062): what a call-back of a changed bank account is made on; an owner's,
  // with a fresh assertion (a stolen session must not plant the number a fraudster answers).
  "POST /v1/engine/supplier-contacts", "POST /v1/engine/callbacks/accounts/{id}/phone", "POST /v1/engine/supplier-contacts/{id}/erase",
  // The pilot sandbox's reset (../sandboxRoutes.ts): an owner's, with a fresh assertion.
  "POST /v1/sandbox/reset",
  // Ask Purser's own kill switch for the company (./ask/routes.ts, X-PLAN-113): an owner's, with a fresh assertion.
  "POST /v1/ask/settings",
  // Revealing what an agent was asked behind a payment's intent commitment (src/evidence/disputePack.ts): an owner's,
  // with a fresh assertion (a stolen session must not read the prompts).
  "POST /v1/payments/{id}/evidence/reveal",
  // A person's lifecycle (./people.ts, 12 Dec 2026): an owner's, with a fresh passkey assertion (a stolen session must
  // not lock the owners out, nor read who has access).
  "POST /v1/users/{id}/deactivate", "POST /v1/users/{id}/reactivate", "POST /v1/users/{id}/role", "GET /v1/access-review.csv", "GET /v1/access-review", "POST /v1/records/proof", "GET /v1/users/{id}/data", "POST /v1/records/digest-mail",
  // Everything the company has, in one answer or in parts, and the fresh links to those parts (24 Dec 2026): a stolen session
  // must not take the books with it. A scheduled backup's admin key still may; every owner is told either way (./app.ts).
  "GET /v1/export", "POST /v1/export/staged", "GET /v1/export/staged/{id}",
  // The company's supplier list (./valueRoutes.ts, 12 Dec): a signed-in person's (owner or AP clerk), with a fresh
  // assertion (a stolen session must not plant the account an invoice is then said to match); a key is refused.
  "POST /v1/suppliers/import"]);
/**
 * Step-up routes a key may not call at all: a signed-in owner only. Round 7's three routes that end a hold (an invoice's
 * rejection, a copy's release, the payee's bank asked again) are here and on no five-minute step-up list: each takes the
 * person's passkey over that one action's one-time confirmation instead (./holdActions.ts), checked in the route.
 */
export const SESSION_ONLY_ROUTES: ReadonlySet<string> = new Set(["POST /v1/records/proof", "POST /v1/alerts/targets", "DELETE /v1/alerts/targets/{id}", "POST /v1/chat-hooks/{product}", "DELETE /v1/chat-hooks/{product}", "POST /v1/security/settings", "POST /v1/offboarding", "POST /v1/alerts/pending/{id}/confirm", "POST /v1/evidence-sink", "DELETE /v1/evidence-sink", "POST /v1/security/customer-key", "POST /v1/security/guard/{id}/undo", "POST /v1/security/posture-keys", "POST /v1/security/auditor-keys", "POST /v1/security/flow-keys", "POST /v1/headless/auditor-links", "POST /v1/headless/channels", "POST /v1/headless/email-senders", "POST /v1/security/device-attest-keys", "POST /v1/security/device-read-keys", "POST /v1/a2a/counterparties", "POST /v1/security/ip-allowlist", "POST /v1/security/passkey-aaguids", "POST /v1/engine/supplier-contacts", "POST /v1/engine/callbacks/accounts/{id}/phone", "POST /v1/engine/own-account", "POST /v1/sandbox/reset", "POST /v1/ask/settings", "POST /v1/payments/{id}/evidence/reveal", "POST /v1/users/{id}/deactivate", "POST /v1/users/{id}/reactivate", "POST /v1/users/{id}/role", "POST /v1/users/{id}/profile", "GET /v1/access-review.csv", "POST /v1/suppliers/import", "POST /v1/engine/invoices/{id}/rejection", "POST /v1/engine/invoices/{id}/release-copy", "POST /v1/engine/payees/{id}/ask-bank", "POST /v1/engine/hold-actions/challenge", "POST /v1/engine/proposals/{id}/own-bank-check", "POST /v1/engine/proposals/{id}/file-thrown-away", "POST /v1/engine/proposals/{id}/release", "POST /v1/engine/supplier-contacts/{id}/erase", "POST /v1/engine/stopped-files/{id}/let-in", "GET /v1/access-review", "POST /v1/engine/invoices/{id}/hold-cleared", "POST /v1/engine/invoices/{id}/release-debit", "POST /v1/engine/invoices/{id}/correction-set-aside"]);
/**
 * Writes a signed-in person's session makes, with no fresh passkey check (12 Dec): what the company did with an invoice
 * in its own process, its payments file, whether a finding of the Finder is right, and what was read wrong on an invoice (22 Dec: a correction only ever holds it, src/ap/correct.ts). They record a statement of a person and never move money, approve,
 * release or change a supplier; a key is refused whatever its scopes, as on SESSION_ONLY_ROUTES.
 */
export const SESSION_WRITE_ROUTES: ReadonlySet<string> = new Set(["POST /v1/finder/answers", "POST /v1/shadow/marks", "POST /v1/shadow/import", "POST /v1/engine/invoices/{id}/correction", "POST /v1/engine/invoices/{id}/read-again", "POST /v1/engine/invoices/{id}/do-not-pay",
  // 24 Dec 2026: "I paid this at my own bank", and opening that bill again (./engine/outsideRoutes.ts). Neither pays.
  "POST /v1/engine/invoices/{id}/paid-elsewhere", "POST /v1/engine/invoices/{id}/paid-elsewhere/reopen",
  // 1 Jan 2027: a person in a call asks a colleague for their key (./askKey.ts). It approves and pays nothing; a program asks nobody.
  "GET /v1/its-me", "POST /v1/its-me", "GET /v1/its-me/{id}", "POST /v1/its-me/{id}",
  // 30 Dec 2026: a person accepts a credit note they checked with its supplier. It is booked; nothing is paid, and no payment changes.
  "POST /v1/engine/invoices/{id}/accept-credit",
  // The mails that brought no invoice (./mailLeft.ts): what they say is read by people only.
  "GET /v1/mail/no-invoice", "GET /v1/mail/{id}/summary", "POST /v1/mail/{id}/settle", "GET /v1/mail/mailbox/{id}",
  // 26 Dec 2026: who looks into a difference with the bank, and who closes it (P25-027): records of two people, nothing moves.
  "POST /v1/engine/reconciliation/{id}/take", "POST /v1/engine/reconciliation/{id}/sign-off",
  // 25 Dec 2026: a purchase order and what arrived against it (P13-011): records of a person; a bill they let through is paid as any other, signed above the limit.
  "POST /v1/engine/purchase-orders", "POST /v1/engine/purchase-orders/receipt", "POST /v1/engine/purchase-orders/close", "POST /v1/engine/purchase-orders/link", "POST /v1/engine/purchase-orders/unlink", "POST /v1/engine/purchase-orders/import",
  // 25 Dec 2026: a file the malware scan refused, deleted before its time (src/ap/fileQuarantine.ts).
  "POST /v1/engine/stopped-files/{id}/delete",
  // 22 Dec 2026: "Stop all payments". Stopping takes the session alone; starting again only makes a proposal, which the approval passkey signs.
  "POST /v1/engine/payment-stop",
  // How a bill is booked and the company's own codes (22 Dec, ./bookRoutes.ts): records, with who and why; no money.
  // A file for the bookkeeping package (30 Dec 2026, ./bookFiles.ts): a record of what was handed over, so nothing is booked twice.
  "POST /v1/books/files", "POST /v1/books/files/codes", "POST /v1/books/codes", "POST /v1/books/codes/import", "POST /v1/engine/invoices/{id}/booking",
  // 24 Dec 2026: the company's own record of data breaches (./incidents.ts): the route itself admits only an owner or the CFO.
  "POST /v1/incidents", "POST /v1/incidents/{id}/lines",
  // 24 Dec 2026: what one person made less strict (./looseningWait.ts). Starting it takes the second person's own passkey over that very change, checked in the route; stopping it keeps the stricter setting.
  "POST /v1/waiting/{id}/confirm", "POST /v1/waiting/{id}/stop",
  // 24 Dec 2026: that this person read what the AI gets wrong (./aiTold.ts).
  "POST /v1/me/ai-told",
  // 29 Dec 2026: an owner ticks that Purser may read the company's uploaded invoices, or takes it back (./ownReadConsent.ts): in person only.
  "POST /v1/company/own-read", "POST /v1/company/own-read/withdraw",
  // 31 Dec 2026: that a supplier was asked about a stopped invoice (./questions.ts), and the company's payment day, an owner's
  // (./payday.ts). Records of a person: neither files, approves, releases or pays, and Purser writes to nobody.
  "POST /v1/invoices/{id}/question", "POST /v1/payday",
  // 1 January 2027: a line of the month's end, booked or left by somebody who does the books, and the Controller asked to look (./monthEnd.ts). Books only: nothing is paid, filed or closed.
  "POST /v1/month-end/answers", "POST /v1/month-end/look",
  // The invoices that name a person (./engine/routes.ts): it only reads, but the question is a person's data, so it is in the body; an owner's alone.
  "POST /v1/engine/person-search"]);
/**
 * Round 7 (./holdActions.ts): the routes that end a possible invoice clone's hold or ask the payee's bank again, and
 * the one-time confirmation they take. Session-only, an owner's (admin); instead of a five-minute step-up, each action
 * takes the person's passkey over that one action's bound, one-time challenge, checked in the route. The router refuses
 * a key here too (requireStepUp).
 */
export const BOUND_ACTION_ROUTES: ReadonlySet<string> = new Set(["POST /v1/engine/hold-actions/challenge", "POST /v1/engine/invoices/{id}/rejection", "POST /v1/engine/invoices/{id}/release-copy", "POST /v1/engine/payees/{id}/ask-bank",
  // 22 Dec 2026: "I checked it, carry on" on a held invoice, over its content and exactly the reasons shown.
  "POST /v1/engine/invoices/{id}/hold-cleared",
  // 22 Dec 2026: a bill its supplier says it collects, paid by the company after all, over the latest notice shown.
  "POST /v1/engine/invoices/{id}/release-debit",
  // 24 Dec 2026: a supplier's own correction with no invoice left to reject, set aside (./a2aCorrections.ts).
  "POST /v1/engine/invoices/{id}/correction-set-aside",
  // 22 Dec 2026: the company's own account for bank files, over its exact values; a bank statement line an owner checked.
  "POST /v1/engine/own-account", "POST /v1/engine/proposals/{id}/own-bank-check",
  // 24 Dec 2026: a file for the own bank that was never uploaded, over exactly that file.
  "POST /v1/engine/proposals/{id}/file-thrown-away"]);
/** Whether no key may call a route at all: a session-only step-up route or a session write. */
export const sessionOnly = (routeKey: string): boolean => SESSION_ONLY_ROUTES.has(routeKey) || SESSION_WRITE_ROUTES.has(routeKey);
/**
 * Routes that need a fresh passkey check whatever the setting says: the setting itself, offboarding the company, who
 * hears about payments, and every policy, limit, payee, role or key change (CONTROL_ROUTES, A4f).
 */
export const ALWAYS_STEP_UP_ROUTES: ReadonlySet<string> = new Set(["POST /v1/security/settings", "POST /v1/offboarding", ...ASSERTION_ROUTES, ...CONTROL_ROUTES]);

/**
 * Whether the company asks for the passkey again before sensitive changes: ON unless an owner switched it off since it
 * became the default (STEP_UP_OFF_CHOSEN; A4f: on by default for new and existing companies).
 */
export async function stepUpOn(sql: Sql, tenantId: string): Promise<boolean> {
  const r = await new TenantDb(sql, tenantId).one<{ step_up: number }>("security_settings", { id: "main" });
  // A /try visitor's test company (test money, an hour's life, labelled; its page signs in and enrols at once) keeps the
  // old default: off unless switched on. Every real company is on.
  if (!r) return !tenantId.startsWith(TRY_TENANT_PREFIX);
  return r.step_up !== STEP_UP_OFF_CHOSEN;
}

/** An owner switches it on or off; the change is a security event. */
export async function setStepUp(sql: Sql, tenantId: string, on: boolean, by: string, now: Date): Promise<{ step_up: boolean }> {
  const db = new TenantDb(sql, tenantId);
  const iso = now.toISOString();
  const had = await db.one("security_settings", { id: "main" });
  await db.apply([
    had ? db.update("security_settings", { id: "main" }, { step_up: on ? 1 : STEP_UP_OFF_CHOSEN, updated_at: iso, updated_by: by }) : db.insert("security_settings", { id: "main", step_up: on ? 1 : STEP_UP_OFF_CHOSEN, updated_at: iso, updated_by: by }),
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
  const p = await signedPayload(secret, "pcs", token, Infinity) as { exp?: unknown; m?: unknown; i?: unknown } | null;
  // A session signed in with Google, Microsoft, GitHub or Apple was no passkey check (cloud/src/oidc.ts).
  if (p && p.m !== undefined) return null;
  // Its sign-in as the token says it (12 Dec 2026: a session's end moves with use, its sign-in never does); a token from
  // before then carries none and was made SESSION_TTL_MS before its end.
  if (p && typeof p.i === "number" && Number.isFinite(p.i)) return p.i;
  return p && typeof p.exp === "number" ? p.exp - SESSION_TTL_MS : null;
}

/** A step-up token for this session, after a passkey assertion: five minutes, this session only. */
export async function stepUpToken(secret: string, session: string, caller: Caller, now: Date, /** The passkey that was checked. */ passkey?: string): Promise<{ token: string; expires_at: string }> {
  const exp = now.getTime() + STEP_UP_TTL_MS;
  const body = toB64u(new TextEncoder().encode(JSON.stringify({ t: caller.tenantId, u: caller.principal, s: await bindingOf(session), exp, ...(passkey ? { k: passkey } : {}) })));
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

/** Which passkey this session's fresh step-up token stands for (its credential id), or null: no such token, or one that does not say. */
export async function stepUpPasskey(secret: string, req: Request, caller: Caller, now: Date): Promise<string | null> {
  if (!(await freshPasskey(secret, req, caller, now, { signIn: false }))) return null;
  const p = await signedPayload(`step-up:${secret}`, "pcu", req.headers.get(STEP_UP_HEADER) ?? "", Infinity) as { k?: unknown } | null;
  return typeof p?.k === "string" ? p.k : null;
}

/**
 * When this session's step-up token was issued (its exp minus STEP_UP_TTL_MS), as the token signed it, or null: no
 * token, one that does not verify, or one of another session or person. No clock is asked here: the caller hands the
 * time on as a passkey proof's verified_at, and whoever reads the proof judges its freshness (src/policy/alarmPause.ts).
 */
export async function stepUpIssuedAt(secret: string, req: Request, caller: Caller): Promise<Date | null> {
  if (caller.kind !== "session") return null;
  const up = req.headers.get(STEP_UP_HEADER) ?? "";
  if (!up.startsWith("pcu.") || up.length > 1000) return null;
  const p = await signedPayload(`step-up:${secret}`, "pcu", up, Infinity) as { t?: unknown; u?: unknown; s?: unknown; exp?: unknown } | null;
  if (!p || typeof p.exp !== "number" || !Number.isFinite(p.exp)) return null;
  if (p.t !== caller.tenantId || p.u !== caller.principal || p.s !== (await bindingOf(bearer(req.headers.get("authorization"))))) return null;
  return new Date(p.exp - STEP_UP_TTL_MS);
}

/**
 * The approver's own keys (approve scope): enrolling or replacing an approval passkey or a security key is a key change
 * too (A4f), so a fresh passkey check always, whatever the setting.
 */
export const CONTROL_APPROVER_ROUTES: ReadonlySet<string> = new Set(["POST /v1/engine/passkey/start", "POST /v1/engine/passkey/finish", "POST /v1/engine/security-key/start", "POST /v1/engine/security-key/finish"]);

/**
 * The gate the router runs on a step-up route, after the route's scope check. A key never calls a session-only route;
 * a session needs a fresh passkey check on the setting itself always, and on the other sensitive routes when the
 * company switched "Ask again before sensitive changes" on. A session somewhere new to its person (./newPlace.ts) needs
 * one on every such route, whatever the setting says, and its own sign-in does not count as one.
 */
export async function requireStepUp(sql: Sql, secret: string, routeKey: string, req: Request, caller: Caller, now: Date): Promise<void> {
  if (SESSION_WRITE_ROUTES.has(routeKey) && caller.kind === "key") throw new AuthError(403, "only a signed-in person records this; a key cannot");
  if (BOUND_ACTION_ROUTES.has(routeKey) && caller.kind === "key") throw new AuthError(403, "only a signed-in owner changes this, with their passkey; a key cannot");
  const always = ALWAYS_STEP_UP_ROUTES.has(routeKey) || (CONTROL_APPROVER_ROUTES.has(routeKey) && caller.kind === "session" && !caller.tenantId.startsWith(TRY_TENANT_PREFIX));
  if (!STEP_UP_ROUTES.has(routeKey) && !always) return;
  if (caller.kind === "key") {
    if (SESSION_ONLY_ROUTES.has(routeKey)) throw new AuthError(403, "only a signed-in owner changes this, with their passkey; a key cannot");
    return;
  }
  if (!always && !caller.strange && !(await stepUpOn(sql, caller.tenantId))) return;
  if (!(await freshPasskey(secret, req, caller, now, { signIn: !ASSERTION_ROUTES.has(routeKey) && !caller.strange }))) throw new StepUpRequired();
}

/**
 * The passkey check behind a step-up: the signed-in person's own passkey signs a challenge the company issued (used once,
 * five minutes). A passkey of anyone else in the company is refused.
 */
export async function stepUpAssertion(sql: Sql, a: { /** What the challenge was issued for: a step-up (absent), or one proposed change (./pendingChanges.ts changeChallenge). */ purpose?: "change"; caller: Caller; challengeId: string; credentialId: string; assertion: AssertionB64; rpId: string; origin: string; now: Date }): Promise<void> {
  if (a.caller.kind !== "session") throw new AuthError(403, "a step-up is a signed-in person's passkey check; a key has none");
  const iso = a.now.toISOString();
  // Only a challenge of this purpose ("u…", cloud/src/auth.ts newChallenge; "v…" for a change): a sign-in challenge is never taken here.
  if (!a.challengeId.startsWith(a.purpose === "change" ? "v" : "u")) throw new AuthError(401, "the passkey challenge is unknown, used or expired");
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
  if (!(await db.takeCounter(a.credentialId, v.counter))) throw new AuthError(401, "the passkey check failed (counter)");
}
