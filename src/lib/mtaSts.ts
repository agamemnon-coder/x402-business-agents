// MTA-STS for purseragent.com (RFC 8461; 15 Dec 2026, the owner: "everything Cloudflare can do"): mail to the domain
// arrives only over TLS to Cloudflare's own mail servers. The kit11 Worker answers on mta-sts.purseragent.com (a custom
// domain of the Worker) with the policy below at /.well-known/mta-sts.txt, and with nothing else on that host. The DNS
// side (`_mta-sts` TXT with the id, `_smtp._tls` TXT for the reports) is in docs/security/domain.md; a change to the
// policy needs a new id there. Checked by src/domainCheck/checks.ts (mtaSts, tlsRpt).
export const MTA_STS_HOST = "mta-sts.purseragent.com";
export const MTA_STS_PATH = "/.well-known/mta-sts.txt";
/** Cloudflare Email Routing's MX hosts (route1..3.mx.cloudflare.net), as the domain's MX records name them. */
export const MTA_STS_MX = ["route1.mx.cloudflare.net", "route2.mx.cloudflare.net", "route3.mx.cloudflare.net"] as const;
/** One week: senders keep the policy that long, refreshing it when the `_mta-sts` id changes. */
export const MTA_STS_MAX_AGE = 604800;
export const MTA_STS_POLICY = ["version: STSv1", "mode: enforce", ...MTA_STS_MX.map((m) => `mx: ${m}`), `max_age: ${MTA_STS_MAX_AGE}`, ""].join("\r\n");

/** The answer on the MTA-STS host: the policy at its path, a 404 for anything else; null on every other host. */
export function mtaStsResponse(req: Request): Response | null {
  const url = new URL(req.url);
  if (url.hostname !== MTA_STS_HOST) return null;
  const headers = { "x-content-type-options": "nosniff", "cache-control": "public, max-age=3600" };
  if (url.pathname === MTA_STS_PATH && (req.method === "GET" || req.method === "HEAD")) return new Response(req.method === "HEAD" ? null : MTA_STS_POLICY, { headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
  return new Response("not found", { status: 404, headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
}
