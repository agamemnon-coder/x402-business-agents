// Credit notes in the books (30 Dec 2026; src/ap/credits.ts, src/ap/books.ts, src/ledger/feed.ts, cloud/src/bookCodes.ts). The
// refusals first: nobody but a person accepts one, the same one never twice, one that is blocked or unread never; it never leads
// to a payment and never changes what a bill is paid. Then: it is the purchase the other way round, once, and out of the books
// when it is refused later; in the VAT overview, in what is owed, on the supplier's page and in the files.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookedBills, codesView } from "../cloud/src/bookCodes.js";
import { insights as cloudInsights } from "../cloud/src/read.js";
import { SESSION_WRITE_ROUTES } from "../cloud/src/stepUp.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { acceptCreditNote, creditCounts } from "../src/ap/credits.js";
import { accrualEntries, apJournal } from "../src/ap/books.js";
import { changeBooking } from "../src/ap/changeBooking.js";
import { storeCorrection } from "../src/ap/correct.js";
import { useDocStore } from "../src/ap/docStore.js";
import { insights } from "../src/ap/insights.js";
import { payApInvoice, rejectApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { lockMonth, verifyLedger } from "../src/ledger/core.js";
import { syncLedger } from "../src/ledger/feed.js";
import { ageing, balanceSheet, vatOverview } from "../src/ledger/reports.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { monthData } from "../src/vault/data.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, listedSession, ORIGIN, RP, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-11-08T10:00:00Z");
interface Doc { credit?: boolean; no: string; total: string; net?: string; vat?: string; rate?: string; id?: string | null; of?: string; from?: string; cur?: string; date?: string }
/** A bill or a credit note of a supplier on file, as its text layer reads. */
const doc = (o: Doc) => [o.from ?? "Bergtex Textil GmbH", ...(o.id === null ? [] : [`VAT ID: ${o.id ?? "NL123456789B01"}`]), `${o.credit ? "CREDIT NOTE" : "INVOICE"} ${o.no}`, ...(o.of ? [`Credit for invoice ${o.of}`] : []),
  `Invoice date: ${o.date ?? "5 November 2026"}`, ...(o.credit ? [] : ["Due date: 19 November 2026"]), ...(o.net ? [`Subtotal ${o.cur ?? "EUR"} ${o.net}`] : []), ...(o.vat ? [`VAT ${o.rate ?? "21%"} ${o.cur ?? "EUR"} ${o.vat}`] : []),
  `Total ${o.credit ? "" : "due "}${o.cur ?? "EUR"} ${o.total}`, "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX"].join("\n");
const B = (no: string) => doc({ no, net: "100.00", vat: "21.00", total: "121.00" });
const C = (no: string, o: Partial<Doc> = {}) => doc({ credit: true, no, net: "50.00", vat: "10.50", total: "60.50", ...o });

async function engine() {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
  const host = new EngineHost({ db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now: () => NOW,
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Fix Co", lang: "en" }, vault: null, feed: null });
  await host.seed();
  const upload = async (text: string) => { const inv = (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!; syncLedger(db, NOW); return inv.id; };
  const accept = (id: string) => { acceptCreditNote(db, id, "u_1", "called them", NOW); return syncLedger(db, NOW); };
  return { db, host, bank, upload, accept };
}
/** The lines that stand for one document: its postings that nothing took back, as [account, debit, credit, VAT code, VAT]. */
const lines = (db: DB, id: string) => (db.prepare(`SELECT l.account AS a, l.debit_cents AS d, l.credit_cents AS c, l.vat_code AS k, l.vat_cents AS v FROM ledger_lines l JOIN ledger_entries e ON e.entry_id = l.entry_id
  WHERE (e.source_key = ? OR e.source_key LIKE ?) AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses = e.entry_id) ORDER BY e.entry_id, l.line_no`).all(`ap-accrual|${id}`, `ap-accrual|${id}@v%`) as { a: string; d: number; c: number; k: string | null; v: number | null }[]).map((r) => [r.a, r.d, r.c, r.k, r.v]);
const owed = (db: DB) => { const t = ageing(db, "payables", "2026-12-31").items; return t.reduce((s, i) => s + i.open_cents, 0); };

describe("what is never booked", () => {
  it("one nobody accepted, also when somebody set it ready by mistake: in no ledger, no journal and no sum", async () => {
    const e = await engine(), bill = await e.upload(B("BT-1")), id = await e.upload(C("CN-1"));
    expect(apInvoice(e.db, id)!.doc_kind).toBe("credit_note");
    setStatus(e.db, id, "ready", "human", { reason: "by mistake" }, NOW); syncLedger(e.db, NOW);
    expect(lines(e.db, id)).toEqual([]);
    expect(apJournal(e.db).filter((x) => x.invoice_id === id)).toEqual([]);
    expect(owed(e.db)).toBe(12_100); expect(lines(e.db, bill)).toHaveLength(3);
  });

  it("the same credit note a second time, one with no number, one that was refused, and one of 0.00", async () => {
    const e = await engine(), a = await e.upload(C("CN-2")), b = await e.upload(`${C("CN-2")}\nCopy for your records`);
    e.accept(a);
    expect(b).not.toBe(a);
    expect(() => acceptCreditNote(e.db, b, "u_1", "again", NOW)).toThrow(/same credit note|cannot be accepted/);
    // Asked again for the one that stands: nothing new.
    expect(acceptCreditNote(e.db, a, "u_1", "again", NOW).credit_accepted_at).toBe(NOW.toISOString());
    expect(syncLedger(e.db, NOW)).toMatchObject({ posted: 0, reversed: 0 });
    const n = await e.upload(C("CN-3"));
    e.db.prepare("UPDATE ap_invoices SET invoice_no = '' WHERE id = ?").run(n);
    expect(() => acceptCreditNote(e.db, n, "u_1", "x", NOW)).toThrow(/no number yet/);
    e.db.prepare("UPDATE ap_invoices SET invoice_no = 'CN-3', total = '0.00' WHERE id = ?").run(n);
    expect(() => acceptCreditNote(e.db, n, "u_1", "x", NOW)).toThrow(/cannot be accepted/);
    e.db.prepare("UPDATE ap_invoices SET total = '60.50' WHERE id = ?").run(n);
    await rejectApInvoice(e.db, n, "never agreed", {}, NOW);
    expect(() => acceptCreditNote(e.db, n, "u_1", "x", NOW)).toThrow(/rejected/);
    expect(() => acceptCreditNote(e.db, a.replace(/\d+$/, "9999"), "u_1", "x", NOW)).toThrow(/no payables invoice/);
  });

  it("a blocked one, unless the only stop is a test company's for a real bank account", async () => {
    const e = await engine(), id = await e.upload(C("CN-4"));
    const block = (codes: string[]) => e.db.prepare("UPDATE ap_invoices SET status = 'blocked', findings_json = ? WHERE id = ?").run(JSON.stringify(codes.map((code) => ({ code, level: "block", detail: "x" }))), id);
    block(["possible_fraud"]); expect(() => acceptCreditNote(e.db, id, "u_1", "x", NOW)).toThrow(/blocked/);
    block(["possible_fraud", "sandbox_real_iban"]); expect(() => acceptCreditNote(e.db, id, "u_1", "x", NOW)).toThrow(/blocked/);
    block(["sandbox_real_iban"]); e.accept(id); expect(lines(e.db, id)).toHaveLength(3);
    // Blocked for something else afterwards: out of the books again.
    block(["sandbox_real_iban", "possible_fraud"]); syncLedger(e.db, NOW); expect(lines(e.db, id)).toEqual([]);
  });
});

describe("the money path", () => {
  it("no payment of a credit note, accepted or not", async () => {
    const e = await engine(), id = await e.upload(C("CN-5"));
    e.accept(id); setStatus(e.db, id, "ready", "human", { reason: "by mistake" }, NOW);
    await expect(payApInvoice(e.db, e.bank, id, NOW)).rejects.toThrow(/credit note.*never paid/);
    expect((await e.host.propose(id)) as unknown).not.toMatchObject({ ok: true });
    expect(e.db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
    expect((e.db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind LIKE '%payment%'").get() as { n: number }).n).toBe(0);
  });

  it("a bill filed before its credit note was accepted keeps its exact terms and amount; one filed after it is asked in full", async () => {
    const e = await engine(), a = await e.upload(B("BT-6")), other = await e.upload(B("BT-7").replace("5 November", "4 November").replace("100.00", "200.00").replace("21.00", "42.00").replace("121.00", "242.00"));
    const filed = async (id: string) => { await e.host.propose(id); const inv = apInvoice(e.db, id)!; return e.db.prepare("SELECT terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(inv.proposal_id) as { terms_json: string; terms_sha256: string; status: string }; };
    const before = await filed(a);
    const note = await e.upload(C("CN-6", { of: "BT-6" })); e.accept(note);
    expect(e.db.prepare("SELECT terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(apInvoice(e.db, a)!.proposal_id)).toEqual(before);
    expect(before.terms_json).toContain("121.00");
    expect(apInvoice(e.db, a)!.total).toBe("121.00");
    // Another bill of the same supplier: nothing is taken off what the CFO signs.
    const after = await filed(other);
    expect(after.terms_json).toContain("242.00"); expect(after.terms_json).not.toContain("181.50");
  });
});

describe("how one is booked", () => {
  it("the purchase the other way round, with its VAT code; the VAT overview, what is owed and the balance follow; once", async () => {
    const e = await engine();
    await e.upload(B("BT-8")); const id = await e.upload(C("CN-8", { of: "BT-8" }));
    const was = vatOverview(e.db, "2026Q4").input_5b_cents;
    expect(e.accept(id)).toMatchObject({ posted: 1, reversed: 0 });
    expect(lines(e.db, id)).toEqual([[expect.stringMatching(/^6/), 0, 5_000, "P21", -1_050], ["1510", 0, 1_050, null, null], ["2100", 6_050, 0, null, null]]);
    expect(vatOverview(e.db, "2026Q4").input_5b_cents).toBe(was - 1_050);
    expect(owed(e.db)).toBe(12_100 - 6_050);
    expect(ageing(e.db, "payables", "2026-12-31").items.find((i) => i.doc_ref.startsWith("CN-8"))).toMatchObject({ open_cents: -6_050, due_date: null });
    // The bill keeps its last day to pay; a credit note has none.
    expect(ageing(e.db, "payables", "2026-12-31").items.find((i) => i.doc_ref.startsWith("BT-8"))).toMatchObject({ open_cents: 12_100, due_date: "2026-11-19" });
    expect(balanceSheet(e.db, "2026-12-31").EUR!.balanced).toBe(true);
    for (let i = 0; i < 2; i++) expect(syncLedger(e.db, NOW)).toMatchObject({ posted: 0, reversed: 0 });
    expect(insights(e.db, NOW).open_net).toEqual([{ currency: "EUR", total: "60.50", count: 1 }]);
    expect(monthData(e.db, "2026-11").credits).toHaveLength(1);
    expect(verifyLedger(e.db)).toMatchObject({ ok: true });
  });

  it("refused later, or corrected: taken back, and booked again only once a person accepts it again", async () => {
    const e = await engine(), id = await e.upload(C("CN-9"));
    e.accept(id);
    storeCorrection(e.db, id, { by: "u_1", actor: "human", fields: { subtotal: "40.00", tax: "8.40", total: "48.40" } }, NOW);
    expect(syncLedger(e.db, NOW)).toMatchObject({ posted: 0, reversed: 1 }); expect(lines(e.db, id)).toEqual([]);
    e.accept(id); expect(lines(e.db, id).at(-1)).toEqual(["2100", 4_840, 0, null, null]);
    const r = await e.host.doNotPay({ person: "u_1", invoice_id: id, reason: "they took it back" });
    expect(r).toMatchObject({ ok: true }); expect(lines(e.db, id)).toEqual([]);
    expect(vatOverview(e.db, "2026Q4").input_5b_cents).toBe(0); expect(owed(e.db)).toBe(0);
    expect(verifyLedger(e.db)).toMatchObject({ ok: true });
  });

  it("in the first open month when its own is closed", async () => {
    const e = await engine(), id = await e.upload(C("CN-10", { date: "20 October 2026" }));
    lockMonth(e.db, "2026-10", "x", NOW); e.accept(id);
    expect(e.db.prepare("SELECT posting_date, doc_date FROM ledger_entries WHERE source_key = ?").get(`ap-accrual|${id}`)).toEqual({ posting_date: "2026-11-01", doc_date: "2026-10-20" });
  });

  it("reverse-charged both ways, German VAT on its own account, dollars, one cent, larger than the bill, and with no bill at all", async () => {
    const e = await engine();
    const rc = await e.upload(doc({ credit: true, no: "CN-101", total: "200.00", id: "DE123456789" })); e.accept(rc);
    changeBooking(e.db, rc, { by: "u_1", actor: "human", reason: "goods from Germany", lines: [{ line_no: 1, account: "6100", own_account: null, cost_centre: "CC300", vat_code: "PRC_EU" }] }, NOW); syncLedger(e.db, NOW);
    expect(lines(e.db, rc)).toEqual([["6100", 0, 20_000, "PRC_EU", -4_200], ["1510", 0, 4_200, null, null], ["2210", 4_200, 0, null, null], ["2100", 20_000, 0, null, null]]);
    let v = vatOverview(e.db, "2026Q4"); expect(v.rubrics["4b"]).toEqual({ base_cents: -20_000, vat_cents: -4_200 }); expect([v.input_5b_cents, v.balance_5c_cents]).toEqual([-4_200, 0]);
    const de = await e.upload(doc({ credit: true, no: "CN-102", net: "100.00", vat: "19.00", rate: "19%", total: "119.00", id: "DE123456789" })); e.accept(de);
    expect(lines(e.db, de)).toEqual([[expect.any(String), 0, 10_000, "PF_DE19", -1_900], ["1515", 0, 1_900, null, null], ["2100", 11_900, 0, null, null]]);
    v = vatOverview(e.db, "2026Q4"); expect(v.foreign_vat).toMatchObject({ base_cents: -10_000, vat_cents: -1_900 }); expect(v.input_5b_cents).toBe(-4_200);
    const usd = await e.upload(doc({ credit: true, no: "CN-103", total: "75.00", cur: "USD", id: null })); e.accept(usd);
    expect(lines(e.db, usd)).toEqual([[expect.any(String), 0, 7_500, null, null], ["2100", 7_500, 0, null, null]]);
    const cent = await e.upload(doc({ credit: true, no: "CN-104", total: "0.01" })); e.accept(cent);
    expect(lines(e.db, cent).at(-1)).toEqual(["2100", 1, 0, null, null]);
    // No bill of this supplier is open: the whole of it is owed back.
    expect(owed(e.db)).toBe(-(20_000 + 11_900 + 7_500 + 1));
    expect(insights(e.db, NOW).credits_left.reduce((n, x) => n + Math.round(Number(x.total) * 100), 0)).toBe(20_000 + 11_900 + 7_500 + 1);
  });

  it("the same number at two suppliers is two credit notes, each booked", async () => {
    const e = await engine(), a = await e.upload(C("CN-11")), b = await e.upload(C("CN-11", { from: "Lagerhaus Nord GmbH" }).replace("DE89 3704 0044 0532 0130 00", "DE75 5121 0800 1245 1261 99").replace("COBADEFFXXX", "BYLADEM1001"));
    e.accept(a); e.accept(b); expect([lines(e.db, a).length, lines(e.db, b).length]).toEqual([3, 3]);
  });

  it("three rates on one: booked as one line without a code, split by a person where that fits, and never made up", async () => {
    const e = await engine(), id = await e.upload(doc({ credit: true, no: "CN-105", net: "150.00", vat: "13.80", rate: "", total: "163.80" })); e.accept(id);
    expect(lines(e.db, id)[0]!.slice(1)).toEqual([0, 15_000, null, null]);
    expect(() => changeBooking(e.db, id, { by: "u_1", actor: "human", reason: "x", lines: [{ line_no: 1, account: "6100", own_account: null, cost_centre: "CC300", vat_code: "P21" }] }, NOW)).toThrow(/not 21% VAT/);
    expect(accrualEntries(apInvoice(e.db, id)!).reduce((n, x) => n + Number(x.debit || 0) - Number(x.credit || 0), 0)).toBeCloseTo(0, 5);
  });

  it("counts by one rule wherever it is asked", () => {
    const at = "2026-11-08T10:00:00Z", x = { doc_kind: "credit_note", status: "needs_review" as const, total: "1.00", currency: "EUR", findings: [], credit_accepted_at: at };
    expect([creditCounts(x), creditCounts({ ...x, credit_accepted_at: null }), creditCounts({ ...x, status: "rejected" }), creditCounts({ ...x, status: "blocked" }), creditCounts({ ...x, doc_kind: "invoice" }), creditCounts({ ...x, total: "" })]).toEqual([true, false, false, false, false, false]);
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud, A: TestTenant, O: TestTenant, clerk: TestPerson, viewer: TestPerson, accountant: TestPerson;
  beforeAll(async () => {
    c = testCloud({ engine: true }); A = await c.tenant("northwind"); O = await c.tenant("bravo");
    await c.req("POST", "/v1/company", { key: A.session, body: { language: "en" } });
    clerk = await addPerson(c, "northwind", A.session, "clerk", "Sanne"); viewer = await addPerson(c, "northwind", A.session, "viewer"); accountant = await addPerson(c, "northwind", A.session, "accountant");
  }, 60_000);
  afterAll(() => c.close());
  interface View { id: string; status: string; credit_note?: { of: string; accepted: string | null; can: boolean } }
  const upload = async (text: string): Promise<View> => { const r = await c.req("POST", "/v1/engine/documents", { key: A.key, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } }); await c.req("POST", "/v1/engine/sync", { key: A.session }); return r.json.invoice as View; };
  const say = (id: string, key: string, body: object = { note: "called Anna" }) => c.req("POST", `/v1/engine/invoices/${id}/accept-credit`, { key, body });
  const view = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: A.key })).json.items as View[]).find((i) => i.id === id)!;
  const db = () => new TenantDb(c.env.sql, A.id);

  it("refuses a key, a viewer, the accountant, an account sign-in, another company, a bill and an empty note; nothing is booked", async () => {
    const x = await upload(C("CN-20")), bill = await upload(B("BT-20"));
    expect(SESSION_WRITE_ROUTES.has("POST /v1/engine/invoices/{id}/accept-credit")).toBe(true);
    const oidc = await listedSession(c, { tenantId: A.id, userId: A.owner, role: "owner", via: "oidc" });
    for (const [who, key, status] of [["key", A.key, 403], ["viewer", viewer.session, 403], ["accountant", accountant.session, 403], ["google", oidc, 403], ["another company", O.session, 404]] as const) expect((await say(x.id, key)).status, who).toBe(status);
    for (const bad of [{}, { note: "x" }, { note: "called", by: "the CFO" }, { note: "called", amount: "1.00" }]) expect((await say(x.id, clerk.session, bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await say(bill.id, clerk.session)).status).toBe(409);
    expect((await view(x.id)).credit_note).toEqual({ of: "", accepted: null, can: true });
    const b = await bookedBills(db(), null, null);
    expect([b.credits, b.unaccepted]).toEqual([[], [x.id]]);
  });

  it("the clerk accepts one: booked, set against what is owed, on the supplier's page, in the files' lines with a minus; refused later it is gone", async () => {
    const x = await upload(C("CN-21", { net: "20.00", vat: "4.20", total: "24.20" }));
    const before = await cloudInsights(db(), NOW) as { open_net_cents: Record<string, number>; waiting: { for_a_person: number } };
    const r = await say(x.id, clerk.session); expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.invoice).toMatchObject({ credit_note: { accepted: expect.any(String), can: false } });
    expect((await say(x.id, clerk.session)).json).toMatchObject({ already: true });
    const after = await cloudInsights(db(), NOW) as typeof before;
    expect(after.open_net_cents.EUR).toBe(before.open_net_cents.EUR! - 2_420); expect(after.waiting.for_a_person).toBe(before.waiting.for_a_person - 1);
    const b = await bookedBills(db(), null, null);
    expect(b.credits.map((i) => [i.id, i.lines.map((l) => [l.net_cents, l.vat_cents, l.vat_code])])).toEqual([[x.id, [[-2_000, -420, "P21"]]]]);
    expect(b.bills.map((i) => i.id)).not.toContain(x.id);
    const s = ((await c.req("GET", "/v1/suppliers/summary?q=bergtex", { key: A.session })).json.items as unknown[])[0];
    expect(s).toMatchObject({ invoices: 1, credits: 2, credits_open: 1, totals: [{ currency: "EUR", cents: 12_100 - 2_420 }] });
    expect(await codesView(db())).toMatchObject({ ready: 2, needs_total: 0 });
    expect((await c.req("POST", `/v1/engine/invoices/${x.id}/do-not-pay`, { key: clerk.session, body: { reason: "they took it back" } })).status).toBe(200);
    expect((await bookedBills(db(), null, null)).credits).toEqual([]);
    expect((await cloudInsights(db(), NOW) as typeof before).open_net_cents.EUR).toBe(before.open_net_cents.EUR);
  });

  it("a payment signed for a bill leaves with its signed amount, also when its credit note is accepted in between", async () => {
    const bill = await upload(doc({ no: "BT-22", net: "300.00", vat: "63.00", total: "363.00" }));
    const filed = await c.req("POST", `/v1/engine/invoices/${bill.id}/pay`, { key: A.session }); expect(filed.status).toBe(200);
    const p = filed.json.proposal as { id: string; terms_sha256: string }, note = await upload(C("CN-22", { of: "BT-22", net: "100.00", vat: "21.00", total: "121.00" }));
    expect((await say(note.id, clerk.session)).status).toBe(200);
    const phone = new FakeAuthenticator(), start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    const ok = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: challengeFor(p.terms_sha256), origin: ORIGIN, rpId: RP, counter: 1 }) } });
    // Either it was paid in full as signed, or nothing left: never another amount.
    const entries = (await c.env.sql.all<{ entry_json: string }>("SELECT entry_json FROM ledger_entries WHERE tenant_id = ?", [A.id])).map((r) => JSON.parse(r.entry_json) as { source_key: string | null; lines: { account: string; debit_cents: number }[] }).filter((e) => e.source_key?.startsWith("transfer|"));
    const paid = entries.flatMap((e) => e.lines.filter((l) => l.account === "2100").map((l) => l.debit_cents));
    expect(ok.json, JSON.stringify(ok.json)).toMatchObject({ status: "approved" });
    expect(paid).toEqual([36_300]);
  });
});
