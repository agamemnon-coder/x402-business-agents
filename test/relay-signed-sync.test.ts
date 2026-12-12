// The runner's sync to the relay, signed (P11-034): a valid signature passes; another body, path or method, an old or
// future time, a replayed nonce, another token or no signature is refused. The token itself never travels.
import { describe, expect, it } from "vitest";
import { checkRelaySignature, RELAY_SIG_WINDOW_MS, signRelayRequest } from "../worker/src/relaySig.js";

const T = "relay-token-for-tests-0123456789", NOW = 1_765_465_200_000;
const body = JSON.stringify({ state_hash: "abc", acks: [] });
const fresh = () => { const used = new Set<string>(); return (n: string) => used.has(n) || (used.add(n), false); };

describe("signed relay sync", () => {
  it("passes a fresh, exact request, and the header never holds the token", async () => {
    const h = await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW);
    expect(h).not.toContain(T);
    expect(await checkRelaySignature(T, h, "POST", "/api/runner/sync", body, NOW + 1000, fresh())).toMatchObject({ ok: true });
  });
  it("refuse: another body, path, method or token", async () => {
    const h = await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW);
    for (const [b, p, m, t] of [[body + " ", "/api/runner/sync", "POST", T], [body, "/api/runner/other", "POST", T], [body, "/api/runner/sync", "PUT", T], [body, "/api/runner/sync", "POST", `${T}x`]] as const)
      expect(await checkRelaySignature(t, h, m, p, b, NOW, fresh())).toMatchObject({ ok: false });
  });
  it("refuse: a replayed nonce, a time outside the window either way, no or a malformed header", async () => {
    const h = await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW);
    const seen = fresh();
    expect((await checkRelaySignature(T, h, "POST", "/api/runner/sync", body, NOW, seen)).ok).toBe(true);
    expect(await checkRelaySignature(T, h, "POST", "/api/runner/sync", body, NOW, seen)).toEqual({ ok: false, why: expect.stringMatching(/replay/) });
    expect((await checkRelaySignature(T, h, "POST", "/api/runner/sync", body, NOW + RELAY_SIG_WINDOW_MS + 1, fresh())).ok).toBe(false);
    expect((await checkRelaySignature(T, h, "POST", "/api/runner/sync", body, NOW - RELAY_SIG_WINDOW_MS - 1, fresh())).ok).toBe(false);
    expect((await checkRelaySignature(T, null, "POST", "/api/runner/sync", body, NOW, fresh())).ok).toBe(false);
    expect((await checkRelaySignature(T, `${h}0`, "POST", "/api/runner/sync", body, NOW, fresh())).ok).toBe(false);
    expect((await checkRelaySignature("", h, "POST", "/api/runner/sync", body, NOW, fresh())).ok).toBe(false);
  });
});

describe("the relay itself (worker/src/core.ts)", async () => {
  const Database = (await import("better-sqlite3")).default;
  const { sqlOver } = await import("../src/relay/local.js");
  const { Relay } = await import("../worker/src/core.js");
  const { RELAY_SIG_HEADER } = await import("../worker/src/relaySig.js");
  const t0 = new Date(NOW);
  const relay = () => new Relay(sqlOver(new Database(":memory:")), { relayToken: T, now: () => t0 });
  const send = (r: InstanceType<typeof Relay>, headers: Record<string, string>, b = body) =>
    r.fetch(new Request("https://relay.test/api/runner/sync", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: b }));
  it("takes a signed sync once; the same request again is a replay and refused", async () => {
    const r = relay();
    const h = await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW);
    expect((await send(r, { [RELAY_SIG_HEADER]: h })).status).toBe(200);
    expect((await send(r, { [RELAY_SIG_HEADER]: h })).status).toBe(401);
  });
  it("refuse: a wrong signature is never retried as a bearer, even with the right token beside it", async () => {
    const h = await signRelayRequest(`${T}x`, "POST", "/api/runner/sync", body, NOW);
    expect((await send(relay(), { [RELAY_SIG_HEADER]: h, authorization: `Bearer ${T}` })).status).toBe(401);
  });
  it("refuse: a signed body changed in transit", async () => {
    const h = await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW);
    expect((await send(relay(), { [RELAY_SIG_HEADER]: h }, body.replace("abc", "abd"))).status).toBe(401);
  });
  it("refuse (P11-034): once the relay took a signed sync, the bearer token is refused for good", async () => {
    const r = relay();
    expect((await send(r, { authorization: `Bearer ${T}` })).status).toBe(200); // a runner from before
    expect((await send(r, { [RELAY_SIG_HEADER]: await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW) })).status).toBe(200);
    const after = await send(r, { authorization: `Bearer ${T}` });
    expect(after.status).toBe(401);
    expect(await after.text()).toMatch(/signed syncs only/);
    // A fresh signature still goes through.
    expect((await send(r, { [RELAY_SIG_HEADER]: await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW) })).status).toBe(200);
  });
  it("the owner's way back for a runner from before signing: rotating the relay token; the same token stays signed-only", async () => {
    const sql = sqlOver(new Database(":memory:"));
    const NEW = "rotated-relay-token-for-tests-4242";
    const r1 = new Relay(sql, { relayToken: T, now: () => t0 });
    expect((await send(r1, { [RELAY_SIG_HEADER]: await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW) })).status).toBe(200);
    // The same storage after a restart with the same token: still refused.
    expect((await send(new Relay(sql, { relayToken: T, now: () => t0 }), { authorization: `Bearer ${T}` })).status).toBe(401);
    // After the owner rotates RELAY_TOKEN: the old runner, given the new token, syncs by bearer until it signs once.
    const r2 = new Relay(sql, { relayToken: NEW, now: () => t0 });
    expect((await send(r2, { authorization: `Bearer ${NEW}` })).status).toBe(200);
    expect((await send(r2, { authorization: `Bearer ${T}` })).status).toBe(401);
    expect((await send(r2, { [RELAY_SIG_HEADER]: await signRelayRequest(NEW, "POST", "/api/runner/sync", body, NOW) })).status).toBe(200);
    expect((await send(r2, { authorization: `Bearer ${NEW}` })).status).toBe(401);
  });
  it("refuse: a failed signature does not switch the bearer off, nor on", async () => {
    const r = relay();
    expect((await send(r, { [RELAY_SIG_HEADER]: await signRelayRequest(`${T}x`, "POST", "/api/runner/sync", body, NOW) })).status).toBe(401);
    expect((await send(r, { authorization: `Bearer ${T}` })).status).toBe(200);
    expect((await send(r, { authorization: `Bearer ${T}x` })).status).toBe(401);
  });
  it("refuse (12 Dec): a planned rotation (P04-022) never reopens the bearer: signed by the next token, the setting holds once it is promoted", async () => {
    const sql = sqlOver(new Database(":memory:"));
    const NEXT = "next-relay-token-for-tests-98765";
    // Before the rotation: signed under T, so signed-only bound to T.
    expect((await send(new Relay(sql, { relayToken: T, now: () => t0 }), { [RELAY_SIG_HEADER]: await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW) })).status).toBe(200);
    // During it: the runner signs with NEXT.
    const during = new Relay(sql, { relayToken: T, relayTokenNext: NEXT, now: () => t0 });
    expect((await send(during, { [RELAY_SIG_HEADER]: await signRelayRequest(NEXT, "POST", "/api/runner/sync", body, NOW) })).status).toBe(200);
    expect((await send(during, { authorization: `Bearer ${NEXT}` })).status).toBe(401);
    // NEXT promoted to RELAY_TOKEN: still signed-only, the new token as a bearer is refused.
    const after = new Relay(sql, { relayToken: NEXT, now: () => t0 });
    const r = await send(after, { authorization: `Bearer ${NEXT}` });
    expect(r.status).toBe(401);
    expect(await r.text()).toMatch(/signed syncs only/);
    expect((await send(after, { [RELAY_SIG_HEADER]: await signRelayRequest(NEXT, "POST", "/api/runner/sync", body, NOW) })).status).toBe(200);
  });
  it("P04-022: during a rotation the next token is taken too; outside one it is refused", async () => {
    const NEXT = "next-relay-token-for-tests-98765";
    const rotating = () => new Relay(sqlOver(new Database(":memory:")), { relayToken: T, relayTokenNext: NEXT, now: () => t0 });
    expect((await send(rotating(), { [RELAY_SIG_HEADER]: await signRelayRequest(NEXT, "POST", "/api/runner/sync", body, NOW) })).status).toBe(200);
    expect((await send(rotating(), { [RELAY_SIG_HEADER]: await signRelayRequest(T, "POST", "/api/runner/sync", body, NOW) })).status).toBe(200);
    expect((await send(rotating(), { authorization: `Bearer ${NEXT}` })).status).toBe(200);
    expect((await send(rotating(), { [RELAY_SIG_HEADER]: await signRelayRequest("someone-else-token", "POST", "/api/runner/sync", body, NOW) })).status).toBe(401);
    expect((await send(relay(), { [RELAY_SIG_HEADER]: await signRelayRequest(NEXT, "POST", "/api/runner/sync", body, NOW) })).status).toBe(401);
  });
});
