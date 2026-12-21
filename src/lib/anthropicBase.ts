// Where Purser's Claude API calls go (21 Dec 2026): straight to Anthropic, or through Cloudflare AI Gateway.
//
// Without ANTHROPIC_GATEWAY_URL (a plain, non-secret Worker var or environment variable), every call goes to
// https://api.anthropic.com, as before. With it set to the owner's gateway, in exactly the form
//   https://gateway.ai.cloudflare.com/v1/<account id: 32 hex>/<gateway id>/anthropic
// the calls go there instead, with the same path after it (/v1/messages, /v1/messages/count_tokens), the same headers
// (x-api-key and anthropic-version, unchanged) and the same body. Cloudflare, already a sub-processor
// (docs/compliance/third-parties.json), relays them to Anthropic; the owner's gateway "purser-anthropic" has logging
// off (no prompt or answer stored at Cloudflare), its cache off and a rate limit of 60 requests a minute.
//
// The account id is not a secret, but it is the owner's, so it lives in the deployment's config, never here.
// A value that is set but is not exactly that form (another host, plain http, a port, credentials, a query, another
// provider's path) is not used: the call goes direct (fail closed to Anthropic itself), and one event word is logged,
// never the value. The API key is never part of a URL here, and never logged.
//
// Post-quantum TLS (src/lib/pqTls.ts ensurePqTls, docs/security/post-quantum.md): with the gateway on, the hop Purser
// makes is to gateway.ai.cloudflare.com, so what is measured and offered is that hop's key exchange; the hop from
// Cloudflare to Anthropic is Cloudflare's to make.
import { z } from "zod";

export const ANTHROPIC_DIRECT = "https://api.anthropic.com";
export const GATEWAY_HOST = "gateway.ai.cloudflare.com";
/** The one word logged when ANTHROPIC_GATEWAY_URL is set but not a gateway URL Purser uses (the value never is). */
export const GATEWAY_MALFORMED_EVENT = "anthropic_gateway_url_refused";

/** /v1/<account id>/<gateway id>/anthropic: Cloudflare's account ids are 32 lower-case hex; a gateway id is a slug. */
const GATEWAY_PATH = /^\/v1\/[0-9a-f]{32}\/[a-z0-9][a-z0-9_-]{0,63}\/anthropic\/?$/;

/** A gateway URL as Purser uses it, normalised (no trailing slash); anything else does not parse. */
const AnthropicGatewayUrl = z.string().trim().min(1).max(200).transform((raw, ctx) => {
  let u: URL;
  try { u = new URL(raw); } catch { ctx.addIssue({ code: "custom", message: "not a URL" }); return z.NEVER; }
  const ok = u.protocol === "https:" && u.hostname === GATEWAY_HOST && u.port === "" && !u.username && !u.password
    && u.search === "" && u.hash === "" && GATEWAY_PATH.test(u.pathname) && !raw.includes("?") && !raw.includes("#");
  if (!ok) { ctx.addIssue({ code: "custom", message: "not an AI Gateway URL for the Anthropic provider" }); return z.NEVER; }
  return `https://${GATEWAY_HOST}${u.pathname.replace(/\/$/, "")}`;
});

let warned = false;
const warnOnce = (event: string): void => {
  // Once per isolate or process: the env is read on every request in a Worker, and one line says enough.
  if (warned) return;
  warned = true;
  console.warn(JSON.stringify({ level: "warn", event }));
};

/**
 * The base URL for Anthropic's API (no trailing slash; append /v1/messages): the gateway when ANTHROPIC_GATEWAY_URL
 * parses, else https://api.anthropic.com. Unset or empty: direct, nothing logged. Set but malformed: direct, and
 * GATEWAY_MALFORMED_EVENT logged (by `log`, once per process by default).
 */
export function anthropicBaseUrl(env: { ANTHROPIC_GATEWAY_URL?: string | undefined } | undefined, log: (event: string) => void = warnOnce): string {
  const raw = env?.ANTHROPIC_GATEWAY_URL;
  if (raw === undefined || raw.trim() === "") return ANTHROPIC_DIRECT;
  const p = AnthropicGatewayUrl.safeParse(raw);
  if (p.success) return p.data;
  log(GATEWAY_MALFORMED_EVENT);
  return ANTHROPIC_DIRECT;
}

