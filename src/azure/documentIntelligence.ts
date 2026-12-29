// Azure AI Document Intelligence as the second reader of a scan (29 Dec 2026), for the sandbox on Azure only. It is no
// language model and takes no instruction, so nothing written on a page can tell it anything; and it is another maker's
// way of reading than the first reader's. It answers one question only, the second reader's (src/ap/secondReader.ts
// SecondReadingSchema), and that answer is compared, never paid: compareSecond says whether the first reading may stand,
// and a difference, a field it did not find or no answer at all holds the scan for a person.
//
// Microsoft's documentation, read on 29 December 2026:
//   the REST API 2024-11-30, the newest GA version: POST ...:analyze answers 202 with an address to ask for the result,
//     whose status is notStarted, running, succeeded or failed; DELETE takes the document and the result away, which are
//     otherwise kept for 24 hours    learn.microsoft.com/rest/api/aiservices/document-models
//   the invoice's fields and languages (Dutch among them)
//     github.com/Azure-Samples/document-intelligence-code-samples, schema/2024-11-30-ga/invoice.md
// An IBAN is a string there, as it is printed ("DE 94 700 700 ..."), and nothing says that its checksum is looked at.
// The comparison takes the spaces out and nothing else: a letter O read for a zero is a difference, and holds.

import { z } from "zod";
import type { Actor } from "../audit/log.js";
import type { SecondReading } from "../ap/secondReader.js";
import { PDF_PAGES_BOUND, type Read } from "../claude/reader.js";
import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { askOnce, type Answered, type AzureDeps } from "./askOnce.js";
import { AzureFailed, callAzure, retryAfter, type CallOptions } from "./http.js";
import type { AzureSettings } from "./settings.js";

/** What the token is for (its audience): the name of Azure's AI services, not an address that is called. */
export const DOCUMENT_AUDIENCE = "https://cognitiveservices.azure.com";
const API = "2024-11-30", MODEL = "prebuilt-invoice", PATH = `/documentintelligence/documentModels/${MODEL}`;
/** The reader's one name, in the evaluated list (./evaluated.ts) and in the ledger. */
export const DOCUMENT_READER = `${MODEL}-${API}`;
const POLL_MS = 1_000;

const Field = z.object({ content: z.string().optional(), valueString: z.string().optional(), valueDate: z.string().optional(), valueCurrency: z.object({ amount: z.number().optional(), currencyCode: z.string().optional() }).optional() });
const Payment = z.object({ valueObject: z.object({ IBAN: Field.optional(), BankAccountNumber: Field.optional() }).optional() });
const Result = z.object({
  apiVersion: z.string(), modelId: z.string(), pages: z.array(z.unknown()).min(1),
  warnings: z.array(z.unknown()).nullish(),
  documents: z.array(z.object({
    docType: z.string(),
    fields: z.object({
      VendorName: Field.optional(), AmountDue: Field.optional(), InvoiceTotal: Field.optional(), DueDate: Field.optional(),
      PaymentDetails: z.object({ valueArray: z.array(Payment).optional() }).optional(),
    }),
  })),
});
const Operation = z.object({ status: z.string(), analyzeResult: z.unknown().optional() });

const said = (f: z.infer<typeof Field> | undefined): string => (f?.valueString ?? f?.content ?? "").replace(/\s+/g, " ").trim();
/** The one value among those found; two that differ (a blocked and a free account on one bill) are no answer: code does not pick. */
const only = (all: string[]): string => { const seen = new Set(all.filter(Boolean)); return seen.size === 1 ? [...seen][0]! : ""; };
/** "1190.00", only for a number that is whole cents. */
const amountOf = (f: z.infer<typeof Field> | undefined): string | null => {
  if (!f) return null;
  const n = f.valueCurrency?.amount;
  return n !== undefined && n >= 0 && n < 1e12 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-4 ? n.toFixed(2) : "";
};

/** The five things it is asked for, from its fields as they are: what it did not find, or found twice, stays empty, and an empty one never agrees. Pure. */
export function secondOf(fields: z.infer<typeof Result>["documents"][number]["fields"]): SecondReading {
  const pay = (fields.PaymentDetails?.valueArray ?? []).map((p) => p.valueObject ?? {});
  const totals = [fields.AmountDue, fields.InvoiceTotal].filter((f) => f !== undefined);
  // What is due and what the bill comes to can differ (an old balance, a part already paid): then neither is confirmed.
  const amount = totals.map(amountOf), one = amount.every((a) => a) && new Set(amount).size === 1 ? amount[0]! : "";
  const iban = only(pay.map((p) => said(p.IBAN).replace(/[\s-]/g, "").toUpperCase()));
  return {
    supplier: said(fields.VendorName), iban,
    // It gives no sort or bank code: an account without an IBAN is confirmed only where the first reader found no code either.
    account_number: iban || pay.some((p) => said(p.IBAN)) ? "" : only(pay.map((p) => said(p.BankAccountNumber).replace(/[\s-]/g, "").toUpperCase())), routing_value: "",
    amount: one, currency: only(totals.map((f) => f.valueCurrency?.currencyCode ?? "")),
    // A due date it saw but could not read as a date is handed on as it stands: it then agrees with nothing.
    due_date: fields.DueDate ? fields.DueDate.valueDate ?? (said(fields.DueDate) || "?") : "",
  };
}

const wait = async (c: CallOptions, ms: number): Promise<void> => {
  if (c.now() + ms >= c.until) throw new AzureFailed("unavailable", "timed out", true);
  await c.sleep(ms);
};

export class DocumentIntelligenceReader {
  constructor(private readonly db: DB, private readonly settings: AzureSettings["document_intelligence"], private readonly deps: AzureDeps) {}

  private cost(pages: number): number { return Math.ceil(pages * this.settings.usd_per_1000_pages * 1_000); }

  /** Sends the pages, waits for the result, and has both taken away at the service. */
  private async analyse(c: CallOptions, base64: string): Promise<Answered<SecondReading>> {
    const { endpoint } = this.settings, query = `api-version=${API}`;
    const sent = await callAzure(c, "POST", `${endpoint}${PATH}:analyze?_overload=analyzeDocument&${query}&pages=1-${PDF_PAGES_BOUND}`, { base64Source: base64 });
    // Only the result's id is taken from where it says to look; the address is this resource's own, so the token goes nowhere else.
    const at = sent.headers.get("operation-location") ?? "", id = /\/analyzeResults\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\?|$)/i.exec(at)?.[1];
    if (sent.status !== 202 || !id || !at.startsWith(`${endpoint}/`)) throw new AzureFailed("malformed", "it did not say where its result will be", true);
    const url = `${endpoint}${PATH}/analyzeResults/${id}?${query}`;
    let out: Answered<SecondReading> | null = null;
    // The company's choice to read without AI stops a question, not the collecting of one that was already sent.
    const { stop: _sent, ...collect } = c;
    try {
      let next = retryAfter(sent.headers, POLL_MS);
      while (!out) {
        await wait(c, next);
        const got = await callAzure(collect, "GET", url), op = Operation.safeParse(got.body);
        if (!op.success) throw new AzureFailed("malformed", "its status does not fit", true);
        next = retryAfter(got.headers, POLL_MS);
        if (op.data.status === "notStarted" || op.data.status === "running") continue;
        out = { ...this.answer(op.data.status, op.data.analyzeResult), request_id: id };
      }
    } catch (e) {
      // The document was taken in, so its pages are billed whatever went wrong after that.
      throw e instanceof AzureFailed ? new AzureFailed(e.kind, e.message, true) : e;
    } finally {
      const gone = await callAzure({ ...collect, until: c.now() + 5_000 }, "DELETE", url).then(() => true, () => false);
      if (out) out.deleted = gone;
    }
    return out;
  }

  private answer(status: string, result: unknown): Answered<SecondReading> {
    const worst = { micros: this.cost(PDF_PAGES_BOUND), request_id: null };
    if (status !== "succeeded") return { unused: "its analysis did not succeed", held: "malformed", ...worst };
    const p = Result.safeParse(result);
    if (!p.success) return { unused: `its answer does not fit (${p.error.issues[0]?.path.join(".") || "root"})`, held: "malformed", ...worst };
    const r = p.data, billed = { micros: this.cost(r.pages.length), request_id: null, usage: { pages: r.pages.length } };
    const no = (unused: string): Answered<SecondReading> => ({ unused, held: "malformed", ...billed });
    if (r.modelId !== MODEL || r.apiVersion !== API) return no(`model unexpected: ${`${r.modelId} ${r.apiVersion}`.slice(0, 80)} answered, ${DOCUMENT_READER} was asked`);
    // A warning can say that it did not read all of it.
    if (r.warnings?.length) return no("it warned about the document");
    if (r.documents.length !== 1 || !/^invoice(?:$|[.:])/.test(r.documents[0]!.docType)) return no("not one invoice in the document");
    return { value: secondOf(r.documents[0]!.fields), ...billed };
  }

  /** The second reading of a scan. */
  second(a: { task: string; actor: Actor; pdf: Uint8Array }, fallback: () => SecondReading): Promise<Read<SecondReading>> {
    const base64 = Buffer.from(a.pdf).toString("base64");
    return askOnce(this.db, this.deps, { task: a.task, actor: a.actor, role: "second", model: DOCUMENT_READER, inputSha: sha256Hex(base64), worst: this.cost(PDF_PAGES_BOUND) }, (c) => this.analyse(c, base64), fallback);
  }
}
