// Five checks against invoice fraud that code runs on every bill (24 Dec 2026; src/ap/fraudChecks.ts, src/ap/fraudFacts.ts,
// docs/security/fraud-defense.md "5b. Five more signs that hold a bill"): a rejected bill under a new number, an offer or
// pro forma, a bill its supplier credited, an account another supplier denied, and a very old bill. Refusals first, then
// the honest bills that stay as they were, then the way out: an owner's look, and after it always a signature. Made-up
// suppliers, published test IBANs, no network, no model.
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { codeFindings, FINDING_CODES, statusOf, type HistoryInvoice, type InvoiceCase } from "../src/ap/checkerCore.js";
import { useDocStore } from "../src/ap/docStore.js";
import { FRAUD_CODES, offerLine } from "../src/ap/fraudChecks.js";
import { fraudFacts } from "../src/ap/fraudFacts.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons, recheck } from "../src/ap/inbox.js";
import { rejectApInvoice } from "../src/ap/pay.js";
import { parseApFallback } from "../src/ap/reading.js";
import { apInvoice } from "../src/ap/store.js";
import { AWX_JS } from "../cloud/src/awxActUi.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { CLEARABLE_HOLDS, holdWays } from "../src/lib/holdClear.js";
import { ensureCallbackTables } from "../src/policy/callbackVerify.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { EN, NL } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const ON_FILE = "DE89370400440532013000", OTHER = "DE02120300000000202051";
const OURS: ReadonlySet<string> = new Set(FRAUD_CODES);

// ── One bill as plain data ──

const caseOf = (text: string, over: Partial<InvoiceCase> = {}, invoice: Partial<InvoiceCase["invoice"]> = {}): InvoiceCase => ({
  invoice: { id: null, reading: parseApFallback(text), text, receivedAt: null, accountSha256: null, ...invoice },
  company: { name: "Northwind Outdoor (test)" },
  policy: { aloneLimit: { currency: "EUR", amount: "5000.00" }, cashFloors: {}, payees: { allowed: [], blocked: [] }, currencies: ["EUR"] },
  suppliers: [{ id: "ben_1", name: "Bergtex Textil GmbH", last4: "3000", bic: "COBADEFFXXX", currency: "EUR", accountSha256: ibanSha(ON_FILE) }],
  history: [], alreadyInLedger: null, supplierRequest: null, clearedTwins: [], expected: null, today: "2026-11-12", ...over,
});
const known = (text: string, over: Partial<InvoiceCase> = {}, invoice: Partial<InvoiceCase["invoice"]> = {}) => caseOf(text, over, { accountSha256: ibanSha(ON_FILE), ...invoice });
const ours = (c: InvoiceCase) => codeFindings(c).filter((f) => OURS.has(f.code));
const past = (over: Partial<HistoryInvoice> = {}): HistoryInvoice => ({
  id: "AP-0012", vendor: "Bergtex Textil GmbH", invoiceNo: "BTX-2026-19", total: "1850.00", currency: "EUR", issueDate: "2026-10-23", receivedAt: "2026-10-24T09:00:00.000Z",
  state: "rejected", accountKey: ON_FILE, blockedAsDuplicate: false, rejectedWhy: null, ...over,
});

describe("1. a rejected bill that comes back under a new number", () => {
  it("is held, naming the first one", () => {
    const f = codeFindings(known(EN, { history: [past()] }));
    expect(f).toEqual([{ code: "rejected_renumbered", level: "review", of: "AP-0012",
      detail: "AP-0012 from Bergtex Textil GmbH, for the same amount, was rejected by a person. This one has another number. A person decides whether it is a new bill." }]);
    expect(statusOf(f)).toBe("needs_review");
  });
  it("is held when only the account is the same, under another name", () => {
    expect(ours(known(EN, { history: [past({ vendor: "Weber Handel GmbH" })] })).map((f) => f.code)).toEqual(["rejected_renumbered"]);
  });
  it("is held at 45 days, and when the rejected one printed no date that can be read", () => {
    expect(ours(known(EN, { history: [past({ issueDate: "2026-09-18", receivedAt: "2026-09-18T09:00:00.000Z" })] }))).toHaveLength(1);
    expect(ours(known(EN, { history: [past({ issueDate: "" })] }))).toHaveLength(1);
  });
  it.each<[string, Partial<HistoryInvoice>]>([
    ["another total", { total: "1850.01" }], ["46 days apart", { issueDate: "2026-09-17", receivedAt: "2026-09-17T09:00:00.000Z" }], ["another currency", { currency: "USD" }],
    ["a credit note", { creditNote: true }], ["one not rejected but blocked", { state: "blocked" }], ["another supplier and account", { vendor: "Weber Handel GmbH", accountKey: OTHER }],
  ])("not for %s", (_what, over) => expect(ours(known(EN, { history: [past(over)] }))).toEqual([]));
  it("not when the two print different months, nor when the first was rejected as the copy of this very one", () => {
    expect(ours(known(`${EN}\nStorage November 2026`, { history: [past({ period: ["2026-10"] })] }))).toEqual([]);
    expect(ours(known(EN, { history: [past({ rejectedCopyOf: ["AP-0011"] })] }, { id: "AP-0011", receivedAt: "2026-11-12T09:00:00.000Z" }))).toEqual([]);
  });
  it("not for one that came in after this one", () => {
    expect(ours(known(EN, { history: [past({ receivedAt: "2026-11-13T09:00:00.000Z" })] }, { id: "AP-0011", receivedAt: "2026-11-12T09:00:00.000Z" }))).toEqual([]);
  });
  it("gives no second reason beside a duplicate, or beside the same number rejected before", () => {
    const paid = past({ id: "AP-0009", invoiceNo: "BTX-2026-21", state: "paid" });
    expect(ours(known(EN, { history: [paid, past()] }))).toEqual([]);
    expect(codeFindings(known(EN, { history: [past({ id: "AP-0010", invoiceNo: "BTX-2026-21" }), past()] })).map((f) => f.code)).toEqual(["rejected_before"]);
  });
});

const with_ = (line: string) => EN.replace("Subtotal", `${line}\nSubtotal`);
const OFFERS: [line: string, quoted?: string][] = [
  ["PRO FORMA FACTUUR"], ["Pro-forma invoice PF-22"], ["Proformafactuur nr. 2026-3"], ["FACTURE PRO FORMA"], ["Pro forma"],
  ["Dit is geen factuur maar een aanbod"], ["Dit is een vrijblijvend aanbod"], ["Door betaling accepteert u dit aanbod"], ["U bent niet verplicht dit bedrag te betalen"],
  ["By paying you accept this listing for one year"], ["This is not a bill. This is a solicitation"], ["Dies ist ein Angebot, keine Rechnung"], ["This document is not an invoice"],
  // Broken over two lines, as a narrow column prints it.
  ["Small print: this is\nnot an invoice, and nothing is owed", "Small print: this is not an invoice, and nothing is owed"],
];
const LOOKALIKES = [
  "Volgens onze offerte 2026-113", "Offerte: Q-2231", "Conform pro forma PF-88", "As per our quotation Q-22", "Door betaling gaat u akkoord met onze algemene voorwaarden",
  "Heeft u geen factuur ontvangen? Bel ons", "Advance paid on proforma invoice PF-26-0910", "Bekijk ook onze aanbieding", "If this is not an invoice you expected, call us",
  "By paying this invoice you accept our terms", "Anticipo pagado con la factura proforma PF-26-0910", "Pro forma: PF-88", "If you think that this is not an invoice for you, call us",
  "Payment is due within 30 days. Company registration number 12345678", "Offerte",
];

describe("2. an offer or pro forma dressed as an invoice", () => {
  it.each(OFFERS)("holds %j, quoting the line", (line, quoted) => {
    const f = ours(known(with_(line)));
    expect(f).toMatchObject([{ code: "offer_not_invoice", level: "review" }]);
    expect(f[0]!.detail).toContain(`an offer or a pro forma, not an invoice: "${quoted ?? line}". Nothing has to be paid on it.`);
  });
  it("holds a document whose only title is an offer, also with an invoice number on it", () => {
    for (const title of ["OFFERTE", "Quotation", "Angebot", "AANBIEDING"]) {
      expect(offerLine(NL.replace("\nFactuur\n", `\n${title}\n`)), title).toBe(title);
      expect(offerLine(`Register Online B.V.\n${title}\nBedrag 495,00`), title).toBe(title);
    }
  });
  it("holds \"Pro forma PF-88\" as a title; under a real invoice's own title it is a reference", () => {
    expect(offerLine(NL.replace("\nFactuur\n", "\nPro forma PF-88\n"))).toBe("Pro forma PF-88");
    expect(offerLine(NL.replace("Subtotaal", "Pro forma PF-88\nSubtotaal"))).toBeNull();
  });
  it("whatever a model labelled it: code reads the document's own words", () => {
    expect(offerLine(with_("Dit is g\u200been factuur"))).toBe("Dit is geen factuur");
  });
  it.each(LOOKALIKES)("leaves %j alone on a real invoice", (line) => {
    expect(ours(known(with_(line)))).toEqual([]);
    expect(offerLine(NL.replace("Subtotaal", `${line}\nSubtotaal`))).toBeNull();
  });
  it("leaves a real invoice alone that has a column called Offerte and no title of its own", () => {
    expect(offerLine(NL.replace("\nFactuur\n", "\n").replace("Subtotaal", "Omschrijving\nOfferte\nBedrag\nSubtotaal"))).toBeNull();
  });
  it("answers at once on a document made to be slow", () => {
    const t = Date.now();
    for (const x of ["by paying ".repeat(20_000), `pro forma ${"1".repeat(200_000)}x`, "dit is een ".repeat(20_000), `${"\n".repeat(50_000)}if this is `.repeat(2)]) offerLine(x);
    expect(Date.now() - t).toBeLessThan(5_000);
  });
});

describe("3. a bill its supplier credited", () => {
  it("is held, with the note and its amount, and what carrying on means; the total stays as it is", () => {
    const c = known(EN, { known: { credits: [{ id: "AP-0031", currency: "EUR", total: "500.00" }], denials: [] } });
    expect(codeFindings(c)).toEqual([{ code: "credited_by_note", level: "review", of: "AP-0031",
      detail: "Credit note AP-0031 (EUR 500.00) from this supplier names this bill. Check how much is still owed before you pay: carrying on pays the full EUR 1,850.00." }]);
    expect(c.invoice.reading.total).toBe("1850.00");
  });
});

describe("4. an account another supplier said is not theirs", () => {
  const denied = { credits: [], denials: [{ task: "CB-0004", supplier: "Weber Handel GmbH" }] };
  it("is held, naming the call-back", () => {
    const f = ours(caseOf(EN, { known: denied }, { accountSha256: ibanSha(OTHER) }));
    expect(f).toEqual([{ code: "account_denied_before", level: "review",
      detail: "Weber Handel GmbH said on a call-back (CB-0004) that this bank account is not theirs. It is now on a bill from Bergtex Textil GmbH. This is a strong sign of fraud." }]);
  });
  it("not once that account is on file for this supplier: a person called and the CFO signed", () => {
    expect(ours(known(EN, { known: denied }))).toEqual([]);
    expect(ours(known(EN, { known: denied, suppliers: [{ id: "b", name: "Weber Handel GmbH", last4: "3000", bic: "", currency: "EUR", accountSha256: ibanSha(ON_FILE) }] })).map((f) => f.code)).toEqual(["account_denied_before"]);
  });
});

describe("5. a very old bill", () => {
  const says = "This bill is dated 2 November 2026, more than half a year before it came in. It may have been paid before. Check your bank.";
  it("is held from the 181st day, and not on the 180th", () => {
    expect(ours(known(EN, { today: "2027-05-02" }))).toEqual([{ code: "old_invoice", level: "review", detail: says }]);
    expect(ours(known(EN, { today: "2027-05-01" }))).toEqual([]);
  });
  it("is measured from the day it came in: the same words a week later, and a bill that waits here never becomes old", () => {
    const at = (receivedAt: string, today: string) => ours(known(EN, { today }, { id: "AP-0001", receivedAt })).map((f) => f.detail);
    expect(at("2027-05-02T09:00:00.000Z", "2027-05-09")).toEqual([says]);
    expect(at("2026-11-12T09:00:00.000Z", "2027-06-20")).toEqual([]);
    // Read for the first time only now, though it came in then.
    expect(ours(known(EN, { today: "2027-06-20" }, { id: "AP-0001", receivedAt: null, firstReceivedAt: "2026-11-12T09:00:00.000Z" }))).toEqual([]);
  });
  it("not for a date in the future, no date, or one that cannot be read", () => {
    expect(ours(known(EN, { today: "2026-01-01" }))).toEqual([]);
    for (const d of ["", "31 February 2026"]) expect(ours(known(EN.replace("2 November 2026", d), { today: "2027-06-20" }))).toEqual([]);
  });
  it("a newer date that only a model read does not hide the one the document prints", () => {
    expect(ours(known(EN, { today: "2027-06-20" }, { reading: { ...parseApFallback(EN), issue_date: "2027-06-01" } })).map((f) => f.detail)).toEqual([says]);
  });
});

describe("the five as holds", () => {
  it("each only holds, can be answered by an owner's look, and is told in both languages", () => {
    expect([...FRAUD_CODES].sort()).toEqual(["account_denied_before", "credited_by_note", "offer_not_invoice", "old_invoice", "rejected_renumbered"]);
    for (const code of FRAUD_CODES) {
      expect(CLEARABLE_HOLDS.has(code), code).toBe(true);
      expect(holdWays([{ code, level: "review", detail: code }]), code).toMatchObject({ clear: true });
      // Beside a changed account the way out stays the call-back.
      expect(holdWays([{ code, level: "review", detail: code }, { code: "possible_fraud", level: "block", detail: "x" }]), code).toMatchObject({ clear: false, next: "callback" });
      for (const lang of ["en", "nl"] as const) expect((MESSAGES[lang] as Record<string, string>)[`finding.${code}`], `${lang} ${code}`).toBeTruthy();
      expect(FINDING_CODES as readonly string[], code).not.toContain(code);
    }
  });
  it("the plain invoices have none of them", () => {
    for (const text of [EN, NL]) expect(ours(caseOf(text))).toEqual([]);
  });
  it("the new-supplier card asks who ordered it before it asks for the call-back, in both languages", () => {
    const ledes = [...AWX_JS.matchAll(/sup_lede:'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!);
    expect(ledes).toHaveLength(2);
    expect(ledes[0]).toMatch(/^Did your company order this, and who did\? Ask that person first\. .*You need a phone number of this supplier that is not from the invoice/);
    expect(ledes[1]).toMatch(/^Heeft uw bedrijf dit besteld, en wie dan\? Vraag het die persoon eerst\. .*U hebt een telefoonnummer van deze leverancier nodig dat niet uit de factuur/);
  });
});

// ── In the company's own ledger ──

const SMALL = EN.replace("1,554.62", "100.00").replace("295.38", "19.00").replace("1,850.00", "119.00");
const as = (text: string, no: string, date = "2 November 2026") => text.replaceAll("BTX-2026-21", no).replace("2 November 2026", date);
const NOTE = (credits: string, o: { vendor?: string; currency?: string } = {}) =>
  [o.vendor ?? "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "CREDIT NOTE", ...(credits ? [`For invoice ${credits}`] : []), "Credit note number: CN-2026-004", "Invoice date: 5 November 2026", `Total credit ${o.currency ?? "EUR"} 50.00`].join("\n");

async function engine() {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const clock = { t: Date.parse("2026-11-12T10:00:00Z") };
  const now = () => new Date(clock.t += 1000);
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now,
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Signs Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "500.00" },
  } as never);
  await host.seed();
  const upload = async (text: string) => (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!.id;
  const clear = (id: string) => clearReasons(db, { now }, id, { by: "u_owner1", actor: "human", note: "compared it with our order", hold_sha256: holdAsked(apInvoice(db, id)!).hold_sha256 });
  return { db, host, upload, clear, now, clock };
}
const held = (db: DB, id: string) => { const i = apInvoice(db, id)!; return [i.status, i.findings.filter((f) => f.level === "review").map((f) => f.code)]; };
const sent = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;
const denial = (db: DB, o: { vendor?: string; outcome?: string; iban?: string; status?: string } = {}) => {
  ensureCallbackTables(db);
  db.prepare("INSERT OR IGNORE INTO supplier_contacts (contact_id, vendor, kind, value, value_norm, source, added_by, added_at, status) VALUES ('SC-1', 'Weber Handel GmbH', 'phone', '+49 30 000000', '4930000000', 'contract', 'human', '2026-11-01', 'ACTIVE')").run();
  db.prepare("INSERT INTO callback_tasks (task_id, vendor, account_sha256, account_last4, change_ref, requested_at, contact_id, opened_by, opened_at, status, outcome) VALUES ('CB-0004', ?, ?, '2051', 'AP-0001', '2026-11-01', 'SC-1', 'human', '2026-11-01', ?, ?)")
    .run(o.vendor ?? "Weber Handel GmbH", ibanSha(o.iban ?? OTHER), o.status ?? "FAILED", o.outcome ?? "DENIED_BY_SUPPLIER");
};

describe("in the ledger", { timeout: 60_000 }, () => {
  it("a renumbered copy of a rejected bill waits, is told in the bill's reasons, and once an owner looked it still takes a signature", async () => {
    const e = await engine();
    const first = await e.upload(SMALL);
    await rejectApInvoice(e.db, first, "we never ordered this", {}, e.now());
    const second = await e.upload(as(SMALL, "BTX-2026-40", "10 November 2026"));
    expect(held(e.db, second)).toEqual(["needs_review", ["rejected_renumbered"]]);
    expect(await e.host.propose(second)).toMatchObject({ ok: false });
    expect(e.host.invoice(second)!.findings).toMatchObject([{ code: "rejected_renumbered", earlier: { id: first } }]);
    expect((await e.clear(second)).cleared).toBe(true);
    // Another look, a week later: the words are the same, so the owner's answer stands.
    e.clock.t += 7 * 86_400_000;
    await recheck(e.db, { now: e.now }, [second]);
    expect(held(e.db, second)).toEqual(["ready", []]);
    const r = await e.host.propose(second);
    expect(r).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code" } });
    expect(r).not.toHaveProperty("alone");
    expect(sent(e.db)).toBe(0);
  });

  it("one that was here already is held on its second look, after the first was rejected", async () => {
    const e = await engine();
    const first = await e.upload(SMALL), second = await e.upload(as(SMALL, "BTX-2026-40"));
    expect(held(e.db, second)).toEqual(["needs_review", ["possible_duplicate"]]);
    await rejectApInvoice(e.db, first, "a forged bill", {}, e.now());
    await recheck(e.db, { now: e.now }, [second]);
    expect(held(e.db, second)).toEqual(["needs_review", ["rejected_renumbered"]]);
  });

  it("the credit note first: its bill is held on arrival, also with the number written another way, and its total is not touched", async () => {
    const e = await engine();
    const note = await e.upload(NOTE("BTX/2026/21"));
    expect(apInvoice(e.db, note)).toMatchObject({ doc_kind: "credit_note", credits_no: "BTX/2026/21" });
    const id = await e.upload(SMALL);
    expect(held(e.db, id)).toEqual(["needs_review", ["credited_by_note"]]);
    expect(apInvoice(e.db, id)).toMatchObject({ total: "119.00", findings: [{ of: note }] });
    expect(held(e.db, await e.upload(as(SMALL, "BTX-2026-77").replace("100.00", "200.00").replace("119.00", "219.00")))).toEqual(["ready", []]);
  });

  it("the bill first: ready until its credit note comes, then held at once; carrying on pays the full amount with a signature", async () => {
    const e = await engine();
    const id = await e.upload(SMALL), other = await e.upload(as(SMALL, "BTX-2026-77").replace("100.00", "200.00").replace("119.00", "219.00"));
    expect(held(e.db, id)).toEqual(["ready", []]);
    await e.upload(NOTE("BTX-2026-21"));
    expect(held(e.db, id)).toEqual(["needs_review", ["credited_by_note"]]);
    expect(held(e.db, other)).toEqual(["ready", []]);
    expect(await e.host.propose(id)).toMatchObject({ ok: false });
    expect((await e.clear(id)).cleared).toBe(true);
    expect(await e.host.propose(id)).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
    expect(sent(e.db)).toBe(0);
  });

  it.each([["another supplier", NOTE("BTX-2026-21", { vendor: "Weber Handel GmbH" })], ["another currency", NOTE("BTX-2026-21", { currency: "USD" })], ["another number", NOTE("BTX-2026-22")], ["no number", NOTE("")]])
  ("a credit note of %s holds nothing", async (_what, note) => {
    const e = await engine();
    const id = await e.upload(SMALL);
    expect(apInvoice(e.db, await e.upload(note))!.doc_kind).toBe("credit_note");
    await recheck(e.db, { now: e.now }, [id]);
    expect(held(e.db, id)).toEqual(["ready", []]);
  });

  it("a credit note a person rejected holds nothing", async () => {
    const e = await engine();
    await rejectApInvoice(e.db, await e.upload(NOTE("BTX-2026-21")), "not from this supplier", {}, e.now());
    expect(held(e.db, await e.upload(SMALL))).toEqual(["ready", []]);
  });

  it("a denied account on another supplier's bill: held, and clearing it opens only the new-supplier step", async () => {
    const e = await engine();
    denial(e.db);
    const id = await e.upload(SMALL.replace("Bergtex Textil GmbH", "Faber Stoffe GmbH").replace("DE89 3704 0044 0532 0130 00", "de02 1203 0000 0000 2020 51").replace("COBADEFFXXX", "BYLADEM1001"));
    expect(held(e.db, id)).toEqual(["needs_review", ["account_denied_before"]]);
    expect(apInvoice(e.db, id)!.findings.find((f) => f.code === "account_denied_before")!.detail).toContain("Weber Handel GmbH said on a call-back (CB-0004)");
    expect((await e.clear(id)).cleared).toBe(true);
    expect(apInvoice(e.db, id)!.status).toBe("needs_vendor");
    expect(await e.host.propose(id)).toMatchObject({ ok: false });
    expect(sent(e.db)).toBe(0);
  });

  it("only a denial counts: not details that differ, no answer, an open task, or the same supplier's own (its own rule stands)", () => {
    const facts = (o?: Parameters<typeof denial>[1]) => { const db = openDb(":memory:"); if (o) denial(db, o); return fraudFacts(db, { ...parseApFallback(EN), vendor: "Faber Stoffe GmbH" }, ibanSha(OTHER), null).denials; };
    expect(facts({})).toEqual([{ task: "CB-0004", supplier: "Weber Handel GmbH" }]);
    for (const o of [{ outcome: "DETAILS_DIFFER" }, { outcome: "NO_ANSWER" }, { status: "OPEN" }, { vendor: "Faber Stoffe" }, { iban: ON_FILE }]) expect(facts(o), JSON.stringify(o)).toEqual([]);
    // A ledger without the call-back's tables: nothing found, and nothing breaks.
    const bare = openDb(":memory:");
    bare.exec("DROP TABLE IF EXISTS callback_tasks");
    expect(fraudFacts(bare, parseApFallback(EN), ibanSha(OTHER), null)).toEqual({ credits: [], denials: [] });
  });

  it("a very old bill waits, and an owner's answer still stands a week later", async () => {
    const e = await engine();
    const id = await e.upload(as(SMALL, "BTX-2025-90", "2 January 2026"));
    expect(held(e.db, id)).toEqual(["needs_review", ["old_invoice"]]);
    expect((await e.clear(id)).cleared).toBe(true);
    e.clock.t += 7 * 86_400_000;
    await recheck(e.db, { now: e.now }, [id]);
    expect(held(e.db, id)).toEqual(["ready", []]);
  });
});
