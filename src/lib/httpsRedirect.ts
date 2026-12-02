// Plain http to https, first thing in both Workers' entry points (v1.7.0 security review: purser-try and kit11 answered
// 200 over http://). A request that came over http is sent to the same host, path and query over https: 301 for GET and
// HEAD, 308 for any other method, so a client that follows it keeps its method (a body sent over http was in the clear
// already; nothing of it is read here). Never for a local host, where wrangler dev and the tests run over http, and only
// when Cloudflare's edge says the visitor came over http (x-forwarded-proto or cf-visitor): local workerd serves any host
// name over http and sets neither, so a test's https://cloud.test would otherwise be sent round in a loop.
// HSTS on the https answers (worker/src/core.ts, cloud/src/baseHeaders.ts) keeps a browser from asking over http again.

const LOCAL = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i;

/** Whether Cloudflare's edge reports the visitor's scheme as http (it sets both headers on every request to a Worker). */
function cameOverHttp(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (proto) return proto === "http";
  const visitor = req.headers.get("cf-visitor");
  return !!visitor && /"scheme"\s*:\s*"http"/i.test(visitor);
}

/** The redirect to https for a request that came over http to a public host; null otherwise. */
export function httpsRedirect(req: Request): Response | null {
  const url = new URL(req.url);
  if (url.protocol !== "http:" || LOCAL.test(url.hostname) || !cameOverHttp(req)) return null;
  url.protocol = "https:";
  const status = req.method === "GET" || req.method === "HEAD" ? 301 : 308;
  return new Response(null, { status, headers: { location: url.toString(), "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
