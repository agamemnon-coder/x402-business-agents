// "Try this model": it reads a few of Purser's own practice invoices, in three languages, whose right answers are known, as it
// would read a person's own. The page says how many of the fields were right and how long one took, so that a person sees
// whether this model, on this computer, is good enough. Nothing is filed. A field that is wrong here would be found by the
// checks too where code can read it on the paper; that is no reason to hide it.
import { sandboxPdf } from "../../../src/engine/sandboxDocs.js";
import { pdfText } from "../../../src/ap/pdfText.js";
import { ApReadingSchema, type ApReading } from "../../../src/ap/reading.js";
import { sameName } from "../../../src/ap/secondReader.js";
import { generateBatch, netOf, totalOf, vatOf, type SandboxInvoice } from "../../../src/sandbox/generator.js";
import { AiFailed } from "./loopback.js";
import { answerOf, cleaned, textQuestion } from "./reader.js";
import type { Chosen } from "./server.js";
import type { LocalAi } from "./turn.js";

const FIELDS = ["vendor", "invoice_no", "issue_date", "due_date", "currency", "subtotal", "tax", "total", "iban"] as const;
type Field = (typeof FIELDS)[number];
export interface Trial { model: string; done: number; of: number; fields: number; right: number; /** Which were wrong: the invoice's number, the field, what was read and what it is. */ wrong: { invoice: string; field: Field; read: string; is: string }[]; /** How long each took, in ms; the first also loads the model. */ took: number[]; /** Why one gave no answer. */ failed: string | null; over: boolean }

/** One invoice in Dutch, English and German, and one in another currency: the same every time. */
export function trialInvoices(): SandboxInvoice[] {
  const all = generateBatch({ seed: "try-this-model", pack: "month_end", n: 40, today: "2026-12-01", billTo: "My company" }).filter((i) => i.doc === "invoice" && (i.scenario === "clean" || i.scenario === "multi_line" || i.scenario === "foreign_currency"));
  const each = (["nl", "en", "de"] as const).flatMap((l) => all.find((i) => i.supplier.lang === l) ?? []), abroad = all.find((i) => i.currency !== "EUR" && !each.includes(i));
  return abroad ? [...each, abroad] : each;
}
export function truth(i: SandboxInvoice): Record<Field, string> {
  const cents = (n: number): string => (n / 100).toFixed(2), net = netOf(i.lines);
  return { vendor: i.supplier.name, invoice_no: i.invoiceNo, issue_date: i.issueDate, due_date: i.dueDate, currency: i.currency, subtotal: cents(net), tax: cents(vatOf(net, i.vat.pct)), total: cents(totalOf(i)), iban: i.supplier.iban };
}

/** Reads them one after another; `told` hears each step. Ends at once where the person stopped it or the program is gone. */
export async function tryModel(ai: LocalAi, chosen: Chosen, told: (t: Trial) => void): Promise<Trial> {
  const invoices = trialInvoices(), t: Trial = { model: chosen.model.name, done: 0, of: invoices.length, fields: 0, right: 0, wrong: [], took: [], failed: null, over: false };
  told({ ...t });
  for (const i of invoices) {
    const is = truth(i), { text } = await pdfText(await sandboxPdf(i, "My company"));
    try {
      const said = await ai.ask("try", textQuestion(text), chosen), r: ApReading = cleaned(answerOf(ApReadingSchema, said.text), text);
      t.took.push(said.ms);
      for (const f of FIELDS) {
        t.fields++;
        if (f === "vendor" ? sameName(r.vendor, is.vendor) : r[f] === is[f]) t.right++; else t.wrong.push({ invoice: is.invoice_no, field: f, read: r[f].slice(0, 80), is: is[f] });
      }
    } catch (e) {
      t.failed = e instanceof AiFailed ? e.message : "its answer could not be read";
      t.fields += FIELDS.length;
      if (e instanceof AiFailed && (e.kind === "stopped" || e.kind === "unavailable")) { t.over = true; told({ ...t }); return t; }
    }
    t.done++;
    told({ ...t });
  }
  t.over = true;
  told({ ...t });
  return t;
}
