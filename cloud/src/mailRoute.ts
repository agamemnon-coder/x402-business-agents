// A company's mail address, made when the company is made (18 Dec 2026; the owner: "yes, auto address"). Cloudflare
// Email Routing on the mail subdomain takes only literal addresses, so each company needs one rule,
// <slug>@<MAIL_DOMAIN> -> this Worker. With the Worker secret MAIL_ROUTE_TOKEN (a Cloudflare token that may edit the
// Email Routing rules of the zone MAIL_ZONE_ID, nothing else) the Worker adds that rule itself.
//
// It only ever lists rules and adds a literal rule for an address on MAIL_DOMAIN whose action is this Worker: it never
// changes or deletes a rule, never touches the zone's own addresses or catch-all, and never says the token. The host is
// fixed (api.cloudflare.com). A failure is said to the platform owner and changes nothing else: the company is made
// either way, and POST /v1/admin/tenants/{id}/mail-route asks again.
import { z } from "zod";

export interface MailRouteCfg { token: string; zoneId: string; domain: string; worker: string }
export type Outbound = (url: string, init: RequestInit) => Promise<Response>;
export type MailRouted = { address: string; routed: true; created: boolean } | { address: string | null; routed: false; why: string };

const API = "https://api.cloudflare.com/client/v4";
const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;
const ZONE = /^[0-9a-f]{32}$/;
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

// What Cloudflare answers is read, never trusted to have a shape: a rule that does not read is nobody's rule here.
const Rule = z.object({
  matchers: z.array(z.object({ type: z.string().optional(), field: z.string().optional(), value: z.string().optional() })).optional(),
  actions: z.array(z.object({ type: z.string().optional(), value: z.array(z.string()).optional() })).optional(),
});
interface Answer<T> { success?: boolean; result?: T; result_info?: { total_pages?: number } }

/** The company's address, routed to this Worker: added if missing, left alone if there. */
export async function routeMailFor(out: Outbound, cfg: MailRouteCfg | undefined, slug: string): Promise<MailRouted> {
  if (!cfg) return { address: null, routed: false, why: "automatic mail addresses are not set up on this cloud (MAIL_ROUTE_TOKEN)" };
  if (!SLUG.test(slug) || !ZONE.test(cfg.zoneId) || !DOMAIN.test(cfg.domain) || !SLUG.test(cfg.worker)) return { address: null, routed: false, why: "the address or the setting is not valid" };
  const address = `${slug}@${cfg.domain}`;
  const call = async <T>(path: string, init: RequestInit = {}): Promise<Answer<T> | null> => {
    try {
      const r = await out(`${API}/zones/${cfg.zoneId}/email/routing/rules${path}`, { ...init, headers: { authorization: `Bearer ${cfg.token}`, ...(init.body ? { "content-type": "application/json" } : {}) } });
      const j = (await r.json()) as Answer<T>;
      return r.ok && j.success ? j : null;
    } catch { return null; }
  };
  const mine = (r: z.infer<typeof Rule>) => r.matchers?.length === 1 && r.matchers[0]!.type === "literal" && r.matchers[0]!.field === "to" && r.matchers[0]!.value?.toLowerCase() === address;
  for (let page = 1; page <= 20; page++) {
    const got = await call<unknown[]>(`?per_page=50&page=${page}`);
    if (!got || !Array.isArray(got.result)) return { address, routed: false, why: "Cloudflare did not list the mail rules (the token, or Cloudflare)" };
    const hit = got.result.flatMap((r) => Rule.safeParse(r).data ?? []).find(mine);
    if (hit) {
      return hit.actions?.some((a) => a.type === "worker" && a.value?.includes(cfg.worker))
        ? { address, routed: true, created: false }
        : { address, routed: false, why: "a rule for this address exists and sends it elsewhere; it is left as it is" };
    }
    if (got.result.length < 50) break;
  }
  const made = await call<unknown>("", { method: "POST", body: JSON.stringify({
    name: `Purser inbox: ${slug}`, enabled: true,
    matchers: [{ type: "literal", field: "to", value: address }],
    actions: [{ type: "worker", value: [cfg.worker] }],
  }) });
  return made ? { address, routed: true, created: true } : { address, routed: false, why: "Cloudflare did not add the rule (the token, or Cloudflare)" };
}
