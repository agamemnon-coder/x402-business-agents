// The free invoice check's worker (/assets/invoice-check.mjs). The page hands it a file: it answers with what it read, for
// the visitor to confirm. Then the page hands back that paper with what was confirmed, or nothing when the question was
// skipped, and it answers with what to look at. It runs apart from the page, so the page can stop it when a file takes too
// long, and it can reach nothing: its own policy is connect-src 'none' (src/check/bundlePaths.ts checkWorkerCsp).
import { CALL, accountsOn, checkInvoice, compareInvoices, countedOf, paidTo, reach, verdictOf, type Counted, type Finding, type Verdict } from "./check.js";
import type { Facts } from "./facts.js";
import { Refused, readFile, type Paper, type PdfJs, type Refusal, type XmlReader } from "./read.js";
import { countOf, tidySaid, type Said } from "./said.js";
import { placesOf, rateOn, sheetRows, type Row } from "./sheet.js";
import { saidIn, typedPaper, type TypedFields } from "./typed.js";
import type { Lang } from "./words.js";

/** What the page asks about: each value as read, and the paper's line it stands on. */
export interface Question { supplier: string; total: string; subtotal: string; tax: string; rate: string; /** An account is on it that we could not read. */ unread: boolean; accounts: { no: string; line: number; /** The words of the paper around it. */ words: string }[]; at: Record<string, number> }
/** `earlier`: the facts of an earlier invoice to compare with, read from a file of its own first. `paid`: the account the visitor says they paid to then. `before`: the one of this paper's accounts they say they paid before. */
type Ask = { id: number; lang: Lang; today: string } & ({ bytes: ArrayBuffer } | { judge: Paper; said?: Said; earlier?: Facts; paid?: string; before?: string } | { fields: TypedFields; earlier?: Facts } | { warm: true });
type Answer = { id: number } & ({ ok: true; paper: Paper; question: Question; rows: Row[] }
  | { ok: true; paper: Paper; findings: Finding[]; /** Which headline stands above them. */ verdict: Verdict; /** What was counted and came out right. */ counted: Counted[]; /** Whether the sum, and the VAT at its rate, were counted at all. */ summed: boolean; rated: boolean; rows: Row[]; /** For the call-back form. */ call: { supplier: string; no: string; total: string; iban: string }; /** Too little was read to say that nothing was found. */ little: boolean; /** Calling the supplier is what settles it. */ phone: boolean; earlier?: Facts | undefined; said?: Said | undefined }
  | { ok: false; why: Refusal } | { ready: true });

// The site's own copy of pdf.js, the same file Purser Cloud shows invoices with, and our reader of e-invoices with the version of this build.
declare const XML_VERSION: string;
const PDFJS = "/assets/pdfjs.mjs", XML = `/assets/invoice-xml.mjs?v=${XML_VERSION}`;
const once = <T>(load: () => Promise<T>) => { let had: Promise<T> | null = null; return () => (had ??= load()).catch((e: unknown) => { had = null; throw e; }); };
const pdfjs = once(() => import(PDFJS) as Promise<PdfJs>), xml = once(() => import(XML) as Promise<XmlReader>);

const scope = self as unknown as { onmessage: ((e: MessageEvent<Ask>) => void) | null; postMessage(m: Answer): void };
scope.onmessage = (e) => { void answer(e.data).then((a) => scope.postMessage(a)); };

/** The line an account stands on, and the one above when it stands there alone. */
function wordsAt(lines: readonly string[], line: number): string {
  const l = (lines[line] ?? "").trim(), above = (lines[line - 1] ?? "").trim();
  return `${l.replace(/[^\p{L}]/gu, "").length < 12 && above ? `${above} / ` : ""}${l}`.replace(/\s+/g, " ").slice(0, 160);
}
function question({ lines, facts: f }: Paper): Question {
  return { supplier: f.supplier, total: f.total, subtotal: f.subtotal, tax: f.tax, rate: rateOn(lines), unread: f.broken !== undefined, accounts: accountsOn(f, lines).slice(0, 6).map((a) => ({ ...a, words: wordsAt(lines, a.line) })), at: placesOf(lines, f) };
}

async function answer(ask: Ask): Promise<Answer> {
  try {
    if ("warm" in ask) { await Promise.all([pdfjs(), xml()]); return { id: ask.id, ready: true }; }
    const file = "bytes" in ask ? await readFile(new Uint8Array(ask.bytes), pdfjs, xml) : null;
    if (file) return { id: ask.id, ok: true, paper: file, question: question(file), rows: sheetRows(file.lines, file.facts, []) };
    const paper = "fields" in ask ? typedPaper(ask.fields, ask.lang) : (ask as { judge: Paper }).judge, typed = paper.kind === "typed";
    const given = "fields" in ask ? saidIn(ask.fields) : (ask as { said?: Said }).said, said = given && tidySaid(given);
    const was = (ask as { earlier?: Facts }).earlier, paid = (ask as { paid?: string }).paid, earlier = was && typeof paid === "string" ? paidTo(was, paid.slice(0, 200)) : was;
    const findings = [...(earlier ? compareInvoices(earlier, paper.facts, ask.lang, said) : []), ...checkInvoice({ ...paper, lang: ask.lang, today: ask.today, typed, said, known: earlier ? accountsOn(earlier).map((a) => a.no) : [], before: String((ask as { before?: string }).before ?? "").slice(0, 40) })].sort((a, b) => Number(b.ask) - Number(a.ask));
    const little = reach(paper.facts, said) === "little", c = said ? countOf(said) : null, on = accountsOn(paper.facts, paper.lines);
    return { id: ask.id, ok: true, paper, findings, verdict: verdictOf(findings, little), counted: countedOf({ facts: paper.facts, said }), summed: !!c, rated: !!c?.rate, rows: sheetRows(paper.lines, paper.facts, findings), little, phone: findings.some((f) => CALL.has(f.code)), earlier, said,
      call: { supplier: said?.supplier || paper.facts.supplier, no: paper.facts.invoiceNo, total: said?.total || paper.facts.total, iban: said?.iban || (on.length === 1 ? on[0]!.no : "") } };
  } catch (e) { return { id: ask.id, ok: false, why: e instanceof Refused ? e.why : "warm" in ask ? "no_reader" : "broken" }; }
}
