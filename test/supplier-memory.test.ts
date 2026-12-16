// What Purser learns from a supplier's own earlier invoices (16 Dec 2026, the owner: "every invoice he remembers").
// The checks already compare an invoice with every earlier one (a copy, a split, an amount far above the usual, another
// account). This adds the supplier's way of numbering: when its earlier invoices all share one form (BTX-2026-21,
// BTX-2026-22, BTX-2026-23) and a new one is numbered another way, the agent does not pay it alone; the CFO decides.
// A profile, not a verdict: nothing is blocked, and once a supplier has used two forms the rule says nothing.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { numberForm } from "../src/ap/checkerCore.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { CFO_FINDINGS } from "../src/policy/simulate.js";
import { pdfOf } from "./fakes/pdf.js";

const IBAN = "DE89370400440532013000";
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const invoice = (no: string, day: number, total: string) => `Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nINVOICE ${no}\nInvoice date: ${day} October 2026\nDue date: ${day} December 2026\nTotal due EUR ${total}\nIBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX\nPayment reference: ${no}`;

describe("the form of an invoice number", () => {
  it("keeps the letters it starts with and the order of letters, digits and marks, not how many digits", () => {
    expect(numberForm("BTX-2026-21")).toBe("BTX-9-9");
    expect(numberForm("BTX-2027-103")).toBe("BTX-9-9");
    expect(numberForm("btx 2026 21")).toBe("BTX 9 9");
    expect(numberForm("2026/0042")).toBe("9/9");
    expect(numberForm("INV-9")).toBe("INV-9");
    expect(numberForm("BTK-2026-22")).toBe("BTK-9-9");
  });
});

describe("a supplier's own way of numbering", () => {
  let dir: string, db: DB, deps: InboxDeps;
  beforeEach(() => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "mem-"));
    db = openDb(":memory:");
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
    deps = { dir, reader: parserOnly, now: () => new Date("2026-11-08T10:00:00Z") };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const add = async (no: string, day: number, total: string) => { const out = await ingestDocument(db, deps, { bytes: await pdfOf(invoice(no, day, total)), filename: `${no}.pdf`, source: "upload" }); return out.kind === "invoice" ? apInvoice(db, out.invoice.id)! : null; };
  const three = async () => { await add("BTX-2026-21", 2, "1,100.00"); await add("BTX-2026-22", 9, "1,250.00"); await add("BTX-2026-23", 16, "980.00"); };

  it("after three invoices of one form, one numbered another way goes to the CFO, and says both forms", async () => {
    await three();
    const inv = (await add("INV-9", 23, "1,050.00"))!;
    const f = inv.findings.find((x) => x.code === "unusual_for_supplier")!;
    expect(f).toMatchObject({ level: "warn" });
    expect(f.detail).toContain("INV-9");
    expect(f.detail).toContain("BTX-2026-23");
    expect(CFO_FINDINGS.has("unusual_for_supplier")).toBe(true);
    // Nothing is blocked: it is still an invoice a person can pay.
    expect(inv.status).toBe("ready");
  });

  it("another prefix in the same form is seen too: BTK for BTX", async () => {
    await three();
    expect((await add("BTK-2026-24", 23, "1,050.00"))!.findings.map((x) => x.code)).toContain("unusual_for_supplier");
  });

  it("the next number in the supplier's own form is not flagged, in another year or with more digits either", async () => {
    await three();
    expect((await add("BTX-2026-24", 23, "1,050.00"))!.findings.map((x) => x.code)).not.toContain("unusual_for_supplier");
    expect((await add("BTX-2027-101", 24, "1,075.00"))!.findings.map((x) => x.code)).not.toContain("unusual_for_supplier");
  });

  it("two earlier invoices are too few to call a form, and a supplier that used two forms has none", async () => {
    await add("BTX-2026-21", 2, "1,100.00"); await add("BTX-2026-22", 9, "1,250.00");
    expect((await add("INV-9", 16, "980.00"))!.findings.map((x) => x.code)).not.toContain("unusual_for_supplier");
    // Now the history holds two forms: a third way of numbering says nothing.
    await add("BTX-2026-23", 20, "990.00");
    expect((await add("RE/77", 23, "1,050.00"))!.findings.map((x) => x.code)).not.toContain("unusual_for_supplier");
  });
});
