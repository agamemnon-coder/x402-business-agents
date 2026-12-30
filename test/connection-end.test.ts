// A connection that ended in Purser and that its provider has not confirmed (cloud/src/connectEnd.ts): what is needed to
// ask again is kept for some days, sealed for that one use, asked with again by itself, and shown until it is done or
// given up. Against stand-ins: no network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accessToken, connections, disconnect } from "../cloud/src/connect.js";
import { endLeftConnections, KEEP_DAYS, SAY_DAYS } from "../cloud/src/connectEnd.js";
import { aadOf, sealKeyring } from "../cloud/src/sealed.js";
import { resealAll } from "../cloud/src/sealedFields.js";
import { sealUnderDek } from "../cloud/src/tenantDek.js";
import { OAUTH_PROVIDERS, type OAuthProviderName } from "../src/lib/oauth.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const TOKEN_KEY = Buffer.alloc(32, 11).toString("base64");
const app = (p: string) => ({ clientId: `app-${p}`, clientSecret: "not-a-real-secret", redirectUri: `${ORIGIN}/v1/connect/${p}/callback` });
const MIN = 60_000, DAY = 86_400_000;

let c: TestCloud, a: TestTenant, b: TestTenant;
/** What the provider's revocation endpoint answers: a status, or nothing at all. */
let answers: number | "nothing";
let asked: { url: string; token: string }[];
beforeEach(async () => {
  c = testCloud();
  answers = 503; asked = [];
  const f: typeof fetch = async (input, init) => {
    const url = String(input), body = String(init?.body ?? "");
    asked.push({ url, token: body.startsWith("{") ? (JSON.parse(body) as { token: string }).token : new URLSearchParams(body).get("token") ?? "" });
    if (answers === "nothing") throw new TypeError("network");
    return new Response("{}", { status: answers });
  };
  c.env.connect = { tokenKey: TOKEN_KEY, fetch: f, clients: { airwallex: app("airwallex"), moneybird: app("moneybird"), xero: app("xero"), exact: app("exact") } };
  a = await c.tenant("company-a");
  b = await c.tenant("company-b");
});
afterEach(() => c.close());

const tableOf = (p: OAuthProviderName) => (p === "airwallex" || p === "moneybird" ? "oauth_connections" : "books_connections");
async function connected(t: TestTenant, provider: OAuthProviderName) {
  const ring = await sealKeyring(TOKEN_KEY), now = c.clock.now.toISOString();
  const s = (field: string) => sealUnderDek(c.env.sql, ring, t.id, "oauth", `${t.id}-${provider}-${field}`, aadOf(t.id, provider, field));
  await c.env.sql.run(`INSERT INTO ${tableOf(provider)} (tenant_id, provider, status, account_ref, scope, access_sealed, refresh_sealed, refreshing_until, connected_by, connected_at, updated_at) VALUES (?, ?, 'connected', NULL, '', ?, ?, 0, ?, ?, ?)
    ON CONFLICT (tenant_id, provider) DO UPDATE SET status = 'connected', access_sealed = excluded.access_sealed, refresh_sealed = excluded.refresh_sealed, updated_at = excluded.updated_at, ended_reason = NULL`, [t.id, provider, await s("access"), await s("refresh"), t.owner, now, now]);
}
const off = (t: TestTenant, p: OAuthProviderName) => c.req("DELETE", `/v1/connect/${p}`, { key: t.session });
/** What GET /v1/connect answers the owner (the clock here runs past a session's life). */
const seen = async (t: TestTenant, p: OAuthProviderName) => (await connections(c.env.sql, t.id, c.env.connect, c.clock.now)).connections.find((x) => x.provider === p)!;
const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
const run = () => endLeftConnections(c.env.sql, c.env.connect, c.clock.now);
const kept = () => c.env.sql.all<{ tenant_id: string; provider: string; token_sealed: string | null; tries: number; given_up_at: string | null }>("SELECT * FROM oauth_revocations ORDER BY tenant_id, provider");

describe("a disconnect the provider does not confirm", () => {
  it("ends in Purser at once, is asked again by itself, and is gone from the page once the provider confirms", async () => {
    await connected(a, "xero");
    const r = await off(a, "xero");
    expect(r.json).toMatchObject({ disconnected: true, revoked_at_provider: false });
    expect(r.json.note).toMatch(/asks again by itself for 7 days.*remove Purser in Xero's settings/);
    await expect(accessToken(c.env.sql, a.id, "xero", c.env.connect!, c.clock.now)).rejects.toMatchObject({ status: 404 });
    expect(await seen(a, "xero")).toMatchObject({ status: "disconnected", at_provider: { state: "trying", until: new Date(c.clock.now.getTime() + KEEP_DAYS * DAY).toISOString() } });
    expect(((await c.req("GET", "/v1/connections/mine", { key: a.session })).json.items as { id: string }[]).find((x) => x.id === "xero")).toMatchObject({ status: "not_connected", ending: "trying" });
    // Sealed, and in no answer.
    const [row] = await kept();
    expect(row!.token_sealed).toMatch(/^v4\./);
    const shown = JSON.stringify([(await c.req("GET", "/v1/connect", { key: a.session })).json, (await c.req("GET", "/v1/export", { key: a.key })).json]);
    expect(shown).not.toContain(row!.token_sealed!); expect(shown).not.toContain("-refresh");
    // Not yet time; then asked, not confirmed, and the next one is later.
    expect(await run()).toEqual({ asked: 0, ended: 0, given_up: 0 });
    later(5 * MIN);
    expect(await run()).toEqual({ asked: 1, ended: 0, given_up: 0 });
    later(6 * MIN);
    expect((await run()).asked).toBe(0);
    later(15 * MIN);
    answers = 200;
    expect(await run()).toEqual({ asked: 1, ended: 1, given_up: 0 });
    expect(asked.map((x) => x.token)).toEqual(Array(3).fill(`${a.id}-xero-refresh`));
    expect(new Set(asked.map((x) => x.url))).toEqual(new Set([OAUTH_PROVIDERS.xero.revokeUrl]));
    expect(await kept()).toEqual([]);
    expect((await seen(a, "xero")).at_provider).toBeNull();
  });

  it("confirmed at once leaves nothing behind", async () => {
    await connected(a, "moneybird");
    answers = 200;
    expect((await off(a, "moneybird")).json).toEqual({ disconnected: true, revoked_at_provider: true, note: null });
    expect(await kept()).toEqual([]);
    expect((await seen(a, "moneybird")).at_provider).toBeNull();
  });

  it("gives up after its days: the token goes, the page says what a person can do, and later that goes too", async () => {
    await connected(a, "moneybird");
    answers = "nothing";
    await off(a, "moneybird");
    let tries = 0;
    for (let i = 0; i < KEEP_DAYS * 24 - 1; i++) { later(60 * MIN); tries += (await run()).asked; }
    expect(tries).toBeGreaterThan(5); expect(tries).toBeLessThan(15);
    later(60 * MIN);
    expect(await run()).toEqual({ asked: 0, ended: 0, given_up: 1 });
    expect(await kept()).toMatchObject([{ token_sealed: null, given_up_at: c.clock.now.toISOString() }]);
    expect((await seen(a, "moneybird")).at_provider).toMatchObject({ state: "given_up", until: null });
    // Also where connecting is switched off meanwhile: what is kept never outlives its days.
    later(SAY_DAYS * DAY + 1);
    expect(await endLeftConnections(c.env.sql, undefined, c.clock.now)).toEqual({ asked: 0, ended: 0, given_up: 0 });
    expect(await kept()).toEqual([]);
  });

  it("where a provider has no way for an app to end it, nothing is kept and the page says only a person can", async () => {
    for (const p of ["exact", "airwallex"] as const) {
      await connected(a, p);
      expect((await off(a, p)).json).toMatchObject({ disconnected: true, revoked_at_provider: false });
      expect((await seen(a, p)).at_provider).toMatchObject({ state: "by_hand", until: null });
    }
    expect(asked).toEqual([]);
    expect(await kept()).toEqual([]);
    later(SAY_DAYS * DAY);
    expect((await seen(a, "exact")).at_provider).toBeNull();
  });
});

describe("what is kept", () => {
  it("opens for nothing else: put back in the connection, or in another company's, it is refused", async () => {
    await connected(a, "xero"); await connected(b, "xero");
    await off(a, "xero");
    const sealed = (await kept())[0]!.token_sealed!;
    await connected(a, "xero");
    for (const [t, column] of [[a, "access_sealed"], [b, "access_sealed"]] as const) {
      await c.env.sql.run(`UPDATE books_connections SET ${column} = ? WHERE tenant_id = ?`, [sealed, t.id]);
      await expect(accessToken(c.env.sql, t.id, "xero", c.env.connect!, c.clock.now)).rejects.toMatchObject({ status: 409 });
    }
    // The other company's row with it asks nothing either: it does not open there.
    asked = [];
    await c.env.sql.run("UPDATE oauth_revocations SET tenant_id = ? WHERE tenant_id = ?", [b.id, a.id]);
    later(5 * MIN);
    expect(await run()).toEqual({ asked: 1, ended: 0, given_up: 0 });
    expect(asked).toEqual([]);
  });

  it("is one company's alone: the other sees and ends nothing of it", async () => {
    await connected(a, "xero"); await connected(b, "xero");
    await off(a, "xero");
    expect((await seen(b, "xero"))).toMatchObject({ status: "connected", at_provider: null });
    answers = 200;
    await off(b, "xero");
    expect((await kept()).map((x) => x.tenant_id)).toEqual([a.id]);
  });

  it("goes when the company connects again, and waits while it is doing so: asking then could end the new connection", async () => {
    await connected(a, "moneybird");
    await off(a, "moneybird");
    const url = new URL((await c.req("POST", "/v1/connect/moneybird/start", { key: a.session })).json.url as string);
    later(5 * MIN);
    asked = [];
    expect((await run()).asked).toBe(0);
    const was = c.env.connect!.fetch;
    c.env.connect!.fetch = async () => new Response(JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh", scope: "documents" }), { status: 200 });
    expect((await c.req("POST", "/v1/connect/moneybird/finish", { key: a.session, body: { code: "code-1", state: url.searchParams.get("state") } })).status).toBe(201);
    c.env.connect!.fetch = was;
    expect(await kept()).toEqual([]);
    later(DAY);
    expect((await run()).asked).toBe(0);
    expect(asked).toEqual([]);
  });

  it("is claimed before it is asked with: a second run at the same moment asks nothing", async () => {
    await connected(a, "xero");
    await off(a, "xero");
    later(5 * MIN);
    asked = [];
    const [x, y] = await Promise.all([run(), run()]);
    expect(x.asked + y.asked).toBe(1);
    expect(asked).toHaveLength(1);
  });

  it("a provider that is away is asked once a run, whoever waits for it", async () => {
    for (const t of [a, b]) { await connected(t, "xero"); await off(t, "xero"); }
    await connected(a, "moneybird"); await off(a, "moneybird");
    later(5 * MIN);
    asked = [];
    expect((await run()).asked).toBe(2);
    expect(asked.map((x) => x.url).sort()).toEqual([OAUTH_PROVIDERS.xero.revokeUrl, OAUTH_PROVIDERS.moneybird.revokeUrl].sort());
  });

  it("a token that does not open leaves only what a person can do", async () => {
    await connected(a, "xero");
    await c.env.sql.run("UPDATE books_connections SET refresh_sealed = 'v4.broken' WHERE tenant_id = ?", [a.id]);
    expect((await disconnect(c.env.sql, a.id, "xero", c.env.connect!, c.clock.now)).note).toMatch(/did not confirm it: also remove Purser in Xero's settings/);
    expect(asked).toEqual([]);
    expect(await kept()).toMatchObject([{ token_sealed: null }]);
    expect((await seen(a, "xero")).at_provider).toMatchObject({ state: "given_up" });
  });

  it("goes with the company, and its data key stays while it is there", async () => {
    await connected(a, "xero");
    await off(a, "xero");
    await resealAll(c.env.sql, c.clock.now);
    later(5 * MIN);
    asked = [];
    await run();
    expect(asked).toHaveLength(1);
    const { closeTenant } = await import("../cloud/src/privacy.js");
    await closeTenant(c.env.sql, a.id, c.clock.now);
    expect(await kept()).toEqual([]);
  });
});
