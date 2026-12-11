// P13-042: a closed period stays closed outside the ledger too. Pushing the books to an accounting system (Xero, Exact)
// refuses a journal entry dated in a month the ledger has closed: a late correction goes as a reversal in an open
// month, never into a period whose balances were already reported. Breaks if such an entry reaches the system, or if
// an entry in an open month is held back.
import { describe, expect, it } from "vitest";
import type { JournalEntry } from "../src/erp/model.js";
import { pushBooked, type BooksPush } from "../src/workplace/accounting.js";

const entry = (id: string, date: string): JournalEntry => ({ id, date, currency: "EUR", memo: "AP accrual", sourceRef: `INV-${id}`,
  lines: [{ glAccount: "4000", debitCents: 10_000, creditCents: 0, description: "cost" }, { glAccount: "1600", debitCents: 0, creditCents: 10_000, description: "payable" }] });

function books() {
  const sent: string[] = [];
  const c: BooksPush = { name: "fake", pushVendor: async () => "v", pushJournalEntry: async (j) => { sent.push(j.id); return `x-${j.id}`; }, findExisting: async () => null };
  return { c, sent };
}

describe("the books push and the closed periods", () => {
  it("refuses an entry dated in a closed month and sends the one in an open month", async () => {
    const b = books();
    const out = await pushBooked(b.c, { journals: [entry("JE-1", "2026-10-31"), entry("JE-2", "2026-11-03")] }, { closedThrough: "2026-10" });
    expect(b.sent).toEqual(["JE-2"]);
    expect(out[0]).toMatchObject({ id: "JE-1", outcome: "invalid" });
    expect(out[0]!.detail).toMatch(/closed through 2026-10/);
    expect(out[1]).toMatchObject({ id: "JE-2", outcome: "pushed" });
  });

  it("with no month closed, every valid entry goes", async () => {
    const b = books();
    await pushBooked(b.c, { journals: [entry("JE-1", "2026-10-31")] }, { closedThrough: null });
    expect(b.sent).toEqual(["JE-1"]);
  });
});
