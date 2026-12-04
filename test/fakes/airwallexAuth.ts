// A stand-in for Airwallex's login and bearer tokens, around the in-memory FakeAirwallex (src/redteam/airwallex.ts): it
// knows one client id and API key (made-up test values), answers POST /authentication/login with a bearer token valid
// 30 minutes (as Airwallex documents), and its guarded rail refuses every call made without a token it issued and that
// is still valid. So a test can tell "paid with the released key" from "paid with something else": a host without the
// key, or with a token that ended, reaches nothing. No network.
import { randomBytes } from "node:crypto";
import type { AirwallexAccessToken } from "../../src/airwallex/client.js";
import type { FakeAirwallex } from "../../src/redteam/airwallex.js";
import type { Rails } from "../../src/executors/index.js";

/** Made-up test values: not a key anywhere. */
export const TEST_CLIENT_ID = "TEST_ONLY_client_bankkey";
export const TEST_API_KEY = "TEST_ONLY_NOT_A_REAL_KEY_bank-key-quorum";

export class FakeAirwallexAuth {
  readonly logins: { ok: boolean; at: number }[] = [];
  private readonly tokens = new Map<string, number>();
  constructor(readonly clock: () => number = Date.now) {}

  /** POST /authentication/login: a token for the right pair, 401 otherwise. */
  readonly fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).endsWith("/authentication/login")) return new Response("{}", { status: 404 });
    const h = new Headers(init?.headers);
    const ok = h.get("x-client-id") === TEST_CLIENT_ID && h.get("x-api-key") === TEST_API_KEY;
    this.logins.push({ ok, at: this.clock() });
    if (!ok) return new Response(JSON.stringify({ code: "credentials_invalid" }), { status: 401 });
    const token = `tok_${randomBytes(12).toString("hex")}`;
    const expiresAt = this.clock() + 30 * 60_000;
    this.tokens.set(token, expiresAt);
    return new Response(JSON.stringify({ token, expires_at: new Date(expiresAt).toISOString() }), { status: 201 });
  }) as typeof fetch;

  /** Whether `token` is one this bank issued and still valid. */
  valid(token: string): boolean {
    const until = this.tokens.get(token);
    return until !== undefined && until > this.clock();
  }

  /** The bank's rail as reached with `access`: every call first presents a valid token, or is refused (401). */
  guardedRails(bank: FakeAirwallex, access: AirwallexAccessToken): Rails {
    const valid = (t: string) => this.valid(t);
    const rail = new Proxy(bank, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver) as unknown;
        if (typeof v !== "function") return v;
        return async (...args: unknown[]) => {
          const t = await access.token();
          if (!valid(t)) throw new Error("401 credentials_invalid: no valid Airwallex token");
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    return { rail, sim: rail } as unknown as Rails;
  }
}
