// The question to a supplier about a stopped invoice (31 Dec 2026; docs/supplier-questions.md): whether there is a mail to
// send, its words in two languages, the day to ask again, and which later invoice may be the answer. Written by code: no
// model, no database, no clock. A person sends the mail from their own address; Purser sends nothing.
//
// The rule is "in doubt, no mail". There is one only when everything that stops the invoice is something its supplier alone
// can put right (ASKABLE), and nothing says anything about the bank account, the sender, fraud, a steering text, hidden text
// or a look-alike (NEVER_ASK), also as a mere note: somebody who writes to a fraudster gets a better invoice from a
// fraudster. Then a person calls, as before. A code nobody decided on (it is in none of the lists here) gives no mail either,
// and test/supplier-question.test.ts fails until somebody decides.
//
// It imports nothing of the engine: the Worker reads this file before any engine is loaded (test/cloud-engine-bundle.test.ts).
//
// The mail holds no account number, address or link, and of the supplier's own words only the invoice number, when it reads
// as one (safeNumber). Amounts come only from what the checks wrote down, and never from a scan: a model read those.
import { addBankDays } from "../lib/bankDays.js";
import { IBAN_LENGTHS } from "../lib/iban.js";
import { MONTHS } from "../lib/monthNames.js";
import { readFromScan } from "../lib/readBy.js";

/** A calendar day as YYYY-MM-DD, and one that exists. */
export const realDate = (s: string | null | undefined): s is string => { const d = /^\d{4}-\d{2}-\d{2}$/.test(s ?? "") ? new Date(`${s}T00:00:00Z`) : null; return !!d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };

export type Lang = "nl" | "en";
export interface AskFinding { level: string; code: string; message: string; twin_of?: string; replaced_by?: string; earlier?: { id: string } }
/** What is read here of the engine's view of an invoice (src/engine/host.ts InvoiceView); own and correction are the cloud's. */
export interface AskView {
  id: string; status: string; vendor: string; invoice_no: string; currency: string; total: string; due_date: string; read_by: string;
  issue_date?: string; received_at?: string; findings: AskFinding[];
  hold?: { reasons: { code: string; detail: string; of: string | null }[]; next: string | null };
  credit_note?: unknown; would?: unknown; own?: unknown; correction?: unknown; debit_hold?: unknown;
  practice_copy?: { of: string } | { id: string };
  same_invoice?: { others: { id: string }[] };
  /** The last four of the account it names, where the engine shows them (its test company only). */
  account_ending?: string;
  /** What was read of its parts: on one invoice alone, never in the list. */
  reading?: { subtotal: string; tax: string };
  /** The account it asks to be paid to, as its token or mark in the company's own copy; never its number. */
  account?: string;
}

/** What only the supplier can put right. Exactly these. */
export const ASKABLE: ReadonlySet<string> = new Set(["sum_mismatch", "totals_mismatch", "missing_fields"]);
/** About the account, the sender, fraud, a text that steers, text a person does not see, a look-alike, or a word of the Checker: no mail at any level, and never an answer. It holds every code of BANK_CODES in cloud/src/apWork.ts. */
export const NEVER_ASK: ReadonlySet<string> = new Set([
  "possible_fraud", "new_supplier", "bank_details_changed", "bank_change_language", "bic_unclear", "bank_details_invalid", "iban_invalid", "no_bank_details", "account_currency", "account_denied", "earlier_account_unread",
  "account_denied_before", "account_name_mismatch", "payee_blocked", "payee_at_bank", "payees_unreadable", "canary_account", "sandbox_second_account", "sandbox_real_iban", "einvoice_account",
  "peppol_several_accounts", "peppol_payee_not_seller", "ksef_several_accounts", "ksef_third_party",
  "lookalike_vendor", "mixed_scripts", "unknown_vendor", "sender_unverified", "came_by_flow", "came_unseen", "released_file",
  "instructions_in_document", "pressure_language", "hidden_text", "text_under_picture", "text_not_checked", "cut_off", "reading_unopened",
  "offer_not_invoice", "rejected_renumbered", "possible_split", "checker_hold", "checker_reject", "checker_word_ended", "second_look_missing",
]);
/** Everything else the checks can find: as a stop there is no mail, as a note it says nothing about one. */
export const OTHER_CODES: ReadonlySet<string> = new Set([
  "duplicate", "possible_duplicate", "rejected_before", "negotiated_before", "paid_claim", "opened_again", "credited_by_note", "old_invoice", "vat_not_expected", "far_above_usual",
  "ambiguous_total", "vat_unclear", "reference_wrong", "corrected", "cleared_by_person", "amount_not_expected", "order_closed", "unusual_amount", "unusual_for_supplier",
  "no_text", "not_read_in_full", "text_not_read", "read_from_scan", "einvoice_long_line", "ai_unavailable", "ai_reading_refused",
  "not_an_invoice", "maybe_a_bill", "receipt", "credit_note", "reminder", "reminder_words", "credit_words", "receipt_words", "direct_debit", "overdue",
  "country_not_paid", "currency_not_paid", "payment_not_planned", "payment_planned_later", "conversion_unanswered", "bank_file_given_back",
  "peppol_direct_debit", "peppol_not_a_bill", "peppol_not_a_transfer", "peppol_prepaid", "peppol_rule", "ksef_not_a_transfer", "ksef_part_paid", "ksef_rule", "ksef_settlement",
]);
/** What a copy of the first invoice is stopped for: the answer to a question has one of these, and may have what was asked. */
const COPY: ReadonlySet<string> = new Set(["duplicate", "possible_duplicate", "rejected_before"]);

const HELD: ReadonlySet<string> = new Set(["blocked", "needs_review", "needs_vendor"]);
const stops = (f: AskFinding): boolean => f.level !== "warn" && f.level !== "info";
const decided = (code: string): boolean => ASKABLE.has(code) || NEVER_ASK.has(code) || OTHER_CODES.has(code);
/** A note that says something a mail must not pass over. */
const doubt = (f: AskFinding): boolean => NEVER_ASK.has(f.code) || !decided(f.code);

export type WhyNot = "not_held" | "credit_note" | "own_bill" | "practice_copy" | "correction" | "account_or_sender" | "other_reason" | "nothing_to_ask" | "nothing_to_pay";
/** Whether there is something to ask this invoice's supplier, and what; else why not. The one place that decides it. */
export function askable(v: AskView): { ok: true; codes: string[] } | { ok: false; why: WhyNot } {
  const no = (why: WhyNot) => ({ ok: false as const, why });
  if (!HELD.has(v.status)) return no("not_held");
  if (v.credit_note) return no("credit_note");
  if (v.own || v.would) return no("own_bill");
  if (v.practice_copy && "of" in v.practice_copy) return no("practice_copy");
  if (v.correction) return no("correction");
  if (v.findings.some(doubt)) return no("account_or_sender");
  // Another supplier's invoice with the same number and total, and a bill its supplier collects, are decided on their own cards.
  if (v.debit_hold || v.same_invoice || v.findings.some((f) => stops(f) && !ASKABLE.has(f.code))) return no("other_reason");
  const asks = v.findings.filter(stops);
  if (!asks.length) return no("nothing_to_ask");
  if (asks.some((f) => /^needs a person: the total is 0\.00:/.test(f.message))) return no("nothing_to_pay");
  return { ok: true, codes: [...new Set(asks.map((f) => f.code))].sort() };
}

// ── What does not add up ──

const N = String.raw`-?\d{1,12}\.\d{2}`, CENTS = (s: string): number => { const m = /^(-?)(\d+)\.(\d{2})$/.exec(s)!; return (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number(m[3])); };
const SUM = new RegExp(`^the subtotal (${N}) plus tax (${N}) is (${N}), not the total (${N})$`), ODD = new RegExp(`^the subtotal (${N}) is not the total (${N}), and this line between them `);
const LINES = new RegExp(`^the lines add up to (-?)[A-Z]{3} ([\\d,]{1,15}\\.\\d{2})(?: \\((-?)[A-Z]{3} ([\\d,]{1,15}\\.\\d{2}) with the VAT, shipping and discount lines printed\\))?, the total says (-?)[A-Z]{3} ([\\d,]{1,15}\\.\\d{2});`);
type Sums = { kind: "sum"; sub: string; tax: string; is: string; total: string } | { kind: "odd"; sub: string; total: string } | { kind: "lines"; is: string; total: string } | { kind: "plain"; code: string };
const plainNo = (sign: string | undefined, s: string): string => `${sign ?? ""}${s.replace(/,/g, "")}`;

/** The amounts as the checks wrote them down; "plain" where they are a model's reading of a scan, or not written there. */
function sumsOf(v: AskView, f: AskFinding): Sums {
  const scan = readFromScan(v.read_by) || v.findings.some((x) => x.code === "read_from_scan"), plain = { kind: "plain" as const, code: f.code };
  if (scan || !/^[A-Z]{3}$/.test(v.currency)) return plain;
  const a = SUM.exec(f.message);
  if (a) return { kind: "sum", sub: a[1]!, tax: a[2]!, is: a[3]!, total: a[4]! };
  const b = ODD.exec(f.message);
  if (b) return { kind: "odd", sub: b[1]!, total: b[2]! };
  const c = LINES.exec(f.message);
  return c ? { kind: "lines", is: c[4] ? plainNo(c[3], c[4]) : plainNo(c[1], c[2]!), total: plainNo(c[5], c[6]!) } : plain;
}

/** How much more the total says than its parts make, in cents (less: a minus); null where no amount may be named. */
export function gapCents(v: AskView): number | null {
  const f = askable(v).ok && v.findings.find((x) => stops(x) && x.code !== "missing_fields"), s = f ? sumsOf(v, f) : null;
  return s && (s.kind === "sum" || s.kind === "lines") ? CENTS(s.total) - CENTS(s.is) : null;
}

// ── The mail ──

/** What a mail program makes a link of: a host, also one that ends in a digit before its dot, and an address in numbers. */
const LINK = /\bwww\b|https?|[\p{L}\d]\.\p{L}{2,}|\b\d{1,3}(?:\.\d{1,3}){3}\b/iu;
/** Words that ask for something or name an account, whatever number stands beside them. */
const ASKS = /(?<!\p{L})(?:pay|payee|acc|acct|account|iban|bic|swift|sort|bank|konto|rekening|rek|bel|call|tel|phone|mail|betaal|betalen|zahlen|send|stuur|urgent|spoed)(?!\p{L})/iu;
/** A bank's code (a BIC), and a sort code with its account. */
const bicLike = (w: string): boolean => /^[A-Z]{6}[A-Z\d]{2}(?:[A-Z\d]{3})?$/i.test(w) && w.slice(4, 6).toUpperCase() in IBAN_LENGTHS, SORT = /\b\d\d-\d\d-\d\d\b\D+\d{8}\b/;
/**
 * An invoice number a mail may repeat: letters, digits and the marks numbers have, with a digit in it and at most one word.
 * One that holds an account, a link, a formula, a sentence or a sign nobody sees is left out (""), and so is a long number
 * that ends as the account of the invoice does (`ending`). In doubt it is left out: the mail then names the day.
 */
export function safeNumber(no: string, ending = ""): string {
  const s = no.trim(), words = s.split(/[^\p{L}\d]+/u), digits = s.replace(/\D/g, "");
  if (s.length > 40 || / {2}/.test(s) || !/^[\p{L}\d][\p{L}\d ._/#-]*$/u.test(s) || !/\d/.test(s)) return "";
  if (LINK.test(s) || ASKS.test(s) || SORT.test(s) || words.some(bicLike) || words.filter((w) => /^\p{L}{2,}$/u.test(w)).length > 1 || (s.match(/ /g) ?? []).length > 3) return "";
  if (digits.length >= 8 && /^\d{4}$/.test(ending) && digits.endsWith(ending)) return "";
  const bare = s.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  for (let i = 0; i + 4 <= bare.length; i++) { const n = IBAN_LENGTHS[bare.slice(i, i + 2)]; if (n && /^\d\d$/.test(bare.slice(i + 2, i + 4)) && bare.length - i >= Math.min(n, 14)) return ""; }
  return s;
}

const dayWords = (iso: string, l: Lang): string => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MONTHS[l][m! - 1]} ${y}`; };
const money = (cur: string, n: string, l: Lang): string => { const [w, c] = n.split("."), g = w!.replace(/\B(?=(\d{3})+(?!\d))/g, l === "nl" ? "." : ","); return `${cur} ${g}${l === "nl" ? "," : "."}${c}`; };

/** Which invoice it is, as it stands after "op" or "on": its number and day, or the day alone. */
function which(v: AskView, l: Lang): { it: string; subject: string } {
  const no = safeNumber(v.invoice_no, v.account_ending), at = realDate(v.issue_date) ? v.issue_date : null, came = (v.received_at ?? "").slice(0, 10), nl = l === "nl";
  if (no) return { it: at ? `${nl ? "factuur" : "invoice"} ${no} ${nl ? "van" : "of"} ${dayWords(at, l)}` : `${nl ? "factuur" : "invoice"} ${no}`, subject: `${nl ? "Factuur" : "Invoice"} ${no}` };
  const day = at ? `${nl ? "van" : "of"} ${dayWords(at, l)}` : realDate(came) ? `${nl ? "die wij kregen op" : "that we received on"} ${dayWords(came, l)}` : "";
  return { it: `${nl ? "jullie factuur" : "your invoice"} ${day}`.trim(), subject: `${nl ? "Jullie factuur" : "Your invoice"} ${day}`.trim() };
}

/** The fields a reading lacks, out of the checks' own words: only names from this list. */
const FIELDS = ["vendor", "invoice no", "total", "currency"] as const;
function missingOf(f: AskFinding): string[] {
  if (/^needs a person: the total .* is not a plain amount$/s.test(f.message)) return ["amount"];
  const m = /^needs a person: the reading lacks ([a-z, ]+)$/.exec(f.message);
  return m ? FIELDS.filter((k) => m[1]!.split(", ").includes(k)) : [];
}
const LACKS: Record<Lang, Record<string, string>> = {
  nl: { vendor: "de naam van jullie bedrijf", "invoice no": "een factuurnummer", total: "een totaalbedrag", currency: "de munt van het bedrag, zoals EUR", amount: "een totaalbedrag dat wij kunnen lezen" },
  en: { vendor: "the name of your company", "invoice no": "an invoice number", total: "a total amount", currency: "the currency of the amount, such as EUR", amount: "a total amount that we can read" },
};
const list = (xs: string[], and: string): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${and} ${xs.at(-1)!}`);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export interface Mail { subject: string; body: string }
/**
 * The mail for this invoice, or null where askable says no. `first`: the day it was asked the first time; then it is the
 * shorter second mail. `company`: the name of the company that asks, under it.
 */
export function draftOf(v: AskView, company: string, l: Lang, first: string | null = null): Mail | null {
  if (!askable(v).ok) return null;
  const nl = l === "nl", w = which(v, l), m = (n: string) => money(v.currency, n, l), under = company.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const mail = (subject: string, lines: string[]): Mail => ({ subject, body: [nl ? "Hallo," : "Hello,", "", ...lines, "", nl ? "Met vriendelijke groet," : "Kind regards,", under].join("\n") });
  if (first) {
    const day = dayWords(first, l);
    return mail(`${nl ? "Herinnering" : "Reminder"}: ${w.subject.charAt(0).toLowerCase() + w.subject.slice(1)}`, nl
      ? [`Op ${day} vroegen wij om een verbeterde versie van ${w.it}. Die hebben wij nog niet. Willen jullie hem sturen? Tot die tijd betalen wij deze factuur niet.`]
      : [`On ${day} we asked for a corrected version of ${w.it}. We do not have it yet. Could you send it? Until then we cannot pay this invoice.`]);
  }
  const said: string[] = [], asks = v.findings.filter(stops), sums = asks.filter((f) => f.code !== "missing_fields").map((f) => sumsOf(v, f)), lacks = [...new Set(asks.filter((f) => f.code === "missing_fields").flatMap(missingOf))];
  for (const s of sums) said.push(
    s.kind === "sum" ? (nl ? `Op ${w.it} staat een subtotaal van ${m(s.sub)} en ${m(s.tax)} btw. Samen is dat ${m(s.is)}, maar het totaal zegt ${m(s.total)}.` : `${cap(w.it)} shows a subtotal of ${m(s.sub)} and VAT of ${m(s.tax)}. Together that is ${m(s.is)}, but the total says ${m(s.total)}.`)
      : s.kind === "lines" ? (nl ? `Op ${w.it} zijn de regels samen ${m(s.is)}, maar het totaal zegt ${m(s.total)}.` : `The lines on ${w.it} add up to ${m(s.is)}, but the total says ${m(s.total)}.`)
        : s.kind === "odd" ? (nl ? `Op ${w.it} staat een subtotaal van ${m(s.sub)} en een totaal van ${m(s.total)}. Wij kunnen niet zien waar het verschil vandaan komt.` : `${cap(w.it)} shows a subtotal of ${m(s.sub)} and a total of ${m(s.total)}. We cannot see where the difference comes from.`)
          : s.code === "totals_mismatch" ? (nl ? `Op ${w.it} zijn de regels samen niet het totaal.` : `The lines on ${w.it} do not add up to the total.`)
            : nl ? `Op ${w.it} zijn het subtotaal en de btw samen niet het totaal.` : `The subtotal and the VAT on ${w.it} do not add up to the total.`);
  if (asks.some((f) => f.code === "missing_fields")) said.push(nl
    ? `Op ${sums.length ? "deze factuur" : w.it} missen wij ${list(lacks.map((k) => LACKS.nl[k]!), "en") || "iets wat wij nodig hebben om te betalen"}.`
    : `On ${sums.length ? "this invoice" : w.it} we miss ${list(lacks.map((k) => LACKS.en[k]!), "and") || "something we need to pay it"}.`);
  said.push(nl ? `Willen jullie een verbeterde factuur sturen? Wij betalen deze niet zolang ${sums.length ? "het bedrag niet klopt" : "dit ontbreekt"}.`
    : `Could you send a corrected invoice? We cannot pay this one while ${sums.length ? "the amounts do not add up" : "this is missing"}.`);
  return mail(`${w.subject}: ${sums.length ? (nl ? "het bedrag klopt niet" : "the amounts do not add up") : nl ? "er ontbreekt iets" : "something is missing"}`, [said.join(" ")]);
}

// ── When to ask again, and the answer ──

/** Five bank days after today, or two bank days before the due date when that is sooner; never before the next bank day. A due date that has passed: the next bank day. */
export function askAgainOn(today: string, due: string): string {
  const next = addBankDays(today, 1), week = addBankDays(today, 5), before = !realDate(due) ? week : due > today ? addBankDays(due, -2) : next, sooner = before < week ? before : week;
  return sooner > next ? sooner : next;
}

/** Whether a later invoice can stand beside the first one as its better version: nothing else stops it, and nothing about it is in doubt. */
const clean = (v: AskView): boolean => !v.credit_note && !v.correction && !v.debit_hold && !v.same_invoice && !v.findings.some((f) => doubt(f) || (stops(f) && !ASKABLE.has(f.code) && !COPY.has(f.code)));
/** What is read of an invoice to say whether two belong together: an AskView holds it, and so does the short row of each invoice (cloud/src/sameBill.ts). */
export interface Peer { id: string; status: string; vendor: string; received_at?: string; issue_date?: string; account?: string; credit_note?: unknown }
/** When an invoice came in and its own day (null: none that can be read), worked out once: it is set beside many others. */
const WHEN = new WeakMap<Peer, { at: number; day: string | null }>();
function when(p: Peer): { at: number; day: string | null } {
  let w = WHEN.get(p); if (!w) WHEN.set(p, w = { at: Date.parse(p.received_at ?? ""), day: realDate(p.issue_date) ? p.issue_date : null }); return w;
}
/** Whether `v` came in after the other one, or at that very moment and was filed after it. */
const cameAfter = (v: Peer, first: Peer): boolean => { const d = when(v).at - when(first).at; return d > 0 || d === 0 && v.id.localeCompare(first.id, "en", { numeric: true }) > 0; };
/**
 * Whether an invoice of the same supplier may be the corrected one of `first`. The one answer, for the question, for what an owner reads
 * before they carry on and for what is said where somebody signs. Every one that came in later may be. One that was here already may be
 * when its own date is not before the date of `first`: a supplier sends the right one first, or the mail was read in another order.
 * Without a date of one of the two that is not known, and then it counts: said too often costs a look, not said costs a payment.
 */
export const mayCorrect = (v: Peer, first: Peer): boolean => v.id !== first.id && !v.credit_note && (cameAfter(v, first) || ((mine, its) => mine === null || its === null || mine >= its)(when(v).day, when(first).day));

/**
 * The later invoices that look like the answer: received after this one, whenever it was asked, and stopped by the engine as
 * this very invoice again. The engine says so of the same supplier only, but for two cases that are left out here: another supplier's
 * invoice with the same number and total (same_invoice), and another number with the same total (twin_of), which a monthly
 * bill has too. Those a person can point at (others).
 */
export function answersTo(old: Pick<AskView, "id" | "received_at">, all: readonly AskView[]): AskView[] {
  return all.filter((v) => v.id !== old.id && v.status !== "rejected" && !!v.received_at && Date.parse(v.received_at) > Date.parse(old.received_at ?? "") && clean(v)
    && !!v.hold?.reasons.some((r) => (r.code === "duplicate" || r.code === "possible_duplicate") && r.of === old.id)
    && !v.findings.some((f) => f.twin_of === old.id));
}

const words = (name: string): string => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
/** The least a name has to be to be the same one: these letters, whatever their case and spaces. The callers know more spellings, and the account (cloud/src/sameBill.ts sameSupplier). */
export const sameWords = (a: string, b: string): boolean => words(a) !== "" && words(a) === words(b);
export type Same = (a: Peer, b: Peer) => boolean;
/** Whether an invoice goes its own way to its payment, or has gone it: no check holds it, and nobody refused it. */
export const goesOn = (v: Peer): boolean => !HELD.has(v.status) && v.status !== "rejected";
/**
 * This supplier's other invoices that may be the corrected one (mayCorrect), in every state but refused: for a person to point at one, never told as an answer. One of
 * them that goes on to be paid, or was paid, may be the corrected one under another number, which no check calls a copy: while
 * there is one, nobody waits for the supplier (cloud/src/questions.ts turnOf). Those first, then the newest. When it
 * was asked plays no part: the corrected one may be there before anybody says that they asked.
 */
export function everyOther(first: AskView, all: readonly AskView[], same: Same): AskView[] {
  const mine = all.filter((v) => v.status !== "rejected" && mayCorrect(v, first) && same(first, v)), told = new Set(answersTo(first, mine).map((v) => v.id));
  return mine.filter((v) => !told.has(v.id)).sort((a, b) => Number(goesOn(b)) - Number(goesOn(a)) || (b.received_at ?? "").localeCompare(a.received_at ?? "") || b.id.localeCompare(a.id));
}
/** The first ten of them: what a page lists. */
export const othersOf = (first: AskView, all: readonly AskView[], same: Same): AskView[] => everyOther(first, all, same).slice(0, 10);
/** Whether a person may point at it as the better one: not where something about its account, its sender or fraud is in doubt. */
export const pointable = (v: AskView): boolean => !v.findings.some(doubt);

/**
 * Whether what was asked about `first` is right on the other invoice: true, false, or null where nobody could check it. That no
 * check found anything is no proof: the checks say nothing of a total without its parts, or of lines they cannot read. So an
 * amount fits only where the subtotal and the VAT were read (`reading`, on one invoice alone) and make the total, and that
 * is not the total that was wrong; after lines that did not make the total, only where it is now what those lines came to.
 */
export function fits(code: string, v: AskView, first: AskView): boolean | null {
  const has = (...codes: string[]) => v.findings.some((f) => codes.includes(f.code));
  if (code === "missing_fields") return has(code) ? false : has("no_text") || !v.vendor || !v.invoice_no || !v.total || !v.currency ? null : true;
  if (has(...ASKABLE, "ambiguous_total")) return false;
  const [sub, tax, total] = [v.reading?.subtotal, v.reading?.tax, v.total].map((x) => (/^\d{1,12}\.\d{2}$/.test(x ?? "") ? CENTS(x!) : null));
  if (has("no_text", "vat_unclear") || sub == null || tax == null || total == null || sub + tax !== total || v.currency !== first.currency || v.total === first.total) return null;
  if (code !== "totals_mismatch") return true;
  const asked = first.findings.map((f) => (f.code === code ? LINES.exec(f.message) : null)).find(Boolean), is = asked ? CENTS(asked[4] ? plainNo(asked[3], asked[4]) : plainNo(asked[1], asked[2]!)) : null;
  return is !== null && Math.abs(is - total) <= 1 ? true : null;
}

/** The invoice a person took in place of the old one: they said so when they refused the old one, and the engine wrote it on the new one. Read from its findings, as an owner who carries on ends the hold and the finding stays. */
export const replacedBy = (old: string, all: readonly AskView[]): string | null =>
  all.find((v) => v.id !== old && v.findings.some((f) => f.code === "rejected_before" && f.earlier?.id === old && f.replaced_by === v.id))?.id ?? null;

export type ClosedWhy = "released" | "not_paid" | "paid" | "by_person";
/** Why a question is over once its invoice is not held any more; null while it is. */
export const overBecause = (status: string): ClosedWhy | null =>
  HELD.has(status) ? null : status === "rejected" ? "not_paid" : status === "paid" || status === "paid_elsewhere" ? "paid" : "released";
