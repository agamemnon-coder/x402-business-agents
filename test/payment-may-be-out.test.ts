// A payment that was sent and got no answer may have been paid. No place in Purser that turns a payment's state into words may call it
// waiting, held, stopped or not paid: whoever believes that pays it twice. Here every such place is asked about the same company; Ask, the
// voice, Teams, the pane in Office, the workbook and the monthly papers have it in their own tests. Made-up company, no network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { READ_TOOLS } from "../cloud/src/claude/mcp.js";
import { flowEvents, flowOpen } from "../cloud/src/flow.js";
import { checkFigures, loadInvoices, moneyFigures } from "../cloud/src/pilotFigures.js";
import { HOLD_WORDS } from "../cloud/src/consoleHolds.js";
import { SHELL_JS } from "../cloud/src/consoleShell.js";
import { sandboxTreasury } from "../cloud/src/pilotTreasury.js";
import { insights } from "../cloud/src/read.js";
import { ownFound } from "../cloud/src/savings.js";
import { saidOutside } from "../cloud/src/statement.js";
import { unsureOf } from "../cloud/src/stands.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { shadowDecisions, shadowOf } from "../cloud/src/valueRoutes.js";
import { compareStatement, type Booked } from "../src/statement/compare.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { audit, invoice } from "./support/fakeTeams.js";

const NEVER = /not paid|never paid|niet betaald|\bheld\b|stopped|tegengehouden|waits for a signature/i, LOOK = /look at the bank first/i, KIJK = /kijk eerst bij de bank/i;
let c: TestCloud, A: TestTenant, db: TenantDb;
beforeAll(async () => {
  c = testCloud(); A = await c.tenant("company-a", { sandbox: true }); db = new TenantDb(c.env.sql, A.id);
  // Signed, sent, and the answer was lost.
  await invoice(c, A.id, "AP-LOST", { total: "250.00", vendor: "Molen De Hoop", due: "2026-11-01" });
  for (const e of ["proposal.created", "proposal.approved", "proposal.executing", "proposal.failed"]) await audit(c, A.id, e, "P-AP-LOST");
  // Held as a second bill, while a payment of it is at the bank; the log says when it came to be held.
  await invoice(c, A.id, "AP-HELD-OUT", { total: "70.00", status: "blocked", paid: "PROCESSING", findings: [{ code: "duplicate", level: "block" }] }); await audit(c, A.id, "ap.received", "AP-HELD-OUT", { status: "blocked" });
  // The same two without a payment that is out.
  await invoice(c, A.id, "AP-WAITS", { total: "20.00" }); await audit(c, A.id, "proposal.created", "P-AP-WAITS");
  await invoice(c, A.id, "AP-HELD", { total: "9.00", status: "blocked", findings: [{ code: "duplicate", level: "block" }] }); await audit(c, A.id, "ap.received", "AP-HELD", { status: "blocked" });
}, 60_000);
afterAll(() => { c.close(); });

it("the one rule names these two and no other", async () => {
  expect([...await unsureOf(db, await db.select("invoices", {}))].sort()).toEqual(["AP-HELD-OUT", "AP-LOST"]);
});

describe("what an AI client, Copilot and the API are told", () => {
  const tool = async (name: string) => READ_TOOLS.find((t) => t.name === name)!.run({ db, company: "A", origin: "https://x.example", now: c.clock.now } as never, {} as never) as unknown as { content: { text: string }[]; structuredContent: Record<string, unknown> };
  it("what needs attention: in no sum of what is open or due, not among what waits, and said on its own", async () => {
    expect(await insights(db, c.clock.now)).toMatchObject({ open_cents: { EUR: 2_000 }, waiting: { for_cfo: 1 }, blocked_by_reason: { duplicate: 1 }, may_be_paid: { count: 2, cents: { EUR: 32_000 } } });
    expect((await tool("what_needs_attention")).content.map((x) => x.text).join("\n")).toMatch(/May have been paid already: 2 invoices, .*320\.00.*look at the bank first/);
  });
  it("what needs attention: a bill closed as paid another way that Purser may have paid too is said, and one that it did not is not", async () => {
    const W = await c.tenant("company-w", { sandbox: true }), other = new TenantDb(c.env.sql, W.id), ask = async () => (await READ_TOOLS.find((t) => t.name === "what_needs_attention")!.run({ db: other, company: "W", origin: "https://x.example", now: c.clock.now } as never, {} as never) as unknown as { content: { text: string }[] }).content.map((x) => x.text).join("\n");
    await invoice(c, W.id, "AP-1", { status: "paid_elsewhere", total: "30.00", paid: "CANCELLED" });
    expect(await insights(other, c.clock.now)).not.toHaveProperty("maybe_paid_twice"); expect(await ask()).not.toMatch(/twice/);
    await invoice(c, W.id, "AP-2", { status: "paid_elsewhere", total: "45.00", paid: "conflict" });
    expect(await insights(other, c.clock.now)).toMatchObject({ maybe_paid_twice: { count: 1, cents: { EUR: 4_500 } }, open_cents: {} }); expect(await insights(other, c.clock.now)).not.toHaveProperty("may_be_paid");
    expect(await ask()).toMatch(/Maybe paid twice: 1 invoice, .*45\.00.*look at the bank/);
  });
  it("the overview: the same", async () => {
    const r = await tool("company_overview"), said = r.content.map((x) => x.text).join("\n");
    expect(r.structuredContent.invoices).toMatchObject({ waiting_cfo: { count: 1, amount: "20.00" }, stopped: { count: 1, amount: "9.00" }, unsure: { count: 2, amount: "320.00" } });
    expect(said).toMatch(/2 invoices may have been paid already \(EUR 320\.00\)/); expect(said).toMatch(/1 invoice waiting for the CFO's Face ID/);
  });
  it("one whose earlier payment came back is not paid, and that is said only where nothing else of it may be out", async () => {
    const R = await c.tenant("company-r", { sandbox: true }), other = new TenantDb(c.env.sql, R.id), more = { paid_at: "2026-11-01T10:00:00.000Z" };
    const get = async (id: string) => JSON.stringify(await READ_TOOLS.find((t) => t.name === "get_invoice")!.run({ db: other, company: "R", origin: "https://x.example", now: c.clock.now } as never, { id }));
    await invoice(c, R.id, "AP-1", { status: "ready", more }); await invoice(c, R.id, "AP-2", { status: "ready", more, paid: "conflict" });
    expect(await get("AP-1")).toMatch(/came back, so it is not paid/); expect(await get("AP-2")).toMatch(/may have been paid already.*came back/); expect(await get("AP-2")).not.toMatch(/not paid/);
  });
  it("a company without one is told nothing of it", async () => {
    const B = await c.tenant("company-b", { sandbox: true }), other = new TenantDb(c.env.sql, B.id); await invoice(c, B.id, "AP-1");
    expect(await insights(other, c.clock.now)).not.toHaveProperty("may_be_paid");
  });
});

it("no words say more than the record: of a payment the bank has now, nobody can say that no answer came", async () => {
  const said = JSON.stringify([await insights(db, c.clock.now), await shadowDecisions(db, c.env.sql), await READ_TOOLS.find((t) => t.name === "company_overview")!.run({ db, company: "A", origin: "https://x.example", now: c.clock.now } as never, {} as never)]);
  expect(said).toMatch(/may already be out/); expect(said).not.toMatch(/no answer/);
});

it("whether a payment is out is found by the invoice and by the request: no read walks the company's whole log", async () => {
  const seen: { sql: string; params: unknown[] }[] = [], sql = new Proxy(c.env.sql, { get: (t, k) => (k === "all" ? (q: string, p: never) => { seen.push({ sql: q, params: p }); return t.all(q, p); } : Reflect.get(t, k)) }), spy = new TenantDb(sql, A.id);
  const rows = await db.select<{ id: string; status: string; body_json: string }>("invoices", {});
  await unsureOf(spy, rows); await flowEvents(spy, "held", null, { lang: "en", origin: "https://x.example" });
  const asked = seen.filter((q) => /FROM (?:audit_rows|payments)\b/.test(q.sql) && !/LIMIT 1$/.test(q.sql)); expect(asked.length).toBeGreaterThan(5);
  for (const q of asked) {
    expect(q.sql).toMatch(/tenant_id = \?/);
    const plan = (await c.env.sql.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, q.params as never)).map((r) => r.detail).join();
    expect(plan, q.sql).toMatch(/audit_rows_by_subject \(tenant_id=\? AND subject=\?|payments_by_invoice \(tenant_id=\? AND invoice_id=\?/);
  }
});

describe("a flow", () => {
  it("the list of what is open: a state of its own, in both languages", async () => {
    for (const [lang, re] of [["en", LOOK], ["nl", KIJK]] as const) {
      const by = new Map((await flowOpen(db, { lang, origin: "https://x.example" })).items.map((i) => [i.id, i]));
      for (const id of ["AP-LOST", "AP-HELD-OUT"]) { expect(by.get(id)).toMatchObject({ state: "unsure", says: expect.stringMatching(re) as string }); expect(by.get(id)!.says).not.toMatch(NEVER); }
      expect([by.get("AP-WAITS")!.state, by.get("AP-HELD")!.state]).toEqual(["waiting", "held"]);
    }
  });
  it("the news that one is held says it of the one that is, and tells the lost one that no check holds", async () => {
    const items = (await flowEvents(db, "held", null, { lang: "en", origin: "https://x.example" })).items;
    expect(items.map((i) => [i.id, i.state]).sort()).toEqual([["AP-HELD", "held"], ["AP-HELD-OUT", "unsure"], ["AP-LOST", "unsure"]]);
  });
});

describe("the pilot's papers and pages", () => {
  it("what the checks stopped, the sums and what was found: never among what was stopped and never paid", async () => {
    const { invoices } = await loadInvoices(db, c.env.sql);
    expect(checkFigures(invoices).all).toMatchObject({ invoices: 4, held_for_review: 1, stopped: 1, failed: 0, unsure: 2 });
    expect(moneyFigures(invoices).all).toMatchObject({ stopped: { EUR: 900 }, unsure: { EUR: 32_000 } });
    expect(ownFound(invoices)).toMatchObject({ total: 4, stopped: 1, held: 0, open: 3, stopped_cents: { EUR: 900 } });
  });
  it("one a person closed as paid another way is counted as that and not once more, whatever its payouts say", async () => {
    const P = await c.tenant("company-elsewhere", { sandbox: true }), other = new TenantDb(c.env.sql, P.id);
    await invoice(c, P.id, "AP-AWAY", { status: "paid_elsewhere", total: "40.00", paid: "SUBMITTING" });
    const { invoices } = await loadInvoices(other, c.env.sql); expect(invoices.map((i) => i.unsure ?? false)).toEqual([false]); expect(moneyFigures(invoices).all).not.toHaveProperty("unsure");
  });
  it("shadow mode: what Purser did with it", async () => {
    // Purser paid one alone, within the limit, and its answer was lost; another one waits for a person, over a payment that is out.
    const S = await c.tenant("company-shadow", { sandbox: true }), other = new TenantDb(c.env.sql, S.id);
    await invoice(c, S.id, "AP-ALONE"); for (const e of ["proposal.created", "proposal.within_limit", "proposal.executing", "proposal.failed"]) await audit(c, S.id, e, "P-AP-ALONE");
    expect((await shadowDecisions(other, c.env.sql) as { items: { did: string; did_words: string }[] }).items).toMatchObject([{ did: "unsure", did_words: expect.stringMatching(LOOK) as string }]);
    const by = new Map((await shadowDecisions(db, c.env.sql) as { items: { invoice_id: string; did: string; did_words: string }[] }).items.map((i) => [i.invoice_id, i]));
    expect(["AP-LOST", "AP-HELD-OUT", "AP-WAITS", "AP-HELD"].map((id) => by.get(id)!.did)).toEqual(["signed", "unsure", "waiting_cfo", "held"]);
    const of = (status: string, unsure = false) => shadowOf({ status, currency: "EUR", total: "10.00", unsure }, null, new Set(["proposal.within_limit"]), null).did;
    expect([of("waiting_cfo", true), of("needs_review", true), of("waiting_cfo"), of("paid", true)]).toEqual(["unsure", "unsure", "waiting_cfo", "paid_alone"]);
  });
  it("the forecast of cash says of a held one that it is not counted, and not that it is never paid", () => {
    const t = JSON.stringify(sandboxTreasury({ EUR: "100.00" }, [{ id: "AP-1", status: "blocked", currency: "EUR", total: "9.00", due_date: "2026-11-20" }] as never, c.clock.now));
    expect(t).toContain("not counted as a payment"); expect(t).not.toMatch(/never paid|not paid/);
  });
});

it("the portal's own counts: what waits for Face ID and what was stopped leave it out, and one on its way is not taken for it", () => {
  const src = SHELL_JS.match(/const mayBeOut=.*;/)![0], out = new Function(`${src}return mayBeOut`)() as (i: object, stands?: object) => boolean;
  const sent = [{ proposal_id: "P-1", why: "sent" }];
  expect([out({ id: "A", status: "waiting_cfo", unsettled: sent }, { A: "unfinished" }), out({ id: "A", status: "waiting_cfo", unsettled: sent }, { A: "signed" }), out({ id: "A", status: "blocked", unsettled: sent }), out({ id: "A", status: "blocked", unsettled: [] }), out({ id: "A", status: "ready" }), out({ id: "A", status: "paid", unsettled: sent })]).toEqual([true, false, true, false, false, false]);
  // The first screen's record did not come: its own list says it; one that is at the bank waits for nobody either.
  const alone = (q: object[]) => out({ id: "A", status: "waiting_cfo", proposal_id: "P-1", unsettled: q }, undefined);
  expect([alone(sent), alone([{ proposal_id: "P-0", why: "another" }]), alone([{ proposal_id: "P-0", why: "out" }]), alone([{ proposal_id: "P-1", why: "out" }]), alone([{ proposal_id: "P-1", why: "unread" }]), alone([])]).toEqual([true, true, true, true, false, false]);
});

it("what the portal says of a rejection is true of an invoice whose payment is out as well", () => {
  for (const w of [HOLD_WORDS.en, HOLD_WORDS.nl] as Record<string, string>[]) for (const k of ["reject_s", "d_reject", "c_rej_new_s"]) expect(w[k], k).not.toMatch(/never paid|nooit betaald/i);
});

describe("a supplier's statement of account", () => {
  const book = (o: Partial<Booked> = {}): Booked => ({ id: "AP-LOST", no: "1001", kind: "invoice", date: "2026-10-01", cents: 12_100, currency: "EUR", state: "open", paidOn: "", ...o });
  const on = (b: Booked, state: "open" | "paid") => compareStatement({ running: false, from: "" }, [{ at: 0, said: "121,00", no: "1001", date: "2026-10-01", due: "", cents: 12_100, kind: "invoice", state } as never], [b], "EUR", "2026-12-31").questions.map((q) => q.why);
  it("is a question of its own, whether the supplier calls it open or paid; never \"here it is not paid\", nor simply right", () => {
    expect([on(book({ unsure: true }), "open"), on(book({ unsure: true }), "paid"), on(book(), "paid"), on(book(), "open"), on(book({ state: "paid", unsure: true }), "paid")]).toEqual([["unsure"], ["unsure"], ["paid_there"], [], []]);
  });
  it("one a person turned down stays turned down, and is asked about when a payment of it may be out", async () => {
    expect([on(book({ state: "refused", unsure: true }), "open"), on(book({ state: "refused" }), "open")]).toEqual([["unsure"], ["refused"]]);
  });
  it("the engine is told which ones, from this company's own record", async () => { expect((await saidOutside(db)).unsure.sort()).toEqual(["AP-HELD-OUT", "AP-LOST"]); });
});
