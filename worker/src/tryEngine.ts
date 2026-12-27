// The hands-on demo on the site's own address (12 Nov, owner: "The demo must live on the main site under the Try tab:
// https://kit11.max-31b.workers.dev/try. No jump to purser-try."). One deployment of the engine (purser-try,
// cloud/wrangler.try.jsonc), one database, one spend cap: the site passes /try and the paths its page calls to that
// Worker through a service binding (TRY_ENGINE, worker/wrangler.jsonc), the request unchanged, so its URL keeps the
// site's host and purser-try binds the passkey to it (cloud/src/hostOrigin.ts). Nothing else is passed: /try itself (a redirect to
// Home's demo since 21 Dec 2026), /try/sign and every path under it, /api/*, /hooks/airwallex, /health, /go, the x402 and Alta paths and the site's /assets/* stay
// the site's. /assets/inter.woff2, which the page loads, is the site's own: the same bytes (src/ui/inter.woff2, held
// equal by test/relay-try-engine.test.ts). Without the binding (local tests, an older deploy) none of this applies and
// the site answers /try with its own page, as before.

import { fillLegal, type LegalEntity } from "../../src/lib/legalEntity.js";

/** The service binding's one method used here. */
export interface TryEngine { fetch(req: Request): Promise<Response> }

const ID = "[^/]+";
/** The paths, each in full, and the methods the page (cloud/src/tryPage.ts) calls them with. */
export const TRY_ENGINE_PATHS: readonly (readonly [methods: readonly string[], path: RegExp])[] = [
  // /try is a redirect to the full demo (src/lib/tryRedirect.ts, 23 Dec 2026).
  [["GET", "HEAD"], /^\/try\/full$/],
  [["POST"], /^\/v1\/try\/(start|session)$/],
  // /try/negotiate (15 Nov, cloud/src/try/negotiatePage.ts): the agents' negotiation, its route, and the start's bot
  // check for a visitor who opens it without a /try company in the tab.
  [["GET", "HEAD"], /^\/try\/negotiate$/],
  [["POST"], /^\/v1\/try\/(negotiate|challenge)$/],
  [["GET"], /^\/v1\/try\/negotiate\/recorded$/],
  [["POST"], /^\/v1\/try\/negotiate\/agreed$/],
  // Agent to agent (12 Dec 2026, cloud/src/try/agentsDemo.ts): the demo's state, its passport, the agent's payments and
  // the asks' approvals, each in the visitor's own test company.
  [["GET"], /^\/v1\/try\/agents$/],
  [["POST"], /^\/v1\/try\/agents\/(passport|passport\/draft|pay|pay\/again|rule)$/],
  [["POST"], new RegExp(`^/v1/try/agents/asks/${ID}/(approve|invite)$`)],
  // The second approver in another browser session (13 Dec 2026): its invite opened, its approval.
  [["POST"], /^\/v1\/try\/second\/(open|approve)$/],
  // Stage mode for the finals (cloud/src/try/stagePage.ts): the presenter's page, its counts and its QR code.
  [["GET", "HEAD"], /^\/try\/stage$/],
  [["GET"], /^\/v1\/try\/stage\/stats$/],
  [["POST"], /^\/v1\/try\/stage\/qr$/],
  // Ask Purser (20 Nov, cloud/src/ask/): the chat's page, its button module and its one route, on the site's host too.
  [["GET", "HEAD"], /^\/ask(\/button\.js)?$/],
  [["POST"], /^\/v1\/ask$/],
  [["GET"], /^\/v1\/engine$/],
  [["GET"], /^\/v1\/engine\/(events|samples|suppliers|invoices|vault|vault\/file|export|export\.pdf)$/],
  [["POST"], new RegExp(`^/v1/engine/samples/${ID}$`)],
  [["POST"], /^\/v1\/engine\/(compose|passkey\/start|passkey\/finish)$/],
  // The post-quantum leg beside the passkey (21 Dec 2026, cloud/src/pqHybridUi.ts): its binding, its wrapped seed, and the
  // worker that signs with it. Removing a leg stays Purser Cloud's own.
  [["POST"], /^\/v1\/engine\/passkey\/pq\/(start|finish)$/],
  [["GET"], /^\/v1\/engine\/passkey\/pq\/wraps$/],
  [["GET", "HEAD"], /^\/assets\/pq-approval-worker\.mjs$/],
  [["POST"], new RegExp(`^/v1/engine/invoices/${ID}/(pay|clear|reject)$`)],
  [["GET"], new RegExp(`^/v1/engine/proposals/${ID}(/terms)?$`)],
  [["POST"], new RegExp(`^/v1/engine/proposals/${ID}/(approve|pay|retry)$`)],
  [["POST"], new RegExp(`^/v1/engine/proposals/${ID}/payout/simulate$`)],
  [["GET"], /^\/v1\/(payments|transactions|ledger\/entries)$/],
  // The pilot in 5 minutes (21 Dec 2026, cloud/src/try/pilotFive.ts): its page, a shared report, its routes, and the
  // engine's upload of the visitor's own invoices (only a pilot company's session may use it: cloud/src/try/gate.ts).
  // The sign-in itself stays the site's (/auth/pilot/*, /api/pilot-signin: ./pilotSignin.ts).
  [["GET", "HEAD"], /^\/pilot$/],
  [["GET", "HEAD"], /^\/pilot\/r\/[A-Za-z0-9_.-]{20,200}$/],
  [["GET"], /^\/v1\/pilot\/state$/],
  [["POST"], /^\/v1\/pilot\/(start|reader|standin|share|delete)$/],
  [["POST"], /^\/v1\/engine\/documents$/],
  // Face ID and a post-quantum key (cloud/src/pqHybridUi.ts): the leg's routes and its dedicated worker, from this host.
  [["POST"], /^\/v1\/engine\/passkey\/pq\/(start|finish)$/],
  [["GET"], /^\/v1\/engine\/passkey\/pq\/wraps$/],
  [["GET"], /^\/assets\/pq-approval-worker\.mjs$/],
];

/** Whether the site passes this request to purser-try. */
export const isTryEngineRequest = (method: string, path: string): boolean =>
  TRY_ENGINE_PATHS.some(([methods, re]) => methods.includes(method) && re.test(path));

/** purser-try's answer when the binding is there and the request is one of its paths; otherwise null (the site's own). */
export function tryEngineResponse(req: Request, engine: TryEngine | undefined): Promise<Response> | null {
  if (!engine || !isTryEngineRequest(req.method, new URL(req.url).pathname)) return null;
  return engine.fetch(req);
}

/**
 * The site's footer on a page purser-try made (/pilot): who runs Purser and the links to the terms are regions only the
 * site's Worker can fill, as only it has the entity (27 Dec 2026: /pilot was served with both empty). A page without a
 * region, and everything that is not a page, goes on untouched.
 */
export async function withLegalFooter(res: Response, entity: LegalEntity | null): Promise<Response> {
  if (!entity || !res.body || !/^text\/html\b/i.test(res.headers.get("content-type") ?? "")) return res;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(fillLegal(await res.text(), entity), { status: res.status, statusText: res.statusText, headers });
}
