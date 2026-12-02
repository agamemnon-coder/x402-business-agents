// The relay's derived secrets, the part the redactor needs (2 December, out of src/relay/config.ts so the audit log's
// redactor, src/lib/redact.ts, does not import the relay's configuration): the bearer token and the viewer keys. Pure:
// node:crypto only. src/relay/config.ts re-exports all of it, so its importers are unchanged.
import { createHmac } from "node:crypto";

type Env = Record<string, string | undefined>;

/** KIT11_RELAY_TOKEN, or else derived from the Cloudflare API token (see src/relay/config.ts). */
export function relayToken(env: Env = process.env): string | null {
  if (env.KIT11_RELAY_TOKEN) return env.KIT11_RELAY_TOKEN;
  if (env.CLOUDFLARE_API_TOKEN) return createHmac("sha256", env.CLOUDFLARE_API_TOKEN).update("kit11 relay token v1").digest("hex");
  return null;
}

/**
 * The viewer key (security review M2): the relay serves its data and takes the phone's submissions only with it.
 * Derived from the relay token, so the Worker computes it from the secret it already has (worker/src/core.ts).
 * The CFO gets it once as a link with the key in the #fragment, which browsers never send to a server.
 */
export function viewKey(token: string): string {
  return createHmac("sha256", token).update("kit11 view v1").digest("hex").slice(0, 32);
}

/** D20: the Monday (UTC) that starts d's ISO week (worker/src/core.ts isoWeekStart, the same rule). */
const isoWeekStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7))).toISOString().slice(0, 10);

/** D20: with KIT11_MFA=on the viewer key expires: one per ISO week (the Worker accepts this week's and last week's). */
export function viewKeyWeekly(token: string, now = new Date()): string {
  return createHmac("sha256", token).update(`kit11 view v2 ${isoWeekStart(now)}`).digest("hex").slice(0, 32);
}
