// The hours a pilot saves and Claude at work (23 Dec 2026, cloud/src/savings.ts): the company's own answer to two
// questions, against what happened to each finished invoice, and Claude's token use from the company's own audit log.
// Held: no time saved is claimed for a held or turned-down invoice; nothing is said before the company answered; another
// company's figures never show; an ordinary company has neither route; a body that is not the two questions is refused.
import { PILOT_TERMS } from "../cloud/src/pilotAgreement.js";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { WELCOME_WORDS } from "../cloud/src/consoleWelcome.js";
import { checkFigures, parsedBody, type Invoice } from "../cloud/src/pilotFigures.js";
import { claudeUse, MIN_FINISHED, ownFound, savedHeadline, savingsOf, SIGN_MINUTES, TimeTold, toldOf } from "../cloud/src/savings.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";

const inv = (id: string, status: string, o: { decided?: Invoice["decided"]; proposal?: string; code?: string; level?: string; total?: string } = {}): Invoice => ({
  row: { id, vendor: "Bergtex Textil GmbH", invoice_no: `R-${id}`, currency: "EUR", total: o.total ?? "100.00", status, received_at: `2026-12-2${id.length % 3}T10:00:00.000Z`, body_json: "{}" },
  body: { proposal_id: o.proposal }, status, findings: o.code ? [{ code: o.code, level: o.level ?? "block" }] : [], group: "yours", credit: false, bounced: null, failed: false, aside: false, decided: o.decided ?? null, let_go: false, released: false, copy_of: null,
});
const paid = (n: number, decided: Invoice["decided"] = "alone") => Array.from({ length: n }, (_, i) => inv(`p${i}`, "paid", { proposal: `P-p${i}`, decided }));
const told = toldOf({ invoices: 60, invoices_per: "month", hours: 30, hours_per: "month" });

describe("the figures", () => {
  it("a week is 52/12 of a month, and an answer that cannot be is refused", () => {
    expect(told).toEqual({ invoices_per_month: 60, minutes_per_month: 1800, minutes_per_invoice: 30 });
    expect(toldOf({ invoices: 12, invoices_per: "week", hours: 6, hours_per: "week" })).toEqual({ invoices_per_month: 52, minutes_per_month: 1560, minutes_per_invoice: 30 });
    for (const bad of [{ invoices: 0 }, { invoices: 1.5 }, { hours: 0 }, { hours: -1 }, { hours: 2000 }, { invoices_per: "year" }, { extra: 1 }]) expect(TimeTold.safeParse({ invoices: 5, invoices_per: "week", hours: 1, hours_per: "week", ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
  it("alone saves all of it, a signature costs a minute, held and turned down save nothing, open is left out", () => {
    const s = savingsOf(told, [inv("1", "paid", { proposal: "P-1", decided: "alone" }), inv("2", "paid", { proposal: "P-2", decided: "signed" }), inv("3", "blocked", { code: "duplicate", total: "420.55" }), inv("4", "rejected"), inv("5", "ready"), inv("6", "waiting_cfo", { proposal: "P-6" }), inv("7", "paid", { proposal: "P-1", code: "possible_duplicate", level: "review", decided: "alone" })], null);
    expect(s.seen).toEqual({ alone: 1, signed: 1, unsaid: 0, failed: 0, held: 3, checked: 0, open: 2, aside: 0, credits: 0, total: 7 });
    expect(s.saved_minutes).toBe(30 + (30 - SIGN_MINUTES));
    expect(s.share).toBeCloseTo(59 / 150); expect(s.month).toEqual({ before_minutes: 1800, after_minutes: 1800 - 708, saved_minutes: 708 });
    expect(s.stopped).toEqual({ n: 1, cents: { EUR: 42_055 } });
    expect(s.rows).toHaveLength(5); expect(s.rows.reduce((n, r) => n + r.saved_minutes, 0)).toBe(s.saved_minutes);
    expect(s.rows.filter((r) => r.how === "held").every((r) => r.saved_minutes === 0)).toBe(true);
  });
  it("nothing finished: no share and no month; an invoice faster than a signature saves nothing, never less than nothing", () => {
    expect(savingsOf(told, [inv("1", "ready")], null)).toMatchObject({ share: null, month: null, saved_minutes: 0, rows: [], period: null });
    expect(savingsOf(toldOf({ invoices: 600, invoices_per: "month", hours: 5, hours_per: "month" }), paid(MIN_FINISHED, "signed"), null)).toMatchObject({ saved_minutes: 0, month: { saved_minutes: 0 } });
  });
  it(`no month from ${MIN_FINISHED - 1} finished invoices of its own, a month from ${MIN_FINISHED}; what was saved in the test is counted either way`, () => {
    for (const n of [1, MIN_FINISHED - 1]) expect(savingsOf(told, [...paid(n), inv("open", "ready")], null), `${n}`).toMatchObject({ month: null, share: 1, saved_minutes: n * 30, basis: "yours" });
    expect(savingsOf(told, paid(MIN_FINISHED), null).month).toEqual({ before_minutes: 1800, after_minutes: 0, saved_minutes: 1800 });
  });
  it("Home's and the Welcome page's card names no month either, and says what it takes, in both languages", () => {
    const page = consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "", engine: true });
    for (const lang of ["en", "nl"] as const) {
      const card = runPage<(T: unknown) => FakeElement>(page, "timeCard", { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": lang } });
      const says = (n: number) => card({ told: {}, savings: savingsOf(told, paid(n), null) }).textContent, w = WELCOME_WORDS[lang];
      expect(says(MIN_FINISHED - 1)).toContain(w.t_none); expect(says(MIN_FINISHED - 1)).not.toContain(w.t_big);
      expect(says(MIN_FINISHED)).toContain(w.t_big); expect(w.t_none).toMatch(lang === "en" ? /five/ : /vijf/);
    }
  });
  it("a bill with an account another supplier denied is stopped as possible fraud, never 'supplier not known yet'; without the denial it is", () => {
    const bill = (...codes: string[]) => ({ ...inv("1", "needs_vendor"), findings: [{ code: "new_supplier", level: "wait" }, ...codes.map((code) => ({ code, level: "review" })), { code: "sandbox_real_iban", level: "block" }] });
    for (const code of ["account_denied", "account_denied_before"]) {
      expect(ownFound([bill(code)]), code).toMatchObject({ total: 1, stopped: 1, unknown: 0, stopped_cents: { EUR: 10_000 } });
      expect(checkFigures([bill(code)]).yours, code).toMatchObject({ stopped: 1, new_supplier: 0, by_code: { [code]: 1 } });
      expect(ownFound([{ ...bill(code), status: "paid" }]), code).toMatchObject({ paid: 1, stopped: 0 });
    }
    expect(ownFound([bill()])).toMatchObject({ total: 1, stopped: 0, unknown: 1, stopped_cents: {} });
  });
  it("a denied account a person called about and let go is not counted as fraud any more, though its note stays; one still standing is", () => {
    // As src/ap/holdClearance.ts leaves it: the finding stays as a note, with the clearance's id.
    const bill = (at: { level: string; cleared?: string }, ...more: { code: string; level: string }[]) => {
      const body = parsedBody(JSON.stringify({ findings: [{ code: "account_denied", ...at }, ...more, { code: "sandbox_real_iban", level: "block" }] }))!;
      return { ...inv("1", "blocked"), body, findings: body.findings! };
    };
    const gone = { level: "warn", cleared: "HC-0001" }, wait = { code: "new_supplier", level: "wait" };
    expect(ownFound([bill(gone)])).toMatchObject({ clean: 1, stopped: 0, stopped_cents: {} });
    expect(ownFound([bill(gone, wait)])).toMatchObject({ unknown: 1, stopped: 0 });
    expect(checkFigures([bill(gone)]).yours).toMatchObject({ stopped: 0, real_account: 1, by_code: {} });
    expect(ownFound([bill({ level: "review" })])).toMatchObject({ clean: 0, stopped: 1, stopped_cents: { EUR: 10_000 } });
    expect(ownFound([bill(gone, { code: "duplicate", level: "block" })])).toMatchObject({ stopped: 1 });
  });
  it("the headline rounds down", () => {
    expect(savedHeadline(59.9, "en")).toEqual({ figure: "59", unit: "minutes" }); expect(savedHeadline(60, "en")).toEqual({ figure: "1", unit: "hour" });
    expect(savedHeadline(140, "nl")).toEqual({ figure: "2 uur 20 min", unit: "" }); expect(savedHeadline(1259, "en")).toEqual({ figure: "20", unit: "hours" }); expect(savedHeadline(-5, "en").figure).toBe("0");
  });
});

describe("through the pilot's own routes", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, plain: TestTenant, look = "";
  const answer = { invoices: 60, invoices_per: "month", hours: 30, hours_per: "month" };
  beforeAll(async () => {
    c = testCloud({ engine: true, secureDefaults: true }); c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
    vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now });
    A = await c.tenant("tijd-a", { sandbox: true }); B = await c.tenant("tijd-b", { sandbox: true }); plain = await c.tenant("tijd-c");
    const L = await c.tenant("tijd-look", { bare: true, sandbox: true });
    look = (await c.req("POST", "/v1/auth/starter", { key: L.key, body: { terms: PILOT_TERMS.version, privacy_notice: PRIVACY_NOTICE.version } })).json.session as string;
  }, 60_000);
  afterAll(() => { vi.useRealTimers(); c.close(); });

  it("says nothing before the two questions are answered; then counts what was paid alone, and gives the statement", async () => {
    expect((await c.req("GET", "/v1/sandbox/time", { key: A.session })).json).toMatchObject({ told: null, savings: null, headline: null });
    expect((await c.req("GET", "/v1/sandbox/time.pdf", { key: A.session })).status).toBe(409);
    expect((await c.req("POST", "/v1/sandbox/time", { key: A.session, body: answer })).status).toBe(200);
    expect((await c.req("GET", "/v1/sandbox/time", { key: A.session })).json).toMatchObject({ told: answer, savings: { share: null, rows: [] } });
    const phone = new FakeAuthenticator("platform"), s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    expect((await c.req("POST", "/v1/sandbox/practice-limit", { key: A.session, body: {} })).status).toBe(200);
    expect((await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: { pack: "mixed", n: 10, seed: "tijd" } })).status).toBe(201);
    const bills = ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json as { items: { id: string; status: string; total: string; practice?: true }[] }).items.filter((i) => i.status === "ready" && Number(i.total) <= 500);
    for (const b of bills.slice(0, 3)) expect((await c.req("POST", `/v1/engine/invoices/${b.id}/pay`, { key: A.session, body: {} })).json, b.total).toHaveProperty("alone");
    await c.req("POST", "/v1/engine/sync", { key: A.session });
    const got = (await c.req("GET", "/v1/sandbox/time", { key: A.session })).json as { savings: { seen: { alone: number; held: number }; rows: { how: string; ref: string | null }[]; share: number } };
    expect(got.savings.seen.alone).toBe(3); expect(got.savings.seen.held).toBeGreaterThan(0); // Ten practice invoices: what became of each is told, and nothing about the company's own month.
    expect(got.savings).toMatchObject({ basis: "practice", share: null, month: null });
    expect(got.savings.rows.filter((r) => r.how === "alone").every((r) => /^P-/.test(r.ref ?? ""))).toBe(true);
    const pdf = await c.req("GET", "/v1/sandbox/time.pdf?lang=en", { key: A.session });
    expect(pdf.status).toBe(200); expect(pdf.res.headers.get("content-type")).toBe("application/pdf"); expect(pdf.res.headers.get("content-disposition")).toMatch(/purser-hours-saved-.*\.pdf/);
  }, 90_000);

  it("another company sees none of it, a look around may answer, a key may not, an ordinary company has no such page", async () => {
    expect((await c.req("GET", "/v1/sandbox/time", { key: B.session })).json).toMatchObject({ told: null, savings: null });
    expect((await c.req("POST", "/v1/sandbox/time", { key: look, body: answer })).status).toBe(200);
    expect((await c.req("POST", "/v1/sandbox/time", { key: A.key, body: answer })).status).toBe(403);
    expect((await c.req("POST", "/v1/sandbox/time", { key: A.session, body: { ...answer, told_by: "x" } })).status).toBe(400);
    for (const p of ["time", "time.pdf", "claude"]) expect((await c.req("GET", `/v1/sandbox/${p}`, { key: plain.session })).status, p).toBe(403);
    expect((await c.req("POST", "/v1/sandbox/time", { key: plain.session, body: answer })).status).toBe(403);
  });

  it("counts Claude's tokens from this company's log only, and never says what was read", async () => {
    const put = (t: string, seq: number, event: string, p: object) => c.env.sql.batch([new TenantDb(c.env.sql, t).insert("audit_rows", { seq, ts: "2026-12-23T10:00:00.000Z", actor: "x", event, subject: "engine.practice:secret", payload_json: JSON.stringify(p), prev_hash: "a".repeat(64), row_hash: String(seq).padStart(64, "0") })]);
    await put(B.id, 900001, "claude.read", { model: "m", output: { supplier: "SECRET BV" }, usage: { input: 1000, output: 200, cache_read: 50, cache_write: 0 }, latency_ms: 900, cost_usd_micros: 4000 });
    await put(B.id, 900002, "agent.run", { agent: "checker", tokens: { input: 300, output: 40, cache_read: 0, cache_write: 0 }, claude_calls: [{}, {}], latency_ms: 700, cost_usd_micros: 1000 });
    await put(B.id, 900003, "agent.run", { agent: "payer", tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0 }, claude_calls: [], latency_ms: 1, cost_usd_micros: 0 });
    await put(B.id, 900004, "claude.fallback", { reason: "no key" });
    const r = await c.req("GET", "/v1/sandbox/claude", { key: B.session });
    expect(r.json).toMatchObject({ on: true, calls: 3, tokens: 1590, input: 1350, output: 240, cost_usd_micros: 5000, read: { calls: 1, tokens: 1250 }, decide: { calls: 2, tokens: 340 }, reads: { used: 0, limit: 40, left: 40 } });
    expect(JSON.stringify(r.json)).not.toContain("SECRET"); expect(JSON.stringify(r.json)).not.toContain("secret");
    expect((await claudeUse(new TenantDb(c.env.sql, A.id))).tokens).toBe(0);
  });
});
