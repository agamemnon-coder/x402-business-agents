// "I paid this at my own bank" (24 Dec 2026; src/ap/paidElsewhere.ts, src/policy/paidOutside.ts). Refusals first: a bill
// whose payment is filed, signed or paid is never closed this way; a closed bill is never filed, signed by code or run,
// whatever filed the payment; only a person closes and opens again. Then what stays: the bill in the books, once, and in
// the way of a copy.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { apJournal } from "../src/ap/books.js";
import { ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { closePaidElsewhere, reopenPaidElsewhere } from "../src/ap/paidElsewhere.js";
import { payApInvoice, rejectApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { approveWithinLimit, beginExecution, createProposal, decide, nextProposalId } from "../src/policy/approvals.js";
import { invoiceRefusal } from "../src/policy/letGo.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { setSetting } from "../src/world/settings.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";

const now = new Date("2026-11-04T10:00:00Z");
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const VENDOR = "Bergtex Textil GmbH";
const person = { by: "usr_owner", actor: "human" as const };
const FAST = { delaysMs: [1, 1, 1], sleep: async () => {} };
let dir: string, db: DB, deps: InboxDeps, awx: FakeAirwallex;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-elsewhere-"));
  db = permitTypedApprovals(openDb(":memory:"));
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const add = async (text = EN) => {
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "bergtex.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice.id;
};
const file = async (id: string) => {
  const out = await payApInvoice(db, awx, id, now);
  if (out.kind !== "proposed") throw new Error(out.reason);
  return out.proposal.proposal_id;
};
const approve = (id: string) => {
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
};
const proposalStatus = (id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const events = (event: string) => (db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { actor: string; subject: string; payload_json: string }[]).map((r) => ({ actor: r.actor, subject: r.subject, ...(JSON.parse(r.payload_json) as Record<string, unknown>) }));
/** A payment order in the company's own bank file, filed from the ledger: never linked to the inbox invoice. */
const bankFile = (invoice_no = "BTX-2026-21") => {
  const id = nextProposalId(db);
  createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "bank_file_payment", proposal_id: id, expires_at: new Date(now.getTime() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z"), invoice_no, vendor: VENDOR, creditor: { name: VENDOR }, amount: "1850.00", currency: "EUR" } as unknown as Terms, createdBy: "human", explanation: "bank file" }, now);
  approve(id);
  return id;
};
const close = (id: string, how: "card" | "direct_debit" | "own_bank" = "card", paidOn: string | null = "2026-11-03") => closePaidElsewhere(db, id, { ...person, how, paidOn }, now);

describe("a bill is not closed as paid another way", () => {
  it("once its payment is filed for signing, signed or paid", async () => {
    const id = await add();
    const p = await file(id);
    expect(() => close(id)).toThrow(/waits for the CFO|filed/i);
    approve(p);
    expect(() => close(id)).toThrow(/waits for the CFO|filed/i);
    await executeInvoicePayment(db, awx, awx, p, () => now, FAST);
    expect(() => close(id)).toThrow();
    expect(apInvoice(db, id)!.status).not.toBe("paid_elsewhere");
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_paid_elsewhere").get()).toEqual({ n: 0 });
  });

  it("while a payment filed outside the inbox names it, even written another way", async () => {
    const id = await add();
    const t = nextProposalId(db);
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "bank_file_payment", proposal_id: t, expires_at: new Date(now.getTime() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z"), invoice_no: "BTX 2026/21", vendor: VENDOR, creditor: { name: VENDOR }, amount: "1850.00", currency: "EUR" } as unknown as Terms, createdBy: "human", explanation: "bank file" }, now);
    expect(() => close(id)).toThrow(new RegExp(t));
    expect(apInvoice(db, id)!.status).toBe("ready");
  });

  it("by an agent, without a name, with a day in the future or a way that does not exist", async () => {
    const id = await add();
    for (const actor of ["system", "treasury", "checker"] as const) expect(() => closePaidElsewhere(db, id, { by: "x", actor: actor as never, how: "card", paidOn: null }, now)).toThrow(/person/);
    expect(() => closePaidElsewhere(db, id, { by: " ", actor: "human", how: "card", paidOn: null }, now)).toThrow(/person/);
    expect(() => close(id, "card", "2026-11-05")).toThrow(/day/);
    expect(() => close(id, "card", "2026-02-31")).toThrow(/day/);
    expect(() => close(id, "purser" as never)).toThrow(/how/);
    expect(apInvoice(db, id)!.status).toBe("ready");
  });

  it("when a person rejected it, or it is an exact copy of a bill that is here", async () => {
    const id = await add();
    const copy = await add(`${EN}\n`.replace("Payment reference", "Your payment reference"));
    expect(apInvoice(db, copy)!.findings.some((f) => f.code === "duplicate")).toBe(true);
    expect(() => close(copy)).toThrow(/copy/);
    await rejectApInvoice(db, id, "not ours", {}, now);
    expect(() => close(id)).toThrow(/rejected/);
  });
});

describe("a bill with the same total as another one, under its own number (a monthly bill)", () => {
  const next = EN.replace(/BTX-2026-21/g, "BTX-2026-57");
  it("is not closed while Purser could still pay the other; it is once that one is closed too", async () => {
    const first = await add(), second = await add(next);
    expect(apInvoice(db, second)!.findings.find((f) => f.code === "possible_duplicate")).toMatchObject({ twin_of: first });
    expect(() => close(second)).toThrow(/copy/);
    close(first);
    expect(close(second).invoice.status).toBe("paid_elsewhere");
  });
});

describe("nothing pays a bill that was paid another way", () => {
  it("not the inbox, not a second check, not a status set by code", async () => {
    const id = await add();
    expect(close(id).already).toBe(false);
    expect(apInvoice(db, id)!.status).toBe("paid_elsewhere");
    await expect(payApInvoice(db, awx, id, now)).rejects.toThrow(/not ready to pay|paid another way/);
    await recheck(db, deps, [id]);
    expect(apInvoice(db, id)!.status).toBe("paid_elsewhere");
    expect(() => setStatus(db, id, "ready", "system", {}, now)).toThrow(/paid another way/);
    await expect(rejectApInvoice(db, id, "no", {}, now)).rejects.toThrow(/cannot be rejected/);
    // The row an older build or a raw query reads is one nothing pays.
    expect(db.prepare("SELECT status FROM ap_invoices WHERE id = ?").get(id)).toEqual({ status: "blocked" });
    expect(awx.transfers).toHaveLength(0);
  });

  it("not a bank file or another payment that names it, signed or not", async () => {
    const id = await add();
    close(id);
    const p = bankFile("btx-2026-21");
    expect(() => beginExecution(db, p, () => {}, now)).toThrow(/paid another way/);
    expect(proposalStatus(p)).toBe("APPROVED");
    // Another bill of the same supplier is that bill's own.
    expect(() => beginExecution(db, bankFile("BTX-2026-22"), () => {}, now)).not.toThrow();
  });

  it("not a later copy: it is held as a double of the closed bill", async () => {
    const id = await add();
    close(id);
    const copy = await add(EN.replace("Payment reference", "Your payment reference"));
    expect(apInvoice(db, copy)).toMatchObject({ status: "blocked" });
    expect(apInvoice(db, copy)!.findings.find((f) => f.code === "duplicate")).toMatchObject({ of: id });
    // Renumbered: the same supplier and total close together.
    const again = await add(EN.replace(/BTX-2026-21/g, "BTX-2026-21A"));
    expect(["needs_review", "blocked"]).toContain(apInvoice(db, again)!.status);
  });
});

describe("the guard on a closed bill", () => {
  it("code never approves its payment, whatever the limit", async () => {
    setSetting(db, "human", "ap.alone_eur", "5000.00", now);
    const id = await add();
    const p = await file(id);
    // As a restored or older ledger could hold it: the record beside a payment that was filed.
    db.prepare("INSERT INTO ap_paid_elsewhere (invoice_id, how, paid_on, invoice_no, original_no, vendor, account_sha256, was, closed_by, closed_at) VALUES (?, 'own_bank', NULL, 'BTX-2026-21', NULL, ?, NULL, 'ready', 'usr_owner', ?)").run(id, VENDOR, now.toISOString());
    expect(approveWithinLimit(db, { proposalId: p, limit: { currency: "EUR", amount: "5000.00" }, rule: "within the limit", agent: "treasury" }, now)).toMatchObject({ ok: false, reason: expect.stringMatching(/paid another way/) });
    approve(p);
    await expect(executeInvoicePayment(db, awx, awx, p, () => now, FAST)).rejects.toThrow(/paid another way/);
    expect(awx.transfers).toHaveLength(0);
  });

  // The file itself, not handed out once its bill is closed: test/late-warnings.test.ts.
  it("a payment for the own bank that names it is refused", async () => {
    const id = await add();
    close(id, "own_bank");
    expect(invoiceRefusal(db, bankFile())).toMatch(/paid another way/);
  });

  it("records that cannot be read stop the payment, never let it through", async () => {
    const p = await file(await add());
    approve(p);
    db.exec("DROP TABLE ap_paid_elsewhere; CREATE TABLE ap_paid_elsewhere (reopened_at TEXT, other TEXT)");
    expect(() => beginExecution(db, p, () => {}, now)).toThrow(/cannot be read/);
  });
});

describe("a closed bill stays in the books", () => {
  it("as a cost and a settled debt, never as money that left through Purser", async () => {
    const id = await add();
    const before = apJournal(db).filter((e) => e.invoice_id === id);
    close(id, "direct_debit");
    const es = apJournal(db).filter((e) => e.invoice_id === id);
    expect(es.slice(0, before.length)).toEqual(before);
    const settle = es.slice(before.length);
    expect(settle.map((e) => [e.event, e.account, e.debit, e.credit, e.date])).toEqual([["payment", "2100", "1850.00", "", "2026-11-03"], ["payment", "1590", "", "1850.00", "2026-11-03"]]);
    for (const e of settle) { expect(e.memo).toMatch(/direct debit/); expect(e.memo).toMatch(/not by Purser/); }
  });

  it("with the day it was closed when the day of payment is not known", async () => {
    const id = await add();
    close(id, "own_bank", null);
    expect(apJournal(db).filter((e) => e.invoice_id === id && e.event === "payment").map((e) => e.date)).toEqual(["2026-11-04", "2026-11-04"]);
    expect(events("ap.paid_elsewhere")).toEqual([{ actor: "human", subject: id, by: "usr_owner", how: "own_bank", paid_on: null, was: "ready" }]);
  });

  it("closed twice is one record", async () => {
    const id = await add();
    close(id);
    expect(close(id, "direct_debit").already).toBe(true);
    expect(events("ap.paid_elsewhere")).toHaveLength(1);
    expect(db.prepare("SELECT how FROM ap_paid_elsewhere").all()).toEqual([{ how: "card" }]);
  });
});

describe("opening it again", () => {
  it("takes a person and a reason, is recorded, and puts the bill back through every check", async () => {
    const id = await add();
    close(id);
    await expect(reopenPaidElsewhere(db, deps, id, { by: "x", actor: "system" as never, note: "no" })).rejects.toThrow(/person/);
    await expect(reopenPaidElsewhere(db, deps, id, { ...person, note: " " })).rejects.toThrow(/why/);
    expect(apInvoice(db, id)!.status).toBe("paid_elsewhere");
    const back = await reopenPaidElsewhere(db, deps, id, { ...person, note: "the card payment was refunded" });
    // Whatever its amount, the CFO signs it now: someone said it was paid before.
    expect(back.status).toBe("ready");
    expect(back.findings.find((f) => f.code === "opened_again")).toMatchObject({ level: "warn" });
    expect(apJournal(db).some((e) => e.invoice_id === id && e.event === "payment")).toBe(false);
    expect(events("ap.paid_elsewhere_reopened")).toEqual([{ actor: "human", subject: id, by: "usr_owner", note: "the card payment was refunded", how: "card" }]);
    // The first record stays, with who opened it again.
    expect(db.prepare("SELECT how, closed_by, reopened_by, reopen_note FROM ap_paid_elsewhere").all()).toEqual([{ how: "card", closed_by: "usr_owner", reopened_by: "usr_owner", reopen_note: "the card payment was refunded" }]);
    // Then the normal way: filed for the CFO, nothing paid.
    expect(proposalStatus(await file(id))).toBe("PENDING_APPROVAL");
    expect(awx.transfers).toHaveLength(0);
    await expect(reopenPaidElsewhere(db, deps, id, { ...person, note: "again" })).rejects.toThrow(/not closed/);
  });

  it("does not make a bill payable that the checks held before", async () => {
    const id = await add(EN.replace("Total due EUR 1,850.00", "Total due EUR 1,950.00"));
    const was = apInvoice(db, id)!.status;
    expect(["blocked", "needs_review"]).toContain(was);
    close(id);
    expect((await reopenPaidElsewhere(db, deps, id, { ...person, note: "a mistake" })).status).toBe(was);
  });
});
