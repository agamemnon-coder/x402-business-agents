// A person corrects what was read, through Purser Cloud (22 Dec 2026, the pilot walk, item 3): POST
// /v1/engine/invoices/{id}/correction and /read-again (cloud/src/engine/routes.ts). Refusals first: no sign-in, an API
// key (an agent's), a viewer, the CFO, another company, a field that is none, an invoice that waits for a signature.
// Then the AP clerk corrects one, and the page's own script: what it sends (only what was changed), and how a credit
// note counts in its rows and sums (cloud/src/consoleFix.ts). Test money, the stand-in bank.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIX_JS, FIX_WORDS } from "../cloud/src/consoleFix.js";
import { syncPayments } from "../src/ap/pay.js";
import { cancelApproved } from "../src/policy/approvals.js";
import { CorrectionSchema } from "../src/lib/correctionFields.js";
import type { DB } from "../src/db/open.js";
import { I18N_JS } from "../src/ui/i18n.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";
import { addPerson, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const ledgers = new Map<string, DB>();
let c: TestCloud, A: TestTenant, B: TestTenant, clerk: TestPerson, viewer: TestPerson, cfo: TestPerson, id = "";
const file = async (bytes: Uint8Array | Buffer, key = A.session) => ((await c.req("POST", "/v1/engine/documents", { key, body: { filename: "a.pdf", base64: Buffer.from(bytes).toString("base64") } })).json.invoice as { id: string }).id;
const correct = (invoice: string, body: Record<string, unknown>, key?: string) => c.req("POST", `/v1/engine/invoices/${invoice}/correction`, { ...(key ? { key } : {}), body });
const again = (invoice: string, key?: string) => c.req("POST", `/v1/engine/invoices/${invoice}/read-again`, { ...(key ? { key } : {}), body: {} });
const row = (invoice: string, t = A) => ledgers.get(t.id)!.prepare("SELECT * FROM ap_invoices WHERE id = ?").get(invoice) as Record<string, unknown>;

/** The invoice as the page gets it, for a person who may correct it. */
const seen = async (invoice: string) => ((await c.req("GET", "/v1/engine/invoices", { key: clerk.session })).json.items as { id: string; status: string; fix?: object }[]).find((x) => x.id === invoice)!;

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

  it("read again: 403 while the company's agreement is not recorded, and the engine is told so; typing it stays open", async () => {
    const photo = await file(await scanPdf()), told: unknown[] = [], real = c.env.engine!;
    c.env.engine = (t) => ({ ...real(t), readInvoiceAgain: async (a) => { told.push(a.own_closed); return a.own_closed ? { ok: false, reason: "closed", own_closed: true } : { ok: false, reason: "no model" }; } });
    await c.env.sql.run("DELETE FROM pilot_agreement WHERE tenant_id = ?", [A.id]);
    try {
      const r = await again(photo, clerk.session);
      expect([r.status, r.json.code]).toEqual([403, "agreement_missing"]);
      expect((await correct(photo, { total: "119.00", subtotal: "", tax: "" }, clerk.session)).json.code).not.toBe("agreement_missing");
    } finally { await recordTestAgreement(c.env.sql, A.id, c.clock.now); c.env.engine = real; }
    expect(told).toEqual([true]);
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
    // And the page is told so by that same answer: not possible, and nothing that would make it so, as a rejection closes it.
    expect((await seen(no)).fix).toBeUndefined();
  });

  it("the server says whether it can be corrected, and what comes first only where that is true", async () => {
    const no = await file(await pdfOf(EN.replaceAll("BTX-2026-21", "BTX-2026-23").replace("1,850.00", "1,785.00").replace("1,554.62", "1,500.00").replace("295.38", "285.00")));
    expect(await seen(no)).toMatchObject({ status: "ready", fix: { can: true } });
    expect((await seen(no)).fix).not.toHaveProperty("first");
    const pid = ((await c.req("POST", `/v1/engine/invoices/${no}/pay`, { key: A.session, body: {} })).json.proposal as { id: string }).id;
    const db = ledgers.get(A.id)!;
    const at = (status: string) => db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(status, pid);
    for (const s of ["PENDING_APPROVAL", "EXECUTING", "EXECUTED", "FAILED"]) { at(s); expect((await seen(no)).fix, s).toBeUndefined(); }
    at("APPROVED");
    expect((await seen(no)).fix).toMatchObject({ can: false, first: "cancel_payment" });
    expect(String((await correct(no, { total: "10.00" }, clerk.session)).json.error)).toMatch(/cancel the payment first/);
    // It is true: cancelled, it can be corrected.
    expect(cancelApproved(db, pid, { by: "the CFO", how: "test" })).toMatchObject({ ok: true });
    await syncPayments(db);
    expect(await seen(no)).toMatchObject({ status: "ready", fix: { can: true } });
    expect((await correct(no, { due_date: "2026-12-30" }, clerk.session)).status).toBe(200);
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
  const page = (lang: "en" | "nl") => runInNewContext(`const L=${JSON.stringify({ lang, m: {}, data: {} })};${I18N_JS};const cnIn=()=>false;${FIX_JS};({fxChanged,fxNow,inC,maI,fixSaid,fxw,fixPlace})`, { toCents, document: {}, location: { hash: "" } }) as {
    fxChanged(was: object, typed: object): Record<string, string>; fxNow(i: object, mine: object): Record<string, string>; inC(i: object): number; maI(i: object): string; fixSaid(f: object): [string, string]; fxw(k: string, v?: object): string; fixPlace(mine: object, may: boolean): string | null;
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

  it("a card while it is held, one line while nothing is wrong, what comes first, or nothing", () => {
    const at = (status: string, fix: object | undefined, may = true) => page("en").fixPlace({ status, ...(fix ? { fix: { unread: false, times: [], fields: [], ...fix } } : {}) }, may);
    expect(["needs_review", "blocked"].map((s) => at(s, { can: true }))).toEqual(["card", "card"]);
    expect(["ready", "needs_vendor"].map((s) => at(s, { can: true }))).toEqual(["quiet", "quiet"]);
    expect([at("waiting_cfo", { can: false, first: "cancel_payment" }), at("needs_vendor", { can: false, first: "reject_supplier" })]).toEqual(["first", "first"]);
    // Not possible: nothing, also where a person changed it before; the status alone never brings it back.
    expect([at("waiting_cfo", undefined), at("paid", { can: false, times: [{}] }), at("needs_review", { can: false }), at("waiting_cfo", { can: false, first: "a_word_of_tomorrow" })]).toEqual([null, null, null, null]);
    // Who may not correct it reads what was changed while it is held, and no more.
    expect([at("ready", { can: true }, false), at("waiting_cfo", { can: false, first: "cancel_payment" }, false), at("needs_review", { can: true }, false), at("needs_review", { can: true, times: [{}] }, false)]).toEqual([null, null, null, "card"]);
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
