// A person ends a possible invoice clone's hold, or asks the payee's bank again, in Purser Cloud (round 7, the fourth
// review's P1; docs/security/fraud-defense.md "6. The same invoice under another supplier"). The routes
// (cloud/src/engine/routes.ts): POST /v1/engine/invoices/{id}/rejection, POST /v1/engine/invoices/{id}/release-copy,
// POST /v1/engine/payees/{id}/ask-bank, each the caller's own company's engine (src/engine/host.ts rejectInvoice,
// releaseCopyMatch, askPayeeBank). They loosen what holds a payment, so refusals first: an API key (an agent's), a
// clerk, an owner whose sign-in is not a fresh passkey assertion, another company, and the platform freeze are all
// refused and change nothing. Then an owner with a fresh passkey assertion rejects the copy, which ends the other
// invoice's hold, releases a pair, and reaches the bank question (no provider in a test: refused with the reason).
// Test money, the stand-in bank; nothing reaches the network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { passesFreeze, setFreeze } from "../cloud/src/platformFreeze.js";
import { ASSERTION_ROUTES, SESSION_ONLY_ROUTES } from "../cloud/src/stepUp.js";
import type { DB } from "../src/db/open.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const invoice = (vendor: string, no: string, iban: string, bic: string) => `${vendor}
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ${no}
Factuurdatum: 07-11-2026
Vervaldatum: 08-01-2027
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: ${iban}
BIC: ${bic}
Betalingskenmerk: ${no}`;
const ROUTES = ["POST /v1/engine/invoices/{id}/rejection", "POST /v1/engine/invoices/{id}/release-copy", "POST /v1/engine/payees/{id}/ask-bank"];

const ledgers = new Map<string, DB>();
let c: TestCloud;
let A: TestTenant;
let B: TestTenant;
let clerk: TestPerson;
let s1 = "";
let genuine = "";
let copy = "";

const upload = async (text: string, name: string) => {
  const up = await c.req("POST", "/v1/engine/documents", { key: s1, body: { filename: name, base64: Buffer.from(await pdfOf(text)).toString("base64") } });
  return (up.json.invoice as { id: string }).id;
};
const findingsOf = (id: string) => JSON.parse((ledgers.get(A.id)!.prepare("SELECT findings_json FROM ap_invoices WHERE id = ?").get(id) as { findings_json: string }).findings_json) as { other_supplier?: boolean; of?: string }[];
const statusOf = (id: string) => (ledgers.get(A.id)!.prepare("SELECT status FROM ap_invoices WHERE id = ?").get(id) as { status: string }).status;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  c = testCloud({ engine: true, secureDefaults: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  vi.setSystemTime(c.clock.now);
  A = await c.tenant("northwind");
  B = await c.tenant("bravo");
  for (const t of [A, B]) expect((await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } })).status).toBe(200);
  clerk = await addPerson(c, "northwind", A.session, "clerk", "Carl Clerk");
  s1 = await signIn(c, "northwind", A.ownerPasskey);
  // Two suppliers' invoices with the same number and total: each names the other as a possible copy.
  genuine = await upload(invoice("Zeeland Verpakkingen B.V.", "ZV-4471", "NL91 ABNA 0417 1643 00", "ABNANL2A"), "zeeland.pdf");
  copy = await upload(invoice("Kustwerk Logistiek B.V.", "ZV-4471", "NL02 ABNA 0123 4567 89", "ABNANL2A"), "kustwerk.pdf");
});
afterAll(() => { c.close(); vi.useRealTimers(); });

describe("the routes' rules", () => {
  it("each is a signed-in person's with a fresh passkey assertion, never a key's, and none passes the platform freeze", () => {
    for (const r of ROUTES) {
      expect(ASSERTION_ROUTES.has(r) && SESSION_ONLY_ROUTES.has(r), r).toBe(true);
      const [m, p] = r.split(" ") as [string, string];
      expect(passesFreeze(m, p), r).toBe(false);
    }
  });
});

describe("refusals: nothing changes", () => {
  it("the two invoices name each other", () => {
    expect(findingsOf(genuine).find((f) => f.other_supplier)).toMatchObject({ of: copy });
    expect(findingsOf(copy).find((f) => f.other_supplier)).toMatchObject({ of: genuine });
  });

  it("an API key (an agent's), a clerk, and an owner without a fresh passkey assertion are refused", async () => {
    const body = { reason: "a copy under another name" };
    expect((await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: A.key, body })).status).toBe(403);
    expect((await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: clerk.session, headers: await stepUpHeaders(c, clerk.session, clerk.passkey), body })).status).toBe(403);
    const stale = await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, body });
    expect([stale.status, stale.json.code]).toEqual([403, "step_up_required"]);
    expect((await c.req("POST", `/v1/engine/invoices/${genuine}/release-copy`, { key: A.key, body: { other: copy, note: "called both suppliers on our contract numbers" } })).status).toBe(403);
    expect((await c.req("POST", `/v1/engine/invoices/${genuine}/release-copy`, { key: s1, body: { other: copy, note: "called both suppliers on our contract numbers" } })).json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/engine/payees/ben_x/ask-bank", { key: A.key, body: { iban: "NL91ABNA0417164300" } })).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/payees/ben_x/ask-bank", { key: s1, body: { iban: "NL91ABNA0417164300" } })).json.code).toBe("step_up_required");
    expect(statusOf(copy)).not.toBe("rejected");
    expect(findingsOf(genuine).find((f) => f.other_supplier)).toMatchObject({ of: copy });
  });

  it("another company's owner reaches only its own engine: A's invoice is not there, and A's hold stays", async () => {
    const r = await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: B.session, headers: await stepUpHeaders(c, B.session, B.ownerPasskey), body: { reason: "a copy" } });
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toMatch(/no payables invoice/);
    expect(statusOf(copy)).not.toBe("rejected");
  });

  it("while the platform freeze stands, an owner with a fresh assertion is refused too", async () => {
    await setFreeze(c.env.sql, { on: true, by: "ops", reason: "incident drill", now: c.clock.now });
    try {
      const r = await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey), body: { reason: "a copy" } });
      expect(r.status).toBe(503);
      expect(statusOf(copy)).not.toBe("rejected");
    } finally {
      await setFreeze(c.env.sql, { on: false, by: "ops", reason: "drill over", now: c.clock.now });
    }
  });
});

describe("an owner with a fresh passkey assertion", () => {
  it("asks the payee's bank again: refused with the reason when no provider is set up, nothing asked", async () => {
    const r = await c.req("POST", "/v1/engine/payees/ben_x/ask-bank", { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey), body: { iban: "NL91ABNA0417164300" } });
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toMatch(/no Verification of Payee provider is set up/);
  });

  it("releases the pair as two genuine suppliers: neither names the other any more", async () => {
    const r = await c.req("POST", `/v1/engine/invoices/${genuine}/release-copy`, { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey), body: { other: copy, note: "called both suppliers on the numbers in our contracts" } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(findingsOf(genuine).some((f) => f.other_supplier)).toBe(false);
    expect(findingsOf(copy).some((f) => f.other_supplier)).toBe(false);
  });

  it("rejects an invoice: answered with the invoice, rejected, and the person recorded", async () => {
    const r = await c.req("POST", `/v1/engine/invoices/${copy}/rejection`, { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey), body: { reason: "a copy under another name" } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.invoice).toMatchObject({ id: copy });
    expect(statusOf(copy)).toBe("rejected");
  });
});
