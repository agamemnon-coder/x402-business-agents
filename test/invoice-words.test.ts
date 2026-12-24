// 24 Dec 2026, a pilot firm's own invoices: a real reminder, credit note or receipt is never payable, not when it is
// filed, not when it is checked again and not after an owner released something else on it; an ordinary invoice that only
// mentions one ("bij te late betaling sturen wij een herinnering") waits for a person, who can end that with their passkey.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument, recheck, releaseDirectDebit, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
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
