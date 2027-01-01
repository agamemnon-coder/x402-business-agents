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
import type { CloseField, Places } from "../ap/closeUp.js";
import type { Compared, SecondReading } from "../ap/secondReader.js";
import { PDF_PAGES_BOUND, type Read } from "../claude/reader.js";
import type { DB } from "../db/open.js";
import { ungrouped } from "../lib/iban.js";
import { sha256Hex } from "../lib/terms.js";
import { askOnce, type Answered, type AzureDeps } from "./askOnce.js";
import { AzureFailed, callAzure, retryAfter, type CallOptions } from "./http.js";
import type { AzureSettings } from "./settings.js";

/** What the token is for (its audience): the name of Azure's AI services, not an address that is called. */
export const DOCUMENT_AUDIENCE = "https://cognitiveservices.azure.com";
const API = "2024-11-30", MODEL = "prebuilt-invoice", PATH = `/documentintelligence/documentModels/${MODEL}`;
/** The reader's one name, in the evaluated list (./evaluated.ts) and in the ledger. */
export const DOCUMENT_READER = `${MODEL}-${API}`;
/** Not more often than every two seconds, and as long as it asks to wait (Microsoft's page on its service limits). */
const POLL_MS = 2_000;
const pace = (h: Headers): number => Math.max(POLL_MS, retryAfter(h, POLL_MS));

/** Where something stands: a page, and the corners of it (x, y, x, y ...) in the page's own measure. */
const Region = z.object({ pageNumber: z.number(), polygon: z.array(z.number()).min(8).max(40) });
const Field = z.object({ content: z.string().optional(), boundingRegions: z.array(Region).optional(), valueString: z.string().optional(), valueDate: z.string().optional(), valueCurrency: z.object({ amount: z.number().optional(), currencyCode: z.string().optional() }).optional() });
type Field = z.infer<typeof Field>;
/** One way to pay: an IBAN, an account number, or a biller's code (which Purser never pays). */
const Way = z.object({ IBAN: Field.optional(), BankAccountNumber: Field.optional(), BPayBillerCode: Field.optional() });
const Fields = z.object({
  VendorName: Field.optional(), InvoiceId: Field.optional(), AmountDue: Field.optional(), InvoiceTotal: Field.optional(), DueDate: Field.optional(),
  PaymentDetails: z.object({ valueArray: z.array(z.object({ valueObject: Way.optional() })).optional() }).optional(),
});
/** A page's size and its words, each with how sure it is of it. Words that do not fit say nothing: then it is sure of nothing on that page, and no other part of the answer is lost for it. */
const Page = z.object({ pageNumber: z.number(), width: z.number().positive(), height: z.number().positive(), words: z.array(z.object({ content: z.string(), confidence: z.number().min(0).max(1), polygon: z.array(z.number()).min(8).max(40) })).max(20_000).catch([]) });
type Page = z.infer<typeof Page>;
const Result = z.object({
  apiVersion: z.string(), modelId: z.string(), pages: z.array(z.unknown()).min(1),
  warnings: z.array(z.unknown()).nullish(),
  documents: z.array(z.object({ docType: z.string(), fields: Fields })),
});
const Operation = z.object({ status: z.string(), analyzeResult: z.unknown().optional() });

/** What stands in a field: its value, or, where that is empty, its print. */
const said = (f: Field | undefined): string => (f?.valueString || f?.content || "").replace(/\s+/g, " ").trim();
/** An account without what is only its printing: spaces, signs between its groups, the word before it. */
const plain = (s: string): string => ungrouped(s.toUpperCase().replace(/^\s*IBAN\b\s*:?/, ""));
/** Whether a print holds more than one account: two that begin as an IBAN does, or more than one after the one that was taken from it. */
const twoIn = (print: string, iban: string): boolean => (print.toUpperCase().match(/\b[A-Z]{2}\d{2}(?=[\s.-]*[A-Z0-9])/g) ?? []).length > 1 || iban.length > 34 || /[A-Z]{2}\d{2}[A-Z0-9]{8,}/.test(plain(print).replace(iban, ""));
/** Whether a number is only the end of that IBAN, as older bills print it beside it. */
const endOf = (number: string, iban: string): boolean => number.length >= 7 && iban.endsWith(number);
/** "1190.00", only for a number that is whole cents. */
const amountOf = (f: Field): string => {
  const n = f.valueCurrency?.amount;
  return n !== undefined && n >= 0 && n < 1e12 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-4 ? n.toFixed(2) : "";
};
/** The one value they all give; "" where one gives none, or they differ: code does not pick. */
const same = (all: string[]): string => (all.length && all.every((x) => x && x === all[0]) ? all[0]! : "");

/** The one account a way to pay names, or "" where it names none that can be read, or two: an account number beside an IBAN has to be the end of it. */
function accountOf(w: z.infer<typeof Way>): string {
  const iban = plain(said(w.IBAN)), print = plain(w.IBAN?.content ?? ""), number = plain(said(w.BankAccountNumber));
  if (w.BPayBillerCode || (w.IBAN && !iban) || (w.BankAccountNumber && !number) || (print && !print.includes(iban)) || twoIn(w.IBAN?.content ?? iban, iban)) return "";
  return iban ? (!number || endOf(number, iban) ? `IBAN ${iban}` : "") : number;
}

/**
 * The five things it is asked for, from its fields as they are: what it did not find, or found in two ways, stays empty, and
 * an empty one never agrees; `unclear` tells a person what was found instead. Pure.
 */
export function secondOf(fields: z.infer<typeof Fields>): { value: SecondReading; unclear?: Partial<Record<Compared, string>> } {
  // An entry that names no account at all (a BIC alone) is no way to pay; one that names an account nobody can read is.
  const all = (fields.PaymentDetails?.valueArray ?? []).flatMap(({ valueObject: w }) => (w && (w.IBAN || w.BankAccountNumber || w.BPayBillerCode) ? [accountOf(w)] : []));
  // A number that is the end of the one IBAN beside it is that account once more, not another.
  const ibans = new Set(all.filter((x) => x.startsWith("IBAN "))), main = ibans.size === 1 ? [...ibans][0]! : "", ways = all.map((x) => (main && endOf(x, main) ? main : x));
  const totals = [fields.AmountDue, fields.InvoiceTotal].filter((f) => f !== undefined);
  // What is due and what the bill comes to can differ (an old balance, a part already paid): then neither is confirmed.
  const account = same(ways), amount = same(totals.map(amountOf)), isIban = account.startsWith("IBAN "), kinds = new Set(ways).size;
  const unclear = {
    ...(!account && ways.length ? { account: kinds > 1 ? `${kinds} accounts printed, not one` : "an account it could not read as one" } : {}),
    ...(!amount && totals.length ? { amount: totals.length > 1 ? "2 totals that are not one amount" : "an amount it could not read" } : {}),
  };
  return {
    value: {
      supplier: said(fields.VendorName), iban: isIban ? account.slice(5) : "",
      // It gives no sort or bank code: an account without an IBAN is confirmed only where the first reader found no code either.
      account_number: isIban ? "" : account, routing_value: "",
      amount, currency: same(totals.map((f) => f.valueCurrency?.currencyCode ?? "")),
      // A due date it saw but could not read as a date is handed on as it stands: it then agrees with nothing.
      due_date: fields.DueDate ? fields.DueDate.valueDate || said(fields.DueDate) || "?" : "",
    },
    ...(Object.keys(unclear).length ? { unclear } : {}),
  };
}

const box = (polygon: readonly number[]) => { const xs = polygon.filter((_, i) => i % 2 === 0), ys = polygon.filter((_, i) => i % 2 === 1), x = Math.min(...xs), y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; };
/**
 * Where the name, the number and the account stand, and how sure it is of the words there: the least sure one counts, and 0 where
 * it gave no figure. One that stands in two places, or on no page that is described, gives no place. Pure.
 */
export function placesOf(fields: z.infer<typeof Fields>, pages: readonly unknown[]): Pick<Read<SecondReading>, "places" | "sure"> & { sure: Record<CloseField, number> } {
  const known = pages.flatMap((p) => { const q = Page.safeParse(p); return q.success ? [q.data] : []; }), places: Places = {}, sure: Record<CloseField, number> = { supplier: 0, invoice_no: 0, account: 0 };
  const ibans = (fields.PaymentDetails?.valueArray ?? []).flatMap(({ valueObject: w }) => (w?.IBAN ? [w.IBAN] : w?.BankAccountNumber ? [w.BankAccountNumber] : []));
  const of: Record<CloseField, Field | undefined> = { supplier: fields.VendorName, invoice_no: fields.InvoiceId, account: ibans.length === 1 ? ibans[0] : undefined };
  for (const k of Object.keys(of) as CloseField[]) {
    const at = of[k]?.boundingRegions ?? [], page = known.find((p) => p.pageNumber === at[0]?.pageNumber);
    if (!at.length || !page || at.some((a) => a.pageNumber !== page.pageNumber)) continue;
    const b = box(at.flatMap((a) => a.polygon)), lines = at.length;
    // Lines far apart are not one name.
    if (b.h > page.height * 0.05 * lines || b.w <= 0 || b.h <= 0) continue;
    places[k] = { page: page.pageNumber, x: b.x / page.width, y: b.y / page.height, w: b.w / page.width, h: b.h / page.height };
    const inside = page.words.filter((w) => { const c = box(w.polygon), x = c.x + c.w / 2, y = c.y + c.h / 2; return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h; });
    if (inside.length) sure[k] = Math.min(...inside.map((w) => w.confidence));
  }
  return { ...(Object.keys(places).length ? { places } : {}), sure };
}

const wait = async (c: CallOptions, ms: number): Promise<void> => {
  if (c.now() + ms >= c.until) throw new AzureFailed("unavailable", "timed out", true);
  await c.sleep(ms);
};

export class DocumentIntelligenceReader {
  constructor(private readonly db: DB, private readonly settings: AzureSettings["document_intelligence"], private readonly deps: AzureDeps) {}

  private cost(pages: number): number { return Math.ceil(pages * this.settings.usd_per_1000_pages * 1_000); }

  /** Sends the pages, waits for the result, and has both taken away at the service. */
  private async analyse(c: CallOptions, base64: string, pages: number): Promise<Answered<SecondReading>> {
    const { endpoint } = this.settings, query = `api-version=${API}`;
    const sent = await callAzure(c, "POST", `${endpoint}${PATH}:analyze?_overload=analyzeDocument&${query}&pages=1-${pages}`, { base64Source: base64 });
    // Only the result's id is taken from where it says to look; the address is this resource's own, so the token goes nowhere else.
    const at = sent.headers.get("operation-location") ?? "", id = /\/analyzeResults\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\?|$)/i.exec(at)?.[1];
    if (sent.status !== 202 || !id || !at.startsWith(`${endpoint}/`)) throw new AzureFailed("malformed", "it did not say where its result will be", true);
    const url = `${endpoint}${PATH}/analyzeResults/${id}?${query}`;
    let out: Answered<SecondReading> | null = null, failed: unknown;
    // The company's choice to read without AI stops a question, not the collecting of one that was already sent.
    const { stop: _sent, ...collect } = c;
    try {
      let next = pace(sent.headers);
      while (!out) {
        await wait(c, next);
        const got = await callAzure(collect, "GET", url), op = Operation.safeParse(got.body);
        if (!op.success) throw new AzureFailed("malformed", "its status does not fit", true);
        next = pace(got.headers);
        if (op.data.status === "notStarted" || op.data.status === "running") continue;
        out = { ...this.answer(op.data.status, op.data.analyzeResult, pages), request_id: id };
      }
    } catch (e) { failed = e; }
    // Taken away whatever came of it, and the ledger says whether that worked: what stays is there for 24 hours.
    const deleted = await callAzure({ ...collect, until: c.now() + 5_000 }, "DELETE", url).then(() => true, () => false);
    if (out) return { ...out, deleted };
    // The document was taken in, so its pages are billed whatever went wrong after that.
    const f = failed instanceof AzureFailed ? failed : new AzureFailed("malformed", "its answer could not be read", true);
    throw new AzureFailed(f.kind, f.message, true, { request_id: id, deleted_at_service: deleted });
  }

  private answer(status: string, result: unknown, pages: number): Answered<SecondReading> {
    const worst = { micros: this.cost(pages), request_id: null };
    if (status !== "succeeded") return { unused: "its analysis did not succeed", held: "malformed", ...worst };
    const p = Result.safeParse(result);
    if (!p.success) return { unused: `its answer does not fit (${p.error.issues[0]?.path.join(".") || "root"})`, held: "malformed", ...worst };
    const r = p.data, billed = { micros: this.cost(r.pages.length), request_id: null, usage: { pages: r.pages.length }, served: `${r.modelId} ${r.apiVersion}` };
    const no = (unused: string): Answered<SecondReading> => ({ unused, held: "malformed", ...billed });
    if (r.modelId !== MODEL || r.apiVersion !== API) return no(`model unexpected: ${`${r.modelId} ${r.apiVersion}`.slice(0, 80)} answered, ${DOCUMENT_READER} was asked`);
    // The free tier reads two pages and says nothing of the rest: it confirms the whole document or nothing.
    if (r.pages.length !== pages) return no(`it read ${r.pages.length} of ${pages} pages`);
    // A warning can say that it did not read all of it.
    if (r.warnings?.length) return no("it warned about the document");
    if (r.documents.length !== 1 || !/^invoice(?:$|[.:])/.test(r.documents[0]!.docType)) return no("not one invoice in the document");
    return { ...secondOf(r.documents[0]!.fields), ...placesOf(r.documents[0]!.fields, r.pages), ...billed };
  }

  /** The second reading of a scan. */
  second(a: { task: string; actor: Actor; pdf: Uint8Array; pages?: number }, fallback: () => SecondReading): Promise<Read<SecondReading>> {
    const base64 = Buffer.from(a.pdf).toString("base64"), pages = a.pages ?? 0;
    // Without the number of pages nobody can tell whether it read them all.
    if (pages < 1 || pages > PDF_PAGES_BOUND) return Promise.resolve({ value: fallback(), source: "fallback", model: null, note: `not asked: ${pages || "an unknown number of"} pages` });
    return askOnce(this.db, this.deps, { task: a.task, actor: a.actor, role: "second", model: DOCUMENT_READER, form: "scan", inputSha: sha256Hex(base64), worst: this.cost(pages) }, (c) => this.analyse(c, base64, pages), fallback);
  }
}
