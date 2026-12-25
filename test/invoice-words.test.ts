// 24 Dec 2026, a pilot firm's own invoices: a real reminder, credit note or receipt is never payable, not when it is
// filed, not when it is checked again and not after an owner released something else on it; an ordinary invoice that only
// mentions one ("bij te late betaling sturen wij een herinnering") waits for a person, who can end that with their passkey.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { classifyFallback, ruleSignals } from "../src/ap/classify.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons, correctReading, ingestDocument, recheck, releaseDirectDebit, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { CLEARED_FINDING, holdWays } from "../src/lib/holdClear.js";
import { latestNotice } from "../src/policy/debitHold.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";

const now = new Date("2026-11-04T10:00:00Z");
/** A model that gives the document this label, and reads what the document's own lines say. */
const says = (kind: string): Asker => ({
  ask: async (a, fallback) => {
    if (a.role === "classify") return { value: { kind }, source: "claude", model: "claude-haiku-5-5" };
    if (a.role === "act") return { value: fallback(), source: "claude", model: "claude-sonnet-5-5" };
    return { value: fallback(), source: "fallback", model: null, note: "no key" };
  },
} as Asker);

let dir: string, db: DB, awx: FakeAirwallex, deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-words-"));
  db = openDb(":memory:");
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: says("invoice"), now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = async (text: string, kind = "invoice") => {
  const out = await ingestDocument(db, { ...deps, reader: says(kind) }, { bytes: await pdfOf(text), filename: "x.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return apInvoice(db, out.invoice.id)!;
};
const at = (id: string) => apInvoice(db, id)!;
const held = (id: string) => at(id).findings.filter((f) => f.level === "review").map((f) => f.code);
const proposals = () => (db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment')").get() as { n: number }).n;

const REMINDER = EN.replace("INVOICE BTX-2026-21", "PAYMENT REMINDER\nInvoice no: BTX-2026-21");
const CREDIT = EN.replace("INVOICE BTX-2026-21", "CREDIT NOTE BTX-2026-21");

describe("a real reminder or credit note stays unpayable", () => {
  it.each([["the model says so", "reminder"], ["the model says invoice", "invoice"]])("a reminder checked again is not ready, %s", async (_how, kind) => {
    const inv = await file(REMINDER, kind);
    expect(inv.status).toBe("needs_review");
    for (let i = 0; i < 2; i++) {
      await recheck(db, deps, [inv.id]);
      expect(at(inv.id).status).toBe("needs_review");
      expect(held(inv.id)).toContain("reminder");
      await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/not ready to pay|reminder/);
    }
    expect(proposals()).toBe(0);
  });

  it("a reminder whose supplier collects it stays held after the owner released only the collection", async () => {
    const inv = await file(`${REMINDER}\nThe amount will be collected by direct debit from your account.`, "reminder");
    expect(held(inv.id)).toEqual(expect.arrayContaining(["direct_debit", "reminder"]));
    await releaseDirectDebit(db, deps, inv.id, { by: "Owner", note: "we agreed to pay this one ourselves", actor: "human", notice: latestNotice(db, inv.id) });
    expect(at(inv.id).status).toBe("needs_review");
    expect(held(inv.id)).toContain("reminder");
    await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/not ready to pay|reminder/);
    expect(proposals()).toBe(0);
  });

  it("a reminder that was a copy of an invoice is held again once that invoice is gone", async () => {
    const first = await file(EN), rem = await file(REMINDER, "reminder");
    expect(first.status).toBe("ready");
    expect(rem.status).toBe("blocked");
    db.prepare("UPDATE ap_invoices SET vendor = 'Another GmbH', invoice_no = 'ZZ-1', total = '1.00', reading_json = json_set(reading_json, '$.vendor', 'Another GmbH', '$.invoice_no', 'ZZ-1', '$.total', '1.00', '$.iban', '') WHERE id = ?").run(first.id);
    await recheck(db, deps, [rem.id]);
    expect(at(rem.id).status).toBe("needs_review");
    expect(held(rem.id)).toContain("reminder");
  });

  it("a credit note checked again is not ready", async () => {
    const inv = await file(CREDIT);
    await recheck(db, deps, [inv.id]);
    expect(at(inv.id)).toMatchObject({ status: "needs_review", doc_kind: "credit_note" });
    expect(held(inv.id)).toContain("credit_note");
  });

  it("the payment refuses a reminder, and anything still held, even when its row says ready", async () => {
    const rem = await file(REMINDER, "reminder");
    db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]' WHERE id = ?").run(rem.id);
    await expect(payApInvoice(db, awx, rem.id, now)).rejects.toThrow(/reminder/);
    const inv = await file(EN.replaceAll("BTX-2026-21", "BTX-2026-33").replace("2 November", "3 March").replace("16 November", "17 March"));
    for (const level of ["review", "block", "wait"]) {
      db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = ? WHERE id = ?").run(JSON.stringify([{ code: "ambiguous_total", level, detail: "two totals" }]), inv.id);
      await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/still held.*two totals/);
    }
    expect(proposals()).toBe(0);
  });
});

/** What names the document itself, wherever it stands, and what only mentions one. */
const NAMES = {
  reminder: ["PAYMENT REMINDER", "Herinnering", "2e herinnering", "Betreft: tweede herinnering factuur 2026-88", "LAATSTE AANMANING", "Aanmaning nr. 14", "1. Mahnung", "Zahlungserinnerung vom 03.11.2026", "Dear customer, this is a reminder that invoice BTX-2026-21 is unpaid.", "Dit is een vriendelijke herinnering voor factuur BTX-2026-21."],
  credit_note: ["CREDIT NOTE CN-7", "Creditnota", "Creditnota: 2026-7", "Creditfactuur CF-12", "Gutschrift Nr. 12", "Storno zu Rechnung BTX-2026-21", "Betreft: creditnota voor factuur BTX-2026-21", "Hierbij ontvangt u een creditnota voor factuur BTX-2026-21."],
} as const;
const MENTIONS = {
  reminder: ["Bij te late betaling sturen wij een herinnering.", "Na 30 dagen volgt een aanmaning", "Aanmaning na 30 dagen", "Herinnering \u20ac 15,00, aanmaning \u20ac 40,00", "Bei Zahlungsverzug folgt eine Mahnung.", "This is not a reminder.", "We send a reminder after 14 days."],
  credit_note: ["Retour binnen 14 dagen, u ontvangt dan een creditnota.", "Creditnota's worden verrekend met uw volgende bestelling.", "No refund after 30 days", "Vous devez avoir pay\u00e9 sous 30 jours"],
} as const;

describe("what names a document, and what only mentions one", () => {
  for (const kind of ["reminder", "credit_note"] as const) {
    it.each(NAMES[kind])(`"%s" at the end of a document names a ${kind}`, (line) => {
      expect(ruleSignals(`${EN}\n${line}`)[kind]).toBe("title");
      expect(classifyFallback(`${EN}\n${line}`)).toBe(kind);
    });
    it.each(MENTIONS[kind])(`"%s" only mentions a ${kind}`, (line) => {
      expect(ruleSignals(`${EN}\n${line}`)[kind]).toBe("mention");
      expect(classifyFallback(`${EN}\n${line}`)).toBe("invoice");
      // A document that is not called an invoice anywhere stays what the word says.
      expect(classifyFallback(`Zeeland Verpakkingen B.V.\nTotaal \u20ac 10,00\nEen regel\nNog een\nEn nog een\nDe zesde\n${line}`)).toBe(kind);
    });
  }
  it("a credit note's own number names it, where nothing calls it an invoice", () => {
    expect(classifyFallback(EN.replace("INVOICE BTX-2026-21", "Creditnotanummer: 2026-7"))).toBe("credit_note");
  });
  it("in its first lines, before any amount, the word names it", () => {
    for (const w of ["Bergtex Textil GmbH\nIhre Gutschrift f\u00fcr November\nRechnung BTX-1", "Bergtex\nOnze herinnering aan u\nFactuur BTX-1"]) expect(classifyFallback(w)).not.toBe("invoice");
  });
  it("a footer a PDF gives first is still a footer", () => {
    expect(ruleSignals(`Bij te late betaling sturen wij een herinnering.\n${EN}`).reminder).toBe("mention");
  });
  it("payable on receipt is no receipt", () => {
    expect(ruleSignals(`${EN}\nPayable on receipt`).receipt).toBe("mention");
    expect(ruleSignals(`${EN}\nRECEIPT 2026-9`).receipt).toBe("title");
  });
});

describe("an ordinary invoice that mentions one waits for a person, and can be ended by their passkey", () => {
  const clear = (id: string) => clearReasons(db, deps, id, { by: "Owner", actor: "human", note: "I read it: this is the invoice itself", hold_sha256: holdAsked(at(id)).hold_sha256 });
  it.each([
    ["Bij te late betaling sturen wij een herinnering.", "reminder_words"],
    ["Na 30 dagen volgt een aanmaning.", "reminder_words"],
    ["Retour binnen 14 dagen, u ontvangt dan een creditnota.", "credit_words"],
  ])("%s", async (footer, code) => {
    const inv = await file(`${EN}\n${footer}`);
    expect(inv).toMatchObject({ status: "needs_review", doc_kind: "invoice" });
    expect(held(inv.id)).toEqual([code]);
    expect(holdWays(inv.findings)).toMatchObject({ clear: true });
    await expect(payApInvoice(db, awx, inv.id, now)).rejects.toThrow(/not ready to pay/);
    // A second look by itself ends nothing.
    await recheck(db, deps, [inv.id]);
    expect(held(inv.id)).toEqual([code]);
    // Only a person; then it is ready, and stays so on the next check, with the note that sends it to the approver.
    await expect(clearReasons(db, deps, inv.id, { by: "Checker", actor: "agent", note: "looks like the invoice itself", hold_sha256: holdAsked(at(inv.id)).hold_sha256 })).rejects.toThrow(/only a person/);
    expect((await clear(inv.id)).cleared).toBe(true);
    await recheck(db, deps, [inv.id]);
    expect(at(inv.id).status).toBe("ready");
    expect(at(inv.id).findings.map((f) => f.code)).toEqual(expect.arrayContaining([code, CLEARED_FINDING]));
    const out = await payApInvoice(db, awx, inv.id, now);
    expect(out.kind).toBe("proposed");
    expect(out.alone).toBeUndefined();
  });

  it("without a model it is an invoice too, held", async () => {
    const out = await ingestDocument(db, { ...deps, reader: { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker }, { bytes: await pdfOf(`${EN}\nBetaling ontvangen op onze rekening geldt als kwitantie.`), filename: "y.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(out.invoice).toMatchObject({ doc_kind: "invoice", status: "needs_review" });
    expect(held(out.invoice.id)).toContain("receipt_words");
  });

  it("a correction does not end it: both are shown", async () => {
    const inv = await file(`${EN}\nBij te late betaling sturen wij een herinnering.`);
    await correctReading(db, deps, inv.id, { by: "Owner", actor: "human", fields: { due_date: "2026-11-30" } });
    expect(held(inv.id).sort()).toEqual(["corrected", "reminder_words"]);
  });

  it("the model's own word stands: a document it calls a reminder or a credit note has no such way out", async () => {
    const rem = await file(`${EN}\nBij te late betaling sturen wij een herinnering.`, "reminder");
    expect(held(rem.id)).toContain("reminder");
    const cn = await file(`${EN}\nU ontvangt dan een creditnota.`, "credit_note");
    expect(cn.doc_kind).toBe("credit_note");
    for (const x of [rem, cn]) await expect(clear(x.id)).rejects.toThrow();
  });

  it.each(["Tweede herinnering", "Creditnota CN-4"])("a real one the model calls an invoice has none either: %s", async (title) => {
    const inv = await file(`${EN}\n${title}`);
    expect(holdWays(inv.findings)).toMatchObject({ clear: false, next: "reject" });
    await expect(clear(inv.id)).rejects.toThrow();
    await recheck(db, deps, [inv.id]);
    expect(at(inv.id).status).toBe("needs_review");
  });

  it("a receipt the model calls an invoice is held", async () => {
    const inv = await file(`${EN}\nKWITANTIE 2026-9`);
    expect(held(inv.id)).toEqual(["receipt_words"]);
  });

  it("a credit by its total is a credit note, whatever else it mentions", async () => {
    const inv = await file(`${EN.replace("Total due EUR 1,850.00", "Total due EUR -1,850.00")}\nU ontvangt een creditnota.`);
    expect(inv.doc_kind).toBe("credit_note");
    expect(holdWays(inv.findings)).toMatchObject({ clear: false });
  });
});
