// The hours a pilot saves and Claude at work (23 Dec 2026, cloud/src/savings.ts): the company's own answer to two
// questions, against what happened to each finished invoice, and Claude's token use from the company's own audit log.
// Held: no time saved is claimed for a held or turned-down invoice; nothing is said before the company answered; another
// company's figures never show; an ordinary company has neither route; a body that is not the two questions is refused.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { checkFigures, moneyFigures, type Invoice } from "../cloud/src/pilotFigures.js";
import { claudeUse, MIN_FINISHED, savedHeadline, savingsOf, SIGN_MINUTES, TimeTold, toldOf } from "../cloud/src/savings.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const inv = (id: string, status: string, o: { proposal?: string; code?: string; level?: string; total?: string } = {}): Invoice => ({
  row: { id, vendor: "Bergtex Textil GmbH", invoice_no: `R-${id}`, currency: "EUR", total: o.total ?? "100.00", status, received_at: `2026-12-2${id.length % 3}T10:00:00.000Z`, body_json: "{}" },
  body: { proposal_id: o.proposal }, status, findings: o.code ? [{ code: o.code, level: o.level ?? "block" }] : [], group: "practice",
});
const told = toldOf({ invoices: 60, invoices_per: "month", hours: 30, hours_per: "month" });

describe("the figures", () => {
  it("a week is 52/12 of a month, and an answer that cannot be is refused", () => {
    expect(told).toEqual({ invoices_per_month: 60, minutes_per_month: 1800, minutes_per_invoice: 30 });
    expect(toldOf({ invoices: 12, invoices_per: "week", hours: 6, hours_per: "week" })).toEqual({ invoices_per_month: 52, minutes_per_month: 1560, minutes_per_invoice: 30 });
    for (const bad of [{ invoices: 0 }, { invoices: 1.5 }, { hours: 0 }, { hours: -1 }, { hours: 2000 }, { invoices_per: "year" }, { extra: 1 }]) expect(TimeTold.safeParse({ invoices: 5, invoices_per: "week", hours: 1, hours_per: "week", ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
  it("alone saves all of it, a signature costs a minute, held and turned down save nothing, open is left out", () => {
    const s = savingsOf(told, [inv("1", "paid", { proposal: "P-1" }), inv("2", "paid", { proposal: "P-2" }), inv("3", "blocked", { code: "duplicate", total: "420.55" }), inv("4", "rejected"), inv("5", "ready"), inv("6", "waiting_cfo", { proposal: "P-6" }), inv("7", "paid", { proposal: "P-1", code: "possible_duplicate", level: "review" })], new Set(["P-1"]), null);
    expect(s.seen).toEqual({ alone: 1, signed: 1, held: 3, open: 2, total: 7 });
    expect(s.saved_minutes).toBe(30 + (30 - SIGN_MINUTES));
    expect(s.share).toBeCloseTo(59 / 150); expect(s.month).toEqual({ before_minutes: 1800, after_minutes: 1800 - 708, saved_minutes: 708 });
    expect(s.stopped).toEqual({ n: 1, cents: { EUR: 42_055 } });
    expect(s.rows).toHaveLength(5); expect(s.rows.reduce((n, r) => n + r.saved_minutes, 0)).toBe(s.saved_minutes);
    expect(s.rows.filter((r) => r.how === "held").every((r) => r.saved_minutes === 0)).toBe(true);
  });
  it("nothing finished: no share and no month; an invoice faster than a signature saves nothing, never less than nothing", () => {
    expect(savingsOf(told, [inv("1", "ready")], new Set(), null)).toMatchObject({ share: null, month: null, saved_minutes: 0, rows: [], period: null });
    expect(savingsOf(toldOf({ invoices: 600, invoices_per: "month", hours: 5, hours_per: "month" }), ["1", "2", "3", "4", "5"].map((id) => inv(id, "paid", { proposal: "P" })), new Set(), null)).toMatchObject({ saved_minutes: 0, month: { saved_minutes: 0 } });
  });
  it(`no month is projected from fewer than ${MIN_FINISHED} finished practice invoices: the counted minutes stay, own and open ones do not help`, () => {
    const paid = (n: number) => Array.from({ length: n }, (_, i) => inv(String(i), "paid", { proposal: "P" })), rest = [inv("8", "ready"), { ...inv("9", "paid"), group: "yours" as const }];
    expect(MIN_FINISHED).toBe(5);
    expect(savingsOf(told, [...paid(1), ...rest], new Set(["P"]), null)).toMatchObject({ month: null, saved_minutes: 30, share: 1 });
    expect(savingsOf(told, [...paid(4), ...rest], new Set(["P"]), null)).toMatchObject({ month: null, saved_minutes: 120 });
    expect(savingsOf(told, paid(5), new Set(["P"]), null)).toMatchObject({ month: { saved_minutes: 1800 }, saved_minutes: 150 });
  });
  it("a clean own invoice with a real account is never fraud; with a supplier not on file it waits, it did not pass; a real double one is stopped", () => {
    const own = (id: string, status: string, ...codes: [string, string][]): Invoice => ({ ...inv(id, status), group: "yours", findings: codes.map(([code, level]) => ({ code, level })) });
    const real: [string, string] = ["sandbox_real_iban", "block"], all = [own("1", "blocked", real), own("2", "blocked", real, ["new_supplier", "wait"]), own("3", "blocked", real, ["duplicate", "block"]), own("4", "blocked", real, ["country_not_paid", "review"]), own("5", "blocked", real, ["new_supplier", "wait"], ["country_not_paid", "review"]), own("6", "needs_vendor")];
    expect(checkFigures(all).yours).toEqual({ invoices: 6, held_for_review: 6, stopped: 1, collected: 0, real_account: 1, new_supplier: 2, other_review: 2, by_code: { duplicate: 1 } });
    expect(moneyFigures(all).yours.stopped).toEqual({ EUR: 10_000 });
    const s = savingsOf(told, all, new Set(), null);
    expect(s.stopped).toEqual({ n: 0, cents: {} });
    expect(s.own).toEqual({ total: 6, clean: 1, unknown: 2, collected: 0, stopped: 1, held: 2, paid: 0, open: 0, stopped_cents: { EUR: 10_000 } });
    expect(s.own_rows.map((r) => r.found)).toEqual(["real_account", "new_supplier", "stopped", "held", "held", "new_supplier"]);
  });
  it("an own invoice with any other remark is never counted as clean, nor as checked: a person had to look; past its due date still is", () => {
    const own = (id: string, ...codes: [string, string][]): Invoice => ({ ...inv(id, "blocked"), group: "yours", findings: codes.map(([code, level]) => ({ code, level })) });
    const real: [string, string] = ["sandbox_real_iban", "block"], fresh: [string, string] = ["new_supplier", "wait"];
    const remarks = ["unusual_amount", "text_not_read", "unusual_for_supplier", "text_under_picture", "read_from_scan", ""];
    for (const code of remarks) for (const others of [[real], [real, fresh]]) {
      const i = own("1", ...others, [code, "warn"]), s = savingsOf(told, [i], new Set(), null);
      expect(s.own, code).toMatchObject({ total: 1, clean: 0, unknown: 0, held: 1 }); expect(s.own_rows[0]!.found, code).toBe("held");
      expect(checkFigures([i]).yours, code).toMatchObject({ held_for_review: 1, real_account: 0, new_supplier: 0, other_review: 1 });
    }
    expect(savingsOf(told, [own("1", real, ["overdue", "warn"]), own("2", real, fresh, ["overdue", "warn"])], new Set(), null).own).toMatchObject({ clean: 1, unknown: 1, held: 0 });
  });
  it("a bill the supplier collects itself is never fraud; one that is also a double or a suspect one still is", () => {
    const own = (id: string, status: string, ...codes: [string, string][]): Invoice => ({ ...inv(id, status), group: "yours", findings: codes.map(([code, level]) => ({ code, level })) });
    const debit: [string, string] = ["direct_debit", "review"], real: [string, string] = ["sandbox_real_iban", "block"];
    const all = [own("1", "needs_review", debit), own("2", "blocked", debit, real, ["new_supplier", "wait"]), own("3", "blocked", debit, ["duplicate", "block"]), own("4", "blocked", debit, ["bank_details_changed", "review"])];
    expect(checkFigures(all).yours).toMatchObject({ held_for_review: 4, stopped: 2, collected: 2, real_account: 0, new_supplier: 0, other_review: 0, by_code: { duplicate: 1, bank_details_changed: 1 } });
    expect(moneyFigures(all).yours.stopped).toEqual({ EUR: 20_000 });
    const s = savingsOf(told, all, new Set(), null);
    expect(s.own).toMatchObject({ total: 4, collected: 2, stopped: 2, held: 0, clean: 0, stopped_cents: { EUR: 20_000 } });
    expect(s.own_rows.map((r) => r.found)).toEqual(["collected", "collected", "stopped", "stopped"]);
    // Among the practice ones it is held, never refused as fraud; paid after a person released it, it is paid.
    expect(savingsOf(told, all.map((i) => ({ ...i, group: "practice" as const })), new Set(), null).stopped.n).toBe(2);
    expect(savingsOf(told, [own("5", "paid", debit)], new Set(), null).own).toMatchObject({ paid: 1, collected: 0 });
  });
  it("own invoices never enter the time saved, not even paid ones, and practice ones never the own count", () => {
    const own: Invoice = { ...inv("9", "paid", { proposal: "P-9" }), group: "yours" }, s = savingsOf(told, [own, inv("1", "paid", { proposal: "P-1" })], new Set(["P-1", "P-9"]), null);
    expect(s.seen).toEqual({ alone: 1, signed: 0, held: 0, open: 0, total: 1 }); expect(s.saved_minutes).toBe(30); expect(s.rows.map((r) => r.ref)).toEqual(["P-1"]);
    expect(s.own).toMatchObject({ total: 1, paid: 1 });
    // Only own ones: nothing is measured, so nothing is said, never "0 hours".
    expect(savingsOf(told, [own], new Set(["P-9"]), null)).toMatchObject({ share: null, month: null, own: { total: 1 } });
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
    look = (await c.req("POST", "/v1/auth/starter", { key: L.key })).json.session as string;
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
    expect(got.savings.seen.alone).toBe(3); expect(got.savings.seen.held).toBeGreaterThan(0); expect(got.savings.share).toBeGreaterThan(0); expect(got.savings.share).toBeLessThan(1);
    expect(got.savings.rows.filter((r) => r.how === "alone").every((r) => /^P-/.test(r.ref ?? ""))).toBe(true);
    // The Pilot report reckons with the same answer and the same minutes, never with its own 12 minutes.
    const P = await c.req("GET", "/v1/pilot/program", { key: A.session }), T = P.json.time_saved as { minutes_saved: number; assumption: { manual_minutes_per_invoice: number; label: string; source: string }; groups: { yours: { minutes_saved: number | null }; practice: { minutes_saved: number } } };
    expect(T.assumption).toMatchObject({ manual_minutes_per_invoice: 30, label: "your own answer", source: "told" });
    expect(T.groups.practice.minutes_saved).toBe(Math.floor((got.savings as unknown as { saved_minutes: number }).saved_minutes)); expect(T.groups.yours.minutes_saved).toBeNull();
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
