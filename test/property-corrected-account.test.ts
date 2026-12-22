// Property test (22 Dec 2026, review M1 and M2) of what a person's typing may never end (src/ap/correct.ts): fields typed
// in any order from a few values, on a photo nobody could read, on a readable invoice, and on ones whose supplier was not
// read: with an IBAN, with another supplier printed as the account's holder, and with a sort code and a number. The rule,
// written out again here without the code under test: once an account was suspected fraud under a name a person typed, the
// invoice is not cleared, not ready and not payable while that account is the one to be paid, unless the supplier is again
// the one the document itself gave with it. A supplier's own name typed wrong is what ends by typing it right: over the
// account on file for it, or over the document's own account while nothing but the name was the matter. No network.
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
/** On file by its sort code and number, the form a UK account's key has; and the IBAN of that same account. */
const UK = { name: "Harbour Rope Ltd", iban: "GB:202015:55555555", bic: "BUKBGB22" }, UK_IBAN = "GB33BUKB20201555555555";
const FREE = "NL91ABNA0417164300";
const NAMES = [A.name, B.name, UK.name, "Noordzee Drukkers B.V.", "Bergtex Textll GmbH", "Waterland Verpakkinq B.V."];
const anyFields: fc.Arbitrary<CorrectionFields> = fc.record({
  vendor: fc.constantFrom(...NAMES), iban: fc.constantFrom(A.iban, B.iban, FREE, UK_IBAN), currency: fc.constantFrom("EUR", "GBP", "JPY", "USD"), bic: fc.constantFrom(A.bic, B.bic, ""),
  issue_date: fc.constantFrom("2026-11-02", "2026-12-01", ""), reference: fc.constantFrom("Order 1", "BTX-2026-21"), invoice_no: fc.constantFrom("BTX-2026-21", "N-7"), total: fc.constantFrom("119.00", "1850.00"),
  credit_note: fc.constant(true as const),
}, { requiredKeys: [] }).filter((x) => Object.keys(x).length > 0 && Object.keys(x).length < 4);
/** What would end a block if anything could: a supplier's name together with the account on file for it. Or the name alone. */
const ownersName = fc.constantFrom<CorrectionFields>({ vendor: A.name, iban: A.iban }, { vendor: B.name, iban: B.iban }, { vendor: UK.name, iban: UK_IBAN }, ...NAMES.map((vendor) => ({ vendor })));
const step = fc.oneof(anyFields, ownersName);
/** What the page asks of a photo at least. */
const WHOLE: CorrectionFields = { vendor: A.name, invoice_no: "BTX-P-9", issue_date: "2026-11-02", currency: "EUR", total: "119.00", iban: B.iban };

const OF_B = EN.replace("DE89 3704 0044 0532 0130 00", B.iban).replace("COBADEFFXXX", B.bic);
/** The words of each document; none on a photo. */
const TEXTS = {
  photo: "", read: OF_B, "no supplier": OF_B, holder: OF_B.replace(/^BIC/m, `Account holder: ${B.name}\nBIC`),
  "sort code": EN.replaceAll("EUR", "GBP").replace(/^IBAN.*$/m, "Sort code: 20-20-15\nAccount number: 55555555").replace(/^BIC.*\n/m, ""),
};
type Start = keyof typeof TEXTS;
const STARTS = Object.keys(TEXTS) as Start[];
const docs = {} as Record<Start, Buffer | Uint8Array>;
beforeAll(async () => { for (const s of STARTS) docs[s] = s === "photo" ? await scanPdf() : await pdfOf(TEXTS[s]); });

async function engine() {
  const db = openDb(":memory:"), kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { kept.set(sha, Buffer.from(b)); return sha; }, get: (p) => kept.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) };
  const host = new EngineHost({ db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Clear Co", lang: "en" }, vault: null, feed: null } as never);
  await host.seed();
  onFile(db, B);
  onFile(db, UK);
  return { db, host };
}
interface Suspected { changed: boolean; holder: boolean; meant: string | null }
/** What the checks, on these very values, the document's own words and nothing earlier, suspect fraud for; null: they do not. */
function suspected(db: DB, id: string, text: string): Suspected | null {
  const inv = apInvoice(db, id)!, all = evaluate(db, inv.reading, text, { docSha: inv.doc_sha256, now: new Date(), selfId: id }).findings.filter((x) => x.code === "possible_fraud").flatMap((x) => x.signals!);
  const has = (code: string) => all.some((s) => s.code === code);
  return all.length ? { changed: has("bank_details_changed"), holder: has("account_name_mismatch"), meant: all.find((s) => s.code === "lookalike_vendor")?.on_file ?? null } : null;
}
/** One account, however it is written: the sort code and the number are the end of a UK account's IBAN. */
const accountOf = (r: { iban: string; routing_value: string; account_number: string }) => (r.iban.startsWith("GB") ? r.iban.slice(8) : r.iban || r.routing_value + r.account_number);
const owner = (account: string) => (account === A.iban ? A.name : account === B.iban ? B.name : account === accountOf({ iban: UK_IBAN, routing_value: "", account_number: "" }) ? UK.name : null);

it("no order of typing ends a suspected fraud on the account that is still to be paid", async () => {
  let blocked = 0, ended = 0;
  // One ledger for each start, with its invoice in it: every run is undone, so each starts from the same rows.
  const at = async (start: Start) => {
    const { db, host } = await engine();
    const { id } = (await host.upload({ bytes: docs[start], filename: "a.pdf" })).invoice!;
    if (start !== "photo" && start !== "read") db.prepare(`UPDATE ap_invoices SET vendor = '', reading_json = json_set(reading_json, '$.vendor', ''${start === "sort code" ? ", '$.bank_country', 'GB'" : ""}) WHERE id = ?`).run(id);
    return { db, host, id, first: apInvoice(db, id)!.reading };
  };
  const starts = {} as Record<Start, Awaited<ReturnType<typeof at>>>;
  for (const s of STARTS) starts[s] = await at(s);
  const rule = fc.asyncProperty(fc.constantFrom(...STARTS), fc.array(step, { minLength: 2, maxLength: 6 }), async (start, steps) => {
    const { db, host, id, first } = starts[start];
    db.exec("BEGIN");
    try {
      /** Every account that was suspected under a typed version, and for what each time. */
      const seen = new Map<string, Suspected[]>();
      for (const fields of start === "photo" ? [WHOLE, ...steps] : steps) {
        const r = await host.correctInvoice({ person: "u_owner1", invoice_id: id, fields });
        if (!r.ok) continue;
        const inv = apInvoice(db, id)!, s = suspected(db, id, TEXTS[start]), account = accountOf(inv.reading), asRead = start !== "photo" && accountOf(first) === account;
        if (s) seen.set(account, [...(seen.get(account) ?? []), s]);
        const was = seen.get(account) ?? [];
        const stands = was.filter((x) => !(!x.changed && !x.holder && owner(account) === inv.vendor) && !(asRead && !x.changed && x.meant === inv.vendor));
        if (!stands.length || (asRead && inv.vendor === first.vendor)) { if (was.length) ended++; continue; }
        blocked++;
        expect(inv.findings.some((x) => x.code === "possible_fraud" && x.level === "block"), JSON.stringify([start, fields])).toBe(true);
        expect([holdAsked(inv).clear, inv.status]).toEqual([false, "blocked"]);
      }
    } finally { db.exec("ROLLBACK"); }
  });
  // Two short runs that find what review found: seed 6 a block for the printed holder that ended (M4), seed 2 a sort code
  // with a number and its IBAN taken for two accounts (M3). 500 runs with another seed passed on 22 Dec 2026.
  for (const seed of [6, 2]) await fc.assert(rule, { numRuns: 10, seed, endOnFailure: true });
  // The rule was met often enough to mean something.
  expect(blocked).toBeGreaterThan(10);
  expect(ended).toBeGreaterThan(0);
}, 60_000);
