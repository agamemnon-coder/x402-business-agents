// Who never gets a decoy (./door.ts): whoever carries something that signs them in, and whoever says who they are.
import { AI_CRAWLERS } from "../lib/siteIndex.js";

/** Headers with a key, a session or a proof of one. One that is there is enough, right or wrong. */
const LOGINS = ["authorization", "x-api-key", "api-key", "x-auth-token", "x-access-token", "dpop", "cf-access-jwt-assertion", "cf-access-client-id"];
/** Cookies Cloudflare sets on every visitor by itself (its bot check, its rate limit, its load balancer). */
const CLOUDFLARES_OWN = /^(?:__cf_bm|_cfuvid|__cfruid|__cflb|__cfwaitingroup|cf_clearance|cf_chl_[a-z0-9_]*)$/;

/**
 * A name that says what the program is: a crawler, a monitor, a preview, an assistant that fetches for a person, or
 * anything with an address to ask about it. Purser's own checks are among them (purser-status-check, PurserCloud-Webhook).
 * Nobody proves it here: a program that takes such a name to pass gets the plain 404, which is all there was.
 */
const NAMES_ITSELF = /bot(?![a-z])|crawl|spider|slurp|fetcher|preview|scanner|archiver|monitor|uptime|check(?:er)?\b|validator|externalhit|feed|-user\b|purser|https?:\/\/|www\.|[\w.]@[\w.]/i;
const BY_NAME = new RegExp(AI_CRAWLERS.map((n) => n.replace(/[^\w-]/g, "\\$&")).join("|"), "i");

/** Whether nothing in these headers signs anybody in, and nothing in them says who is asking. */
export function withoutLogin(h: Headers): boolean {
  if (LOGINS.some((n) => h.has(n)) || [...h.keys()].some((n) => n.startsWith("x-purser-"))) return false;
  if ((h.get("cookie") ?? "").split(";").some((c) => c.trim() && !CLOUDFLARES_OWN.test(c.split("=")[0]!.trim()))) return false;
  // Web Bot Auth and RFC 9110's From: a program that says for whom it runs.
  if (h.has("signature-agent") || h.has("from")) return false;
  const ua = h.get("user-agent") ?? "";
  return !NAMES_ITSELF.test(ua) && !BY_NAME.test(ua);
}
