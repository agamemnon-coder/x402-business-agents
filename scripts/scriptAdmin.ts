// Who a script is when it asks a platform route of Purser Cloud (scripts/engine-smoke.ts, load-try.ts, smoke-judge.ts).
// Every Worker asks the admin's own passkey for each platform action (25 Dec 2026, cloud/src/adminPasskeys.ts), and a
// script holds none. So one of two:
//   - a local Worker (`wrangler dev` on this machine, whose ADMIN_KEYS holds a key made for the run): the script makes a
//     software passkey for that key there and signs in with it. Never on any other host: a passkey in a script's memory
//     is no second factor.
//   - a deployed Worker: the session and step-up of the admin's own sign-in, which lasts five minutes
//     (PURSER_ADMIN_SESSION and PURSER_ADMIN_STEP_UP, as scripts/freeze.ts). Without them the script says so.
// Nothing here is ever printed.
import { randomBytes } from "node:crypto";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";

export const TOKEN_VAR = "PURSER_ADMIN_TOKEN", SESSION_VAR = "PURSER_ADMIN_SESSION", STEP_UP_VAR = "PURSER_ADMIN_STEP_UP";
export interface AdminIn { key: string; headers: Record<string, string> }
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** What a script says when a Worker asked for the passkey it does not have. */
export const NEEDS_PASSKEY = `this Worker asks the admin's own passkey for a platform action, and a script has none. Run it against a local Worker, with a key made for the run in ${TOKEN_VAR} (docs/runbook.md, "Platform admin keys", step 6). On a deployed Worker it takes ${SESSION_VAR} and ${STEP_UP_VAR}, from an admin's sign-in less than five minutes ago`;
/** Whether this answer is that refusal (cloud/src/adminPasskeys.ts adminPasskeyGate). */
export const asksPasskey = (r: { status: number; json: Record<string, unknown> }): boolean => r.status === 403 && /^admin_(named_key|passkey_required|step_up_required)$/.test(String(r.json.code));

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");

/** The admin the environment names, asked for before each use, or null when it names none. */
export function scriptAdmin(env: Record<string, string | undefined>, base: string, fetch: Fetch): (() => Promise<AdminIn>) | null {
  const session = env[SESSION_VAR], up = env[STEP_UP_VAR], token = env[TOKEN_VAR];
  if (session && up) return async () => ({ key: session, headers: { [ADMIN_STEP_UP_HEADER]: up } });
  if (!token) return null;
  const { hostname, origin } = new URL(base);
  if (!token.startsWith("pak_") || !LOCAL.test(hostname)) return async () => ({ key: token, headers: {} });
  const pk = softPasskey(), credential_id = b64u(randomBytes(16)), xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
  const post = async (path: string, body: unknown, key?: string): Promise<Record<string, unknown>> => {
    const r = await fetch(`${origin}${path}`, { method: "POST", headers: { origin, "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({})) as Record<string, unknown>;
    if (!r.ok) throw new Error(`the local Worker did not sign the admin in: ${r.status} ${String(j.error ?? "")}${j.code === "admin_passkey_exists" ? " (from an earlier run: make a new key, or start it with an empty store)" : ""}`);
    return j;
  };
  const signed = (challenge: unknown) => { const a = pk.assert("0x00", { challenge: signInChallengeFor(String(challenge)), origin, rpId: hostname }); return { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) }; };
  let registered = false, last: { until: number; admin: AdminIn } | null = null;
  return async () => {
    if (last && last.until > Date.now()) return last.admin;
    if (!registered) {
      const ch = await post("/v1/admin/passkey/challenge", { purpose: "register" }, token);
      await post("/v1/admin/passkey", { challenge_id: ch.challenge_id, credential_id, x: xy(pk.key.qx), y: xy(pk.key.qy), assertion: signed(ch.challenge) }, token);
      registered = true;
    }
    const ch = await post("/v1/admin/signin/challenge", {});
    const s = await post("/v1/admin/signin", { challenge_id: ch.challenge_id, credential_id, assertion: signed(ch.challenge) });
    // A step-up lasts five minutes: a new sign-in after four.
    last = { until: Date.now() + 4 * 60_000, admin: { key: String(s.session), headers: { [ADMIN_STEP_UP_HEADER]: String(s.step_up) } } };
    return last.admin;
  };
}
