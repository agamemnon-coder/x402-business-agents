// The free invoice check's worker (/assets/invoice-check.mjs): the page hands it a file's bytes or typed fields, it
// answers with what it read and what to look at. It runs apart from the page, so the page can stop it when a file takes
// too long, and it can reach nothing: its own policy is connect-src 'none' (src/check/bundle.ts checkWorkerCsp).
import { checkInvoice, compareInvoices, countedOf, reach, verdictOf, type Counted, type Finding, type Verdict } from "./check.js";
import type { Facts } from "./facts.js";
import { Refused, readFile, type Paper, type PdfJs, type Refusal } from "./read.js";
import { sheetRows, type Row } from "./sheet.js";
import { typedPaper, type TypedFields } from "./typed.js";
import type { Lang } from "./words.js";

/** `current`: the bytes are an earlier invoice, to lay beside the one already checked. `of`: the file the fields put right. */
type Ask = { id: number; lang: Lang; today: string } & ({ bytes: ArrayBuffer; current?: Paper } | { fields: TypedFields; of?: Paper } | { warm: true });
type Answer = { id: number } & ({ ok: true; paper: Paper; findings: Finding[]; /** Which headline stands above them. */ verdict: Verdict; /** What was counted and came out right. */ counted: Counted[]; rows: Row[]; typed: TypedFields; /** Too little was read to say that nothing was found. */ little: boolean; /** Only typed fields: what is missing was left empty by the visitor. */ asked: boolean } | { ok: false; why: Refusal } | { ready: true });

// The site's own copy of pdf.js, the same file Purser Cloud shows invoices with. A name esbuild leaves alone.
const PDFJS = "/assets/pdfjs.mjs";
let lib: Promise<PdfJs> | null = null;
const pdfjs = (): Promise<PdfJs> => (lib ??= import(PDFJS) as Promise<PdfJs>).catch((e: unknown) => { lib = null; throw e; });

const scope = self as unknown as { onmessage: ((e: MessageEvent<Ask>) => void) | null; postMessage(m: Answer): void };
scope.onmessage = (e) => { void answer(e.data).then((a) => scope.postMessage(a)); };

const fieldsOf = (f: Facts): TypedFields => ({ supplier: f.supplier, iban: (f.accounts.find((a) => !a.yours) ?? f.accounts[0])?.iban ?? "", holder: f.holder, vat: f.vat.find((v) => !v.customer)?.id ?? "", kvk: f.kvk[0]?.no ?? "", no: f.invoiceNo, date: f.date, due: f.due, subtotal: f.subtotal, tax: f.tax, total: f.total });

async function answer(ask: Ask): Promise<Answer> {
  try {
    if ("warm" in ask) { await pdfjs(); return { id: ask.id, ready: true }; }
    const read = "bytes" in ask ? await readFile(new Uint8Array(ask.bytes), pdfjs) : typedPaper(ask.fields, ask.lang, ask.of);
    const current = "bytes" in ask ? ask.current : undefined, paper = current ?? read;
    const findings = [...(current ? compareInvoices(read.facts, current.facts, ask.lang) : []), ...checkInvoice({ ...paper, lang: ask.lang, today: ask.today, typed: "fields" in ask && !ask.of })]
      .sort((a, b) => Number(b.ask) - Number(a.ask));
    const little = reach(paper.facts) === "little";
    return { id: ask.id, ok: true, paper, findings, verdict: verdictOf(findings, little), counted: countedOf(paper), rows: sheetRows(paper.lines, paper.facts, findings), typed: fieldsOf(paper.facts), little, asked: "fields" in ask && !ask.of };
  } catch (e) { return { id: ask.id, ok: false, why: e instanceof Refused ? e.why : "warm" in ask ? "no_reader" : "broken" }; }
}
