// A door in front of the platform's own routes (P09-005; 26 Dec 2026; docs/runbook.md "The platform's door"). Set up, every platform
// route and the platform admin's sign-in first need a login at Cloudflare Access: its signed token, checked here
// (../../src/lib/accessJwt.ts), before the admin key is even read. Then come the admin key and its passkey, as always. So a stolen
// key and a stolen admin session still meet a door that is not Purser's code, with its own login.
//
//   ADMIN_ACCESS_TEAM_DOMAIN, ADMIN_ACCESS_AUD   the Access app over /v1/admin, /v1/stats, /v1/try/ops and /v1/try/admin. Neither is a secret.
//
// Both unset: as before, and GET /v1/health says so (admin_door: none). Only one set, or one that is no such value: the door is
// shut for everybody until it is put right, never open by a typing error. The team's keys not to be read: shut as well.
import { accessApp, accessCerts, verifyAccessJwt, type AccessConfig, type KeySource } from "../../src/lib/accessJwt.js";

export const ACCESS_ASSERTION = "cf-access-jwt-assertion";
export type AdminDoor = { state: "none" } | { state: "access"; app: AccessConfig; keys: KeySource } | { state: "misconfigured" };

/** The door these settings describe. */
export function adminDoorOf(b: { ADMIN_ACCESS_TEAM_DOMAIN?: string | undefined; ADMIN_ACCESS_AUD?: string | undefined }, fetcher: typeof fetch = (u, i) => fetch(u, i)): AdminDoor {
  const team = b.ADMIN_ACCESS_TEAM_DOMAIN?.trim() ?? "", aud = b.ADMIN_ACCESS_AUD?.trim() ?? "";
  if (!team && !aud) return { state: "none" };
  const app = accessApp(team, aud);
  return app ? { state: "access", app, keys: accessCerts(fetcher) } : { state: "misconfigured" };
}

/** Why this request may not come to the platform's routes, or null. Never what was wrong with the token. */
export async function adminDoorRefusal(door: AdminDoor | undefined, req: Request, now: Date): Promise<string | null> {
  if (!door || door.state === "none") return null;
  if (door.state === "misconfigured") return "the platform's door is not set up right (ADMIN_ACCESS_TEAM_DOMAIN, ADMIN_ACCESS_AUD): it stays shut until it is";
  const token = req.headers.get(ACCESS_ASSERTION);
  return token && await verifyAccessJwt(token, door.app, door.keys, now.getTime()) ? null : "the platform's routes are behind a login of their own: open this address in your browser once and sign in there first";
}
