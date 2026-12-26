// The operator's two gaps the runbook named (22 Dec 2026), each with its refusals:
//   1. a new start link for a company nobody started (cloud/src/starterLink.ts), never a second way in once someone has;
//   2. a pilot's limits raised with a reason that both logs keep (cloud/src/app.ts, cloud/src/pilot.ts raisedLimits).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { PILOT_DEFAULTS, raisedLimits, type CompanyMode } from "../cloud/src/pilot.js";
import { newStarterLink } from "../cloud/src/starterLink.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { ADMIN_TOKEN, signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { claimsFor, fakeOidc, FakeIdp } from "./support/fakeIdp.js";

const DAY = 86_400_000;
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const xy = (pk: ReturnType<typeof softPasskey>) => ({ x: Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url") });

let c: TestCloud;
beforeAll(() => { c = testCloud(); });
afterAll(() => c.close());

const link = (id: string, key = ADMIN_TOKEN, headers: Record<string, string> = {}) => c.req("POST", `/v1/admin/tenants/${id}/starter-link`, { key, headers });
const enrolment = (t: Pick<TestTenant, "owner">, key: string) => c.req("POST", `/v1/users/${t.owner}/enrolment`, { key });
async function enrol(slug: string, e: { json: Record<string, unknown> }) {
  const pk = softPasskey();
  return c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: slug, enrolment_id: e.json.enrolment_id, token: e.json.token, credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))), ...xy(pk), assertion: signInAssertion({ pk }, e.json.token as string) } });
}
const events = (id: string) => c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? ORDER BY rowid", [id]);
const row = async (id: string, key = ADMIN_TOKEN) => ((await c.req("GET", "/v1/admin/companies", { key })).json.companies as { id: string; start: { link_until: string | null } | null; limits: Record<string, number | null> | null; last_push: string | null }[]).find((x) => x.id === id)!;

describe("a new start link for a company nobody started", () => {
  it("works for seven days, and the older link and the invite it opened stop at once", async () => {
    const t = await c.tenant("late-starter", { bare: true });
    const opened = await enrolment(t, t.starter);
    expect(opened.status).toBe(201);
    const r = await link(t.id);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ tenant: { id: t.id, slug: "late-starter" }, owner: { id: t.owner }, ended: 1 });
    expect(Date.parse(r.json.expires_at as string) - c.clock.now.getTime()).toBe(7 * DAY);
    expect((await enrolment(t, t.starter)).status).toBe(401);
    expect(await c.env.sql.first("SELECT cancelled_at FROM enrolments WHERE id = ?", [opened.json.enrolment_id as string])).toEqual({ cancelled_at: c.clock.now.toISOString() });
    expect((await enrol("late-starter", opened)).status).toBeGreaterThanOrEqual(400);
    const e = await enrolment(t, r.json.api_key as string);
    expect((await enrol("late-starter", e)).status).toBe(201);
    // As the first one: it made the owner's passkey, and is of no more use.
    expect((await enrolment(t, r.json.api_key as string)).status).toBe(401);
  });

  it("after the first one ran out, and the operator's page says until when a link works", async () => {
    const t = await c.tenant("ran-out", { bare: true });
    const was = c.clock.now;
    try {
      expect((await row(t.id)).start).toMatchObject({ link_until: expect.any(String) });
      c.clock.now = new Date(was.getTime() + 8 * DAY);
      expect((await enrolment(t, t.starter)).status).toBe(401);
      expect((await row(t.id)).start).toEqual({ link_until: null });
      const r = await link(t.id);
      expect(r.json).toMatchObject({ ended: 0 });
      const now = await row(t.id);
      expect(now.start).toEqual({ link_until: r.json.expires_at });
      // The guard's own row is no runner's push.
      expect(now.last_push).toBeNull();
      expect((await enrol("ran-out", await enrolment(t, r.json.api_key as string))).status).toBe(201);
      expect((await row(t.id)).start).toBeNull();
    } finally { c.clock.now = was; }
  });

  it("is refused once an owner has a passkey, and changes nothing", async () => {
    const t = await c.tenant("started");
    const keys = await c.env.sql.all("SELECT id, revoked_at FROM api_keys WHERE tenant_id = ? ORDER BY id", [t.id]);
    const r = await link(t.id);
    expect(r.status).toBe(409);
    expect(r.json).toMatchObject({ code: "already_started", error: expect.stringMatching(/owner recovery/) });
    expect(r.json.api_key).toBeUndefined();
    expect(await c.env.sql.all("SELECT id, revoked_at FROM api_keys WHERE tenant_id = ? ORDER BY id", [t.id])).toEqual(keys);
    expect((await events(t.id)).some((e) => e.kind === "starter_link.renewed")).toBe(false);
  });

  it("is refused when someone had a passkey once, even with none left", async () => {
    const t = await c.tenant("had-one");
    await c.env.sql.run("DELETE FROM credentials WHERE tenant_id = ?", [t.id]);
    expect((await link(t.id)).status).toBe(409);
  });

  it("is refused by the write itself when the owner finishes their passkey in between", async () => {
    const t = await c.tenant("in-between", { bare: true });
    const first = await enrolment(t, t.starter);
    // The passkey lands after the check read "nobody started", before the batch commits.
    let raced = false;
    const real = c.env.sql;
    const racing = { ...real, first: real.first.bind(real), all: real.all.bind(real), run: real.run.bind(real), batch: async (s: Parameters<typeof real.batch>[0]) => {
      if (!raced) { raced = true; expect((await enrol("in-between", first)).status).toBe(201); }
      return real.batch(s);
    } } as typeof real;
    await expect(newStarterLink(racing, t.id, c.clock.now)).rejects.toMatchObject({ status: 409, code: "already_started" });
    expect(raced).toBe(true);
    expect(await real.first("SELECT COUNT(*) AS n FROM api_keys WHERE tenant_id = ? AND revoked_at IS NULL AND purpose = 'first-owner'", [t.id])).toMatchObject({ n: 0 });
  });

  it("only one of two asked at once is live after both", async () => {
    const t = await c.tenant("two-at-once", { bare: true });
    const [a, b] = await Promise.all([link(t.id), link(t.id)]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const live = [await enrolment(t, a.json.api_key as string), await enrolment(t, b.json.api_key as string)].filter((e) => e.status === 201);
    expect(live).toHaveLength(1);
  });

  it("is not made for a closed company, an unknown one, or one with two owners", async () => {
    const t = await c.tenant("closed-one", { bare: true });
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [c.clock.now.toISOString(), t.id]);
    expect((await link(t.id)).status).toBe(404);
    expect((await link("t_nothing_here")).status).toBe(404);
    const u = await c.tenant("two-owners", { bare: true });
    await c.env.sql.run("INSERT INTO users (id, tenant_id, display_name, role, created_at) VALUES ('u_second', ?, 'Second', 'owner', ?)", [u.id, c.clock.now.toISOString()]);
    expect((await link(u.id)).json).toMatchObject({ code: "no_single_owner" });
  });

  it("only the platform's operator asks for it: no company key, no session, no admin key without the scope", async () => {
    const t = await c.tenant("not-for-you", { bare: true }), other = await c.tenant("someone-else");
    for (const key of [t.starter, other.key, other.session]) expect((await link(t.id, key)).status).toBeGreaterThanOrEqual(401);
    const read = await newAdminKey({ id: "ops-read", scopes: ["read"], days: 30, now: c.clock.now });
    c.env.adminKeys = [c.env.adminKeys, read.entry].filter(Boolean).join(",");
    expect((await link(t.id, read.key)).status).toBe(403);
    expect((await enrolment(t, t.starter)).status).toBe(201);
  });

  it("an admin with a passkey needs a fresh step-up, as for making a company", async () => {
    // A cloud of its own: once a named admin has a passkey, the shared token the other tests here use is over.
    const had = c; c = testCloud();
    try {
      const t = await c.tenant("step-up-first", { bare: true });
      const k = await newAdminKey({ id: "ops-touch", scopes: ["tenants", "read"], days: 30, now: c.clock.now });
      c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
      const p = { pk: softPasskey(), credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))) };
      const reg = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "register" } });
      expect((await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: reg.json.challenge_id, credential_id: p.credential_id, ...xy(p.pk), assertion: signInAssertion(p, reg.json.challenge as string) } })).status).toBe(201);
      const bare = await link(t.id, k.key);
      expect(bare.status).toBe(403);
      expect(bare.json.code).toBe("admin_step_up_required");
      expect((await enrolment(t, t.starter)).status).toBe(201);
      const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "step-up" } });
      const su = await c.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, ch.json.challenge as string) } });
      expect((await link(t.id, k.key, { [ADMIN_STEP_UP_HEADER]: su.json.step_up as string })).status).toBe(201);
    } finally { c.close(); c = had; }
  });

  it("is in the company's log and the platform's, never with the key", async () => {
    const t = await c.tenant("on-record", { bare: true });
    // The secret is base64url: it may hold an underscore of its own.
    const r = await link(t.id), key = r.json.api_key as string, secret = key.slice(-20);
    const mine = (await events(t.id)).find((e) => e.kind === "starter_link.renewed")!;
    expect(JSON.parse(mine.detail_json)).toMatchObject({ owner: t.owner, older_links_ended: "1" });
    const log = await c.env.sql.all<{ route: string; detail_json: string }>("SELECT route, detail_json FROM security_log WHERE kind = 'admin.action' ORDER BY seq");
    expect(log.some((l) => /starter-link/.test(l.route) && l.detail_json.includes(t.id))).toBe(true);
    expect(JSON.stringify(await events(t.id)) + JSON.stringify(log)).not.toContain(secret);
  });

  it("touches one company alone: another company's open start link keeps working", async () => {
    const a = await c.tenant("side-a", { bare: true }), b = await c.tenant("side-b", { bare: true });
    expect((await link(a.id)).status).toBe(201);
    expect((await enrolment(b, b.starter)).status).toBe(201);
  });
});

// The first link reached the wrong person, who accepted it with an account of their own and made no passkey: a session
// and a linked account outlive the key, so the new link ends those too.
describe("a new start link after someone used the older one with their own account", () => {
  let idp: FakeIdp;
  beforeAll(async () => { idp = new FakeIdp(); await idp.init(); c.env.oidc = fakeOidc(idp); });
  type P = "google" | "github";
  const start = async (p: P, body: object) => { const s = await c.req("POST", `/v1/auth/oidc/${p}/start`, { body }); expect(s.status, JSON.stringify(s.json)).toBe(200); return s.json as { url: string; browser_secret: string }; };
  const finish = (p: P, s: { url: string; browser_secret: string }, sub: string) => c.req("POST", `/v1/auth/oidc/${p}/finish`, { body: { code: idp.issue(p, s.url, claimsFor(p, sub)), state: new URL(s.url).searchParams.get("state"), browser_secret: s.browser_secret } });
  const accept = (e: Record<string, unknown>) => ({ invite: { enrolment_id: e.enrolment_id, token: e.token }, privacy_notice: PRIVACY_NOTICE.version });

  it("ends their session, their account's sign-in and what they still had open; the owner's own passkey then works", async () => {
    const t = await c.tenant("wrong-person", { bare: true });
    const theirs = await finish("google", await start("google", accept((await enrolment(t, t.starter)).json)), "g-stranger");
    expect(theirs.json, JSON.stringify(theirs.json)).toMatchObject({ user_id: t.owner, role: "owner", read_only: true });
    const session = theirs.json.session as string;
    expect((await c.req("GET", "/v1/invoices", { key: session })).status).toBe(200);
    // And a second account of theirs, still at the provider when the new link is made.
    const open = await start("github", accept(theirs.json.passkey as Record<string, unknown>));

    const r = await link(t.id);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ unlinked: ["google"] });
    expect(await c.env.sql.all("SELECT provider FROM identity_links WHERE tenant_id = ?", [t.id])).toEqual([]);
    expect(await c.env.sql.all("SELECT purpose FROM oidc_states WHERE tenant_id = ?", [t.id])).toEqual([]);
    expect((await enrol("wrong-person", await enrolment(t, r.json.api_key as string))).status).toBe(201);

    expect((await c.req("GET", "/v1/invoices", { key: session })).status).toBe(401);
    expect((await c.req("GET", "/v1/me", { key: session })).status).toBe(401);
    for (const body of [{}, { tenant: "wrong-person" }]) {
      const back = await finish("google", await start("google", body), "g-stranger");
      expect(back.status, JSON.stringify(back.json)).toBeGreaterThanOrEqual(400);
      expect(back.json.session).toBeUndefined();
    }
    expect((await finish("github", open, "583231")).json.session).toBeUndefined();
    expect((await enrol("wrong-person", { json: theirs.json.passkey as Record<string, unknown> })).status).toBeGreaterThanOrEqual(400);

    // Said in the company's log and in the platform's: which kind of account, never whose.
    const mine = (await events(t.id)).find((e) => e.kind === "starter_link.renewed")!;
    expect(JSON.parse(mine.detail_json)).toMatchObject({ accounts_unlinked: "google" });
    const log = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'admin.action' AND route LIKE '%/starter-link' ORDER BY seq DESC LIMIT 1");
    expect(JSON.parse(log[0]!.detail_json)).toMatchObject({ company: t.id, accounts_unlinked: "google" });
    expect(JSON.stringify(r.json) + mine.detail_json + log[0]!.detail_json).not.toMatch(/g-stranger|owner@example/);
  });

  it("says so when nobody had linked one, and leaves another company's account alone", async () => {
    const t = await c.tenant("nobody-yet", { bare: true }), other = await c.tenant("linked-elsewhere", { bare: true });
    expect((await finish("google", await start("google", accept((await enrolment(other, other.starter)).json)), "g-elsewhere")).status).toBe(200);
    expect((await link(t.id)).json).toMatchObject({ unlinked: [] });
    expect((await finish("google", await start("google", {}), "g-elsewhere")).json).toMatchObject({ user_id: other.owner });
  });
});

describe("a pilot's limits: what goes up needs a reason, and both logs keep it", () => {
  let t: TestTenant;
  const set = (body: Record<string, unknown>, key = ADMIN_TOKEN) => c.req("POST", `/v1/admin/tenants/${t.id}/pilot`, { key, body });
  // A cloud of its own: the clock stands still here, and the security log keeps only so many rows of a kind a minute.
  let before: TestCloud;
  beforeAll(async () => { before = c; c = testCloud(); t = await c.tenant("limits-co", { sandbox: true, pilot: true }); });
  afterAll(() => { c.close(); c = before; });

  it("raising any of them without one is refused, and nothing changes", async () => {
    const was = (await row(t.id)).limits;
    expect(was).toEqual({ invoice_max_eur: 5_000, day_eur: 20_000, month_eur: 100_000, budget_eur: PILOT_DEFAULTS.budget_cents / 100, invoice_quota: 100 });
    for (const body of [{ day_eur: 30_000 }, { invoice_max_eur: 5_001 }, { month_eur: 100_001 }, { budget_eur: was!.budget_eur! + 1 }, { invoice_quota: 101 }, { invoice_quota: null }, { day_eur: 10_000, invoice_quota: 200 }]) {
      const r = await set(body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.json).toMatchObject({ code: "reason_required" });
    }
    expect((await set({ day_eur: 30_000, reason: "  " })).status).toBe(400);
    expect((await row(t.id)).limits).toEqual(was);
  });

  it("with a reason it goes up, and the reason is in the company's log and the platform's", async () => {
    const r = await set({ day_eur: 30_000, reason: "Three big suppliers this week" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect((await row(t.id)).limits).toMatchObject({ day_eur: 30_000, invoice_max_eur: 5_000 });
    const mine = (await events(t.id)).filter((e) => e.kind === "pilot.settings_changed").at(-1)!;
    expect(JSON.parse(mine.detail_json)).toMatchObject({ reason: "Three big suppliers this week" });
    const log = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'admin.action' AND route LIKE '%/pilot' ORDER BY seq DESC LIMIT 1");
    expect(JSON.parse(log[0]!.detail_json)).toMatchObject({ company: t.id, raised: "day_eur", change_reason: "Three big suppliers this week" });
  });

  it("lowering never waits for a reason, and the company itself can raise nothing", async () => {
    expect((await set({ day_eur: 10_000, invoice_quota: 50 })).status).toBe(200);
    for (const key of [t.key, t.session]) expect((await set({ day_eur: 90_000, reason: "we would like more" }, key)).status).toBeGreaterThanOrEqual(401);
    expect((await row(t.id)).limits).toMatchObject({ day_eur: 10_000, invoice_quota: 50 });
  });

  it("more days or invoices, and leaving the pilot, need a reason too: both let more through", async () => {
    const more = (body: Record<string, unknown>) => c.req("POST", `/v1/admin/tenants/${t.id}/pilot/window`, { key: ADMIN_TOKEN, body });
    const kept = () => c.env.sql.all("SELECT ends_at, invoice_limit FROM pilot_window WHERE tenant_id = ?", [t.id]);
    const was = await kept();
    for (const reason of [undefined, "  ", "x"]) expect((await more({ days: 30, invoices: 100, ...(reason === undefined ? {} : { reason }) })).status, String(reason)).toBe(400);
    expect((await more({ days: 30, invoices: 100 })).json).toMatchObject({ code: "reason_required" });
    expect(await kept()).toEqual(was);
    expect((await set({ pilot: false })).json).toMatchObject({ code: "reason_required", error: expect.stringMatching(/out of the pilot/) });
    expect(await c.env.sql.first("SELECT pilot FROM company_modes WHERE tenant_id = ? AND id = 'main'", [t.id])).toEqual({ pilot: 1 });

    const last = async () => ({ mine: JSON.parse((await events(t.id)).filter((e) => e.kind === "pilot.settings_changed").at(-1)!.detail_json) as object,
      ours: JSON.parse((await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'admin.action' ORDER BY seq DESC LIMIT 1"))[0]!.detail_json) as object });
    expect((await more({ days: 30, invoices: 100, reason: "They asked for one more month" })).json).toMatchObject({ window: { invoice_limit: 200 } });
    expect(await last()).toMatchObject({ mine: { reason: "They asked for one more month", days_added: "30" }, ours: { company: t.id, days_added: 30, change_reason: "They asked for one more month" } });
    expect((await set({ pilot: false, reason: "The pilot is done" })).json).toMatchObject({ mode: { pilot: false } });
    expect(await last()).toMatchObject({ mine: { reason: "The pilot is done", pilot: "no" }, ours: { company: t.id, pilot: "no", change_reason: "The pilot is done" } });
  });

  it("raisedLimits: a cap above the default counts when none was set, and no quota is the highest", () => {
    const mode = (o: Partial<CompanyMode>) => ({ sandbox: true, pilot: true, invoice_quota: 100, caps: null, ...o }) as CompanyMode;
    expect(raisedLimits(mode({}), { day_cents: PILOT_DEFAULTS.day_cents + 1 })).toEqual(["day_eur"]);
    expect(raisedLimits(mode({}), { day_cents: PILOT_DEFAULTS.day_cents })).toEqual([]);
    expect(raisedLimits(mode({ invoice_quota: null }), { invoice_quota: 500 })).toEqual([]);
    expect(raisedLimits(mode({}), { invoice_quota: null })).toEqual(["invoice_quota"]);
  });
});
