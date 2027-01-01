// The site Worker's own request line (21 Dec 2026, GDPR: data minimisation, Art. 5(1)(c)). Cloudflare's invocation logs
// are off for this Worker (worker/wrangler.jsonc observability.logs.invocation_logs: false): each of those recorded the
// full URL with its query (where the pilot form's sign-in callback carries the provider's one-time code), the request's
// headers and Cloudflare's location fields for the visitor (request.cf: country, city, postal code, latitude and
// longitude, the network's AS). Purser needs none of that to run the site. In their place this Worker writes one line of
// its own per request: the method, the path without its query or fragment, the status and the time taken. No network
// address, no user agent, no location, no header, no body. The security events (worker/src/core.ts, security.*) keep
// their own fields as before (R6 of docs/compliance/gdpr.md). test/workers-observability.test.ts holds both.

/** Fields a request line may carry; nothing else is ever logged by it. */
export const REQUEST_LINE_FIELDS = ["level", "event", "method", "path", "status", "ms"] as const;
export type RequestLine = { [K in (typeof REQUEST_LINE_FIELDS)[number]]: K extends "status" | "ms" ? number : string };

/**
 * A path without the secret it may carry (24 Dec 2026): a shared pilot report's link (/pilot/r/<link>, cloud/src/try/pilotFive.ts)
 * opens the report for whoever holds it, so the line says only that one was asked for. The link's own shape goes anywhere.
 */
export const withoutLink = (path: string): string => path.replace(/^\/pilot\/r\/.+$/s, "/pilot/r/{link}").replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{16,}\.\d{6,}\.[A-Za-z0-9_-]{16,}/g, "{link}");

/** At most this many characters of a path are logged: a log line stays short. */
export const PATH_MAX = 200;

/** The line for one answered request: never the query, the fragment, a header or Cloudflare's `cf` fields. */
export function requestLine(req: Request, status: number, ms: number): RequestLine {
  let path: string;
  try { path = new URL(req.url).pathname; } catch { path = "unparsed"; }
  const level = status >= 500 ? "error" : status === 401 || status === 403 || status === 429 ? "warn" : "info";
  return { level, event: "request", method: req.method.slice(0, 10), path: withoutLink(path).slice(0, PATH_MAX), status, ms: Math.max(0, Math.round(ms)) };
}

/** Runs `handle`, then writes its request line with `log` (console by default); a thrown error is logged as a 500, then rethrown. */
export async function withRequestLine(req: Request, handle: () => Promise<Response>, log: (line: RequestLine) => void = (l) => console.log(JSON.stringify(l)), now: () => number = () => Date.now()): Promise<Response> {
  const started = now();
  try {
    const res = await handle();
    log(requestLine(req, res.status, now() - started));
    return res;
  } catch (e) {
    log(requestLine(req, 500, now() - started));
    throw e;
  }
}
