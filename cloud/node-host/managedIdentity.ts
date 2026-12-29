// A token for one of Azure's services, from the managed identity of the container this process runs in: no key and no
// password anywhere. Container Apps answers on this machine's own address, over plain http (IDENTITY_ENDPOINT), with a
// header that only this container knows (IDENTITY_HEADER). Not over fetch: ./outbound.ts lets no fetch of this process
// reach a private address, and this is the one that has to. No Azure SDK.
// The two settings are read when this is made, so before ./settings.ts keepOnly takes them out of the environment.
import { request } from "node:http";

export interface TokenSource {
  /** A token that is still good for a while. Throws when there is none. */
  get(): Promise<string>;
  /** The service refused it: the next get() asks for a new one. */
  forget(): void;
}

/** A new one is asked for when the one at hand has less than this left. */
const RENEW_BEFORE_MS = 5 * 60_000;
const MAX_ANSWER = 64 * 1024;

function ask(url: URL, header: string, timeoutMs: number): Promise<string> {
  return new Promise((ok, no) => {
    const q = request(url, { headers: { "x-identity-header": header }, signal: AbortSignal.timeout(timeoutMs) }, (r) => {
      let text = "";
      r.setEncoding("utf8");
      r.on("data", (s: string) => { text += s; if (text.length > MAX_ANSWER) r.destroy(new Error("its answer is too long")); });
      r.on("error", no);
      // Its own words are left out: they can hold what was asked for.
      r.on("end", () => { if (r.statusCode === 200) ok(text); else no(new Error(`it answered ${r.statusCode}`)); });
    });
    q.on("error", no);
    q.end();
  });
}

export interface IdentityOptions { resource: string; clientId: string; env?: Record<string, string | undefined>; now?: () => number; timeoutMs?: number }

export function managedIdentity(o: IdentityOptions): TokenSource {
  const env = o.env ?? process.env, now = o.now ?? Date.now;
  const endpoint = env.IDENTITY_ENDPOINT, header = env.IDENTITY_HEADER;
  if (!endpoint || !header) throw new Error("this container has no managed identity (IDENTITY_ENDPOINT and IDENTITY_HEADER are not set)");
  const url = new URL(endpoint);
  if (url.protocol !== "http:") throw new Error("the managed identity's address is not the platform's own (http, on this machine)");
  for (const [k, v] of [["api-version", "2019-08-01"], ["resource", o.resource], ["client_id", o.clientId]] as const) url.searchParams.set(k, v);

  let had: { token: string; until: number } | null = null;
  return {
    get: async () => {
      if (had && had.until - now() > RENEW_BEFORE_MS) return had.token;
      let why: string;
      try {
        const a = JSON.parse(await ask(url, header, o.timeoutMs ?? 5_000)) as { access_token?: unknown; expires_on?: unknown };
        const until = Number(a.expires_on) * 1000;
        if (typeof a.access_token !== "string" || !/^[\w.~+/=-]+$/.test(a.access_token) || !(until > now())) throw new Error("its answer holds no token");
        had = { token: a.access_token, until };
        return had.token;
      } catch (e) {
        // Not JSON's own words, nor the error itself as a cause: those repeat a part of what could not be read.
        why = e instanceof SyntaxError ? "its answer could not be read" : e instanceof Error ? e.message : String(e);
      }
      // The one at hand is good to its end.
      if (had && had.until > now()) return had.token;
      throw new Error(`the managed identity gave no token: ${why}`);
    },
    forget: () => { had = null; },
  };
}
