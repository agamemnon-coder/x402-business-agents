// The runner's sync, authenticated post-quantum (cloud/src/syncChannel.ts; docs/security/post-quantum.md, "Our own
// channels"): a runner key pinned per sync key, a hybrid proof on every POST /v1/sync and GET /v1/sync/state, single-use
// nonces in D1 that expire, and a company setting (required for every new company; turning it off is a loosening only a
// signed-in owner makes with a fresh passkey). The refusals: a wrong key, a replayed nonce, another tenant's key, a
// missing proof when required.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pushToCloud } from "../src/cloudsync/client.js";
import { MAX_SKEW_MS, REQUEST_HEADER, signerFromSeed, signRequest, type ChannelSigner } from "../src/crypto/pqChannelAuth.js";
import { loosens } from "../src/policy/loosens.js";
import { SYNC_PQ_KEY } from "../src/config/syncPqRule.js";
import { openDb } from "../src/db/open.js";
import { stepUpHeaders, testCloud, type TestCloud } from "./support/cloud.js";
import { onSampleDay } from "./support/sampleDay.js";

onSampleDay(new Date("2026-11-08T12:00:00Z")); // the test cloud's own day: the runner's client reads the machine's clock, and the cloud's API key ends 90 days on

let c: TestCloud;
beforeEach(() => { c = testCloud(); });
afterEach(() => c.close());

const keyId = (apiKey: string) => /^pck_(k[A-Za-z0-9]{12})_/.exec(apiKey)![1]!;
const pub = (s: ChannelSigner) => ({ ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
const proof = (s: ChannelSigner, method: string, path: string, body: string | null, now = c.clock.now) =>
  signRequest({ channel: "cloud-sync", role: "runner", signer: s, request: { method, path, body }, now });
/** A sync request sent as a runner would, with its own proof header (the helper does not sign it then). */
const send = (apiKey: string, header: string, method: "GET" | "POST" = "GET", body: unknown = undefined) =>
  c.req(method, method === "GET" ? "/v1/sync/state" : "/v1/sync", { key: apiKey, headers: { [REQUEST_HEADER]: header }, ...(body !== undefined ? { body } : {}) });

async function pinned(slug: string, seed: number) {
  const t = await c.tenant(slug);
  const s = signerFromSeed(new Uint8Array(32).fill(seed));
  const r = await c.req("POST", `/v1/keys/${keyId(t.key)}/pq-channel`, { key: t.key, body: pub(s) });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { t, s };
}

describe("the runner's post-quantum sync proof", () => {
  it("a new company requires it; the pinned runner's signed requests pass, the state and a push", async () => {
    const { t, s } = await pinned("acme", 1);
    expect((await c.req("GET", "/v1/security/sync-pq", { key: t.key })).json).toEqual({ required: true });
    expect((await send(t.key, proof(s, "GET", "/v1/sync/state", null))).status).toBe(200);
    const body = { vendors: [] };
    expect((await send(t.key, proof(s, "POST", "/v1/sync", JSON.stringify(body)), "POST", body)).status).toBe(200);
  });

  it("refuses a missing proof when required, with or without a pinned key", async () => {
    const t = await c.tenant("acme");
    // No runner key pinned to this sync key, and the company requires the proof.
    const r = await send(t.key, "");
    expect(r.status).toBe(401);
    expect(r.json.error).toMatch(/requires a post-quantum proof on every sync request/);
    const { t: t2 } = await pinned("beta", 2);
    expect((await send(t2.key, "")).json.error).toMatch(/classical_peer/);
  });

  it("refuses a wrong key: another runner's proof, and a proof whose ML-DSA leg another key made", async () => {
    const { t, s } = await pinned("acme", 1);
    const other = signerFromSeed(new Uint8Array(32).fill(9));
    expect((await send(t.key, proof(other, "GET", "/v1/sync/state", null))).json.error).toMatch(/wrong_peer_key/);
    const forger: ChannelSigner = { ...s, sign: (m, ctx) => ({ ed25519: s.sign(m, ctx).ed25519, ml_dsa_65: other.sign(m, ctx).ml_dsa_65 }) };
    expect((await send(t.key, proof(forger, "GET", "/v1/sync/state", null))).json.error).toMatch(/bad_signature/);
    // A proof for another body does not carry a push.
    expect((await send(t.key, proof(s, "POST", "/v1/sync", "{\"vendors\":[]}"), "POST", { vendors: [], invoices: [] })).json.error).toMatch(/bad_signature/);
  });

  it("refuses a replayed nonce, until it would have expired anyway; expired nonces are swept", async () => {
    const { t, s } = await pinned("acme", 1);
    const h = proof(s, "GET", "/v1/sync/state", null);
    expect((await send(t.key, h)).status).toBe(200);
    const again = await send(t.key, h);
    expect(again.status).toBe(401);
    expect(again.json.error).toMatch(/replay/);
    // Past the window the same proof is stale, and its nonce row is gone.
    c.clock.now = new Date(c.clock.now.getTime() + 3 * MAX_SKEW_MS);
    expect((await send(t.key, h)).json.error).toMatch(/stale/);
    expect((await send(t.key, proof(s, "GET", "/v1/sync/state", null))).status).toBe(200);
    const rows = await c.env.sql.all<{ n: number }>("SELECT COUNT(*) AS n FROM sync_channel_nonces");
    expect(rows[0]!.n).toBe(1);
  });

  it("refuses another tenant's key: its runner's proof, and pinning to another company's API key", async () => {
    const a = await pinned("acme", 1), b = await pinned("beta", 2);
    expect((await send(b.t.key, proof(a.s, "GET", "/v1/sync/state", null))).json.error).toMatch(/wrong_peer_key/);
    // Company A cannot pin a runner key to company B's API key (every query carries the tenant).
    const t3 = await c.tenant("gamma");
    expect((await c.req("POST", `/v1/keys/${keyId(t3.key)}/pq-channel`, { key: a.t.key, body: pub(a.s) })).status).toBe(404);
    // A key is pinned once; a key without the sync scope takes none.
    expect((await c.req("POST", `/v1/keys/${keyId(a.t.key)}/pq-channel`, { key: a.t.key, body: pub(b.s) })).status).toBe(409);
    const ro = (await c.req("POST", "/v1/keys", { key: a.t.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
    expect((await c.req("POST", `/v1/keys/${keyId(ro)}/pq-channel`, { key: a.t.key, body: pub(b.s) })).status).toBe(409);
  });

  // 4 Dec (the PR review): both routes are step-up routes, so with "Ask again before sensitive changes" on, a session whose
  // passkey check is older than five minutes cannot pin a runner key or switch the proof until it checks the passkey again.
  it("pinning a runner key and switching the proof ask for the passkey again when the company asks for it", async () => {
    const t = await c.tenant("acme");
    const on = await stepUpHeaders(c, t.session, t.ownerPasskey);
    expect((await c.req("POST", "/v1/security/settings", { key: t.session, headers: on, body: { step_up: true } })).json).toEqual({ step_up: true });
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    const s = signerFromSeed(new Uint8Array(32).fill(7));
    const refused = await c.req("POST", `/v1/keys/${keyId(t.key)}/pq-channel`, { key: t.session, body: pub(s) });
    expect(refused.json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/security/sync-pq", { key: t.session, body: { required: true } })).json.code).toBe("step_up_required");
    expect(await c.env.sql.first("SELECT 1 AS x FROM sync_channel_keys WHERE tenant_id = ?", [t.id])).toBeNull();
    const up = await stepUpHeaders(c, t.session, t.ownerPasskey);
    expect((await c.req("POST", `/v1/keys/${keyId(t.key)}/pq-channel`, { key: t.session, headers: up, body: pub(s) })).status).toBe(201);
    expect((await c.req("POST", "/v1/security/sync-pq", { key: t.session, headers: up, body: { required: true } })).json).toEqual({ required: true });
  });

  it("turning it off is a loosening: never by a key, only by a signed-in owner with a fresh passkey; then an unpinned key passes", async () => {
    const t = await c.tenant("acme");
    expect(loosens({ key: SYNC_PQ_KEY, from: "required", to: "" })).toBe(true);
    expect(loosens({ key: SYNC_PQ_KEY, from: "", to: "required" })).toBe(false);
    expect((await c.req("POST", "/v1/security/sync-pq", { key: t.key, body: { required: false } })).status).toBe(403);
    expect((await c.req("POST", "/v1/security/sync-pq", { key: t.session, body: { required: false } })).status).toBe(403);
    const up = await stepUpHeaders(c, t.session, t.ownerPasskey);
    expect((await c.req("POST", "/v1/security/sync-pq", { key: t.session, headers: up, body: { required: false } })).json).toEqual({ required: false });
    expect((await send(t.key, "")).status).toBe(200);
    // Turning it back on is a tightening any admin key makes.
    expect((await c.req("POST", "/v1/security/sync-pq", { key: t.key, body: { required: true } })).json).toEqual({ required: true });
    expect((await send(t.key, "")).status).toBe(401);
    const events = await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE kind LIKE 'security.sync_pq%' ORDER BY at, kind");
    expect(events.map((e) => e.kind)).toContain("security.sync_pq_optional");
  });

  it("the runner's client signs its own sync with PURSER_CLOUD_CHANNEL_SEED's key", async () => {
    const { t, s } = await pinned("acme", 1);
    const db = openDb(":memory:");
    const plain = (input: string, init?: RequestInit) => c.fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), [REQUEST_HEADER]: (init?.headers as Record<string, string>)[REQUEST_HEADER] ?? "" } });
    c.clock.now = new Date();
    await expect(pushToCloud(db, { url: "https://cloud.test", key: t.key, fetch: plain, channel: s }, c.clock.now)).resolves.toBeDefined();
    await expect(pushToCloud(db, { url: "https://cloud.test", key: t.key, fetch: plain }, c.clock.now)).rejects.toThrow(/401/);
  });
});

// Every other route a sync-scoped key can call (cloud/src/syncChannel.ts PQ_SYNC_ROUTES): the runner's mail, its health
// report, the connected account's token and the Airwallex binding. Each refuses a wrong key, a replay, another
// tenant's runner and a missing proof; a proof over one mail page's query does not carry another page.
describe("the post-quantum proof on the runner's other sync routes", () => {
  const health = { at: "2026-12-04T00:00:00.000Z", status: "ok", alerts: [] };
  const ROUTES_UNDER_TEST: { method: "GET" | "POST"; path: string; body?: unknown }[] = [
    { method: "GET", path: "/v1/mail?limit=200" },
    { method: "GET", path: "/v1/mail/m_none/raw" },
    { method: "POST", path: "/v1/mail/m_none/done", body: { status: "done" } },
    { method: "POST", path: "/v1/health/report", body: health },
    { method: "GET", path: "/v1/connect/moneybird/token" },
    { method: "GET", path: "/v1/airwallex/binding" },
  ];
  const at = (apiKey: string, header: string, r: (typeof ROUTES_UNDER_TEST)[number]) =>
    c.req(r.method, r.path, { key: apiKey, headers: { [REQUEST_HEADER]: header }, ...(r.body !== undefined ? { body: r.body } : {}) });
  const sign = (s: ChannelSigner, r: (typeof ROUTES_UNDER_TEST)[number]) => proof(s, r.method, r.path, r.body !== undefined ? JSON.stringify(r.body) : null);

  it("the route table's every sync route is covered, and nothing else is", async () => {
    const { ROUTES } = await import("../cloud/src/app.js");
    const { PQ_SYNC_ROUTES, isPqSyncRequest } = await import("../cloud/src/syncChannel.js");
    expect(new Set(ROUTES.filter((r) => r.need === "sync").map((r) => `${r.method} ${r.path}`))).toEqual(PQ_SYNC_ROUTES);
    expect(isPqSyncRequest("GET", "/v1/mail/abc/raw")).toBe(true);
    expect(isPqSyncRequest("GET", "/v1/mail/abc/raw/more")).toBe(false);
    expect(isPqSyncRequest("GET", "/v1/mail/forwarding-confirmations")).toBe(false);
  });

  it.each(ROUTES_UNDER_TEST)("$method $path: the pinned runner's proof passes; missing, wrong key, replayed and another tenant's are refused", async (r) => {
    const a = await pinned("acme", 1), b = await pinned("beta", 2);
    // Missing: the company requires it, and the key has a runner key pinned.
    const none = await at(a.t.key, "", r);
    expect(none.status).toBe(401);
    expect(none.json.error).toMatch(/classical_peer/);
    // Wrong key: another runner's proof, and a proof whose ML-DSA leg another key made.
    const other = signerFromSeed(new Uint8Array(32).fill(9));
    expect((await at(a.t.key, sign(other, r), r)).json.error).toMatch(/wrong_peer_key/);
    const forger: ChannelSigner = { ...a.s, sign: (m, ctx) => ({ ed25519: a.s.sign(m, ctx).ed25519, ml_dsa_65: other.sign(m, ctx).ml_dsa_65 }) };
    expect((await at(a.t.key, sign(forger, r), r)).json.error).toMatch(/bad_signature/);
    // Another tenant: company A's runner's proof on company B's key.
    expect((await at(b.t.key, sign(a.s, r), r)).json.error).toMatch(/wrong_peer_key/);
    // The pinned runner passes the proof (what the route answers then is its own: a 404 for no such mail, no token).
    const h = sign(a.s, r);
    const ok = await at(a.t.key, h, r);
    expect(ok.status, JSON.stringify(ok.json)).not.toBe(401);
    // Replay: the same proof again.
    const again = await at(a.t.key, h, r);
    expect(again.status).toBe(401);
    expect(again.json.error).toMatch(/replay/);
  });

  it("a key with no runner key pinned is refused on each when the company requires the proof", async () => {
    const t = await c.tenant("acme");
    for (const r of ROUTES_UNDER_TEST) {
      const res = await at(t.key, "", r);
      expect(res.status, `${r.method} ${r.path}`).toBe(401);
      expect(res.json.error).toMatch(/requires a post-quantum proof on every sync request/);
    }
  });

  it("the proof covers the query and the body: another mail page or another health report is refused", async () => {
    const { t, s } = await pinned("acme", 1);
    const page = proof(s, "GET", "/v1/mail?limit=200", null);
    expect((await c.req("GET", "/v1/mail?limit=1", { key: t.key, headers: { [REQUEST_HEADER]: page } })).json.error).toMatch(/bad_signature/);
    const signed = proof(s, "POST", "/v1/health/report", JSON.stringify(health));
    const changed = { ...health, status: "alert", alerts: [{ code: "chain_broken", severity: "critical" }] };
    expect((await c.req("POST", "/v1/health/report", { key: t.key, headers: { [REQUEST_HEADER]: signed }, body: changed })).json.error).toMatch(/bad_signature/);
  });

  it("the runner's clients sign them: the mail pull, the health report and the token request", async () => {
    const { t, s } = await pinned("acme", 1);
    const db = openDb(":memory:");
    const plain = (input: string, init?: RequestInit) => c.fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), [REQUEST_HEADER]: (init?.headers as Record<string, string>)[REQUEST_HEADER] ?? "" } });
    c.clock.now = new Date();
    const { pullMail } = await import("../src/cloudsync/client.js");
    await expect(pullMail(db, {} as never, { url: "https://cloud.test", key: t.key, fetch: plain, channel: s })).resolves.toEqual([]);
    await expect(pullMail(db, {} as never, { url: "https://cloud.test", key: t.key, fetch: plain })).rejects.toThrow(/401/);
    // The token client signs from the seed in the environment, loading the library on first use.
    const { cloudTargetFromEnv, cloudTokens, ConnectionUnavailable } = await import("../src/lib/cloudTokens.js");
    const seed = Buffer.from(new Uint8Array(32).fill(1)).toString("hex");
    const target = { ...cloudTargetFromEnv({ PURSER_CLOUD_URL: "https://cloud.test", PURSER_CLOUD_KEY: t.key, PURSER_CLOUD_CHANNEL_SEED: seed })!, fetch: plain };
    // The proof passes; the company has no Moneybird connected, so the cloud answers without a token (not a 401).
    const err = await cloudTokens(target, "moneybird").token().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConnectionUnavailable);
    expect((err as InstanceType<typeof ConnectionUnavailable>).status).not.toBe(401);
    const unsigned = await cloudTokens({ url: "https://cloud.test", key: t.key, fetch: plain }, "moneybird").token().catch((e: unknown) => e);
    expect((unsigned as InstanceType<typeof ConnectionUnavailable>).status).toBe(401);
    expect(() => cloudTargetFromEnv({ PURSER_CLOUD_URL: "https://cloud.test", PURSER_CLOUD_KEY: t.key, PURSER_CLOUD_CHANNEL_SEED: "not hex" })).toThrow(/32 bytes of lowercase hex/);
  });
});
