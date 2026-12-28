// Five signs of invoice fraud that code looks for on every bill (24 Dec 2026; docs/security/fraud-defense.md "5b. Five more
// signs that hold a bill"): a rejected bill that comes back under a new number, an offer or pro forma dressed as an
// invoice, a bill its supplier credited, an account another supplier said is not theirs, and a very old bill. Pure: no
// model, no database, no network. Each one only holds the bill for a person (level "review"); none approves, pays or
// changes an amount. An owner may look and carry on with their passkey (src/lib/holdClear.ts); after that the approver
// signs the payment, it is never paid alone. That answer is tied to the exact sentence (src/ap/holdClearance.ts), so a
// sentence here never holds anything that changes by itself, such as a number of days up to today.

import { TWIN_DAYS } from "../config/checkNumbers.js";
import { sameInvoiceNo } from "../lib/invoiceKey.js";
import { toCents } from "../lib/money.js";
import { sameName } from "../policy/fraudCore.js";
import type { Finding, HistoryInvoice, InvoiceCase } from "./checkerCore.js";
import { dayForms, moneyForPeople } from "./lineFacts.js";
import { periodsDiffer, servicePeriods } from "./period.js";
import { cleanText, parseApFallback, realDate } from "./reading.js";

/** What the company's own ledger knows that two of these need (src/ap/fraudFacts.ts). */
export interface FraudFacts {
  /** This supplier's credit notes that name this bill, not rejected or blocked. */
  credits: { id: string; currency: string; total: string }[];
  /** Call-backs in which another supplier said the account on this bill is not theirs. */
  denials: { task: string; supplier: string }[];
}

/** Of these, what a second look finds from the stored reading and the ledger alone, with the document not open (src/ap/inbox.ts recheckUnread). */
export const FROM_LEDGER: ReadonlySet<string> = new Set(["credited_by_note", "account_denied", "account_denied_before"]);
export const FRAUD_CODES = ["rejected_renumbered", "offer_not_invoice", "credited_by_note", "account_denied_before", "old_invoice"] as const;
/** A bill dated more than this many days before it came in is very old. */
export const OLD_DAYS = 180;

const MONEY = /^\d+\.\d{2}$/;
const DAY_MS = 86_400_000;
const dayOf = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

/**
 * The dates a bill is measured from: the one read and the one code's own parser read, so a date only a model gave holds
 * more and never less; and the day it came in where the parser read none, or its date was not kept (null).
 */
function datesOf(read: string, own: string | null | undefined, received: string): number[] {
  const real = [...new Set([read, own ?? ""].filter(realDate))];
  return [...real, ...(!real.length || own === "" || own === null ? [received] : [])].map(dayOf).filter((d) => !Number.isNaN(d));
}

/**
 * What these checks find, beside `found` (what the checks before them found). `sameParty`: the checks' own word on whether
 * an earlier invoice is of the same supplier, by its name or its account (src/ap/checkerCore.ts).
 */
export function fraudChecks(c: InvoiceCase, found: readonly Finding[], sameParty: (x: HistoryInvoice) => boolean): Finding[] {
  const r = c.invoice.reading, text = c.invoice.text, out: Finding[] = [];
  const own = c.invoice.scan ? "" : c.invoice.typedDate ?? parseApFallback(text).issue_date;
  const supplier = cleanText(r.vendor, 80) || "a supplier with no name";

  // 1. The bill a person rejected, sent again under another number. Until now only the same number was recognised.
  const asked = MONEY.test(r.total) ? toCents(r.total) : null;
  if (asked !== null && r.invoice_no && !found.some((f) => ["duplicate", "possible_duplicate", "rejected_before", "credit_note"].includes(f.code))) {
    const cameAt = (x: HistoryInvoice) => x.comparedAt ?? x.receivedAt;
    const self = c.invoice.id !== null ? c.invoice.comparedAt ?? c.invoice.receivedAt ?? c.invoice.firstReceivedAt ?? null : null;
    const mine = datesOf(r.issue_date, own, c.invoice.receivedAt ?? c.invoice.firstReceivedAt ?? c.today);
    const months = c.invoice.scan ? [] : servicePeriods(text);
    // Only a second copy of a bill on file, the same but for its file: refusing that copy said nothing of the bill, and
    // next month's rent for the same amount would wait on it. The bill itself is compared with as any other.
    const secondCopy = (x: HistoryInvoice) => !!x.rejectedCopyOf?.length && c.history.some((o) => x.rejectedCopyOf!.includes(o.id) && o.id !== x.id
      && o.currency === x.currency && o.total === x.total && o.issueDate === x.issueDate && o.accountKey === x.accountKey);
    const before = c.history
      .filter((x) => x.state === "rejected" && x.id !== c.invoice.id && !x.creditNote && x.currency === r.currency && MONEY.test(x.total) && toCents(x.total) === asked)
      .filter((x) => !self || cameAt(x) <= self)
      // Rejected as the copy of this very bill: that was a word about the copy, never about this one.
      .filter((x) => !c.invoice.id || !x.rejectedCopyOf?.includes(c.invoice.id))
      .filter((x) => !secondCopy(x))
      .filter((x) => sameParty(x) && !sameInvoiceNo(x.invoiceNo, r.invoice_no) && !periodsDiffer(months, x.period))
      .filter((x) => datesOf(x.issueDate, x.ownIssueDate, x.receivedAt).some((a) => mine.some((b) => Math.abs(a - b) <= TWIN_DAYS * DAY_MS)))
      .sort((a, b) => (cameAt(a) < cameAt(b) ? -1 : cameAt(a) > cameAt(b) ? 1 : a.id < b.id ? -1 : 1))[0];
    if (before) out.push({ code: "rejected_renumbered", level: "review", of: before.id, detail: `${before.id} from ${cleanText(before.vendor, 80)}, for the same amount, was rejected by a person. This one has another number. A person decides whether it is a new bill.` });
  }

  // 2. An offer or a pro forma, by the document's own words, whatever a model or the word "invoice" called it.
  const says = offerLine(text);
  if (says) out.push({ code: "offer_not_invoice", level: "review", detail: `This looks like an offer or a pro forma: "${says}". Check whether you ordered it before you pay. A person decides.` });

  // 3. The supplier cancelled this bill, or a part of it, with a credit note. Purser never lowers the amount by itself.
  for (const n of c.known?.credits ?? []) {
    out.push({ code: "credited_by_note", level: "review", of: n.id, detail: `Credit note ${n.id}${MONEY.test(n.total) ? ` (${moneyForPeople(n.currency, n.total)})` : ""} from this supplier names this bill. Check how much is still owed before you pay: carrying on pays the full ${moneyForPeople(r.currency, r.total)}.` });
  }

  // 4. Another supplier said, when called back, that this account is not theirs. Not once it is on file for this supplier:
  // then a person called this supplier and the CFO signed it. Said once: the checker's own account_denied is the same fact.
  const sha = c.invoice.accountSha256?.toLowerCase();
  const denied = c.known?.denials[0];
  if (denied && sha && !found.some((x) => x.code === "account_denied") && !c.suppliers.some((s) => s.accountSha256?.toLowerCase() === sha && sameName(s.name, r.vendor))) {
    out.push({ code: "account_denied_before", level: "review", detail: `${cleanText(denied.supplier, 80)} said on a call-back (${denied.task}) that this bank account is not theirs. It is now on a bill from ${supplier}. This is a strong sign of fraud.` });
  }

  // 5. A bill from long ago, which may have been paid before the company used Purser. Measured from the day it came in,
  // never from today, or a bill that waits here would become old by waiting.
  const dated = [r.issue_date, own].filter(realDate).sort()[0];
  const came = dayOf(c.invoice.receivedAt ?? c.invoice.firstReceivedAt ?? c.today);
  if (dated && came - dayOf(dated) > OLD_DAYS * DAY_MS) {
    out.push({ code: "old_invoice", level: "review", detail: `This bill is dated ${dayForms(dated)[1]}, more than half a year before it came in. It may have been paid before. Check your bank.` });
  }
  return out;
}

// ── An offer or a pro forma, in its own words ──

/** A line as it is compared: no accents, nothing invisible, lower case, single spaces. */
const plain = (s: string) => s.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").replace(/[’‘`´]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
/** No title is longer than this. */
const TITLE_MAX = 80;
const PRO_FORMA_INVOICE = String.raw`(?:pro[ -]?forma[ -]?(?:factuur|factura|fattura|invoice|rechnung)|(?:facture|factura|fattura) pro[ -]?forma)`;
const NUMBER = String.raw`(?=[ .:#])(?: (?:nr|no|number|nummer)\b)? ?[.:#]{0,2} ?((?=[a-z0-9/-]*\d)[a-z0-9/-]+)`;
/** "PRO FORMA", "Proformafactuur": a title. */
const PRO_FORMA = new RegExp(`^(?:pro[ -]?forma|${PRO_FORMA_INVOICE})$`);
/** "Pro forma PF-88", "Proforma Invoice No. PF-88": a title too, or a reference on a real invoice, which then has its own title or number first. */
const PRO_FORMA_NO = new RegExp(`^(?:pro[ -]?forma|${PRO_FORMA_INVOICE})${NUMBER}$`);
/** A line that is only a number, as a label's value under it. */
const ONLY_NUMBER = /^(?=[a-z0-9/-]*\d)[a-z0-9/-]+$/;
const OFFER = /^(?:offerte|aanbieding|quotation|quote|angebot|devis)$/;
/** A line with the word invoice standing by itself ("Factuur", "INVOICE BTX-1"), and one with it in any form ("Factuurnummer: 3"). */
const INVOICE = /(?:^|\s)(?:factuur|invoice|rechnung|facture)(?=\s|$)/;
const INVOICE_PART = /factuur|invoice|rechnung|facture/;
/**
 * A real invoice's own title: the word alone, with its kind before it or its number after it ("Tax invoice", "Factuur",
 * "INVOICE BTX-1"). No label or sentence with that word is one ("Factuur aan: …", "Invoice due date", "Please pay this
 * invoice"), nor is the word with a date: a pro forma prints those as well.
 */
const BILL_TITLE = new RegExp(String.raw`^(?:(?:tax|vat|btw|commercial|sales|final|original|verkoop|eind)[ -]?){0,2}(?:factuur|invoice|rechnung|facture)(?:(?![ .:#]+\d{1,4}[/-]\d{1,2}[/-]\d{1,4}$)${NUMBER})?$`);
/** A bill's own number ("Factuurnummer: 3"). */
const OWN_NUMBER = /^(?:factuur|invoice|rechnungs|facture)[ -]?(?:nummer|number|nr|no)\b[.:# ]{0,4}[a-z0-9/-]*\d/;

/** The one condition that names the offer: "if you do not accept this offer", "als u geen vermelding wenst". */
const REFUSED_NL = String.raw`(?= (?:als|indien|wanneer)\b(?=[^.;!?]{0,80}\b(?:niet|geen|afwijs|weiger))(?=[^.;!?]{0,80}\b(?:wens|wil|aanneem|aanvaard|accepteer|akkoord|ingaa|afwijs|weiger))[^.;!?]{0,80}\b(?:aanbod|aanbieding|offerte|(?<!\bonder )[a-z]{0,20}vermelding|inschrijving|registratie|opname)\b)`;
const REFUSED_EN = String.raw`(?= (?:if|when)\b(?=[^.;!?]{0,80}\b(?:(?:do not|don't|did not|didn't|no longer) (?:accept|want|wish|agree|take|need)|decline|refuse|reject)\b)[^.;!?]{0,80}\b(?:offer|proposal|listing|registration|inclusion)\b)`;

/** It says what it is. Each is tried in a sentence that does not begin with a condition ("if this is not an invoice …"). */
const SAYS: readonly RegExp[] = [
  /\bdit (?:document |formulier |schrijven )?is (?:geen (?:btw[- ]?)?(?:factuur|rekening)|een (?:(?:vrijblijvend|commercieel|commerciele)e? )?(?:aanbod|aanbieding|offerte))\b/g,
  /\bthis (?:document |form |letter )?(?:is not|isn't) an? (?:vat |tax )?(?:invoice|bill)\b/g,
  /\bthis (?:document |form |letter )?is an? (?:offer|quotation|solicitation)\b/g,
  /\b(?:dies|das) ist (?:keine rechnung|(?:nur )?ein angebot)\b/g,
  /\bceci n'?est pas une facture\b/g,
  // The bill itself, never a part of it (VAT, a deposit), nor when, how, twice or in which case ("before delivery", "by
  // card", "if you returned it"), but for the case that the offer is not wanted: then it is one.
  new RegExp(String.raw`\bu bent niet verplicht (?:om )?(?:(?:dit|deze|het)(?: (?:hele|volledige|bovenstaande|genoemde))? (?:bedrag|factuur|rekening|nota|aanbod|voorstel) )?te betalen\b(?:${REFUSED_NL}|(?! (?:als|indien|wanneer|voor|voordat|vooraf|tot|totdat|nu|direct|meteen|ineens|in een keer|via|met|per|opnieuw|nogmaals|dubbel|tweemaal|twee (?:keer|maal))\b))`, "g"),
  new RegExp(String.raw`\byou are (?:under no obligation|not obliged|not required) to pay(?:(?= unless\b| ?[.,;!?)]| ?$)|${REFUSED_EN}| (?:us|anything|it)\b| (?:this|the|that|any)(?: (?:total|full|above|stated))? (?:amount|bill|invoice|sum|offer|proposal|document)\b)(?:${REFUSED_EN}|(?! (?:if|until|till|before|when|in advance|in full|up ?front|now|today|at once|immediately|extra|more|else|for|by(?! law\b)|with|via|through|twice|again|a second time|of (?:the |any )?(?:vat|tax|taxes|deposit))\b))`, "g"),
  // Paying means accepting an offer, a listing, or a registration in some register. "By paying you accept our terms" is an
  // honest bill's, also "the terms of our offer", and so is "by paying you confirm your registration" for a course;
  // "Payment means:" is a label.
  /\b(?:door (?:deze |uw )?(?:betaling|te betalen)|met (?:deze|uw) betaling|by paying|(?:your )?payment (?:constitutes|means(?= (?:that|you|your|acceptance)\b))|(?:mit der|durch) zahlung)\b[^.;!?]{0,60}?\b(?:accept|aanvaard|akkoord|agree|bevestig|confirm|akzeptier|bestatig|nehmen)[^.;!?]{0,50}\b(?:(?<!\b(?:voorwaarden van|terms (?:and conditions )?of|conditions of) (?:(?:onze|ons|het|de|our|the) )?)(?:aanbod|aanbieding|offerte|offer|angebot)|(?<!\b(?:onder|met) )[a-z]{0,20}vermelding|listing|eintrag|(?:inschrijving|opname|registratie|registration|inclusion)\b[^.;!?]{0,20}\b(?:in|op) [^.;!?]{0,40}(?:register|registry|gids|directory|database|databank|catalogus|catalogue))\b/g,
];
const CONDITION = /\b(?:if|unless|whether|als|indien|tenzij|mocht|wenn|falls|si)\b[^.;!?:,]*$/;

const sayIn = (line: string): boolean => SAYS.some((re) => [...line.matchAll(re)].some((m) => !CONDITION.test(line.slice(Math.max(0, m.index - 60), m.index))));

/**
 * The line in which a document says it is an offer or a pro forma, as it prints it, or null. Its text is data: what it
 * says here only ever holds the bill. A sentence may run over two or three lines.
 */
export function offerLine(text: string): string | null {
  const lines = text.split("\n").map((raw) => ({ raw, p: plain(raw) })).filter((x) => x.p);
  const quote = (from: number, n: number) => cleanText(lines.slice(from, from + n).map((x) => x.raw).join(" "), 120);
  const short = (p: string) => p.length <= TITLE_MAX;
  const isTitle = (p: string) => PRO_FORMA.test(p) || PRO_FORMA_NO.test(p);
  // Whether a real invoice's own title or number stands above line `i`: then a pro forma's number there is a reference.
  // A line with that very number is no such title.
  // Looked for once per number, so a long document made of such lines stays quick.
  const bills = lines.flatMap(({ p }, i) => ((short(p) && BILL_TITLE.test(p)) || OWN_NUMBER.test(p) ? [{ i, words: new Set(p.split(/[^a-z0-9/-]+/)) }] : []));
  const first = new Map<string, number>();
  const billAbove = (i: number, no: string): boolean => {
    let at = first.get(no);
    if (at === undefined) first.set(no, at = bills.find((b) => !b.words.has(no))?.i ?? Infinity);
    return at < i;
  };
  const reference = (p: string, i: number): boolean => {
    const next = lines[i + 1]?.p ?? "", no = PRO_FORMA_NO.exec(p)?.[1] ?? (ONLY_NUMBER.test(next) ? next : null);
    return no !== null && billAbove(i, no);
  };

  // Its title.
  const invoiceAt = lines.findIndex((x) => INVOICE.test(x.p) && !(short(x.p) && isTitle(x.p)));
  const at = lines.findIndex((x, i) => short(x.p) && isTitle(x.p) && !reference(x.p, i));
  if (at >= 0) return quote(at, 1);
  const offer = lines.slice(0, 15).findIndex((x) => OFFER.test(x.p));
  if (offer >= 0 && invoiceAt < 0 && !lines.slice(0, offer).some((x) => INVOICE_PART.test(x.p))) return quote(offer, 1);

  for (const n of [1, 2, 3]) {
    for (let i = 0; i + n <= lines.length; i++) if (sayIn(lines.slice(i, i + n).map((x) => x.p).join(" "))) return quote(i, n);
  }
  return null;
}
