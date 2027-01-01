// An API key that works only with its key pair (cloud/src/dpop.ts; P08-042, RFC 9449): a copy of the key alone, another key
// pair's proof, a proof used twice, for another address or method, five minutes old or of another key is refused; the example
// published in RFC 9449 verifies; the TypeScript client sends it; and a key made without one works as before.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkProof, DPOP_SCHEMA, MAX_AGE_S, pruneProofs, thumbprint } from "../cloud/src/dpop.js";
import { accessToken } from "../cloud/src/auth.js";
import { newDpopKey, Purser, type DpopKey } from "../sdk/typescript/src/index.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const b64u = (b: Uint8Array | string) => Buffer.from(b).toString("base64url");
const sha = async (s: string) => b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
let c: TestCloud, t: TestTenant, mine: { key: DpopKey; dpop_jkt: string }, key: string;

/** A proof as a program makes it, with anything about it changed. */
async function proof(k: DpopKey, over: { head?: object; claims?: object } = {}, apiKey = key): Promise<string> {
  const head = { typ: "dpop+jwt", alg: "ES256", jwk: k.publicJwk, ...over.head }, claims = { jti: crypto.randomUUID(), htm: "GET", htu: `${ORIGIN}/v1/me`, iat: Math.floor(c.clock.now.getTime() / 1000), ath: await sha(apiKey), ...over.claims };
  const signed = `${b64u(JSON.stringify(head))}.${b64u(JSON.stringify(claims))}`;
  return `${signed}.${b64u(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.privateKey, new TextEncoder().encode(signed))))}`;
}
const ask = (headers: Record<string, string>, path = "/v1/me") => c.req("GET", path, { headers });
const withProof = async (over: Parameters<typeof proof>[1] = {}, k = mine.key) => ask({ authorization: `DPoP ${key}`, dpop: await proof(k, over) });

beforeEach(async () => {
  c = testCloud(); t = await c.tenant("acme"); mine = await newDpopKey();
  const r = await c.req("POST", "/v1/keys", { key: t.session, body: { name: "bound", scopes: ["read"], dpop_jkt: mine.dpop_jkt } });
  expect([r.status, r.json.dpop_jkt]).toEqual([201, mine.dpop_jkt]);
  key = r.json.api_key as string;
});
afterEach(() => { c.close(); vi.useRealTimers(); });

describe("a key bound to a key pair", () => {
  it("opens with a proof for this very request, each time a new one; and not without: as a Bearer, or with the scheme and no proof", async () => {
    expect((await withProof()).status).toBe(200);
    expect((await withProof()).status).toBe(200);
    for (const headers of [{ authorization: `Bearer ${key}` }, { authorization: `DPoP ${key}` }, { authorization: `Bearer ${key}`, dpop: await proof(mine.key) }]) {
      const r = await ask(headers as Record<string, string>);
      expect([r.status, String(r.json.error)]).toEqual([401, expect.stringContaining("works only with its key pair")]);
    }
  });

  it("refuses another key pair's proof, one used before, another method, another address, one five minutes old, one from the future and one for another key", async () => {
    const thief = await newDpopKey();
    expect((await withProof({}, thief.key)).status).toBe(401);
    // Signed by the thief while it shows the owner's public key.
    expect((await withProof({ head: { jwk: mine.key.publicJwk } }, thief.key)).status).toBe(401);
    const once = await proof(mine.key), headers = { authorization: `DPoP ${key}`, dpop: once };
    expect((await ask(headers)).status).toBe(200);
    expect(String((await ask(headers)).json.error)).toContain("used before");
    const now = Math.floor(c.clock.now.getTime() / 1000);
    for (const [why, claims] of [["method", { htm: "POST" }], ["address", { htu: `${ORIGIN}/v1/invoices` }], ["address", { htu: "https://evil.example/v1/me" }], ["too old", { iat: now - 300 }], ["too old", { iat: now - MAX_AGE_S - 1 }], ["ahead", { iat: now + 120 }], ["another key", { ath: await sha("pck_other") }], ["another key", { ath: undefined }]] as const) {
      const r = await withProof({ claims });
      expect([r.status, String(r.json.error)], why).toEqual([401, expect.stringContaining(why)]);
    }
    // The query is no part of it, and the last moment in time still counts.
    expect((await ask({ authorization: `DPoP ${key}`, dpop: await proof(mine.key, { claims: { iat: now - MAX_AGE_S } }) }, "/v1/me?x=1")).status).toBe(200);
  });

  it("a refused one is in the security log under the key it was, as with any key", async () => {
    await ask({ authorization: `DPoP ${key}` });
    const row = await c.env.sql.first<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'auth.failure' ORDER BY at DESC LIMIT 1");
    expect(JSON.parse(row!.detail_json)).toMatchObject({ credential_kind: "api_key", key_id: /^pck_(k[A-Za-z0-9]{12})_/.exec(key)![1] });
  });

  it("refuses a proof that is no such thing: another type or algorithm, a private key inside, a broken one", async () => {
    for (const head of [{ typ: "JWT" }, { alg: "none" }, { alg: "HS256" }, { jwk: { ...mine.key.publicJwk, d: "A".repeat(43) } }, { jwk: { ...mine.key.publicJwk, crv: "P-384" } }, { jwk: undefined }]) expect((await withProof({ head })).status, JSON.stringify(head)).toBe(401);
    for (const bad of ["", "a.b", "a.b.c", "x".repeat(5000)]) expect((await ask({ authorization: `DPoP ${key}`, dpop: bad })).status).toBe(401);
  });

  it("a key made without one works as before, and does not take the scheme that claims a pair; a thumbprint that is none makes no key", async () => {
    expect((await ask({ authorization: `Bearer ${t.key}` })).status).toBe(200);
    expect((await ask({ authorization: `DPoP ${t.key}`, dpop: await proof(mine.key, {}, t.key) })).status).toBe(401);
    expect((await c.req("POST", "/v1/keys", { key: t.session, body: { name: "x", scopes: ["read"], dpop_jkt: "short" } })).status).toBe(400);
    // Revoked, it is over like any key, proof or not.
    const id = /^pck_(k[A-Za-z0-9]{12})_/.exec(key)![1]!;
    expect((await c.req("DELETE", `/v1/keys/${id}`, { key: t.session })).status).toBe(200);
    expect((await withProof()).status).toBe(401);
  });

  it("the TypeScript client sends the proof, a new one for a second try, and is refused without its pair", async () => {
    // The client signs with the time of its own machine: the day of the key, which ends ninety days after it.
    vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now });
    const seen: string[] = [];
    let fail = true;
    const fetch = async (u: string, i?: RequestInit) => { seen.push(new Headers(i?.headers).get("dpop") ?? ""); if (fail) { fail = false; return new Response("{}", { status: 503, headers: { "retry-after": "0" } }); } return c.fetch(u, i); };
    expect(await new Purser({ baseUrl: ORIGIN, apiKey: key, fetch, dpop: mine.key }).me()).toBeTruthy();
    expect(new Set(seen).size).toBe(2);
    await expect(new Purser({ baseUrl: ORIGIN, apiKey: key, fetch: c.fetch }).me()).rejects.toMatchObject({ status: 401 });
  });
});

describe("the standard's own words", () => {
  // RFC 9449, the example proofs of sections 5 and 7.1, as printed.
  const HEAD = "eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVTMjU2IiwiandrIjp7Imt0eSI6IkVDIiwieCI6Imw4dEZyaHgtMzR0VjNoUklDUkRZOXpDa0RscEJoRjQyVVFVZldWQVdCRnMiLCJ5IjoiOVZFNGpmX09rX282NHpiVFRsY3VOSmFqSG10NnY5VERWclUwQ2R2R1JEQSIsImNydiI6IlAtMjU2In19";
  const PUBLISHED = `${HEAD}.eyJqdGkiOiItQndDM0VTYzZhY2MybFRjIiwiaHRtIjoiUE9TVCIsImh0dSI6Imh0dHBzOi8vc2VydmVyLmV4YW1wbGUuY29tL3Rva2VuIiwiaWF0IjoxNTYyMjYyNjE2fQ.2-GxA6T8lP4vfrg8v-FdWP0A0zdrj8igiMLvqRMUvwnQg4PtFLbdLXiOSsX0x7NVY-FNyJK70nfbV37xRZT3Lg`;
  it("the published example verifies at its own moment and address, with the published thumbprint; one letter changed, it does not", async () => {
    const want = { method: "POST", url: "https://server.example.com/token", now: new Date(1562262616_000) };
    expect(await checkProof(PUBLISHED, want)).toEqual({ ok: true, jkt: "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I", jti: "-BwC3ESc6acc2lTc" });
    expect(await checkProof(PUBLISHED.replace("3Lg", "3Lw"), want)).toMatchObject({ ok: false });
    expect(await checkProof(PUBLISHED, { ...want, now: new Date(1562262616_000 + 300_000) })).toMatchObject({ ok: false });
    expect(await thumbprint({ x: "l8tFrhx-34tV3hRICRDY9zCkDlpBhF42UQUfWVAWBFs", y: "9VE4jf_Ok_o64zbTTlcuNJajHmt6v9TDVrU0CdvGRDA" })).toBe("0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I");
  });
});

describe("an OAuth access token bound the same way", () => {
  it("works at /mcp with its client's proof only", async () => {
    const made = await c.req("POST", "/v1/claude/connectors", { key: t.session, body: { name: "their AI" } }), id = /^pck_(k[A-Za-z0-9]{12})_/.exec((made.json.token ?? made.json.api_key) as string)![1]!;
    const token = await accessToken(c.env.sessionSecret, { keyId: id, clientId: "x", expiresAt: c.clock.now.getTime() + 3_600_000, jkt: mine.dpop_jkt });
    const call = (headers: Record<string, string>) => c.req("POST", "/mcp", { headers: { ...headers, accept: "application/json, text/event-stream" }, body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
    expect((await call({ authorization: `Bearer ${token}` })).status).toBe(401);
    const p = await proof(mine.key, { claims: { htm: "POST", htu: `${ORIGIN}/mcp` } }, token);
    expect((await call({ authorization: `DPoP ${token}`, dpop: p })).status).toBe(200);
    expect((await call({ authorization: `DPoP ${token}`, dpop: p })).status).toBe(401);
    expect((await c.req("GET", "/.well-known/oauth-authorization-server")).json.dpop_signing_alg_values_supported).toEqual(["ES256"]);
  });
});

describe("what is kept", () => {
  it("the public key's thumbprint and hashed ids of proofs for minutes; the migration has the same tables", async () => {
    await withProof();
    expect(await c.env.sql.all("SELECT jkt FROM api_key_bindings")).toEqual([{ jkt: mine.dpop_jkt }]);
    expect(await pruneProofs(c.env.sql, c.clock.now)).toBe(0);
    expect(await pruneProofs(c.env.sql, new Date(c.clock.now.getTime() + 600_000))).toBe(1);
    for (const f of ["0157_quotas_and_bound_keys", "0001_init"]) for (const q of DPOP_SCHEMA) expect(readFileSync(`cloud/migrations/${f}.sql`, "utf8")).toContain(`${q};`);
  });
});
