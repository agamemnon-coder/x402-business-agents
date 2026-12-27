// A page reaches the browser as Purser made it (27 Dec 2026). Cloudflare can change HTML on its way out: seen live on
// purseragent.com and app.purseragent.com, it added its own analytics script to every page and gave it the page's own nonce,
// so that script ran on the pages where a person signs with a passkey. No setting of a dashboard may decide that: a page is
// marked "no-transform", which tells every server between here and the browser to leave the body alone (RFC 9111 5.2.2.6).
//
// Cloudflare then does not compress it either (its cache-control page says so), and a page would be three times as heavy.
// So the Worker compresses it itself, for a browser that takes gzip. A page that arrives encoded already stays as it is.

/** What the browser itself takes: Cloudflare rewrites the header on its way in and keeps the browser's own beside it. */
const takesGzip = (req: Request): boolean => {
  const own = (req as Request & { cf?: { clientAcceptEncoding?: unknown } }).cf?.clientAcceptEncoding;
  return (typeof own === "string" ? own : req.headers.get("accept-encoding") ?? "").split(",").some((e) => /^\s*gzip\s*(?:;\s*q=(?!0(?:\.0*)?\s*$).*)?$/i.test(e));
};

/** The answer with its page closed to changes; anything that is not a page is handed back as it is. */
export function pageAsMade(req: Request, res: Response): Response {
  if (!(res.headers.get("content-type") ?? "").toLowerCase().startsWith("text/html")) return res;
  const h = new Headers(res.headers), cache = h.get("cache-control");
  if (!/\bno-transform\b/i.test(cache ?? "")) h.set("cache-control", cache ? `${cache}, no-transform` : "no-transform");
  const init = { status: res.status, statusText: res.statusText, headers: h };
  if (!res.body || req.method === "HEAD" || h.has("content-encoding") || !takesGzip(req)) return new Response(res.body, init);
  h.set("content-encoding", "gzip");
  h.set("vary", [...new Set([...(h.get("vary") ?? "").split(",").map((v) => v.trim()).filter(Boolean), "Accept-Encoding"])].join(", "));
  h.delete("content-length");
  // "manual": the body is encoded here already, the runtime sends it as it stands (Cloudflare's own option of Response).
  return new Response(res.body.pipeThrough(new CompressionStream("gzip")), { ...init, encodeBody: "manual" } as ResponseInit);
}
