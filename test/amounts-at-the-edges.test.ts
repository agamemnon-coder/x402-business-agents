// Amounts at the edges (31 Dec 2026): a bill of nothing is never "ready", and VAT that a supplier rounds to a whole unit of a currency
// without a smaller one is that VAT, and one unit more is not (src/ap/checkerCore.ts, src/ap/reading.ts). The refusals first.
import { expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { parseApFallback, unexplainedTax } from "../src/ap/reading.js";
import { payApInvoice } from "../src/ap/pay.js";
import { openDb } from "../src/db/open.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { findingSentence } from "../src/ui/findingsNl.js";
import { pdfOf } from "./fakes/pdf.js";

const SUPPLIER = "Testlijn Internet B.V.", IBAN = "NL91ABNA0417164300", now = () => new Date("2026-12-31T09:00:00Z");
const parser = { ask: async (_a: unknown, f: () => unknown) => ({ value: f(), source: "fallback", model: null, note: "" }) } as never;
async function filed(lines: string[]) {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_t', ?, '4300', ?, 'TESTNL2A', 'EUR', 'LOCAL')").run(SUPPLIER, ibanSha(IBAN));
  const text = [SUPPLIER, "Voorbeeldweg 1", `IBAN ${IBAN}`, "FACTUUR", "Aan: Northwind B.V.", "Factuurnummer: TL-1", "Factuurdatum: 20-12-2026", ...lines].join("\n");
  const r = await ingestDocument(db, { dir: "", reader: parser, now, companyName: "Northwind B.V." }, { bytes: await pdfOf(text), filename: "x.pdf", source: "upload", meta: {} });
  if (r.kind !== "invoice") throw new Error(r.kind);
  return { db, inv: r.invoice };
}

it("a bill of 0.00 waits for a person, who hears that there is nothing to pay; nobody can send its payment", async () => {
  const { db, inv } = await filed(["Internet abonnement 1 € 0,00 € 0,00", "Totaal € 0,00"]);
  expect([inv.total, inv.status, inv.findings.map((f) => [f.code, f.level])]).toEqual(["0.00", "needs_review", [["missing_fields", "review"]]]);
  expect(inv.findings[0]!.detail).toMatch(/total is 0\.00: there is nothing to pay/);
  expect(findingSentence("missing_fields", inv.findings[0]!.detail)).toMatch(/totaal is 0,00: er valt niets te betalen/);
  await expect(payApInvoice(db, {} as never, inv.id, now())).rejects.toThrow(/not ready to pay/);
  // One cent is an amount as any other.
  expect((await filed(["Internet abonnement 1 € 0,01 € 0,01", "Totaal € 0,01"])).inv.status).toBe("ready");
});

const bill = (cur: string, net: string, rate: string, vat: string, total: string) => `Magyar Kft.\nINVOICE H-1\nInvoice date: 2 December 2026\nSubtotal ${cur} ${net}\nVAT ${rate}% ${cur} ${vat}\nTotal due ${cur} ${total}\n`;
const odd = (...a: Parameters<typeof bill>) => { const t = bill(...a); return unexplainedTax(t, parseApFallback(t)) !== null; };
it("VAT rounded to a whole forint or yen is its rate; a unit more, a part of a unit, or the same in euros is not", () => {
  // 27% of 155,462 is 41,974.74.
  expect(odd("HUF", "155,462.00", "27", "41,976.00", "197,438.00")).toBe(true);
  expect(odd("HUF", "155,462.00", "27", "41,975.20", "197,437.20")).toBe(true);
  expect(odd("EUR", "155,462.00", "27", "41,975.00", "197,437.00")).toBe(true);
  expect(odd("CZK", "155,462.00", "27", "41,975.00", "197,437.00")).toBe(true);
  // 10% of 155,462 is 15,546.2; and of 155,464 it is 15,546.4: rounded up, neither is a whole yen of it.
  expect(odd("JPY", "155,462.00", "10", "15,547.00", "171,009.00")).toBe(true);
  expect(odd("HUF", "155,462.00", "27", "41,975.00", "197,437.00")).toBe(false);
  expect(odd("HUF", "155,462.00", "27", "41,974.74", "197,436.74")).toBe(false);
  expect(odd("JPY", "155,465.00", "10", "15,547.00", "171,012.00")).toBe(false);
});
it("of two thousand forint bills, each rounded as the law there asks, none is stopped for its VAT; one unit over, each is", () => {
  const f = (c: number) => (c / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let stopped = 0, over = 0;
  for (let i = 0; i < 2_000; i++) {
    const net = (10_000 + i * 487) * 100, vat = Math.round((net * 0.27) / 100) * 100;
    if (odd("HUF", f(net), "27", f(vat), f(net + vat))) stopped++;
    if (odd("HUF", f(net), "27", f(vat + 100), f(net + vat + 100))) over++;
  }
  expect([stopped, over]).toEqual([0, 2_000]);
});
