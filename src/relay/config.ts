// Where the runner finds the relay Worker and how it proves itself to it. The address is the Worker's fixed
// workers.dev host (read from the Cloudflare account unless KIT11_RELAY_URL is set); it is also the passkeys'
// origin and rpId. The bearer token is KIT11_RELAY_TOKEN, or else derived from the Cloudflare API token: whoever
// holds that token can redeploy the Worker anyway, so the derived token adds no new trust and needs no new secret.

// The token and the viewer keys are derived in src/lib/relayKeys.ts (pure; the audit log's redactor reads them there).
import { existsSync } from "node:fs";
import { relayToken, viewKey, viewKeyWeekly } from "../lib/relayKeys.js";
export { relayToken, viewKey, viewKeyWeekly } from "../lib/relayKeys.js";

/** The Worker's name in worker/wrangler.jsonc; its address is https://<name>.<subdomain>.workers.dev. */
export const WORKER_NAME = "kit11";

export interface RelayConfig {
  url: string;
  origin: string;
  rpId: string;
  token: string;
}

type Env = Record<string, string | undefined>;

export const mfaOn = (env: NodeJS.ProcessEnv = process.env) => env.KIT11_MFA === "on";

/** The link that hands the phone its viewer key and pins the runner's display key (src/relay/sign.ts). */
export const viewerLink = (cfg: RelayConfig, runnerSpki?: string, env: NodeJS.ProcessEnv = process.env, now = new Date()): string => cfg.token === "" ? "(not without the relay token: set KIT11_RELAY_TOKEN to print it)" :
  `${cfg.url}/#view=${mfaOn(env) ? viewKeyWeekly(cfg.token, now) : viewKey(cfg.token)}${runnerSpki ? `&runner=${runnerSpki}` : ""}`;
/** An enrolment is opened with a code the relay checks under the token, so it cannot do without. */
function needsToken(cfg: RelayConfig): string { if (!cfg.token) throw new Error("a passkey is enrolled with the relay token: set KIT11_RELAY_TOKEN for it"); return cfg.token; }
/**
 * The enrolment page with the same key and pin in its fragment (14 Nov: the owner hit "this device needs the viewer
 * link" on /enrol, which needs the viewer key like every /api/ call): one link does both, so no separate viewer link has
 * to be opened first. The fragment never reaches the relay; the page keeps the key and clears it from the address bar.
 */
export const enrolLink = (cfg: RelayConfig, runnerSpki?: string, env: NodeJS.ProcessEnv = process.env, now = new Date()): string =>
  needsToken(cfg) && viewerLink(cfg, runnerSpki, env, now).replace(`${cfg.url}/#`, `${cfg.url}/enrol#`);

async function workersDevUrl(env: Env, fetchImpl: typeof fetch): Promise<string> {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) throw new Error("set KIT11_RELAY_URL, or CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN so the Worker's address can be looked up");
  const res = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain`, { headers: { authorization: `Bearer ${token}` } });
  const body = (await res.json().catch(() => ({}))) as { success?: boolean; result?: { subdomain?: string }; errors?: { message?: string }[] };
  const sub = body.result?.subdomain;
  if (!res.ok || !body.success || !sub) {
    throw new Error(`Cloudflare did not return the workers.dev subdomain (${res.status}: ${(body.errors ?? []).map((e) => e.message).join("; ") || "no detail"})`);
  }
  return `https://${WORKER_NAME}.${sub}.workers.dev`;
}

export async function relayConfig(env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<RelayConfig> {
  const url = new URL(env.KIT11_RELAY_URL ?? (await workersDevUrl(env, fetchImpl)));
  const token = relayToken(env);
  // A runner with a key of its own (./runnerKey.ts) needs the token once: to introduce that key. Without it afterwards it
  // syncs, and prints no viewer link and opens no enrolment, which come from the token.
  if (!token && !(env.PURSER_RELAY_KEY_FILE && existsSync(env.PURSER_RELAY_KEY_FILE))) throw new Error("set KIT11_RELAY_TOKEN or CLOUDFLARE_API_TOKEN: the runner needs a token for the relay");
  return { url: url.origin, origin: url.origin, rpId: url.hostname, token: token ?? "" };
}
