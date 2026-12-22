// A person corrects what was read, through Purser Cloud (22 Dec 2026, the pilot walk, item 3): POST
// /v1/engine/invoices/{id}/correction and /read-again (cloud/src/engine/routes.ts). Refusals first: no sign-in, an API
// key (an agent's), a viewer, the CFO, another company, a field that is none, an invoice that waits for a signature.
// Then the AP clerk corrects one, and the page's own script: what it sends (only what was changed), and how a credit
// note counts in its rows and sums (cloud/src/consoleFix.ts). Test money, the stand-in bank.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIX_JS, FIX_WORDS } from "../cloud/src/consoleFix.js";
import { CorrectionSchema } from "../src/lib/correctionFields.js";
import type { DB } from "../src/db/open.js";
import { I18N_JS } from "../src/ui/i18n.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";
import { addPerson, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const ledgers = new Map<string, DB>();
let c: TestCloud, A: TestTenant, B: TestTenant, clerk: TestPerson, viewer: TestPerson, cfo: TestPerson, id = "";
const file = async (bytes: Uint8Array | Buffer, key = A.session) => ((await c.req("POST", "/v1/engine/documents", { key, body: { filename: "a.pdf", base64: Buffer.from(bytes).toString("base64") } })).json.invoice as { id: string }).id;
const correct = (invoice: string, body: Record<string, unknown>, key?: string) => c.req("POST", `/v1/engine/invoices/${invoice}/correction`, { ...(key ? { key } : {}), body });
const again = (invoice: string, key?: string) => c.req("POST", `/v1/engine/invoices/${invoice}/read-again`, { ...(key ? { key } : {}), body: {} });
const row = (invoice: string, t = A) => ledgers.get(t.id)!.prepare("SELECT * FROM ap_invoices WHERE id = ?").get(invoice) as Record<string, unknown>;

beforeAll(async () => {
  c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  A = await c.tenant("alpha"); B = await c.tenant("bravo");
  for (const t of [A, B]) await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } });
  clerk = await addPerson(c, "alpha", A.session, "clerk", "Carl Clerk");
  viewer = await addPerson(c, "alpha", A.session, "viewer");
  cfo = await addPerson(c, "alpha", A.session, "cfo");
  id = await file(await pdfOf(EN));
}, 120_000);
afterAll(() => c.close());

describe("who may correct an invoice through the cloud", () => {
  it("no sign-in, a key, a viewer and the CFO's own role are refused, and nothing changes", async () => {
    const before = row(id);
    for (const [key, status] of [[undefined, 401], [A.key, 403], [viewer.session, 403], [cfo.session, 403]] as const) {
      expect((await correct(id, { total: "1.00", subtotal: "", tax: "" }, key)).status, String(status)).toBe(status);
      expect((await again(id, key)).status, String(status)).toBe(status);
    }
    expect(row(id)).toEqual(before);
  });

  it("another company never reaches it: its own engine has no such invoice", async () => {
    const before = row(id);
    const r = await correct(id, { total: "1.00", subtotal: "", tax: "" }, B.session);
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.json)).not.toMatch(/Bergtex|1850/);
    expect((await again(id, B.session)).status).toBe(409);
    expect(row(id)).toEqual(before);
  });

  it("a field that is none, a status, a hold or an empty body is refused", async () => {
    const before = row(id);
    for (const body of [{ status: "ready" }, { findings: [] }, { total: 1 }, { person: "someone else", total: "1.00" }]) expect((await correct(id, body, clerk.session)).status, JSON.stringify(body)).toBe(400);
    expect((await correct(id, {}, clerk.session)).status).toBe(409);
    expect(row(id)).toEqual(before);
  });

  it("the clerk corrects one: held, with their name and what was read beside it, in the engine and in the cloud's copy", async () => {
    const r = await correct(id, { due_date: "2026-11-30" }, clerk.session);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.invoice).toMatchObject({ id, status: "needs_review", payable: false, fix: { can: true, unread: false, fields: [{ field: "due_date", read: "2026-11-16", now: "2026-11-30" }], times: [{ by: "Carl Clerk" }] } });
    expect((await c.req("GET", `/v1/invoices/${id}`, { key: A.session })).json).toMatchObject({ due_date: "2026-11-30", status: "needs_review" });
    const ev = (await c.req("GET", "/v1/engine/events?after=0&limit=200", { key: A.session })).json.items as { event: string; fields: Record<string, unknown> }[];
    expect(ev.find((e) => e.event === "ap.corrected")!.fields).toEqual({ fields: "due_date" });
  });

  it("refused while it waits for a signature", async () => {
    const no = await file(await pdfOf(EN.replaceAll("BTX-2026-21", "BTX-2026-22").replace("1,850.00", "1,190.00").replace("1,554.62", "1,000.00").replace("295.38", "190.00")));
    const paid = await c.req("POST", `/v1/engine/invoices/${no}/pay`, { key: A.session, body: {} });
    expect(row(no).status, JSON.stringify(paid.json)).toBe("waiting_cfo");
    const r = await correct(no, { total: "10.00", subtotal: "", tax: "" }, clerk.session);
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toMatch(/waits for a signature/);
    expect(row(no)).toMatchObject({ status: "waiting_cfo", total: "1190.00" });
  });

  it("read again says so when no model may read here", async () => {
    const photo = await file(await scanPdf());
    const r = await again(photo, clerk.session);
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toMatch(/no model/);
  });
});

describe("the card's own script", () => {
  const toCents = (v: unknown) => { const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(v || "")); if (!m) return 0; const n = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0")); return m[1] ? -n : n; };
  const page = (lang: "en" | "nl") => runInNewContext(`const L=${JSON.stringify({ lang, m: {}, data: {} })};${I18N_JS};${FIX_JS};({fxChanged,fxNow,inC,maI,fixSaid,fxw})`, { toCents, document: {}, location: { hash: "" } }) as {
    fxChanged(was: object, typed: object): Record<string, string>; fxNow(i: object, mine: object): Record<string, string>; inC(i: object): number; maI(i: object): string; fixSaid(f: object): [string, string]; fxw(k: string, v?: object): string;
  };
  const inv = { vendor: "Bergtex", invoice_no: "B-1", issue_date: "2026-11-02", due_date: "", currency: "EUR", total: "119.00" }, mine = { reading: { subtotal: "100.00", tax: "19.00", bic: "" } };

  it("sends only what was changed, and never an account nobody typed", () => {
    for (const lang of ["en", "nl"] as const) {
      const p = page(lang), was = p.fxNow(inv, mine);
      expect(p.fxChanged(was, was)).toEqual({});
      expect(p.fxChanged(was, { ...was, total: "120", iban: " " })).toEqual({ total: "120" });
      expect(was.iban).toBe("");
      // Every field it can send is one the server knows.
      expect(CorrectionSchema.safeParse({ ...was, credit_note: true }).success).toBe(true);
      expect(Object.keys(was).filter((k) => !(`f_${k}` in FIX_WORDS[lang]))).toEqual([]);
    }
    expect(page("nl").fxNow(inv, mine).total).toBe("119,00");
  });

  it("a credit note is a minus on its row and in every sum", () => {
    const p = page("en"), cn = { ...inv, doc_kind: "credit_note" };
    expect([p.maI(inv), p.maI(cn)]).toEqual(["€119.00", "-€119.00"]);
    expect([inv, cn, cn].reduce((n, i) => n + p.inC(i), 0)).toBe(-11900);
    expect(page("nl").maI(cn)).toBe("-€\u00a0119,00");
  });

  it("says in what happened which fields were changed, in both languages, and has every word in both", () => {
    expect(page("en").fixSaid({ fields: "due_date,iban,<b>" })).toEqual(["Corrected what was read", "Changed: due date, bank account (IBAN)."]);
    expect(page("nl").fixSaid({ fields: "total", typed: true })).toEqual(["Typte in wat niet te lezen was", "Aangepast: totaal."]);
    expect(Object.keys(FIX_WORDS.nl).sort()).toEqual(Object.keys(FIX_WORDS.en).sort());
  });
});
