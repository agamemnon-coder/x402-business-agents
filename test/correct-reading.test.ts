// The pilot walk, 22 Dec 2026, item 3: nothing Purser misread could be corrected, and a photo it could not read had no
// next step. A person corrects what was read (src/ap/correct.ts). Refusals first: who may, when it is too late, what is
// no value; then what a correction never does: clear a hold, hide a copy, make another account payable, change the file.
// Then that what was read stays beside what the person made of it, and a scan nobody could read is typed or read again.
import { existsSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import type { CorrectionFields } from "../src/ap/correct.js";
import { clearPossibleDuplicate, correctReading, recheck, releaseFlaggedWords } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { recordPayeeAddVerification, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { clientI18n } from "../src/ui/i18n.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";

const PERSON = "u_owner1";
const OTHER_IBAN = "NL91 ABNA 0417 1643 00";
const UNREAD = "Purser could not read this. Type the amounts yourself, or upload the PDF your supplier sent.";
interface F { code: string; level: string; detail: string; of?: string; twin_of?: string }

/** The engine with the stand-in bank; `scan`: a model stand-in that reads a scan's pages once it is switched on. */
async function engine(o: { sandbox?: boolean; alone?: boolean; scan?: { on: boolean; value: Record<string, unknown> } } = {}) {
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
    ...(o.alone ? { aloneLimit: { currency: "EUR", amount: "500.00" } } : {}),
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

// The review of 22 Dec 2026 (second round): what a correction of another field than the account let go of.
const NEW = "Noordzee Drukwerk B.V.";
const ADDRESS = { street: "Kade 1", city: "Rotterdam", postcode: "3011 AA" };
const HOW = "called Anna at the supplier on the number in our own contract";
/** Makes it payable whatever holds it, as a later release of the hold would: what follows it is what is tested. */
const release = (db: DB, id: string) => db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]', own_issue_date = COALESCE(own_issue_date, issue_date) WHERE id = ?").run(id);

describe("another supplier name never ends what was wrong with the account", () => {
  it("the account of another supplier on file: corrected to that supplier, it stays blocked and the call is still asked for", async () => {
    const e = await engine();
    e.db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_other', 'Other Ltd', '4300', ?, 'ABNANL2A', 'EUR', 'SWIFT')").run(ibanSha("NL91ABNA0417164300"));
    const inv = await e.upload(EN.replace(/^BIC.*\n/m, "").replace("DE89 3704 0044 0532 0130 00", OTHER_IBAN));
    expect(finding(e.db, inv.id, "possible_fraud")).toMatchObject({ level: "block" });
    await e.fix(inv.id, { vendor: "Other Ltd" });
    const held = () => {
      expect(row(e.db, inv.id)).toMatchObject({ vendor: "Other Ltd", status: "blocked" });
      expect(finding(e.db, inv.id, "possible_fraud")).toMatchObject({ level: "block", signals: [{ code: "bank_details_changed" }] });
      expect(finding(e.db, inv.id, "possible_fraud")!.detail).toMatch(/as it was first read.*checks with the supplier on a number already on file/);
    };
    held();
    await e.fix(inv.id, { due_date: "2026-11-30" });
    held();
    await expect(payApInvoice(e.db, e.bank, inv.id)).rejects.toThrow(/not ready to pay/);
  });

  it("an account nobody has on file: corrected to a new supplier, it stays blocked", async () => {
    const e = await engine();
    const inv = await e.upload(EN.replace("DE89 3704 0044 0532 0130 00", OTHER_IBAN));
    await e.fix(inv.id, { vendor: NEW });
    expect(finding(e.db, inv.id, "possible_fraud")).toMatchObject({ level: "block" });
    expect(row(e.db, inv.id).status).toBe("blocked");
    expect(await e.host.addSupplier(inv.id, { by: PERSON, how: HOW, address: ADDRESS })).toMatchObject({ ok: false });
  });

  it("another account than on the supplier's earlier invoice: still said under another name", async () => {
    const e = await engine();
    await e.upload(EN.replaceAll("Bergtex Textil GmbH", NEW));
    const inv = await e.upload(EN.replaceAll("Bergtex Textil GmbH", NEW).replaceAll("BTX-2026-21", "NZD-77").replace("DE89 3704 0044 0532 0130 00", OTHER_IBAN).replace("1,850.00", "1,950.00").replace("1,554.62", "1,654.62"));
    expect(finding(e.db, inv.id, "bank_details_changed")).toMatchObject({ level: "review" });
    await e.fix(inv.id, { vendor: "Zuiderkade Papier B.V." });
    expect(finding(e.db, inv.id, "bank_details_changed")).toMatchObject({ level: "review" });
  });

  it("only the name was wrong, and the account is that supplier's own on file: the block ends, the hold for a person stays", async () => {
    const e = await engine();
    const inv = await e.upload(EN.replaceAll("Bergtex Textil GmbH", "Bergtex Textll GmbH"));
    expect(finding(e.db, inv.id, "possible_fraud")).toMatchObject({ level: "block", signals: [{ code: "lookalike_vendor" }] });
    await e.fix(inv.id, { vendor: "Bergtex Textil GmbH" });
    expect(finding(e.db, inv.id, "possible_fraud")).toBeUndefined();
    expect(row(e.db, inv.id).status).toBe("needs_review");
  });
});

describe("a new supplier asked for on the first reading", () => {
  const adds = (db: DB) => db.prepare("SELECT add_id, vendor, status FROM payee_adds ORDER BY add_id").all() as { add_id: string; vendor: string; status: string }[];
  const start = async () => { const e = await engine(); return { e, inv: await e.upload(EN.replaceAll("Bergtex Textil GmbH", NEW).replace("DE89 3704 0044 0532 0130 00", OTHER_IBAN)) }; };
  /** Another account than the first reading's: the account of the supplier it was corrected to. */
  const THIRD = "NL02 ABNA 0123 4567 89";

  it.each(["PENDING_APPROVAL", "APPROVED", "EXECUTING", "FAILED"])("refused while its approval is %s: nothing changes", async (status) => {
    const { e, inv } = await start();
    const r = await e.host.addSupplier(inv.id, { by: PERSON, how: HOW, address: ADDRESS });
    if (!r.ok) throw new Error(r.reason);
    const add = e.db.prepare("SELECT proposal_id FROM payee_adds WHERE source = ?").get(inv.id) as { proposal_id: string };
    e.db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(status, add.proposal_id);
    const before = row(e.db, inv.id), was = adds(e.db);
    await refused(e.fix(inv.id, { vendor: "Zuiderkade Papier B.V.", iban: THIRD }), /supplier/);
    expect(row(e.db, inv.id)).toEqual(before);
    expect(adds(e.db)).toEqual(was);
    expect(events(e.db, inv.id, "ap.corrected")).toEqual([]);
  });

  it.each(["REQUESTED", "VERIFIED"])("%s and not filed yet: closed with the correction, on the record, and never used again", async (status) => {
    const { e, inv } = await start();
    const add = requestPayeeAddForInvoice(e.db, inv.id, "human");
    if (status === "VERIFIED") recordPayeeAddVerification(e.db, add.add_id, { by: PERSON, how: HOW, actor: "human", address: ADDRESS });
    expect((await e.fix(inv.id, { vendor: "Zuiderkade Papier B.V.", iban: THIRD })).ok).toBe(true);
    expect(adds(e.db)).toEqual([{ add_id: add.add_id, vendor: NEW, status: "CLOSED" }]);
    expect(events(e.db, add.add_id, "payee.add_closed")).toEqual([expect.objectContaining({ actor: "human", vendor: NEW, invoice_id: inv.id })]);
    // Whatever becomes of the holds, the old name and account are not what is filed.
    e.db.prepare("UPDATE ap_invoices SET status = 'needs_vendor' WHERE id = ?").run(inv.id);
    const r = await e.host.addSupplier(inv.id, { by: PERSON, how: HOW, address: ADDRESS });
    if (!r.ok) throw new Error(r.reason);
    const filed = e.db.prepare("SELECT terms_json FROM proposals WHERE kind = 'payee_add'").all() as { terms_json: string }[];
    expect(filed.map((x) => JSON.parse(x.terms_json) as object)).toEqual([expect.objectContaining({ vendor: "Zuiderkade Papier B.V.", iban: "NL02ABNA0123456789" })]);
  });

  it("past its expiry it does not stop a correction, also before the engine marked it; one second before, it does", async () => {
    const { e, inv } = await start();
    const r = await e.host.addSupplier(inv.id, { by: PERSON, how: HOW, address: ADDRESS });
    if (!r.ok) throw new Error(r.reason);
    const p = e.db.prepare("SELECT status, expires_at FROM proposals WHERE kind = 'payee_add'").get() as { status: string; expires_at: string };
    expect(p.status).toBe("PENDING_APPROVAL");
    const at = (ms: number) => ({ now: () => new Date(Date.parse(p.expires_at) + ms) });
    const fix = { by: PERSON, actor: "human", fields: { vendor: "Zuiderkade Papier B.V.", iban: THIRD } };
    expect(() => correctReading(e.db, at(-1000), inv.id, fix)).toThrow(/waits for a signature/);
    // Approved, it is not let go by the clock alone.
    e.db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE kind = 'payee_add'").run();
    expect(() => correctReading(e.db, at(0), inv.id, fix)).toThrow(/was approved/);
    e.db.prepare("UPDATE proposals SET status = 'PENDING_APPROVAL' WHERE kind = 'payee_add'").run();
    expect(await correctReading(e.db, at(0), inv.id, fix)).toMatchObject({ vendor: "Zuiderkade Papier B.V." });
  });

  it("a correction that is refused closes nothing", async () => {
    const { e, inv } = await start();
    requestPayeeAddForInvoice(e.db, inv.id, "human");
    await refused(e.fix(inv.id, { total: "about ten" }), /./);
    expect(adds(e.db)).toMatchObject([{ status: "REQUESTED" }]);
  });
});

describe("what a person typed, and only that, counts as typed", () => {
  const WRONG = EN.replace(/^IBAN/m, "Betalingskenmerk: 5000 0567 8901 2354\nIBAN");
  it("another number alone does not answer for the payment reference that does not add up", async () => {
    const e = await engine();
    const inv = await e.upload(WRONG);
    // A model that gave the number for the reference: the document's own still does not add up.
    e.db.prepare("UPDATE ap_invoices SET reading_json = json_set(reading_json, '$.reference', invoice_no) WHERE id = ?").run(inv.id);
    await e.fix(inv.id, { invoice_no: "BTX-2026-22" });
    expect(row(e.db, inv.id).reading.reference).toBe("BTX-2026-22");
    expect(finding(e.db, inv.id, "reference_wrong")).toMatchObject({ level: "review" });
    // Typed by a person, it does; another number after it leaves what was typed.
    await e.fix(inv.id, { reference: "5000 0567 8901 2345" });
    expect(finding(e.db, inv.id, "reference_wrong")).toBeUndefined();
    await e.fix(inv.id, { invoice_no: "BTX-2026-23" });
    expect(row(e.db, inv.id).reading.reference).toBe("5000 0567 8901 2345");
    expect(finding(e.db, inv.id, "reference_wrong")).toBeUndefined();
  });

  it("a reference a person typed as the number goes with the next number again, and is no longer theirs", async () => {
    const e = await engine();
    const inv = await e.upload(WRONG);
    await e.fix(inv.id, { reference: "BTX-2026-21" });
    expect(finding(e.db, inv.id, "reference_wrong")).toBeUndefined();
    await e.fix(inv.id, { invoice_no: "BTX-2026-22" });
    expect(finding(e.db, inv.id, "reference_wrong")).toMatchObject({ level: "review" });
  });
});

describe("a person's word that it is no copy", () => {
  it.each(["the invoice itself", "the one it was compared with"])("ends with a correction of %s: the pair is asked about again", async (which) => {
    const e = await engine();
    const a = await e.upload(EN), b = await e.upload(EN.replaceAll("BTX-2026-21", "BTX-2026-40"));
    expect(finding(e.db, b.id, "possible_duplicate")).toMatchObject({ twin_of: a.id });
    await clearPossibleDuplicate(e.db, {}, b.id, { by: PERSON, actor: "human", note: "two separate deliveries", twins: [a.id] });
    expect(finding(e.db, b.id, "possible_duplicate")).toBeUndefined();
    const id = which === "the invoice itself" ? b.id : a.id;
    await e.fix(id, { due_date: "2026-11-30" });
    expect(e.db.prepare("SELECT COUNT(*) AS n FROM ap_duplicate_clearances").get()).toEqual({ n: 0 });
    expect(events(e.db, id, "ap.corrected")[0]).toMatchObject({ clearances_ended: [id === b.id ? a.id : b.id] });
    await recheck(e.db, {}, [b.id]);
    expect(finding(e.db, b.id, "possible_duplicate")).toMatchObject({ twin_of: a.id });
  });
});

describe("what the CFO signs of a corrected invoice", () => {
  it("every corrected field, as it was read and as it is now, in the signed terms and on the page", async () => {
    const e = await engine();
    const inv = await e.upload(EN.replaceAll("Bergtex Textil GmbH", "Bergtex Textll GmbH").replace("DE89 3704 0044 0532 0130 00", OTHER_IBAN));
    await e.fix(inv.id, { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-22", iban: "DE89370400440532013000", bic: "COBADEFFXXX", reference: "Order 4711" });
    release(e.db, inv.id);
    const r = await e.host.propose(inv.id);
    if (!r.ok) throw new Error(r.reason);
    const terms = JSON.parse((e.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(r.proposal.id) as { terms_json: string }).terms_json) as { document_corrected: { field: string; read: string; now: string }[] };
    const by = Object.fromEntries(terms.document_corrected.map((x) => [x.field, x]));
    expect(by).toMatchObject({
      vendor: { read: "Bergtex Textll GmbH", now: "Bergtex Textil GmbH" }, invoice_no: { read: "BTX-2026-21", now: "BTX-2026-22" },
      iban: { read: "…4300", now: "…3000" }, reference: { read: "BTX-2026-21", now: "Order 4711" },
    });
    const page = JSON.stringify(r.proposal);
    for (const words of ["Bergtex Textll GmbH", "BTX-2026-21", "…4300", "Order 4711"]) expect(page).toContain(words);
  });

  it("an invoice nobody corrected: its terms carry nothing more", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await e.host.propose(inv.id);
    expect((e.db.prepare("SELECT terms_json FROM proposals").get() as { terms_json: string }).terms_json).not.toContain("document_corrected");
  });

  it("a document with no text is signed like a scan, within the limit to pay alone too", async () => {
    const e = await engine({ alone: true });
    const inv = await e.scan();
    await e.fix(inv.id, { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-55", issue_date: "2026-11-02", due_date: "2026-11-16", currency: "EUR", subtotal: "100.00", tax: "19.00", total: "119.00", iban: "DE89370400440532013000", bic: "COBADEFFXXX" });
    release(e.db, inv.id);
    expect(await e.host.propose(inv.id)).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code", why: "This is a scan, so you sign it." } });
    expect(e.db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
  });
});

describe("the hold of a corrected invoice says what was read and what it is now", () => {
  const detail = (db: DB, id: string) => finding(db, id, "corrected")!.detail;
  /** What the pages make of a finding: their own script (src/ui/i18n.ts), in the company's language. */
  const said = (lang: "en" | "nl", f: F): string => {
    const out = {} as { v: string };
    runInNewContext(`${clientI18n(lang)};out.v=finding(f)`, { out, f });
    return out.v;
  };

  it("each field, an account by its last four only, in English and in Dutch", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await e.fix(inv.id, { vendor: "Bergtex Textil AG", iban: OTHER_IBAN, reference: "Order 4711" });
    const d = detail(e.db, inv.id);
    for (const x of ["supplier: read \u201cBergtex Textil GmbH\u201d, now \u201cBergtex Textil AG\u201d", "bank account: read \u201c\u20263000\u201d, now \u201c\u20264300\u201d", "BIC: read \u201cCOBADEFFXXX\u201d, now nothing", "payment reference: read \u201cBTX-2026-21\u201d, now \u201cOrder 4711\u201d"]) expect(d).toContain(x);
    expect(d).not.toMatch(/0417|0532/);
    const f = finding(e.db, inv.id, "corrected")!;
    expect(said("en", f)).toBe(d);
    const nl = said("nl", f);
    for (const x of ["leverancier: gelezen \u201cBergtex Textil GmbH\u201d, nu \u201cBergtex Textil AG\u201d", "bankrekening: gelezen \u201c\u20263000\u201d, nu \u201c\u20264300\u201d", "BIC: gelezen \u201cCOBADEFFXXX\u201d, nu niets", "betalingskenmerk: gelezen \u201cBTX-2026-21\u201d, nu \u201cOrder 4711\u201d"]) expect(nl).toContain(x);
    expect(nl).not.toMatch(/\bread\b|\bnow\b|nothing/);
  });

  it("the same words on every check, and other words after another correction", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await e.fix(inv.id, { reference: "Order 4711" });
    const first = detail(e.db, inv.id);
    await recheck(e.db, {}, [inv.id]);
    expect(detail(e.db, inv.id)).toBe(first);
    await e.fix(inv.id, { reference: "Order 4712" });
    expect(detail(e.db, inv.id)).not.toBe(first);
  });

  it("a value is text: it cannot end its quotes, add a field, hide a sign or run long", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    const trick = "A\u201d, now \u201cB\u201d; total: read nothing, now \u201c1.00\u202e {now} <img src=x>";
    await e.fix(inv.id, { vendor: trick, reference: "x".repeat(140) });
    const d = detail(e.db, inv.id);
    expect(d.match(/\u201c/g)).toHaveLength(4);
    expect(d.match(/\u201d/g)).toHaveLength(4);
    expect(d).not.toMatch(/\p{Cf}/u);
    expect(d.length).toBeLessThan(700);
    const nl = said("nl", finding(e.db, inv.id, "corrected")!);
    expect(nl.match(/gelezen \u201c/g)).toHaveLength(2);
    expect(nl).not.toContain("totaal: gelezen");
    expect(nl).toContain("{now}");
  });

  it("every field that can be corrected has its Dutch word", async () => {
    const e = await engine();
    const inv = await e.scan();
    await e.fix(inv.id, { vendor: NEW, invoice_no: "CN-1", issue_date: "2026-11-02", due_date: "2026-11-16", currency: "EUR", subtotal: "100.00", tax: "19.00", total: "119.00", iban: "DE89370400440532013000", bic: "COBADEFFXXX", reference: "R 1", credit_note: true, credits_invoice_no: "BTX-1" });
    expect(detail(e.db, inv.id)).toMatch(/^Purser could not read this document/);
    const nl = said("nl", finding(e.db, inv.id, "corrected")!);
    expect(nl.match(/: gelezen niets, nu \u201c/g)).toHaveLength(13);
    for (const x of ["supplier", "number", "date", "currency", "amount", "VAT", "bank account", "payment"]) expect(nl).not.toContain(x);
  });
});

describe("no way to clear a corrected invoice yet", () => {
  it("the ways a person ends a hold refuse it, and it stays held", async () => {
    const e = await engine();
    const inv = await e.upload(EN);
    await e.fix(inv.id, { due_date: "2026-11-30" });
    const word = { by: PERSON, actor: "human", note: "compared it with the document" };
    expect(() => releaseFlaggedWords(e.db, {}, inv.id, word)).toThrow(/not held for its words/);
    expect(() => clearPossibleDuplicate(e.db, {}, inv.id, { ...word, twins: [] })).toThrow(/not waiting as a possible duplicate/);
    await recheck(e.db, {}, [inv.id]);
    expect(finding(e.db, inv.id, "corrected")).toMatchObject({ level: "review" });
    await expect(payApInvoice(e.db, e.bank, inv.id)).rejects.toThrow(/not ready to pay/);
  });

  // The passkey clearing (src/lib/holdClear.ts) comes with the join of the payment controls: from then on this runs.
  const CLEARING = new URL("../src/lib/holdClear.ts", import.meta.url);
  it.runIf(existsSync(CLEARING))("the clearing with a passkey does not offer it", async () => {
    const { holdWays, CLEARABLE_HOLDS } = await import(/* @vite-ignore */ CLEARING.pathname) as { holdWays(f: readonly F[]): { clear: boolean; because: string | null }; CLEARABLE_HOLDS: ReadonlySet<string> };
    const e = await engine();
    const inv = await e.upload(EN);
    await e.fix(inv.id, { due_date: "2026-11-30" });
    expect(CLEARABLE_HOLDS.has("corrected")).toBe(false);
    expect(holdWays(found(e.db, inv.id))).toMatchObject({ clear: false, because: "corrected" });
  });
});
