// An invoice that waits only for its new supplier (28 Dec 2026, the owner: "the first time that is simply Face ID"): the
// engine says beforehand what it takes (InvoiceView.new_supplier), the pages call it a new supplier and never stopped, and one
// press goes no further than the rules let it. Nothing here approves: each signature is asked and judged as before.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { TEST_IBANS } from "../cloud/src/pilot.js";
import { CLOUD_COMPANY_DEFAULTS } from "../src/policy/companyDefaults.js";
import { nodeEngines } from "../cloud/src/engine/node.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import type { Rails3 } from "../src/airwallex/routedRail.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Inv { id: string; status: string; new_supplier?: { test_account: boolean; two_people: boolean; proposal: { id: string; kind: string; status: string } | null } }
const page = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });

describe("what the engine says of it", () => {
  let c: TestCloud, one: TestTenant, n = 0;
  beforeAll(async () => { c = testCloud({ engine: true }); one = await c.tenant("new-sup", { sandbox: true, agreement: false }); }, 60_000);
  afterAll(() => c.close());
  const file = async (o: object = {}) => (await c.req("POST", "/v1/sandbox/invoices", { key: one.key, body: { made_up: true, supplier: { name: `Practice firm ${++n}`, iban: TEST_IBANS[5 + n]!.iban }, invoice_no: `TEST-2026-${n}`, issue_date: "2026-10-20", due_date: "2026-11-19", lines: [{ description: "x", quantity: 1, unit_price: `${100 + n}.00` }], vat_rate: 21, ...o } })).json.invoice as Inv;
  const read = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: one.key })).json.items as Inv[]).find((i) => i.id === id)!;

  it("a test account, how many people sign, and the request that waits already; nothing on any other invoice", async () => {
    const inv = await file(); expect(inv.status).toBe("needs_vendor"); expect(inv.new_supplier).toEqual({ test_account: true, two_people: false, proposal: null });
    const r = await c.req("POST", `/v1/engine/invoices/${inv.id}/supplier`, { key: one.session, body: { how: "Practice supplier, nobody to call", street: "Practice street 1", city: "Practice town", postcode: "0000" } });
    expect(r.status, JSON.stringify(r.json)).toBe(201); const p = r.json.proposal as { id: string };
    const now = await read(inv.id); expect(now.status).toBe("needs_vendor"); expect(now.new_supplier!.proposal).toMatchObject({ id: p.id, kind: "payee_add", status: "PENDING_APPROVAL" });
    // It is only put on the table: nobody signed, so nothing is on file and the invoice cannot be paid.
    expect((await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: one.session, body: {} })).status).toBe(409);
    const held = await file({ seen_on_device: ["tiny"] }); expect(held.status).toBe("needs_review"); expect(held.new_supplier).toBeUndefined();
  }, 30_000);

  it("the answer of the form is still a person's own, of the length and kind the rule asks", async () => {
    const inv = await file(), send = (how: string) => c.req("POST", `/v1/engine/invoices/${inv.id}/supplier`, { key: one.session, body: { how, street: "a", city: "b", postcode: "c" } });
    expect((await send("nobody to call")).status).toBe(400); expect((await send("They confirmed it by e-mail this morning")).status).toBe(409);
    expect((await c.req("POST", `/v1/engine/invoices/${inv.id}/supplier`, { key: one.key, body: { how: "Practice supplier, nobody to call", street: "a", city: "b", postcode: "c" } })).status).toBe(403);
    expect((await read(inv.id)).new_supplier!.proposal).toBeNull();
  }, 30_000);

  it("Purser Cloud's own start asks two people for a new supplier; a test account in a sandbox where only one can sign takes one", async () => {
    const d = testCloud({ engine: true, secureDefaults: true });
    try {
      const t = await d.tenant("two-sup", { sandbox: true, agreement: false }), r = await d.req("POST", "/v1/sandbox/invoices", { key: t.key, body: { made_up: true, supplier: { name: "Practice firm 1", iban: TEST_IBANS[6]!.iban }, invoice_no: "TEST-2026-1", issue_date: "2026-10-20", due_date: "2026-11-19", lines: [{ description: "x", quantity: 1, unit_price: "100.00" }], vat_rate: 21 } });
      expect(CLOUD_COMPANY_DEFAULTS.values["approval.four_eyes_eur"]).toBeTruthy(); expect((r.json.invoice as Inv).new_supplier).toMatchObject({ test_account: true, two_people: false });
      const s = await d.req("POST", `/v1/engine/invoices/${(r.json.invoice as Inv).id}/supplier`, { key: t.session, body: { how: "Practice supplier, nobody to call", street: "Practice street 1", city: "Practice town", postcode: "0000" } });
      expect(s.status, JSON.stringify(s.json)).toBe(201); expect(s.json.proposal).toMatchObject({ kind: "payee_add", status: "PENDING_APPROVAL" }); expect((s.json.proposal as { needs_two?: boolean }).needs_two).toBeUndefined();
      // 29 Dec 2026: the same company with Airwallex switched on is told two, on the page as in the engine.
      const awx = new FakeAirwallex(); d.env.engine = nodeEngines({ sql: d.env.sql, blobs: d.env.blobs, rpId: "cloud.test", origin: "https://cloud.test", now: () => d.clock.now, companyDefaults: CLOUD_COMPANY_DEFAULTS, awxStandIn: { rail: awx as unknown as Rails3, payees: Object.assign(new FakePayeeNames(), { confirmAll: true }) } });
      await d.env.sql.exec("CREATE TABLE IF NOT EXISTS try_switches (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT)");
      const turn = async (to: string) => { for (const [k, v] of [["awx_act", to], ["awx_act_company_cents_day", "2000000"], ["awx_act_global_cents_day", "20000000"]] as const) await d.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, '') ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, v]); };
      for (const [to, two] of [["on", true], ["off", false]] as const) {
        await turn(to);
        const u = await d.tenant(`awx-${to}`, { sandbox: true, agreement: false }), b = (await d.req("POST", "/v1/sandbox/invoices", { key: u.key, body: { made_up: true, supplier: { name: "Practice firm 2", iban: TEST_IBANS[7]!.iban }, invoice_no: "TEST-2026-2", issue_date: "2026-10-20", due_date: "2026-11-19", lines: [{ description: "x", quantity: 1, unit_price: "100.00" }], vat_rate: 21 } })).json.invoice as Inv;
        expect([to, b.new_supplier]).toMatchObject([to, { test_account: true, two_people: two }]);
        expect(((await d.req("GET", "/v1/engine/invoices", { key: u.key })).json.items as Inv[]).find((i) => i.id === b.id)!.new_supplier!.two_people).toBe(two);
        const asked = await d.req("POST", `/v1/engine/invoices/${b.id}/supplier`, { key: u.session, body: { how: "Practice supplier, nobody to call", street: "Practice street 1", city: "Practice town", postcode: "0000" } });
        expect(asked.status, JSON.stringify(asked.json)).toBe(201); expect((asked.json.proposal as { needs_two?: boolean }).needs_two === true).toBe(two);
      }
    } finally { d.close(); }
  }, 60_000);
});

describe("what the pages make of it", () => {
  const newSup = runInNewContext(`const isCn=(i)=>i.doc_kind==='credit_note';${/const newSup=.*/.exec(page)![0]};newSup`) as (i: object) => boolean;
  const wait = { code: "new_supplier", level: "wait" };
  it("new only while nothing else holds it", () => {
    expect(newSup({ status: "needs_vendor", findings: [wait] })).toBe(true); expect(newSup({ status: "needs_vendor", findings: [wait, { code: "overdue", level: "warn" }] })).toBe(true);
    for (const f of [{ code: "hidden_text", level: "review" }, { code: "earlier_account_unread", level: "wait" }, { code: "bank_details_changed", level: "review" }, { code: "possible_fraud", level: "block" }, { code: "x" }]) expect(newSup({ status: "needs_vendor", findings: [wait, f] }), f.code).toBe(false);
    for (const status of ["needs_review", "blocked", "ready", "waiting_cfo", "paid", "rejected"]) expect(newSup({ status, findings: [wait] }), status).toBe(false);
    expect(newSup({ status: "needs_vendor", doc_kind: "credit_note", findings: [wait] })).toBe(false);
  });
  it("one press goes on to the passkey only for a test account the bank confirmed, where one person may sign; every other is read first", () => {
    expect(page).toContain("n.name_check.code==='VERIFIED'".replace("n.", "r.")); expect(page).toContain("test&&ok&&!lone");
    // It presses the card's own button, so the terms on it, and what is read again before a signature, are the same as by hand.
    expect(page).toMatch(/async function signOn\(p\)\{[^\n]*\n?[^\n]*await b\.onclick\(\)/); expect(page.match(/signOn\(p\)/g)).toHaveLength(2);
    // It never presses for a payment that needs two people or has to be read first.
    expect(page).toContain("async function signOn(p){if(p.needs_two||p.read_first)return;");
    // The payment after it is put on the card. It is asked for at once only from the one button that says amount, name and account and "sign" (29 Dec
    // 2026, the owner: "sign once and done"); after a supplier's own signature it is read first. What Purser may pay alone is left to the person's own press.
    expect(page).toContain("if(p.kind==='payee_add')await paysNext();"); expect(page.match(/paysNext\(true\)/g)).toHaveLength(1); expect(page).toContain("pay:()=>paysNext(true)");
    expect(page).toMatch(/if\(test&&!N\.two_people&&o&&o\.pay&&!o\.form\)\{/);
    const next = /async function paysNext\(on\)\{[\s\S]*?scrollIntoView[^\n]*\}/.exec(page)![0]; expect(next).toContain(".test_account)||askWhy("); expect(next).toContain("if(on&&o.approve)await signOn(r.proposal)"); expect(next).not.toMatch(/onclick|approve\(|\.click\(/);
  });
});
