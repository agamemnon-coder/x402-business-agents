// The same invoice under another supplier (round 7, docs/security/fraud-defense.md "6. The same invoice under another
// supplier"; src/ap/checkerCore.ts codeFindings). A fraudster copies a real supplier's invoice and sends it again under
// another company's name and account: the number and the total stay. Refusals first: with another supplier's invoice
// of the same number and total, received before it and dated within the twin window, the invoice waits for a person,
// citing the other, as a number match that cannot be cleared as a twin; in a ledger that keeps only hashes too. Then
// what stays as before: another supplier's same number with another total (two suppliers' own numbering), another
// number with the same total, one dated outside the window, one a person rejected, one received after it, and the
// supplier's own copy (still the existing duplicate block). It only ever holds; no finding here lets anything through.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument, releaseCloneMatch, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, rejectApInvoice, syncPayments } from "../src/ap/pay.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { decide } from "../src/policy/approvals.js";
import { cloneHoldWarnings, openCloneHolds } from "../src/policy/cloneHold.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { ibanSha } from "../src/agents/invoice.js";
import { codeFindings, statusOf, type HistoryInvoice, type InvoiceCase, type SupplierOnFile } from "../src/ap/checkerCore.js";
import { parseApFallback } from "../src/ap/reading.js";
import { EN } from "./fakes/apInvoices.js";

const BERGTEX_IBAN = "DE89370400440532013000";
const BERGTEX: SupplierOnFile = {
  id: "ben_bergtex", name: "Bergtex Textil GmbH", last4: "3000", bic: "COBADEFFXXX", currency: "EUR",
  bank: { country: "DE", currency: "EUR", accountName: "Bergtex Textil GmbH", iban: BERGTEX_IBAN, swiftCode: "COBADEFFXXX" },
};
const CLONE_IBAN = "DE02120300000000202051";

function caseOf(history: HistoryInvoice[], over: Partial<InvoiceCase> = {}, invoice: Partial<InvoiceCase["invoice"]> = {}): InvoiceCase {
  return {
    invoice: { id: "AP-0002", reading: parseApFallback(EN), text: EN, receivedAt: "2026-11-04T09:00:00.000Z", accountSha256: null, ...invoice },
    company: { name: "Northwind Outdoor (test)" },
    policy: { aloneLimit: { currency: "EUR", amount: "500.00" }, cashFloors: { EUR: "25000.00" }, payees: { allowed: ["Bergtex Textil GmbH"], blocked: [] }, currencies: ["EUR"] },
    suppliers: [BERGTEX],
    history,
    alreadyInLedger: null,
    supplierRequest: null,
    clearedTwins: [],
    expected: null,
    today: "2026-11-08",
    ...over,
  };
}

/** Another company's invoice with Bergtex's number and total, to another account: the clone (or the original). */
const other = (over: Partial<HistoryInvoice> = {}): HistoryInvoice => ({
  id: "AP-0001", vendor: "Stockline Data GmbH", invoiceNo: "BTX-2026-21", total: "1850.00", currency: "EUR", issueDate: "2026-11-02", receivedAt: "2026-11-03T09:00:00.000Z",
  state: "ready", accountKey: CLONE_IBAN, blockedAsDuplicate: false, rejectedWhy: null, ...over,
});
const held = (c: InvoiceCase) => codeFindings(c).filter((f) => f.code === "possible_duplicate");

describe("an invoice another supplier sent with the same number and total", () => {
  it("waits for a person, citing the other invoice, as a number match no one clears as a twin", () => {
    const c = caseOf([other()]);
    expect(held(c)).toEqual([{
      code: "possible_duplicate", level: "review", of: "AP-0001", other_supplier: true,
      detail: "AP-0001 from another supplier, Stockline Data GmbH, carries the same invoice number BTX-2026-21 and the same total EUR 1850.00: one may be a copy of the other's invoice under another name and account; a person checks with both suppliers on contacts already on file before this one is paid",
    }]);
    // No twin_of: clearPossibleDuplicate (src/ap/inbox.ts) refuses a number match; a person rejects it or pays it by hand.
    expect(held(c)[0]!.twin_of).toBeUndefined();
    expect(statusOf(codeFindings(c))).toBe("needs_review");
  });

  it("is held the same way in a ledger that keeps only the hash of the supplier's account, and with the number written in another case", () => {
    const hashed: SupplierOnFile = { id: "ben_bergtex", name: "Bergtex Textil GmbH", last4: "3000", bic: "COBADEFFXXX", currency: "EUR", accountSha256: ibanSha(BERGTEX_IBAN) };
    expect(held(caseOf([other({ invoiceNo: "btx-2026-21" })], { suppliers: [hashed] }, { accountSha256: ibanSha(BERGTEX_IBAN) }))).toHaveLength(1);
  });

  it("is held when the other arrived after it too: the fraudster's copy may come first, and then the genuine one is not the only one held", () => {
    expect(held(caseOf([other({ receivedAt: "2026-11-05T09:00:00.000Z" })]))).toMatchObject([{ of: "AP-0001", other_supplier: true }]);
  });

  it("is held whatever state the other one is in, paid included, unless a person rejected it", () => {
    for (const state of ["paid", "waiting_cfo", "needs_review", "blocked"] as const) expect(held(caseOf([other({ state })]))).toHaveLength(1);
    expect(held(caseOf([other({ state: "rejected" })]))).toEqual([]);
  });
});

describe("what stays as it was", () => {
  it("another supplier's same number with another total is two suppliers' own numbering: nothing", () => {
    expect(held(caseOf([other({ total: "240.00" })]))).toEqual([]);
    expect(statusOf(codeFindings(caseOf([other({ total: "240.00" })])))).toBe("ready");
  });

  it("another number with the same total, another currency, or dated outside the twin window: nothing", () => {
    expect(held(caseOf([other({ invoiceNo: "SDG-7781" })]))).toEqual([]);
    expect(held(caseOf([other({ currency: "USD" })]))).toEqual([]);
    expect(held(caseOf([other({ issueDate: "2026-06-01", receivedAt: "2026-06-02T09:00:00.000Z" })]))).toEqual([]);
  });

  it("one itself refused as a copy is not what this one is compared with", () => {
    expect(held(caseOf([other({ blockedAsDuplicate: true })]))).toEqual([]);
  });

  it("the supplier's own earlier copy is still the existing duplicate block, not this hold", () => {
    const own = other({ vendor: "Bergtex Textil GmbH", accountKey: BERGTEX_IBAN });
    const f = codeFindings(caseOf([own]));
    expect(f.find((x) => x.code === "duplicate")).toMatchObject({ level: "block", of: "AP-0001" });
    expect(held(caseOf([own]))).toEqual([]);
  });
});

describe("in the inbox", () => {
  const now = new Date();
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
  let dir: string;
  let db: DB;
  let deps: InboxDeps;
  let awx: FakeAirwallex;
  beforeEach(async () => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-clone-"));
    db = openDb(":memory:");
    awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    deps = { dir, reader: parserOnly, now: () => now };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const add = async (text: string, name: string) => {
    const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: name, source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    return out.invoice.id;
  };
  /** Bergtex's invoice re-issued under another company's name and account, number and total kept. */
  const CLONE = EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001");

  it("holds the genuine invoice that sat ready when its clone arrives later, and the clone, each naming the other", async () => {
    const genuine = await add(EN, "bergtex.pdf");
    expect(apInvoice(db, genuine)!.status).toBe("ready");
    const clone = await add(CLONE, "weber.pdf");
    expect(apInvoice(db, clone)!.findings.find((f) => f.other_supplier)).toMatchObject({ code: "possible_duplicate", of: genuine });
    const now_ = apInvoice(db, genuine)!;
    expect(now_.status).toBe("needs_review");
    expect(now_.findings.find((f) => f.other_supplier)).toMatchObject({ code: "possible_duplicate", level: "review", of: clone });
  });

  it("holds the genuine invoice when the fraudster's copy came first", async () => {
    const clone = await add(CLONE, "weber.pdf");
    const genuine = await add(EN, "bergtex.pdf");
    expect(apInvoice(db, genuine)!.status).toBe("needs_review");
    expect(apInvoice(db, genuine)!.findings.find((f) => f.other_supplier)).toMatchObject({ of: clone });
    expect(apInvoice(db, clone)!.findings.find((f) => f.other_supplier)).toMatchObject({ of: genuine });
  });
});

describe("an invoice already filed for payment when its clone arrives (second review B3), and how a person ends the hold (B2)", () => {
  const now = new Date();
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
  let dir: string;
  let db: DB;
  let deps: InboxDeps;
  let awx: FakeAirwallex;
  beforeEach(async () => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-clone-filed-"));
    db = openDb(":memory:");
    awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    deps = { dir, reader: parserOnly, now: () => now };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const add = async (text: string, name: string) => {
    const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: name, source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    return out.invoice.id;
  };
  const CLONE = EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001");
  const approve = (id: string) => {
    const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
    decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
  };
  const filed = async () => {
    const genuine = await add(EN, "bergtex.pdf");
    const out = await payApInvoice(db, awx, genuine, now);
    if (out.kind !== "proposed") throw new Error(out.reason);
    return { genuine, proposal: out.proposal.proposal_id };
  };
  const status = (id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

  it("waiting for the CFO: held where the guard reads it, shown to the CFO; the CFO's approval then pays nothing", async () => {
    const { genuine, proposal } = await filed();
    const clone = await add(CLONE, "weber.pdf");
    expect(openCloneHolds(db, genuine)).toMatchObject([{ invoice_id: genuine, other_invoice_id: clone, proposal_id: proposal }]);
    expect(cloneHoldWarnings(db, proposal).join(" ")).toMatch(new RegExp(`invoice ${genuine} has the same number and total as another supplier's invoice ${clone}`));
    approve(proposal);
    await expect(executeInvoicePayment(db, awx, awx, proposal)).rejects.toThrow(/held as a possible invoice clone \(CH-0001\)/);
    expect(awx.transfers).toHaveLength(0);
    expect(status(proposal)).toBe("APPROVED");
  });

  it("approved and not yet sent: held, and the executor refuses", async () => {
    const { proposal } = await filed();
    approve(proposal);
    await add(CLONE, "weber.pdf");
    await expect(executeInvoicePayment(db, awx, awx, proposal)).rejects.toThrow(/held as a possible invoice clone/);
    expect(awx.transfers).toHaveLength(0);
  });

  it("already sent: left alone (never cancelled blind, never paid twice), the match audited for a person", async () => {
    const { genuine, proposal } = await filed();
    approve(proposal);
    await executeInvoicePayment(db, awx, awx, proposal);
    expect(awx.transfers).toHaveLength(1);
    const before = status(proposal);
    await add(CLONE, "weber.pdf");
    expect(openCloneHolds(db, genuine)).toEqual([]);
    expect(status(proposal)).toBe(before);
    expect(awx.transfers).toHaveLength(1);
    expect(db.prepare("SELECT json_extract(payload_json, '$.proposal_status') AS s FROM audit_log WHERE event = 'ap.clone_not_held'").get()).toEqual({ s: before });
  });

  it("a held invoice whose payment expired goes back to a person, and cannot be filed again while held", async () => {
    const { genuine, proposal } = await filed();
    await add(CLONE, "weber.pdf");
    db.prepare("UPDATE proposals SET status = 'EXPIRED' WHERE proposal_id = ?").run(proposal);
    await syncPayments(db, { now: () => now });
    const inv = db.prepare("SELECT status FROM ap_invoices WHERE id = ?").get(genuine) as { status: string };
    expect(inv.status).toBe("needs_review");
    db.prepare("UPDATE ap_invoices SET status = 'ready' WHERE id = ?").run(genuine);
    await expect(payApInvoice(db, awx, genuine, now)).rejects.toThrow(/is held as a possible copy of another supplier's invoice/);
  });

  it("rejecting the clone ends the hold: the CFO-approved genuine payment then runs, once", async () => {
    const { proposal } = await filed();
    approve(proposal);
    const clone = await add(CLONE, "weber.pdf");
    await expect(executeInvoicePayment(db, awx, awx, proposal)).rejects.toThrow(/held as a possible invoice clone/);
    await rejectApInvoice(db, clone, "a copy of Bergtex's invoice under another name", {}, now);
    await executeInvoicePayment(db, awx, awx, proposal);
    expect(awx.transfers).toHaveLength(1);
  });

  it("rejecting the clone checks again the genuine invoice it held in the inbox: ready again", async () => {
    const genuine = await add(EN, "bergtex.pdf");
    const clone = await add(CLONE, "weber.pdf");
    expect(apInvoice(db, genuine)!.status).toBe("needs_review");
    await rejectApInvoice(db, clone, "a copy of Bergtex's invoice under another name", {}, now);
    expect(apInvoice(db, genuine)!.status).toBe("ready");
  });

  it("two genuine suppliers: only a person releases the pair (an agent is refused and recorded); then both are checked again and paid as before", async () => {
    const { genuine, proposal } = await filed();
    approve(proposal);
    const clone = await add(CLONE, "weber.pdf");
    const by = { by: "max", note: "called both suppliers on the numbers in our contracts: two orders" };
    await expect(releaseCloneMatch(db, deps, genuine, clone, { ...by, actor: "treasury" })).rejects.toThrow(/only a person can release/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.clone_release_refused'").get()).toEqual({ n: 1 });
    await expect(executeInvoicePayment(db, awx, awx, proposal)).rejects.toThrow(/held as a possible invoice clone/);
    await releaseCloneMatch(db, deps, clone, genuine, { ...by, actor: "human" });
    expect(openCloneHolds(db, genuine)).toEqual([]);
    expect(apInvoice(db, clone)!.findings.some((f) => f.other_supplier)).toBe(false);
    await executeInvoicePayment(db, awx, awx, proposal);
    expect(awx.transfers).toHaveLength(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.clone_released'").get()).toEqual({ n: 1 });
  });
});
