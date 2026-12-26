// The baseline security headers on every answer of the cloud (security sweep 3, 15 Nov): the JSON API, redirects, plain
// text and files had only HSTS and nosniff, while the pages had the full set. Applied once, in handle() (./app.ts).
//
// Only what an answer does not set itself is added, so a page's own policy wins (the PDF frame's
// x-frame-options SAMEORIGIN, each page's nonce CSP). CORS headers are never touched. A CSP that allows nothing is
// added only where nothing is ever rendered or run: JSON, plain text and answers without a body (redirects, 204).
// HTML always brings its own CSP; scripts, fonts and images keep none, so their loading is not changed.
import { resourcePolicyOf } from "../../src/lib/resourcePolicy.js";
import { withTrustedTypes } from "../../src/ui/trustedTypes.js";

export const PERMISSIONS_POLICY = "publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(), geolocation=(), payment=(), usb=()";
export const INERT_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Where a browser reports what a page's policy refused (./browserReports.ts). */
export const BROWSER_REPORTS_PATH = "/v1/browser-reports";
/** The response header that names that address, and the words a page's policy carries (report-uri for browsers without report-to). */
export const REPORTING_ENDPOINTS = `purser="${BROWSER_REPORTS_PATH}"`;
export const REPORT_TO = `report-uri ${BROWSER_REPORTS_PATH}; report-to purser`;

const BASELINE: Record<string, string> = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": PERMISSIONS_POLICY,
};

const isHtml = (h: Headers): boolean => (h.get("content-type") ?? "").toLowerCase().startsWith("text/html");

/** Whether nothing in this answer is ever rendered or run, so a CSP that allows nothing cannot break it. */
function inert(res: Response): boolean {
  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  if (!type) return res.body === null || res.status === 204 || (res.status >= 300 && res.status < 400);
  return /^application\/(?:[\w.+-]+\+)?json\b/.test(type) || type.startsWith("text/plain");
}

/**
 * The answer with the baseline headers it lacks; its status, body and every header it set are kept. A page asked for on
 * the provider's own address (`host` ends in .workers.dev) is a second copy of one on the domain: noindex (24 Dec 2026).
 */
export function withBaseline(res: Response, host = ""): Response {
  // A WebSocket upgrade keeps its own object (the cloud has none today; this keeps one working if added).
  if (res.status === 101) return res;
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(BASELINE)) if (!headers.has(k)) headers.set(k, v);
  if (!headers.has("cross-origin-resource-policy")) headers.set("cross-origin-resource-policy", resourcePolicyOf(headers, res.status));
  // An error that does not say how long it may be kept is not kept: a 404 of today is a page tomorrow.
  if (res.status >= 400 && !headers.has("cache-control")) headers.set("cache-control", "no-store");
  if (!headers.has("content-security-policy") && inert(res)) headers.set("content-security-policy", INERT_CSP);
  // Every page requires Trusted Types (P11-007): one that names no policy of its own (no script, or no DOM sink) may make none.
  // One without any CSP is left as it is (test/security-sweep-3-2026-11-15.test.ts): each page of the cloud sends its own.
  const csp = headers.get("content-security-policy");
  // And says where a browser reports what it refused (ASVS 5.0 V3.4.7): counted by rule, nothing else kept (./browserReports.ts).
  if (csp && isHtml(headers)) {
    headers.set("content-security-policy", `${withTrustedTypes(csp).replace(/;\s*$/, "")}; ${REPORT_TO}`);
    headers.set("reporting-endpoints", REPORTING_ENDPOINTS);
  }
  if (host.endsWith(".workers.dev") && !headers.has("x-robots-tag") && isHtml(headers)) headers.set("x-robots-tag", "noindex");
  // An API answer is data, never a page (ASVS V14.4.2): a browser that opens one saves it. A file keeps its own name.
  if (!headers.has("content-disposition") && /^application\/(?:[\w.+-]+\+)?json\b/i.test(headers.get("content-type") ?? "")) headers.set("content-disposition", 'attachment; filename="api.json"');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
