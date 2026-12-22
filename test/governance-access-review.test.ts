// The access review with a recorded sign-off (22 Dec 2026, governance; cloud/src/accessReviewSign.ts). The refusals
// first: a key, a person who is not an owner, an owner without a fresh passkey assertion, and a list that changed since it
// was shown are each refused, and nothing is recorded. Then: the review lists people, keys and outside agents; a
// sign-off is a row of the company's audit trail with the fingerprint of what the owner saw; 90 days on every owner is
// reminded once; someone removed is out at once, their connector token too. No network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { remindDueReviews, REVIEW_EVERY_DAYS } from "../cloud/src/accessReviewSign.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const SLUG = "review-co";
beforeEach(async () => { c = testCloud(); A = await c.tenant(SLUG); B = await c.tenant("other-co"); });
afterEach(() => c.close());

const up = (session: string, p: TestPerson["passkey"]) => stepUpHeaders(c, session, p);
type Review = { people: { id: string; role: string; status: string; passkeys: number }[]; keys: { id: string; name: string; last_used_at: string | null }[]; agents: { kind: string; name: string; can: string }[]; fingerprint: string; last_sign_off: { by: string; fingerprint: string } | null; due_at: string };
const review = async (key = A.session) => (await c.req("GET", "/v1/access-review", { key })).json as Review;
const signed = async (tenant = A.id) => c.env.sql.all<{ actor: string; detail_json: string }>("SELECT actor, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'access_review.signed'", [tenant]);
const DAY = 86_400_000;

describe("the refusals", () => {
  it("a key, a CFO, an owner without a fresh passkey, a bad or stale fingerprint: refused, nothing recorded", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const r = await review();
    expect((await c.req("POST", "/v1/access-review/sign-off", { key: A.key, body: { fingerprint: r.fingerprint } })).status).toBe(403);
    expect((await c.req("POST", "/v1/access-review/sign-off", { key: cfo.session, headers: await up(cfo.session, cfo.passkey), body: { fingerprint: r.fingerprint } })).status).toBe(403);
    const bare = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body: { fingerprint: r.fingerprint } });
    expect([bare.status, bare.json.code]).toEqual([403, "step_up_required"]);
    const h = await up(A.session, A.ownerPasskey);
    expect((await c.req("POST", "/v1/access-review/sign-off", { key: A.session, headers: h, body: { fingerprint: "nope" } })).status).toBe(400);
    // Someone is added after the owner looked: the signature would cover a list nobody saw.
    await addPerson(c, SLUG, A.session, "viewer", "Vic Viewer");
    const stale = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, headers: h, body: { fingerprint: r.fingerprint } });
    expect([stale.status, stale.json.code]).toEqual([409, "list_changed"]);
    expect(await signed()).toEqual([]);
    // Another company's owner reads only their own list.
    expect((await review(B.session)).people.map((p) => p.id)).not.toContain(cfo.id);
  });
});

describe("the review and its sign-off", () => {
  it("lists people, keys and outside agents; the fingerprint follows who has access, not when a key was used", async () => {
    const h = await up(A.session, A.ownerPasskey);
    const key = await c.req("POST", "/v1/keys", { key: A.session, headers: h, body: { name: "Accounting export", scopes: ["read"] } });
    expect(key.status).toBe(201);
    const tok = await c.req("POST", "/v1/claude/connectors", { key: A.session, headers: h, body: { name: "Claude (finance)", propose: false } });
    expect(tok.status, JSON.stringify(tok.json)).toBeLessThan(300);
    const r1 = await review();
    expect(r1.people.map((p) => p.role)).toContain("owner");
    expect(r1.keys.map((k) => k.name)).toContain("Accounting export");
    expect(r1.agents).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "connector", name: "Claude (finance)", can: "read" })]));
    // A key used: the same fingerprint. A key made: another.
    expect((await c.req("GET", "/v1/invoices", { key: key.json.api_key as string })).status).toBe(200);
    expect((await review()).fingerprint).toBe(r1.fingerprint);
    await c.req("POST", "/v1/keys", { key: A.session, headers: h, body: { name: "Second", scopes: ["read"] } });
    expect((await review()).fingerprint).not.toBe(r1.fingerprint);
  });

  it("an owner signs it off: one audit row with the fingerprint seen; the next is due 90 days on; every owner reminded once", async () => {
    const r = await review();
    expect(Date.parse(r.due_at)).toBeGreaterThan(c.clock.now.getTime());
    const s = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, headers: await up(A.session, A.ownerPasskey), body: { fingerprint: r.fingerprint } });
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    const rows = await signed();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actor).toBe(A.owner);
    expect(JSON.parse(rows[0]!.detail_json)).toMatchObject({ fingerprint: r.fingerprint, people: r.people.length });
    const after = await review();
    expect(after.last_sign_off).toMatchObject({ by: A.owner, fingerprint: r.fingerprint });
    expect(after.due_at).toBe(new Date(c.clock.now.getTime() + REVIEW_EVERY_DAYS * DAY).toISOString());
    // Owners read it in their own security events.
    const ev = (await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string }[];
    expect(ev.map((e) => e.kind)).toContain("access_review.signed");
    // Not due yet: nobody told. Due: every owner told once, however often the job runs.
    const env = { sql: c.env.sql };
    const dueOf = async (t: string) => (await c.env.sql.all("SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'access_review.due'", [t])).length;
    await remindDueReviews(env, new Date(c.clock.now.getTime() + 89 * DAY));
    expect(await dueOf(A.id)).toBe(0);
    await remindDueReviews(env, new Date(c.clock.now.getTime() + 91 * DAY));
    await remindDueReviews(env, new Date(c.clock.now.getTime() + 92 * DAY));
    expect(await dueOf(A.id)).toBe(1);
  });
});

describe("someone removed is out at once", () => {
  it("a deactivated owner's session, their API key and the connector token they made stop at once, and leave the list", async () => {
    const b = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    const hb = await up(b.session, b.passkey);
    const k = (await c.req("POST", "/v1/keys", { key: b.session, headers: hb, body: { name: "bea's key", scopes: ["read"] } })).json.api_key as string;
    const tok = await c.req("POST", "/v1/claude/connectors", { key: b.session, headers: hb, body: { name: "Bea's Claude", propose: false } });
    const tk = String(tok.json.token ?? tok.json.api_key ?? "");
    expect(tk.length).toBeGreaterThan(10);
    expect((await c.req("GET", "/v1/invoices", { key: k })).status).toBe(200);
    const before = await review();
    expect(before.agents.map((a) => a.name)).toContain("Bea's Claude");
    expect((await c.req("POST", `/v1/users/${b.id}/deactivate`, { key: A.session, headers: await up(A.session, A.ownerPasskey), body: {} })).status).toBe(200);
    expect((await c.req("GET", "/v1/me", { key: b.session })).status).toBe(401);
    expect((await c.req("GET", "/v1/invoices", { key: k })).status).toBe(401);
    expect((await c.req("GET", "/v1/invoices", { key: tk })).status).toBe(401);
    const after = await review();
    expect(after.people.find((p) => p.id === b.id)?.status).toBe("deactivated");
    expect(after.keys.map((x) => x.name)).not.toContain("bea's key");
    expect(after.agents.map((a) => a.name)).not.toContain("Bea's Claude");
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });
});
