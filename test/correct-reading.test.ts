// The pilot walk, 22 Dec 2026, item 3: nothing Purser misread could be corrected, and a photo it could not read had no
// next step. A person corrects what was read (src/ap/correct.ts). Refusals first: who may, when it is too late, what is
// no value; then what a correction never does: clear a hold, hide a copy, make another account payable, change the file.
// Then that what was read stays beside what the person made of it, and a scan nobody could read is typed or read again.
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import type { CorrectionFields } from "../src/ap/correct.js";
import { correctReading, recheck } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";

const PERSON = "u_owner1";
const OTHER_IBAN = "NL91 ABNA 0417 1643 00";
const UNREAD = "Purser could not read this. Type the amounts yourself, or upload the PDF your supplier sent.";
interface F { code: string; level: string; detail: string; of?: string; twin_of?: string }

/** The engine with the stand-in bank; `scan`: a model stand-in that reads a scan's pages once it is switched on. */
async function engine(o: { sandbox?: boolean; scan?: { on: boolean; value: Record<string, unknown> } } = {}) {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const code = async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" });
  const reader = { ask: code, ...(o.scan ? { askPdf: async (_a: unknown, fallback: () => unknown) => (o.scan!.on ? { value: o.scan!.value, source: "claude", model: "stand-in" } : { value: fallback(), source: "fallback", model: null, note: "no key" }) } : {}) } as unknown as Asker;
  const host = new EngineHost({
    db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Fix Co", lang: "en" }, vault: null, feed: null,
    ...(o.sandbox ? { sandbox: { ibanAllowed: (iban: string) => iban.replace(/\s+/g, "") === "DE89370400440532013000" } } : {}),
  });
  await host.seed();
  const upload = async (text: string) => (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!;
  const scan = async () => (await host.upload({ bytes: await scanPdf(), filename: "photo.pdf" })).invoice!;
  const fix = (id: string, fields: CorrectionFields, person = PERSON) => host.correctInvoice({ person, invoice_id: id, fields });
  return { db, host, bank, docs, upload, scan, fix };
}
const row = (db: DB, id: string) => apInvoice(db, id)!;
const found = (db: DB, id: string) => row(db, id).findings as F[];
const finding = (db: DB, id: string, code: string) => found(db, id).find((f) => f.code === code);
const events = (db: DB, id: string, event: string) => (db.prepare("SELECT actor, payload_json FROM audit_log WHERE subject = ? AND event = ? ORDER BY seq").all(id, event) as { actor: string; payload_json: string }[]).map((r) => ({ actor: r.actor, ...(JSON.parse(r.payload_json) as Record<string, unknown>) }));
const refused = async (p: Promise<{ ok: boolean; reason?: string }>, why: RegExp) => { const r = await p; expect(r.ok).toBe(false); expect(r.reason).toMatch(why); };

describe("who may correct a reading, and until when", () => {
  it("an agent, a tool or a model cannot: refused, recorded, nothing changed", async () => {
    const e = await engine();
    const inv = await e.upload(EN), before = row(e.db, inv.id);
    for (const actor of ["treasury", "checker", "system", "agent"]) {
      expect(() => correctReading(e.db, {}, inv.id, { by: "Purser", actor, fields: { total: "1.00" } })).toThrow(/only a person/);
    }
    expect(row(e.db, inv.id)).toEqual(before);
    expect(events(e.db, inv.id, "ap.correction_refused")).toHaveLength(4);
    expect(events(e.db, inv.id, "ap.corrected")).toEqual([]);
  });

  it("not without a name: the engine's own method refuses an empty person", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await refused(e.fix(inv.id, { total: "1.00" }, "  "), /person/);
    expect(events(e.db, inv.id, "ap.corrected")).toEqual([]);
  });

  it("refused once it waits for a signature: the terms being signed are never changed under the person signing", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    const out = await payApInvoice(e.db, e.bank, inv.id);
    expect(out.kind).toBe("proposed");
    const before = row(e.db, inv.id);
    expect(before.status).toBe("waiting_cfo");
    await refused(e.fix(inv.id, { total: "1.00", subtotal: "", tax: "" }), /waits for a signature|filed for payment/);
    expect(row(e.db, inv.id)).toEqual(before);
  });

  it.each(["paid", "rejected"] as const)("refused once it is %s", async (status) => {
    const e = await engine();
    const inv = await e.upload(EN);
    setStatus(e.db, inv.id, status, "system");
    await refused(e.fix(inv.id, { total: "1.00", subtotal: "", tax: "" }), new RegExp(status));
    expect(row(e.db, inv.id).total).toBe("1850.00");
  });

  it.each(["EXECUTING", "EXECUTED", "FAILED"])("refused when a payment of it was sent (%s), also when it came back to a person", async (sent) => {
    const e = await engine();
    const inv = await e.upload(EN);
    const out = await payApInvoice(e.db, e.bank, inv.id);
    if (out.kind !== "proposed") throw new Error("not filed");
    e.db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(sent, out.proposal.proposal_id);
    setStatus(e.db, inv.id, "needs_review", "system");
    await refused(e.fix(inv.id, { total: "1.00", subtotal: "", tax: "" }), /payment/);
    expect(row(e.db, inv.id).total).toBe("1850.00");
  });

  it("an invoice that is not there is refused", async () => {
    const e = await engine();
    await refused(e.fix("AP-9999", { total: "1.00" }), /no invoice/);
  });
});

describe("what is no value", () => {
  const BAD: Record<string, CorrectionFields> = {
    "nothing": {}, "the same as was read": { total: "1850.00" }, "no supplier": { vendor: "  " }, "no number": { invoice_no: "" }, "a day that does not exist": { issue_date: "2026-02-30" },
    "a date in words": { due_date: "16 November" }, "a word for an amount": { total: "about ten" }, "an amount that can be read two ways": { total: "1.234" }, "no total": { total: "" }, "a total of nothing": { total: "0,00" },
    "a minus on an invoice": { total: "-100.00" }, "a currency that is none": { currency: "euro" }, "an account whose check digits are wrong": { iban: "NL92 ABNA 0417 1643 00" }, "no account": { iban: "" }, "a BIC that is none": { bic: "12" },
  };
  it.each(Object.entries(BAD))("%s is refused and nothing changes", async (_what, fields) => {
    const e = await engine();
    const inv = await e.upload(EN), before = row(e.db, inv.id);
    await refused(e.fix(inv.id, fields), /./);
    expect(row(e.db, inv.id)).toEqual(before);
    expect(events(e.db, inv.id, "ap.corrected")).toEqual([]);
  });

  it("a field Purser does not know is refused, never stored", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await refused(e.fix(inv.id, { status: "ready" } as unknown as CorrectionFields), /./);
    expect(row(e.db, inv.id).status).toBe("ready");
  });

  it("amounts as people type them", async () => {
    for (const [typed, stored] of [["1.234,56", "1234.56"], ["€ 1,234.56", "1234.56"], ["120", "120.00"], ["99,5", "99.50"]] as const) {
      const e = await engine();
      const inv = await e.upload(EN);
      expect((await e.fix(inv.id, { total: typed, subtotal: "", tax: "" })).ok).toBe(true);
      expect(row(e.db, inv.id).total).toBe(stored);
    }
  });
});

describe("what a correction never does", () => {
  it("an invoice that was ready is held after it, and stays held on every check", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    expect(inv.status).toBe("ready");
    const r = await e.fix(inv.id, { due_date: "2026-11-30" });
    expect(r).toMatchObject({ ok: true, invoice: { status: "needs_review", payable: false } });
    const first = finding(e.db, inv.id, "corrected")!;
    expect(first).toMatchObject({ level: "review" });
    expect(first.detail).toMatch(/due date/);
    // The same words on every check of the same reading: a person's clearance is bound to them.
    await recheck(e.db, {}, [inv.id]);
    await recheck(e.db, { now: () => new Date(Date.now() + 86_400_000) }, [inv.id]);
    expect(finding(e.db, inv.id, "corrected")).toEqual(first);
    expect(row(e.db, inv.id).status).toBe("needs_review");
    await expect(payApInvoice(e.db, e.bank, inv.id)).rejects.toThrow(/not ready to pay/);
  });

  it("fixing the very thing it was held for leaves it held", async () => {
    const e = await engine();
    const inv = await e.upload(EN.replace("Subtotal EUR 1,554.62", "Subtotal EUR 1,554.26"));
    expect(finding(e.db, inv.id, "sum_mismatch")).toMatchObject({ level: "block" });
    await e.fix(inv.id, { subtotal: "1554.62" });
    expect(finding(e.db, inv.id, "sum_mismatch")).toBeUndefined();
    expect(row(e.db, inv.id).status).toBe("needs_review");
  });

  it("every check runs again on the new values: a wrong sum blocks it", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await e.fix(inv.id, { total: "1851.00" });
    expect(finding(e.db, inv.id, "sum_mismatch")).toMatchObject({ level: "block" });
    expect(row(e.db, inv.id).status).toBe("blocked");
  });

  it("another number does not free a copy: it is still blocked as the invoice it was read as", async () => {
    const e = await engine();
    const first = await e.upload(EN), copy = await e.upload(`${EN}\nThank you`);
    expect(finding(e.db, copy.id, "duplicate")).toMatchObject({ level: "block", of: first.id });
    await e.fix(copy.id, { invoice_no: "BTX-2026-99" });
    expect(finding(e.db, copy.id, "duplicate")).toMatchObject({ level: "block", of: first.id });
    expect(row(e.db, copy.id).status).toBe("blocked");
  });

  it("another number and another total: held beside the invoice it was read as", async () => {
    const e = await engine();
    const first = await e.upload(EN), copy = await e.upload(`${EN}\nThank you`);
    await e.fix(copy.id, { invoice_no: "BTX-2026-99", total: "1849.00", subtotal: "", tax: "" });
    expect(found(e.db, copy.id).some((f) => ["duplicate", "possible_duplicate"].includes(f.code) && f.of === first.id && f.level !== "warn")).toBe(true);
  });

  it("the number of an invoice that came in later makes it the copy, not that one", async () => {
    const e = await engine();
    const a = await e.upload(EN), b = await e.upload(EN.replaceAll("BTX-2026-21", "BTX-2026-40").replace("1,850.00", "1,950.00").replace("1,554.62", "1,654.62"));
    expect(b.status).toBe("ready");
    await e.fix(a.id, { invoice_no: "BTX-2026-40" });
    expect(finding(e.db, a.id, "duplicate")).toMatchObject({ level: "block", of: b.id });
    expect(row(e.db, b.id).status).toBe("ready");
  });

  it("a copy that comes in later under the number first read is held", async () => {
    const e = await engine();
    const a = await e.upload(EN);
    await e.fix(a.id, { invoice_no: "BTX-2026-77" });
    const copy = await e.upload(`${EN}\nSecond sending`);
    expect(found(e.db, copy.id).some((f) => ["duplicate", "possible_duplicate"].includes(f.code) && (f.of === a.id || f.twin_of === a.id) && f.level !== "warn")).toBe(true);
    expect(copy.payable).toBe(false);
  });

  it("another account is a changed account: blocked against the one on file, never paid", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await e.fix(inv.id, { iban: OTHER_IBAN });
    expect(row(e.db, inv.id)).toMatchObject({ status: "blocked", iban_last4: "4300" });
    expect(finding(e.db, inv.id, "possible_fraud")).toMatchObject({ level: "block" });
    await expect(payApInvoice(e.db, e.bank, inv.id)).rejects.toThrow(/not ready to pay/);
  });

  it("typing the account on file over the one the invoice asks for does not end the hold for the other account", async () => {
    const e = await engine();
    const inv = await e.upload(EN.replace("DE89 3704 0044 0532 0130 00", OTHER_IBAN));
    expect(finding(e.db, inv.id, "possible_fraud")).toMatchObject({ level: "block" });
    await e.fix(inv.id, { iban: "DE89 3704 0044 0532 0130 00" });
    expect(finding(e.db, inv.id, "possible_fraud")).toMatchObject({ level: "block" });
    expect(row(e.db, inv.id).status).toBe("blocked");
  });

  it("an account of a supplier not on file waits for the supplier's own approval and call-back", async () => {
    const e = await engine();
    const inv = await e.upload(EN.replaceAll("Bergtex Textil GmbH", "Noordzee Drukwerk B.V."));
    await e.fix(inv.id, { iban: OTHER_IBAN });
    expect(finding(e.db, inv.id, "bank_details_changed")).toMatchObject({ level: "wait" });
    expect(finding(e.db, inv.id, "bank_details_changed")!.detail).toMatch(/4300.*3000/);
    expect(finding(e.db, inv.id, "new_supplier")).toBeDefined();
  });

  it("a sandbox company's real account stays blocked when it is typed", async () => {
    const e = await engine({ sandbox: true });
    const inv = await e.upload(EN);
    await e.fix(inv.id, { iban: OTHER_IBAN });
    expect(finding(e.db, inv.id, "sandbox_real_iban")).toMatchObject({ level: "block" });
    expect(row(e.db, inv.id).status).toBe("blocked");
  });

  it("the file never changes, nor its hash or what its lines said", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    const doc = () => ({ row: e.db.prepare("SELECT * FROM ap_documents WHERE sha256 = ?").get(inv.doc_sha256), bytes: e.docs.get(`mem:${inv.doc_sha256}`)!.toString("base64") });
    const before = doc();
    await e.fix(inv.id, { vendor: "Someone Else GmbH", total: "10.00", subtotal: "", tax: "" });
    expect(doc()).toEqual(before);
    expect(row(e.db, inv.id).doc_sha256).toBe(inv.doc_sha256);
  });
});

describe("what was read stays beside what the person made of it", () => {
  it("who, when, what was read and what was typed: in the record, the audit and the page's view", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await e.fix(inv.id, { due_date: "2026-11-30", iban: OTHER_IBAN });
    await e.fix(inv.id, { due_date: "2026-12-01" }, "u_clerk");
    const [a, b] = events(e.db, inv.id, "ap.corrected");
    expect(a).toMatchObject({ actor: "human", by: PERSON, fields: [{ field: "due_date", from: "2026-11-16", to: "2026-11-30" }, { field: "iban", from: "…3000", to: "…4300" }, { field: "bic", from: "COBADEFFXXX", to: "" }] });
    expect(b).toMatchObject({ actor: "human", by: "u_clerk", fields: [{ field: "due_date", from: "2026-11-30", to: "2026-12-01" }] });
    // No whole account in the audit log, which the cloud receives.
    expect(JSON.stringify([a, b])).not.toMatch(/0417|0532/);
    const v = e.host.invoice(inv.id)!;
    expect(v.fix!.fields).toEqual([{ field: "due_date", read: "2026-11-16", now: "2026-12-01" }, { field: "iban", read: "…3000", now: "…4300" }, { field: "bic", read: "COBADEFFXXX", now: "" }]);
    expect(v.fix!.times.map((x) => x.by)).toEqual([PERSON, "u_clerk"]);
    expect(v.fix!.times.every((x) => !Number.isNaN(Date.parse(x.at)))).toBe(true);
    // The first reading, whole, stays in the company's own ledger.
    const kept = e.db.prepare("SELECT before_json FROM ap_corrections WHERE invoice_id = ? ORDER BY n").get(inv.id) as { before_json: string };
    expect(JSON.parse(kept.before_json)).toMatchObject({ due_date: "2026-11-16", iban: "DE89370400440532013000", total: "1850.00" });
  });

  it("the record is never rewritten: the database refuses it", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await e.fix(inv.id, { due_date: "2026-11-30" });
    expect(() => e.db.prepare("UPDATE ap_corrections SET by_person = 'x'").run()).toThrow();
    expect(() => e.db.prepare("DELETE FROM ap_corrections").run()).toThrow();
  });

  it("the books follow: nothing of the old reading is booked while it is held", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await e.fix(inv.id, { total: "1190.00", subtotal: "1000.00", tax: "190.00" });
    const { syncLedger } = await import("../src/ledger/feed.js");
    syncLedger(e.db);
    const open = e.db.prepare("SELECT COUNT(*) AS n FROM ledger_entries e WHERE e.source_key = ? AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses = e.entry_id)").get(`ap-accrual|${inv.id}`) as { n: number };
    expect(open.n).toBe(0);
  });
});

describe("a file nobody could read", () => {
  const TYPED: CorrectionFields = { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-55", issue_date: "2026-11-02", due_date: "2026-11-16", currency: "EUR", subtotal: "100.00", tax: "19.00", total: "119.00", iban: "DE89370400440532013000" };

  it("is kept, held, and says what to do next", async () => {
    const e = await engine();
    const inv = await e.scan();
    expect(inv).toMatchObject({ status: "needs_review", payable: false });
    expect(inv.findings.find((f) => f.code === "no_text")!.message).toBe(UNREAD);
    expect(inv.fix).toMatchObject({ unread: true, again: false });
    expect(inv.findings.every((f) => !/^needs a person/i.test(f.message))).toBe(true);
  });

  it("typed without a supplier, number, currency or total: refused", async () => {
    const e = await engine();
    const inv = await e.scan();
    for (const k of ["vendor", "invoice_no", "currency", "total"] as const) {
      const { [k]: _left, ...rest } = TYPED;
      await refused(e.fix(inv.id, rest), /./);
    }
    expect(row(e.db, inv.id).doc_kind).toBe("unread");
  });

  it("typed in full, it is an invoice, checked like any other and held for a person", async () => {
    const e = await engine();
    const inv = await e.scan();
    const r = await e.fix(inv.id, TYPED);
    expect(r).toMatchObject({ ok: true, invoice: { vendor: "Bergtex Textil GmbH", total: "119.00", status: "needs_review", payable: false } });
    expect(row(e.db, inv.id)).toMatchObject({ doc_kind: "invoice", read_by: "person" });
    expect(finding(e.db, inv.id, "corrected")!.detail).toMatch(/could not read/);
    expect(finding(e.db, inv.id, "no_text")).toBeUndefined();
  });

  it("typed as an invoice that is already there: blocked as its copy", async () => {
    const e = await engine();
    const first = await e.upload(EN), inv = await e.scan();
    await e.fix(inv.id, { ...TYPED, invoice_no: "BTX-2026-21" });
    expect(finding(e.db, inv.id, "duplicate")).toMatchObject({ level: "block", of: first.id });
  });

  it("typed as a credit note: it takes a minus, names its invoice and is never paid", async () => {
    const e = await engine();
    const inv = await e.scan();
    const r = await e.fix(inv.id, { ...TYPED, invoice_no: "CN-1", total: "-119.00", subtotal: "-100.00", tax: "-19.00", credit_note: true, credits_invoice_no: "BTX-2026-21" });
    expect(r).toMatchObject({ ok: true, invoice: { credit_note: { of: "BTX-2026-21" }, payable: false } });
    expect(row(e.db, inv.id)).toMatchObject({ doc_kind: "credit_note", total: "119.00" });
    e.db.prepare("UPDATE ap_invoices SET status = 'ready' WHERE id = ?").run(inv.id);
    await expect(payApInvoice(e.db, e.bank, inv.id)).rejects.toThrow(/credit note.*never paid/);
    expect(e.host.invoice(inv.id)!.payable).toBe(false);
    await refused(e.fix(inv.id, { credit_note: false } as unknown as CorrectionFields), /./);
  });

  it("Read again: refused where no model reads, and for an invoice that was read or typed", async () => {
    const e = await engine();
    const inv = await e.scan(), read = await e.upload(EN);
    await refused(e.host.readInvoiceAgain({ person: PERSON, invoice_id: inv.id }), /no model/);
    await refused(e.host.readInvoiceAgain({ person: PERSON, invoice_id: read.id }), /was read/);
    const m = await engine({ scan: { on: false, value: {} } });
    const typed = await m.scan();
    expect(typed.fix).toMatchObject({ unread: true, again: true });
    await m.fix(typed.id, TYPED);
    await refused(m.host.readInvoiceAgain({ person: PERSON, invoice_id: typed.id }), /typed|was read/);
    expect(row(m.db, typed.id).invoice_no).toBe("BTX-2026-55");
  });

  it("Read again: the model reads it now, under its own number, with every check", async () => {
    const box = (field: string) => ({ field, page: 1, x: 0.1, y: 0.1, w: 0.2, h: 0.05 });
    const scan = { on: false, value: { doc_kind: "invoice", vendor: "Bergtex Textil GmbH", vat_id: "", invoice_no: "BTX-2026-55", issue_date: "2026-11-02", due_date: "2026-11-16", currency: "EUR", subtotal: "", tax: "", total: "119.00", iban: "DE89370400440532013000", bic: "",
      account_number: "", routing_type: "", routing_value: "", bank_country: "DE", reference: "", gl_account: "", boxes: [box("total")], transcription: "Bergtex Textil GmbH\nInvoice BTX-2026-55\nTotal due EUR 119.00\nIBAN: DE89 3704 0044 0532 0130 00" } };
    const e = await engine({ scan });
    const inv = await e.scan();
    const still = await e.host.readInvoiceAgain({ person: PERSON, invoice_id: inv.id });
    expect(still).toMatchObject({ ok: true, read: false, invoice: { id: inv.id, fix: { unread: true } } });
    scan.on = true;
    const now = await e.host.readInvoiceAgain({ person: PERSON, invoice_id: inv.id });
    expect(now).toMatchObject({ ok: true, read: true, invoice: { id: inv.id, invoice_no: "BTX-2026-55", total: "119.00", payable: false } });
    expect((e.db.prepare("SELECT COUNT(*) AS n FROM ap_invoices").get() as { n: number }).n).toBe(1);
  });
});
