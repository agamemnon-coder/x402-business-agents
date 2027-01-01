// Paid by itself in a sandbox company, and under a real company's own defaults (1 Jan 2027; src/engine/selfPay.ts). An
// invoice Purser made itself counts only there, by Purser's record of it and the document's hash, and under the practice
// limit where no CFO decided about one. A bank line without a reference, a pilot's caps, a question to the supplier and
// the guard's own holds each keep it waiting. Refusals first; the made-up bank, no network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { afterFiled } from "../cloud/src/selfPayRun.js";
import type { InvoiceView } from "../cloud/src/engine/api.js";
import { audit } from "../src/audit/log.js";
import { PRACTICE_MADE } from "../src/policy/practiceNow.js";
import { writeSelfPay } from "../src/policy/selfPayRule.js";
import { KEY, selfPayCloud, selfPayWorld, type SelfPayWorld } from "./support/selfPayWorld.js";

const FROM = { sender: "billing@bergtex.example" };
const c = selfPayCloud({ secureDefaults: true });
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now }); });
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 110_000, hookTimeout: 90_000 });
const env = { sql: c.env.sql, engine: (id: string) => c.env.engine!(id) };
const small = async (w: SelfPayWorld): Promise<InvoiceView[]> => (await w.engine().invoices()).filter((i) => i.status === "ready" && i.practice && i.currency === "EUR" && Number(i.total) <= 500 && !i.findings.some((f) => f.level !== "info"));
const generate = async (w: SelfPayWorld, seed: string) => { const r = await c.req("POST", "/v1/sandbox/generate", { key: w.t.session, body: { pack: "mixed", n: 10, seed } }); expect(r.status, JSON.stringify(r.json).slice(0, 300)).toBe(201); };

describe("an invoice Purser made itself", () => {
  let w: SelfPayWorld;
  beforeAll(async () => { w = await selfPayWorld(c, "oefen", { tenant: { pilot: true }, first: false, alone: null, rule: writeSelfPay("500.00", 50, "20000.00") }); await generate(w, "k-3"); });

  it("waits while nobody switched the practice limit on, and where the mark names another document or another amount", async () => {
    const was = w.payouts(), [a, b, d] = await small(w);
    expect(d).toBeTruthy();
    expect(await afterFiled(env, w.t.id, [a!.id], "made_here")).toEqual([{ outcome: "waits", why: "over_limit" }]);
    expect((await c.req("POST", "/v1/sandbox/practice-limit", { key: w.t.session, body: {} })).json).toMatchObject({ state: "on" });
    const mark = (id: string) => JSON.parse((w.db().prepare("SELECT payload_json AS j FROM audit_log WHERE event = ? AND subject = ?").get(PRACTICE_MADE, id) as { j: string }).j) as Record<string, string>;
    // A second mark: then nobody knows which is true. And an uploaded invoice with the mark of another one.
    audit(w.db(), "system", PRACTICE_MADE, b!.id, { ...mark(b!.id), amount: "1.00" });
    expect(await afterFiled(env, w.t.id, [b!.id], "made_here")).toEqual([{ outcome: "waits", why: "source" }]);
    // A document of somebody else under the mark of this one: another hash.
    w.db().prepare("UPDATE ap_invoices SET invoice_no = 'X-1' WHERE id = ?").run(d!.id);
    expect(await afterFiled(env, w.t.id, [d!.id], "made_here")).toEqual([{ outcome: "waits", why: "source" }]);
    expect(w.payouts()).toBe(was);
  });

  it("with the practice limit on it is paid by itself at the made-up bank, up to the signed rule; what it made for a mail as well", async () => {
    const was = w.payouts(), all = (await small(w)).slice(3), one = all[0]!;
    expect(await afterFiled(env, w.t.id, [one.id], "made_here")).toEqual([{ outcome: "paid", proposal_id: expect.any(String) }]);
    expect(w.payouts()).toBe(was + 1);
    expect(await w.engine().invoice(one.id)).toMatchObject({ status: "paid", self_paid: { signed_at: expect.any(String) } });
    await w.set(KEY, writeSelfPay("1.00", 50, "20000.00"));
    await generate(w, "k-5");
    const next = (await small(w)).find((i) => !all.some((x) => x.id === i.id))!;
    expect(await afterFiled(env, w.t.id, [next.id], "made_here")).toEqual([{ outcome: "waits", why: "over_limit" }]);
    // The same invoice, put up for a second look: it was tried, and is never again.
    expect(await afterFiled(env, w.t.id, [next.id, one.id], "made_here")).toEqual([{ outcome: "waits", why: "over_limit" }, { outcome: "paid", proposal_id: expect.any(String) }]);
    expect(w.payouts()).toBe(was + 1);
  });

  it("once the CFO decided about a limit of the company's own, the practice limit is over and theirs counts", async () => {
    await w.set(KEY, writeSelfPay("500.00", 50, "20000.00")); await generate(w, "k-7");
    await w.set("ap.alone_eur", "1.00");
    const fresh = []; for (const i of await small(w)) if (!(await c.env.sql.first("SELECT 1 FROM self_pay_runs WHERE tenant_id = ? AND invoice_id = ?", [w.t.id, i.id]))) fresh.push(i);
    expect(await afterFiled(env, w.t.id, [fresh[0]!.id], "made_here")).toEqual([{ outcome: "waits", why: "over_limit" }]);
  });
});

describe("a pilot", () => {
  it("whose last day passed, or whose caps are used, pays nothing by itself", async () => {
    const w = await selfPayWorld(c, "voorbij", { tenant: { pilot: true }, first: false, alone: null, rule: writeSelfPay("500.00", 50, "20000.00") });
    await generate(w, "k-3"); await c.req("POST", "/v1/sandbox/practice-limit", { key: w.t.session, body: {} });
    const [a, b] = await small(w), was = w.payouts();
    await c.env.sql.run("UPDATE company_modes SET day_cents = 1 WHERE tenant_id = ?", [w.t.id]);
    expect(await afterFiled(env, w.t.id, [a!.id], "made_here")).toEqual([{ outcome: "waits", why: "day_cap" }]);
    await c.env.sql.run("UPDATE company_modes SET day_cents = 10000000, invoice_max_cents = 1 WHERE tenant_id = ?", [w.t.id]);
    expect(await afterFiled(env, w.t.id, [b!.id], "made_here")).toEqual([{ outcome: "waits", why: "over_limit" }]);
    expect(w.payouts()).toBe(was);
  });
});

describe("a company that is no sandbox, with Purser Cloud's own defaults", () => {
  let w: SelfPayWorld;
  let cents = 11_000;
  const bill = (no: string, more: object = {}) => ({ no, total: ((cents += 731) / 100).toFixed(2), ...more });
  beforeAll(async () => { w = await selfPayWorld(c, "echt", { first: false, rule: null, alone: null }); });

  it("its first payments follow every rule they follow today; a mark of Purser's own making is worth nothing there", async () => {
    const was = w.payouts();
    await w.mail({ bills: [bill("E-1")] });
    const id = (await w.invoice("E-1")).id, i = await w.invoice("E-1");
    await w.set("ap.alone_eur", "900.00"); await w.set(KEY, writeSelfPay("250.00", 5, "1000.00"));
    audit(w.db(), "system", PRACTICE_MADE, id, { doc_sha256: i.doc_sha256, vendor: i.vendor, invoice_no: i.invoice_no, amount: i.total, currency: i.currency });
    expect(await afterFiled(env, w.t.id, [id], "mail", FROM)).toEqual([{ outcome: "waits", why: "source" }]);
    expect(w.payouts()).toBe(was);
  });

  it("waits where the bank's statement shows a payment of this amount without a reference, where the supplier was asked for a better one, and where the guard asks for a fresh look", async () => {
    const { setStatus } = await import("../src/ap/store.js");
    await w.mail({ bills: [bill("E-2")] }); setStatus(w.db(), (await w.invoice("E-2")).id, "paid", "system");
    // The engine's own view says that it may be paid already.
    await w.set(KEY, ""); await w.mail({ bills: [bill("E-3")] }); await w.set(KEY, writeSelfPay("250.00", 5, "1000.00"));
    const id = (await w.invoice("E-3")).id;
    const { selfPayRefusal } = await import("../src/engine/selfPay.js");
    const ask = { db: w.db(), now: new Date(), sandbox: false, mayPay: () => true, maybeTwice: () => false };
    expect(selfPayRefusal({ ...ask, maybeTwice: () => true }, id)).toBe("same_bill");
    expect(selfPayRefusal({ ...ask, mayPay: () => false }, id)).toBe("supplier");
    expect(selfPayRefusal({ ...ask, mayPay: () => { throw new Error("cannot tell"); } }, id)).toBe("not_known");
    expect(selfPayRefusal(ask, id)).toBeNull();
    // Each on an invoice of its own, as each is tried once.
    const fresh = async (no: string) => { await w.set(KEY, ""); await w.mail({ bills: [bill(no)] }); await w.set(KEY, writeSelfPay("250.00", 5, "1000.00")); return (await w.invoice(no)).id; };
    await afterFiled(env, w.t.id, [id], "mail", FROM); const now = new Date().toISOString(), paid = w.payouts();
    const guarded = await fresh("E-4");
    await c.env.sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) VALUES (?, 'ga-1', ?, 'require_step_up', 'company', 'f', 'a test', 'detector', 'active')", [w.t.id, now]);
    expect(await afterFiled(env, w.t.id, [guarded], "mail", FROM)).toEqual([{ outcome: "waits", why: "stopped" }]);
    await c.env.sql.run("UPDATE guard_actions SET status = 'undone' WHERE tenant_id = ?", [w.t.id]);
    // Its own supplier says it is wrong: a correction is open.
    const wrong = await fresh("E-5");
    await c.env.sql.run("INSERT INTO a2a_corrections (tenant_id, id, counterparty, old_task_id, old_invoice_id, new_task_id, reason, created_at) VALUES (?, 'co-1', 'x', 't-1', ?, 't-2', 'wrong amount', ?)", [w.t.id, wrong, now]);
    expect(await afterFiled(env, w.t.id, [wrong], "mail", FROM)).toEqual([{ outcome: "waits", why: "same_bill" }]);
    // The supplier was asked for a corrected one: this may be it, and the old one may still be paid.
    const old = await fresh("E-6"), mayBe = await fresh("E-7");
    await c.env.sql.run("INSERT INTO supplier_questions (tenant_id, invoice_id, n, codes, lang, asked_by, asked_at, ask_again_on) VALUES (?, ?, 1, '[]', 'en', ?, ?, '2026-11-20')", [w.t.id, old, w.t.owner, now]);
    expect(await afterFiled(env, w.t.id, [mayBe], "mail", FROM)).toEqual([{ outcome: "waits", why: "same_bill" }]);
    // And where the cloud's database does not say: no.
    const dark = await fresh("E-8"), sql = new Proxy(c.env.sql, { get: (t, k) => { const f = Reflect.get(t, k) as unknown; return typeof f !== "function" ? f : (q: string, p?: never) => (/FROM guard_actions/.test(String(q)) ? Promise.reject(new Error("D1 timed out")) : (f as (...a: unknown[]) => unknown).call(t, q, p)); } });
    expect(await afterFiled({ ...env, sql }, w.t.id, [dark], "mail", FROM)).toEqual([{ outcome: "waits", why: "not_known" }]);
    expect(w.payouts()).toBe(paid);
  });

  it("without any doubt it is paid, under the same defaults: no wait of ten minutes, as nobody signed it", async () => {
    const { setStatus } = await import("../src/ap/store.js"), x = await selfPayWorld(c, "zeker", { first: false });
    await x.mail({ bills: [bill("Y-1")] }); setStatus(x.db(), (await x.invoice("Y-1")).id, "paid", "system");
    const was = x.payouts();
    await x.mail({ bills: [bill("Y-2", { total: "187.55" })] });
    expect(await x.row("Y-2")).toMatchObject({ outcome: "paid", why: null });
    expect(x.payouts()).toBe(was + 1);
  });
});
