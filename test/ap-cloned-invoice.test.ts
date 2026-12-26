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
import { ingestDocument, recheck, releaseCloneMatch, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, rejectApInvoice, syncPayments } from "../src/ap/pay.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { decide } from "../src/policy/approvals.js";
import { cloneHoldRefusal, cloneHoldWarnings, openCloneHolds } from "../src/policy/cloneHold.js";
import { createProposal, nextProposalId } from "../src/policy/approvals.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import type { Asker } from "../src/ap/read.js";
import { PdfNotRead, usePdfReader } from "../src/ap/pdfText.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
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

  it("names every match, not only the first (third review F6)", () => {
    expect(held(caseOf([other(), other({ id: "AP-0003", vendor: "Faber Stoffe GmbH", accountKey: "DE75512108001245126199" })])).map((x) => x.of)).toEqual(["AP-0001", "AP-0003"]);
  });

  it("is named beside the same supplier's own number written differently, which holds it too: one never hides the other (joined review of 22 Dec, finding 29)", () => {
    const own = other({ id: "AP-0003", vendor: "Bergtex Textil GmbH", invoiceNo: "BTX-2026-021", accountKey: BERGTEX_IBAN });
    expect(held(caseOf([other(), own])).map((x) => [x.of, x.other_supplier === true])).toEqual([["AP-0003", false], ["AP-0001", true]]);
    // The supplier's own second copy stays blocked as before: it is never paid, and the first one is the one compared.
    expect(codeFindings(caseOf([other(), other({ id: "AP-0003", vendor: "Bergtex Textil GmbH", accountKey: BERGTEX_IBAN })])).map((x) => x.code)).toEqual(["duplicate"]);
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
    db = permitTypedApprovals(openDb(":memory:"));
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
    db = permitTypedApprovals(openDb(":memory:"));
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
  /** A person at the terminal: the code shown there, taken (the runner's step-up, X-PLAN-001). */
  const PERSON = { person: "max", stepUp: () => {} };

  it("waiting for the CFO: held where the guard reads it, shown to the CFO; the CFO's approval then pays nothing", async () => {
    const { genuine, proposal } = await filed();
    const clone = await add(CLONE, "weber.pdf");
    expect(openCloneHolds(db, genuine)).toMatchObject([{ invoice_id: genuine, other_invoice_id: clone, proposal_id: proposal }]);
    expect(cloneHoldWarnings(db, proposal)).toEqual([`Another invoice has the same number and total. Check both before you sign. (${genuine}, ${clone})`]);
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

  it("rejecting the clone (a person, with the terminal code) ends the hold; the signature given before the match no longer runs: the CFO signs again", async () => {
    const { genuine, proposal } = await filed();
    approve(proposal);
    const clone = await add(CLONE, "weber.pdf");
    await expect(executeInvoicePayment(db, awx, awx, proposal)).rejects.toThrow(/held as a possible invoice clone/);
    await rejectApInvoice(db, clone, "a copy of Bergtex's invoice under another name", {}, now, PERSON);
    expect(status(proposal)).toBe("NEEDS_REAPPROVAL");
    await expect(executeInvoicePayment(db, awx, awx, proposal)).rejects.toThrow();
    expect(awx.transfers).toHaveLength(0);
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, genuine)!.status).toBe("ready");
    const again = await payApInvoice(db, awx, genuine, now);
    if (again.kind !== "proposed") throw new Error(again.reason);
    approve(again.proposal.proposal_id);
    await executeInvoicePayment(db, awx, awx, again.proposal.proposal_id);
    expect(awx.transfers).toHaveLength(1);
  });

  it("rejecting the clone checks again the genuine invoice it held in the inbox: ready again", async () => {
    const genuine = await add(EN, "bergtex.pdf");
    const clone = await add(CLONE, "weber.pdf");
    expect(apInvoice(db, genuine)!.status).toBe("needs_review");
    await rejectApInvoice(db, clone, "a copy of Bergtex's invoice under another name", {}, now, PERSON);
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
    // The CFO signed before the match was known: that signature no longer runs; the CFO signs again.
    expect(status(proposal)).toBe("NEEDS_REAPPROVAL");
    await syncPayments(db, { now: () => now });
    const again = await payApInvoice(db, awx, genuine, now);
    if (again.kind !== "proposed") throw new Error(again.reason);
    approve(again.proposal.proposal_id);
    await executeInvoicePayment(db, awx, awx, again.proposal.proposal_id);
    expect(awx.transfers).toHaveLength(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.clone_released'").get()).toEqual({ n: 1 });
  });
});

describe("third review: who may end a hold, what a hold covers, and a clone that arrives while a payment is planned", () => {
  const now = new Date();
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
  let dir: string;
  let db: DB;
  let deps: InboxDeps;
  let awx: FakeAirwallex;
  beforeEach(async () => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-clone-f-"));
    db = permitTypedApprovals(openDb(":memory:"));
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
  /** Stockline's genuine licence invoice (its contracted EUR 240.00), and the fraudster's copy of it under Bergtex's name and account on file. */
  const STOCKLINE = EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Stockline Data GmbH\nDatenallee 12, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001")
    .replace("Subtotal EUR 1,554.62\nVAT 19% EUR 295.38\nTotal due EUR 1,850.00", "Subtotal EUR 201.68\nVAT 19% EUR 38.32\nTotal due EUR 240.00");
  const COPY = EN.replace("Subtotal EUR 1,554.62\nVAT 19% EUR 295.38\nTotal due EUR 1,850.00", "Subtotal EUR 201.68\nVAT 19% EUR 38.32\nTotal due EUR 240.00");
  const CLONE = EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001");
  const CLONE2 = CLONE.replace("Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin", "Faber Stoffe GmbH\nRing 9, 50667 Koeln").replace("IBAN: DE02 1203 0000 0000 2020 51", "IBAN: DE75 5121 0800 1245 1261 99");
  const approve = (id: string) => {
    const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
    decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
  };
  const status = (id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
  const file = async (id: string) => {
    const out = await payApInvoice(db, awx, id, now);
    if (out.kind !== "proposed") throw new Error(out.reason);
    return out.proposal.proposal_id;
  };

  it("F2: the fraudster's signed copy is held; rejecting the genuine invoice without a person and the terminal code is refused and the hold stays", async () => {
    const copy = await add(COPY, "copy.pdf");
    const proposal = await file(copy);
    approve(proposal);
    const genuine = await add(STOCKLINE, "stockline.pdf");
    expect(openCloneHolds(db, copy)).toHaveLength(1);
    await expect(rejectApInvoice(db, genuine, "looks like a copy", {}, now)).rejects.toThrow(/a person confirms it with the code shown in the terminal/);
    await expect(rejectApInvoice(db, genuine, "looks like a copy", {}, now, { person: "", stepUp: () => {} })).rejects.toThrow(/a person confirms it/);
    await expect(rejectApInvoice(db, genuine, "looks like a copy", {}, now, { person: "max", stepUp: () => { throw new Error("the code is wrong or used"); } })).rejects.toThrow(/the code is wrong or used/);
    expect(apInvoice(db, genuine)!.status).toBe("needs_review");
    expect(openCloneHolds(db, copy)).toHaveLength(1);
    await expect(executeInvoicePayment(db, awx, awx, proposal)).rejects.toThrow(/held as a possible invoice clone/);
    expect(awx.transfers).toHaveLength(0);
  });

  it("F2: with a person and the code the rejection ends the hold, and the copy's signature no longer runs (the CFO signs again)", async () => {
    const copy = await add(COPY, "copy.pdf");
    const proposal = await file(copy);
    approve(proposal);
    const genuine = await add(STOCKLINE, "stockline.pdf");
    await rejectApInvoice(db, genuine, "checked with Stockline: not theirs", {}, now, { person: "max", stepUp: () => {} });
    expect(openCloneHolds(db, copy)).toEqual([]);
    expect(status(proposal)).toBe("NEEDS_REAPPROVAL");
    await expect(executeInvoicePayment(db, awx, awx, proposal)).rejects.toThrow();
    expect(awx.transfers).toHaveLength(0);
  });

  it("P2: rejecting an invoice that another invoice's finding names (no hold) takes a person and the code too", async () => {
    const genuine = await add(EN, "bergtex.pdf");
    const clone = await add(CLONE, "weber.pdf");
    expect(openCloneHolds(db, genuine)).toEqual([]);
    expect(apInvoice(db, genuine)!.findings.find((f) => f.other_supplier)).toMatchObject({ of: clone });
    await expect(rejectApInvoice(db, clone, "a copy", {}, now)).rejects.toThrow(/a person confirms it with the code shown in the terminal/);
    await expect(rejectApInvoice(db, clone, "a copy", {}, now, { person: " ", stepUp: () => {} })).rejects.toThrow(/a person confirms it/);
    expect(apInvoice(db, clone)!.status).not.toBe("rejected");
    expect(apInvoice(db, genuine)!.status).toBe("needs_review");
    await rejectApInvoice(db, clone, "a copy", {}, now, { person: "max", stepUp: () => {} });
    expect(apInvoice(db, genuine)!.status).toBe("ready");
  });

  it("F3: the payment expires, then the clone is rejected: the genuine invoice is ready again, not stuck", async () => {
    const genuine = await add(EN, "bergtex.pdf");
    const proposal = await file(genuine);
    const clone = await add(CLONE, "weber.pdf");
    db.prepare("UPDATE proposals SET status = 'EXPIRED' WHERE proposal_id = ?").run(proposal);
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, genuine)!.status).toBe("needs_review");
    await rejectApInvoice(db, clone, "a copy under another name", {}, now, { person: "max", stepUp: () => {} });
    expect(apInvoice(db, genuine)!.status).toBe("ready");
  });

  it("F4: a clone arriving while the payment is planned stops it: nothing approved, the invoice stays with a person", async () => {
    const copy = await add(COPY, "copy.pdf");
    const out = await payApInvoice(db, awx, copy, now, undefined, { fraudIntel: async () => { await add(STOCKLINE, "stockline.pdf"); } });
    expect(out.kind).not.toBe("proposed");
    expect(apInvoice(db, copy)!.status).toBe("needs_review");
    expect(apInvoice(db, copy)!.findings.find((f) => f.other_supplier)).toMatchObject({ code: "possible_duplicate" });
    const filed = db.prepare("SELECT proposal_id, status FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment')").all() as { proposal_id: string; status: string }[];
    expect(filed.every((p) => p.status === "NEEDS_REAPPROVAL")).toBe(true);
    expect(db.prepare("SELECT COUNT(*) AS n FROM approvals WHERE decision = 'APPROVED'").get()).toEqual({ n: 0 });
  });

  it.each(["Bergtex Textil GmbH", "BERGTEX Textil G.m.b.H."])("F6: a bank file payment of a held invoice is refused too (matched on its number and supplier, as the file names it: %s)", async (payee) => {
    const genuine = await add(EN, "bergtex.pdf");
    const proposal = await file(genuine);
    await add(CLONE, "weber.pdf");
    const id = nextProposalId(db);
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "bank_file_payment", proposal_id: id, expires_at: new Date(now.getTime() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z"), invoice_no: "BTX-2026-21", vendor: payee, amount: "1850.00", currency: "EUR", creditor: { name: payee, iban_last4: "3000", iban_sha256: "0".repeat(64), bic: "COBADEFFXXX", beneficiary_id: "x" } } as unknown as Terms, createdBy: "treasury" }, now);
    expect(cloneHoldRefusal(db, id)).toMatch(/held as a possible invoice clone/);
    expect(cloneHoldRefusal(db, proposal)).toMatch(/held as a possible invoice clone/);
  });

  it("F6: a payment already expired or closed but not yet synced is held too, so it does not come back ready", async () => {
    const genuine = await add(EN, "bergtex.pdf");
    const proposal = await file(genuine);
    db.prepare("UPDATE proposals SET status = 'NEEDS_REAPPROVAL' WHERE proposal_id = ?").run(proposal);
    await add(CLONE, "weber.pdf");
    expect(openCloneHolds(db, genuine)).toHaveLength(1);
    await syncPayments(db, { now: () => now });
    expect(apInvoice(db, genuine)!.status).toBe("needs_review");
  });

  it("F6: every match holds, not only the first: rejecting one clone leaves the other's hold", async () => {
    const genuine = await add(EN, "bergtex.pdf");
    const proposal = await file(genuine);
    approve(proposal);
    const one = await add(CLONE, "weber.pdf");
    await add(CLONE2, "faber.pdf");
    expect(openCloneHolds(db, genuine)).toHaveLength(2);
    await rejectApInvoice(db, one, "a copy", {}, now, { person: "max", stepUp: () => {} });
    expect(openCloneHolds(db, genuine)).toHaveLength(1);
    expect(cloneHoldRefusal(db, proposal)).toMatch(/held as a possible invoice clone/);
  });

  it("F6: an invoice whose payment went out is never put back to ready by a release", async () => {
    const genuine = await add(EN, "bergtex.pdf");
    const proposal = await file(genuine);
    approve(proposal);
    await executeInvoicePayment(db, awx, awx, proposal);
    // As syncPayments leaves it when the payout failed after it was sent: a person checks, nothing is sent again.
    db.prepare("UPDATE ap_invoices SET status = 'needs_review' WHERE id = ?").run(genuine);
    const clone = await add(CLONE, "weber.pdf");
    expect(apInvoice(db, genuine)!.status).toBe("needs_review");
    await releaseCloneMatch(db, deps, clone, genuine, { by: "max", note: "called both suppliers on our contract numbers", actor: "human" });
    expect(apInvoice(db, genuine)!.status).toBe("needs_review");
  });

  it("three copies, rejected one by one: the genuine invoice stays held until the last is gone, then is signed again (seventh review, item 3)", async () => {
    const genuine = await add(EN, "bergtex.pdf");
    const proposal = await file(genuine);
    approve(proposal);
    const CLONE3 = CLONE.replace("Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin", "Hanse Tuchhandel GmbH\nHafen 2, 20457 Hamburg").replace("IBAN: DE02 1203 0000 0000 2020 51", "IBAN: DE44 5001 0517 5407 3249 31");
    const copies = [await add(CLONE, "weber.pdf"), await add(CLONE2, "faber.pdf"), await add(CLONE3, "hanse.pdf")];
    expect(openCloneHolds(db, genuine)).toHaveLength(3);
    const person = { person: "max", stepUp: () => {} };
    for (const [i, c] of copies.entries()) {
      await rejectApInvoice(db, c, "a copy under another name", {}, now, person);
      await syncPayments(db, { now: () => now });
      const left = copies.length - i - 1;
      expect(openCloneHolds(db, genuine), `after ${i + 1} rejected`).toHaveLength(left);
      // The signature given before the match never runs.
      expect(status(proposal)).toBe("NEEDS_REAPPROVAL");
      if (left) {
        expect(apInvoice(db, genuine)!.status, `after ${i + 1} rejected`).toBe("needs_review");
        await expect(payApInvoice(db, awx, genuine, now)).rejects.toThrow();
      }
    }
    expect(apInvoice(db, genuine)!.status).toBe("ready");
    const again = await file(genuine);
    approve(again);
    await executeInvoicePayment(db, awx, awx, again);
    expect(awx.transfers).toHaveLength(1);
  });

  for (const how of ["is not got to", "does not open"] as const) {
    it(`the first invoice's PDF ${how} when its clone arrives: it is held all the same, and stays held until it could be checked in full (joined review, finding 29)`, async () => {
      const genuine = await add(EN, "bergtex.pdf");
      expect(apInvoice(db, genuine)!.status).toBe("ready");
      const first = apInvoice(db, genuine)!.findings;
      // The clone itself is read; every read after it fails, as on a busy isolate.
      let reads = 0;
      const { readPdfInline } = await import("../src/ap/pdfTextInline.js");
      usePdfReader(async (...a) => { if (reads++ === 0) return readPdfInline(...a); throw how === "is not got to" ? new PdfNotRead("other PDFs were being read for 30 s; this one was not read", false) : new Error("the PDF could not be opened"); });
      try {
        const clone = await add(CLONE, "weber.pdf");
        expect(reads).toBeGreaterThan(1);
        expect(apInvoice(db, clone)!.status).toBe("needs_review");
        expect(apInvoice(db, genuine)).toMatchObject({ status: "needs_review", findings: [...first, expect.objectContaining({ code: "possible_duplicate", level: "review", of: clone, other_supplier: true })] });
        await expect(payApInvoice(db, awx, genuine, now)).rejects.toThrow(/not ready to pay/);
        await rejectApInvoice(db, clone, "a copy under another name", {}, now, { person: "a person", stepUp: () => {} });
        // The clone is gone, but what else the document says was not looked at: a check that read nothing ends no hold.
        expect(apInvoice(db, genuine)!.status).toBe("needs_review");
        await expect(payApInvoice(db, awx, genuine, now)).rejects.toThrow(/not ready to pay/);
      } finally { usePdfReader(null); }
      await recheck(db, deps, [genuine]);
      expect(apInvoice(db, genuine)).toMatchObject({ status: "ready", findings: first });
    });
  }

  it("refused: a possible second copy hidden behind the clone match is not payable when the clone goes and its PDF is not got to", async () => {
    // The supplier's invoice under another number, the clone, then the invoice with both matches: only the clone is noted.
    const twin = await add(EN.replaceAll("BTX-2026-21", "BTX-2026-77"), "first.pdf");
    const clone = await add(CLONE, "weber.pdf");
    const copy = await add(EN, "bergtex.pdf");
    expect(apInvoice(db, twin)!.status).toBe("ready");
    expect(apInvoice(db, copy)!.findings.filter((f) => f.code === "possible_duplicate")).toMatchObject([{ of: clone, other_supplier: true }]);
    usePdfReader(async () => { throw new PdfNotRead("other PDFs were being read for 30 s; this one was not read", false); });
    try { await rejectApInvoice(db, clone, "a copy under another name", {}, now, { person: "a person", stepUp: () => {} }); } finally { usePdfReader(null); }
    expect(apInvoice(db, copy)!.status).toBe("needs_review");
    await expect(payApInvoice(db, awx, copy, now)).rejects.toThrow(/not ready to pay/);
    // Read again, the check says what else it is.
    await recheck(db, deps, [copy]);
    expect(apInvoice(db, copy)).toMatchObject({ status: "needs_review", findings: expect.arrayContaining([expect.objectContaining({ code: "possible_duplicate", twin_of: twin })]) });
  });
});
