// What a pilot met on the way to a payment (27 Dec 2026): an invoice that prints no BIC of a supplier whose account is the one
// on file; a payment that needs two people where only one can sign; the call-backs before the first passkey; a link that
// was opened before. Each with its refusal: no other account and no other printed BIC ever goes through because of it.
import "./support/fixedDay.js";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MANUFACTURER } from "../src/config/payees.js";
import { ATTACKER_ACCOUNT } from "../src/sandbox/generator.js";
import { bicOnFile } from "../src/policy/fraud.js";
import { ibanSha } from "../src/agents/invoice.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, n = 0;
beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("pay-ways", { sandbox: true }); }, 60_000);
afterAll(() => c.close());
const typed = (supplier: object, price = "800.00") => c.req("POST", "/v1/sandbox/invoices", { key: A.key, body: { made_up: true, supplier: { name: MANUFACTURER.name, country: "DE", vat_id: "DE123456789", language: "de", ...supplier }, invoice_no: `BT-2026-90${++n}`, issue_date: "2026-11-10", due_date: "2026-12-10", lines: [{ description: "Cotton", quantity: 1, unit_price: price }], vat_rate: 0, vat_case: "intra_eu" } });
const pay = (id: string) => c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: A.key });

describe("no BIC on the paper", () => {
  it("of the account on file: it is paid like any other, with the BIC on file in what is signed", async () => {
    const r = await typed({ iban: MANUFACTURER.iban }), inv = r.json.invoice as { id: string; payable: boolean };
    expect(r.status, JSON.stringify(r.json)).toBe(201); expect(inv.payable, JSON.stringify(inv)).toBe(true);
    const p = await pay(inv.id); expect(p.status, JSON.stringify(p.json)).toBeLessThan(300);
    expect(JSON.stringify(p.json)).toContain(MANUFACTURER.bic);
  }, 30_000);
  it("of any other account, or with another BIC printed: refused as before", async () => {
    for (const s of [{ iban: ATTACKER_ACCOUNT.iban }, { iban: MANUFACTURER.iban, bic: ATTACKER_ACCOUNT.bic }]) {
      const inv = (await typed(s)).json.invoice as { id: string; payable: boolean };
      const p = inv.payable ? await pay(inv.id) : null;
      expect(inv.payable && p!.status < 300, JSON.stringify([s, inv, p?.json])).toBe(false);
    }
  }, 30_000);
  it("is looked up for exactly this IBAN, only when the text prints none, and never when two are on file", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE beneficiaries (iban_sha256 TEXT, bic TEXT, currency TEXT, status TEXT)");
    const add = (iban: string, bic: string, status = "ACTIVE") => db.prepare("INSERT INTO beneficiaries VALUES (?, ?, 'EUR', ?)").run(ibanSha(iban), bic, status);
    const at = (iban: string, text = "IBAN only") => bicOnFile(db as never, iban, text);
    add(MANUFACTURER.iban, MANUFACTURER.bic); add(ATTACKER_ACCOUNT.iban, ATTACKER_ACCOUNT.bic, "PROPOSED");
    expect(at(MANUFACTURER.iban)).toBe(MANUFACTURER.bic);
    for (const no of [at(ATTACKER_ACCOUNT.iban), at("NL91ABNA0417164300"), at(""), at(MANUFACTURER.iban, `BIC: ${ATTACKER_ACCOUNT.bic}`)]) expect(no).toBe("");
    add(MANUFACTURER.iban, "DEUTDEFF"); expect(at(MANUFACTURER.iban)).toBe("");
  });
});

describe("two people, and one of them", () => {
  // Where it is so: test/cloud-second-key.test.ts.
  it("is not said of a payment that one person may sign", async () => {
    const one = (await typed({ iban: MANUFACTURER.iban }, "300.00")).json.invoice as { id: string }, p = (await pay(one.id)).json.proposal as { id: string; needs_two?: true };
    expect(p.id).toMatch(/^P-/); expect(p.needs_two).toBeUndefined();
  }, 30_000);
});

describe("before the first passkey", () => {
  it("the call-backs ask for the passkey, and answer nothing", async () => {
    const S = await c.tenant("way-start", { bare: true, sandbox: true });
    const me = (await c.req("GET", "/v1/me", { key: S.key })).json, meta = (await c.req("POST", "/v1/auth/starter", { key: S.key, body: {} })).json as { error: string };
    expect(me).toMatchObject({ sandbox: { on: true, max_cents: 500_000 } });
    const [, terms, notice] = /"terms": "([^"]+)", "privacy_notice": "([^"]+)"/.exec(meta.error)!;
    const open = () => c.req("POST", "/v1/auth/starter", { key: S.key, body: { terms, privacy_notice: notice } });
    const a = await open(); expect(a.status).toBe(201); expect(a.json.opened_before).toBeNull();
    // Opened once more: whoever comes second is told, so a link that went round is noticed.
    expect((await open()).json.opened_before).toMatch(/^20\d\d-/);
    const s = a.json.session as string;
    for (const path of ["/v1/engine/callbacks", "/v1/engine/bill-calls"]) { const r = await c.req("GET", path, { key: s }); expect(r.status, path).toBe(403); expect(r.json.code, path).toBe("passkey_required"); expect(r.json).not.toHaveProperty("bills"); }
  }, 30_000);
});
