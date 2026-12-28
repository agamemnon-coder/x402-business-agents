// A desktop client's sign-in returns to a free port on its own computer (24 Dec 2026; RFC 8252 7.3): the port may differ
// from the registered one on localhost, 127.0.0.1 and [::1], and nothing else may. Every other address stays an exact
// match, the code stays bound to the full address actually used, and PKCE stays required.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { authorizeAsk, consent, consentToken, exchange, OAuthRefused, registerClient } from "../cloud/src/claude/oauth.js";
import { toB64u } from "../cloud/src/crypto.js";
import { sqliteSql } from "../cloud/src/node.js";

const SECRET = "oauth-loopback-secret-0123456789", ORIGIN = "https://cloud.test", NOW = new Date("2026-11-20T09:00:00Z");
const VERIFIER = "v".repeat(50), CHALLENGE = toB64u(createHash("sha256").update(VERIFIER).digest());
let sql: ReturnType<typeof sqliteSql>;
beforeAll(async () => { sql = sqliteSql(":memory:"); await ensureSchema(sql); });
afterAll(() => sql.close());

const clientFor = async (...uris: string[]) => (await registerClient(SECRET, { client_name: "Desktop", redirect_uris: uris })).client_id as string;
const query = (client_id: string, redirect_uri: string) => new URLSearchParams({ client_id, redirect_uri, response_type: "code", code_challenge: CHALLENGE, code_challenge_method: "S256", state: "s" });
const allowed = async (registered: string, asked: string) => authorizeAsk(SECRET, ORIGIN, query(await clientFor(registered), asked), undefined, NOW)
  .then((r) => r.ask.redirect_uri, (e: unknown) => (e instanceof OAuthRefused ? `refused: ${e.message}` : `thrown: ${String(e)}`));
const REFUSED = "refused: redirect_uri is not one this client registered";

describe("the loopback port of a client's sign-in", () => {
  it("may differ from the registered one, on the same loopback host and path", async () => {
    for (const [registered, asked] of [
      ["http://127.0.0.1:33418/callback", "http://127.0.0.1:51001/callback"], ["http://localhost/callback", "http://localhost:51001/callback"],
      ["http://[::1]:1455/cb?x=1", "http://[::1]:51001/cb?x=1"], ["http://localhost:8080", "http://localhost:51001"],
    ] as const) expect(await allowed(registered, asked), `${registered} ${asked}`).toBe(asked);
  });

  it("and nothing else may: another host, path, query, scheme, user info or fragment is refused", async () => {
    const R = "http://127.0.0.1:33418/callback?a=1";
    for (const asked of [
      "http://127.0.0.1.evil.example:51001/callback?a=1", "http://localhost@evil.example/callback?a=1", "http://127.0.0.1@evil.example/callback?a=1", "http://localhost:51001/callback?a=1", "http://[::1]:51001/callback?a=1",
      "http://127.0.0.1:51001/other?a=1", "http://127.0.0.1:51001/callback?a=2", "http://127.0.0.1:51001/callback", "http://127.0.0.1:51001/x/../callback?a=1", "http://127.0.0.1:51001/callback?a=1#f",
      "http://user@127.0.0.1:51001/callback?a=1", "https://127.0.0.1:51001/callback?a=1", "http://127.1:51001/callback?a=1", "http://127.0.0.1:51001\\@evil.example/callback?a=1", "http://127.0.0.1:99999/callback?a=1", "http://127.0.0.1:0/callback?a=1", "http://127.0.0.2:51001/callback?a=1",
    ]) expect(await allowed(R, asked), asked).toBe(REFUSED);
    // Off this computer a port is part of the address: exact, as before.
    expect(await allowed("https://app.example/callback", "https://app.example:8443/callback")).toBe(REFUSED);
    expect(await allowed("https://localhost:33418/callback", "https://localhost:51001/callback")).toBe(REFUSED);
  });

  it("binds the code to the address used: issued for port 51001, refused at the token endpoint for 51002, and without the verifier", async () => {
    const client_id = await clientFor("http://127.0.0.1:33418/callback");
    const used = "http://127.0.0.1:51001/callback";
    const codeOf = async () => {
      const { ask } = await authorizeAsk(SECRET, ORIGIN, query(client_id, used), undefined, NOW);
      const out = await consent(sql, SECRET, ORIGIN, new URLSearchParams({ ...ask, consent: await consentToken(SECRET, ask, NOW), act: "demo" }), NOW);
      if (!("redirect" in out)) throw new Error("no redirect");
      expect(out.redirect.startsWith(`${used}?`)).toBe(true);
      return new URL(out.redirect).searchParams.get("code")!;
    };
    const token = (code: string, redirect_uri: string, code_verifier = VERIFIER) => exchange(sql, SECRET, ORIGIN, new URLSearchParams({ grant_type: "authorization_code", code, client_id, redirect_uri, code_verifier }), NOW);
    await expect(token(await codeOf(), "http://127.0.0.1:51002/callback")).rejects.toThrow("not issued to this client, this address");
    await expect(token(await codeOf(), "http://127.0.0.1:33418/callback")).rejects.toThrow("not issued to this client, this address");
    await expect(token(await codeOf(), used, "w".repeat(50))).rejects.toThrow("this verifier");
    expect(await token(await codeOf(), used)).toHaveProperty("access_token");
  });
});
