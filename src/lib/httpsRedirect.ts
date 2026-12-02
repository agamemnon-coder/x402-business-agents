// Plain http to https, first thing in both Workers' entry points (v1.7.0 security review: purser-try and kit11 answered
// 200 over http://). A request that came over http is sent to the same host, path and query over https: 301 for GET and
// HEAD, 308 for any other method, so a client that follows it keeps its method (a body sent over http was in the clear
// already; nothing of it is read here). Never for a local host, where wrangler dev and the tests run over http.
// HSTS on the https answers (worker/src/core.ts, cloud/src/baseHeaders.ts) keeps a browser from asking over http again.

const LOCAL = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i;

/** The redirect to https for a request that came over http to a public host; null otherwise. */
export function httpsRedirect(req: Request): Response | null {
  const url = new URL(req.url);
  if (url.protocol !== "http:" || LOCAL.test(url.hostname)) return null;
  url.protocol = "https:";
  const status = req.method === "GET" || req.method === "HEAD" ? 301 : 308;
  return new Response(null, { status, headers: { location: url.toString(), "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
