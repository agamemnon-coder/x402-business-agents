// Property test (22 Dec 2026, review M1 and M2) of what a person's typing may never end (src/ap/correct.ts): fields typed
// in any order from a few values, on a photo nobody could read, on a readable invoice, and on one whose supplier was not
// read. The rule, written out again here without the code under test: once an account was suspected fraud under a name a
// person typed, the invoice is not cleared, not ready and not payable while that account is the one to be paid, unless
// the supplier is again the one the document itself gave with it. A name typed wrong over the account that is on file for
// the supplier now is the one thing that ends by typing it right. No network.
import fc from "fast-check";
import { beforeAll, expect, it } from "vitest";
import { evaluate } from "../src/ap/checks.js";
import { useDocStore } from "../src/ap/docStore.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import type { CorrectionFields } from "../src/lib/correctionFields.js";
import { EN } from "./fakes/apInvoices.js";
import { onFile } from "./fakes/onFile.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";

const A = { name: "Bergtex Textil GmbH", iban: "DE89370400440532013000", bic: "COBADEFFXXX" }, B = { name: "Waterland Verpakking B.V.", iban: "NL20INGB0001234567", bic: "INGBNL2A" };
const FREE = "NL91ABNA0417164300";
const NAMES = [A.name, B.name, "Noordzee Drukkers B.V.", "Bergtex Textll GmbH"];
const step: fc.Arbitrary<CorrectionFields> = fc.record({
  vendor: fc.constantFrom(...NAMES), iban: fc.constantFrom(A.iban, B.iban, FREE), currency: fc.constantFrom("EUR", "JPY", "USD"), bic: fc.constantFrom(A.bic, B.bic, ""),
  issue_date: fc.constantFrom("2026-11-02", "2026-12-01", ""), reference: fc.constantFrom("Order 1", "BTX-2026-21"), invoice_no: fc.constantFrom("BTX-2026-21", "N-7"), total: fc.constantFrom("119.00", "1850.00"),
  credit_note: fc.constant(true as const),
}, { requiredKeys: [] }).filter((x) => Object.keys(x).length > 0 && Object.keys(x).length < 4);
/** What the page asks of a photo at least. */
const WHOLE: CorrectionFields = { vendor: A.name, invoice_no: "BTX-P-9", issue_date: "2026-11-02", currency: "EUR", total: "119.00", iban: B.iban };

let docs: { photo: Buffer | Uint8Array; whole: Buffer | Uint8Array };
beforeAll(async () => { docs = { photo: await scanPdf(), whole: await pdfOf(EN.replace("DE89 3704 0044 0532 0130 00", B.iban).replace("COBADEFFXXX", B.bic)) }; });

async function engine() {
  const db = openDb(":memory:"), kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { kept.set(sha, Buffer.from(b)); return sha; }, get: (p) => kept.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) };
  const host = new EngineHost({ db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Clear Co", lang: "en" }, vault: null, feed: null } as never);
  await host.seed();
  onFile(db, B);
  return { db, host };
}
/** Whether the checks, on these very values and nothing earlier, suspect fraud; and whether only the name was the matter. */
function suspected(db: DB, id: string): { name: boolean } | null {
  const inv = apInvoice(db, id)!, f = evaluate(db, inv.reading, "", { docSha: inv.doc_sha256, now: new Date(), selfId: id }).findings.find((x) => x.code === "possible_fraud");
  return f ? { name: !f.signals!.some((s) => s.code === "bank_details_changed" || s.code === "account_name_mismatch") } : null;
}
const owner = (iban: string) => (iban === A.iban ? A.name : iban === B.iban ? B.name : null);

it("no order of typing ends a suspected fraud on the account that is still to be paid", async () => {
  let blocked = 0, ended = 0;
  // One ledger for each start, with its invoice in it: every run is undone, so each starts from the same rows.
  const at = async (start: string) => {
    const { db, host } = await engine();
    const { id } = (await host.upload({ bytes: start === "photo" ? docs.photo : docs.whole, filename: "a.pdf" })).invoice!;
    if (start === "no supplier") db.prepare("UPDATE ap_invoices SET vendor = '', reading_json = json_set(reading_json, '$.vendor', '') WHERE id = ?").run(id);
    return { db, host, id, first: apInvoice(db, id)!.reading };
  };
  const starts = { photo: await at("photo"), read: await at("read"), "no supplier": await at("no supplier") };
  await fc.assert(fc.asyncProperty(fc.constantFrom("photo" as const, "read" as const, "no supplier" as const), fc.array(step, { minLength: 2, maxLength: 6 }), async (start, steps) => {
    const { db, host, id, first } = starts[start];
    db.exec("BEGIN");
    try {
      /** Every account that was suspected under a typed version, and whether by its name alone each time. */
      const seen = new Map<string, boolean>();
      for (const fields of start === "photo" ? [WHOLE, ...steps] : steps) {
        const r = await host.correctInvoice({ person: "u_owner1", invoice_id: id, fields });
        if (!r.ok) continue;
        const inv = apInvoice(db, id)!, s = suspected(db, id), iban = inv.reading.iban;
        if (s) seen.set(iban, s.name && seen.get(iban) !== false);
        const only = seen.get(iban);
        if (only === undefined || (only && owner(iban) === inv.vendor) || (first.iban === iban && inv.vendor === first.vendor)) { if (only !== undefined) ended++; continue; }
        blocked++;
        expect(inv.findings.some((x) => x.code === "possible_fraud" && x.level === "block"), JSON.stringify([start, fields])).toBe(true);
        expect([holdAsked(inv).clear, inv.status]).toEqual([false, "blocked"]);
      }
    } finally { db.exec("ROLLBACK"); }
  }), { numRuns: 16, seed: 20261222, endOnFailure: true });
  // The rule was met often enough to mean something.
  // 22 Dec 2026: 400 runs with another seed passed too; these are few so the suite stays quick.
  expect(blocked).toBeGreaterThan(10);
  expect(ended).toBeGreaterThan(0);
}, 60_000);
