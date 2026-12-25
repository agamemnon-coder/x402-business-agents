// One public address for the site (21 Dec 2026, Cloudflare audit). kit11 answers on purseragent.com, a Cloudflare zone
// with WAF custom rules, a rate limit on POST /api/pilot-request (10 per 10 s per address), Page Shield and Access on
// /inbox, and also on its workers.dev address, where none of the zone's rules run. So on a workers.dev host:
// - a public page (src/lib/siteIndex.ts isIndexable: the pages search engines may index) answers 301 to the same path
//   and query on https://purseragent.com: one copy of each page for search engines, and visitors land behind the zone;
// - every state-changing step of the pilot form (the request, the funnel counter, the bot check's challenge, the
//   sign-in and its OAuth start and callback) answers 421 Misdirected Request, so the zone's rate limit and WAF cannot
//   be stepped around. The OAuth clients are registered for purseragent.com only, so this breaks no sign-in.
// And on purseragent.com itself (24 Dec 2026): Cloudflare answers https on more ports than 443, so a full copy of the site
// stood at https://purseragent.com:8443, and a search engine had one of its pages. A public page asked for on another port
// answers 301 to the same page on the normal address.
// Everything else is served as before: the machine endpoints (/v1/*, /api/* reads, /hooks/*, /.well-known/*, /health,
// /status.json, /status/uptime.json) that the deploy's smoke check and the monitors read, the CFO's dashboard, the
// approval and enrolment pages (their passkeys are bound to the host they were made on) and /try/sign's test worlds.
// /inbox and /tools/admin-key keep their own 302 to the domain (worker/src/core.ts). Local and test hosts (localhost,
// relay.internal, a test's own name) are not workers.dev hosts, so nothing changes for them.

import { SITE_URL } from "../../src/ui/siteUrl.js";
import { isIndexable } from "../../src/lib/siteIndex.js";
import { PILOT_CHALLENGE_PATH, PILOT_FUNNEL_PATH, PILOT_REQUEST_PATH } from "../../src/business/pilotRequest.js";
import { COMMON_HEADERS } from "./core.js";
import { isSigninPath } from "./pilotSignin.js";

/** The pilot form's visitor-facing paths whose every request changes state; the owner's paths (behind a key) are not here. */
const PILOT_VISITOR_PATHS: ReadonlySet<string> = new Set([PILOT_REQUEST_PATH, PILOT_FUNNEL_PATH, PILOT_CHALLENGE_PATH]);

/** Whether the request came to a workers.dev address of this Worker (kit11.<account>.workers.dev or any alias of it). */
export function isWorkersDevHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  return h === "workers.dev" || h.endsWith(".workers.dev");
}

/** The pilot form's step that must go through the zone: its request, counter, challenge and sign-in paths. */
export function isPilotZonePath(path: string): boolean {
  return PILOT_VISITOR_PATHS.has(path) || isSigninPath(path);
}

/** The site's own name on another port than https's (a URL never says its scheme's own port). */
const onOtherPort = (url: URL): boolean => url.port !== "" && url.hostname.toLowerCase().replace(/\.$/, "") === new URL(SITE_URL).hostname;

/** On a workers.dev host: 421 for a pilot form step, 301 for a public page; on the site's own name with another port: 301 for a public page; null for anything else. */
export function canonicalHostResponse(req: Request): Response | null {
  const url = new URL(req.url);
  const workersDev = isWorkersDevHost(url.hostname);
  if (!workersDev && !onOtherPort(url)) return null;
  if (workersDev && isPilotZonePath(url.pathname)) {
    return new Response(JSON.stringify({ error: `use ${SITE_URL}` }), {
      status: 421,
      headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="api.json"' },
    });
  }
  if ((req.method === "GET" || req.method === "HEAD") && isIndexable(url.pathname, url.search)) {
    return new Response(null, { status: 301, headers: { ...COMMON_HEADERS, location: `${SITE_URL}${url.pathname}${url.search}` } });
  }
  return null;
}
