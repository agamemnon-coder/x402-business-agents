// A discount the supplier prints for paying early (24 Dec 2026): "Bij betaling binnen 14 dagen mag u 2% korting
// aftrekken", "2% discount if paid within 10 days", "2/10 net 30", and the Dutch kredietbeperking: a surcharge in the
// total that you may leave off when you pay on time. Dutch and English.
//
// Shown to a person, and nothing else: no amount, no plan, no check and no hold reads it, and Purser itself pays the full
// total. The words are the supplier's, so they are data: whatever is in doubt is null. "Pay fast for a discount" is also
// a thief's trick, so an offer that hangs on another account, crypto, a card or a direct debit is no offer here. A
// discount named anywhere else on the bill is most often in the total already, so then nothing is shown either.
// src/engine/host.ts shows an offer only on a bill that is not held (test/printed-discount.test.ts, the refusals first).
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { amountsOn, readDate, realDate } from "./reading.js";

/** What the document prints: kept with it as it is filed (src/ap/inbox.ts), so the amount follows the bill's own total. */
export interface DiscountOffer { line: string; kind: "discount" | "surcharge"; bp: number | null; amount: string | null; days: number | null; date: string | null }
/** What it comes to on one bill, today. `line`: the supplier's own words, always shown beside it. */
export interface PrintedDiscount { line: string; until: string; pay: string; keep: string; kind: DiscountOffer["kind"] }

const MIN_BP = 50, MAX_BP = 500, MAX_DAYS = 60, MAX_LINE = 200, MAX_TEXT = 200_000;
const DAY = 86_400_000;

/** A line that speaks of a discount, or of the surcharge you may leave off. */
const WORD = /korting|discount|kredietbeperking/i;
const SURCHARGE = /kredietbeperking/i;
/**
 * The same said anywhere else in the document, with its other names: beside an offer it most often means that the
 * discount is in the total already, so nothing is shown (elsewhere() below names the only lines that may stand).
 */
const ANY_WORD = /korting|discount|kredietbeperking|\brabat|\brebate|\breduc(?:tie|tion)|\bskonto\b/i;
/** An amount with a minus before or behind it, or alone in brackets: something was taken off this bill already. Never "08.30 - 17.00". */
const TAKEN_OFF: readonly RegExp[] = [
  /(?:^|[\s:(])[-−–](?:(?:€|eur)\s?)?\d[\d.,]*[.,]\d{2}(?!\d|[.,]\d)/i, /^[-−–]\s\d[\d.,]*[.,]\d{2}(?!\d|[.,]\d)/, /[-−–]\s(?:€|eur)\s?\d/i, /(?:€|\beur)\s?[-−–]\s?\d/i,
  /\d[.,]\d{2}[-−](?=\s|$)/, /^\((?:(?:€|eur)\s?)?\d[\d.,]*[.,]\d{2}\)$/i,
];
/** Any of these in a line about a discount, in the short form's line, or (BESIDE) in the line right before or after the offer: nothing is shown. */
const NOT_AN_OFFER: readonly RegExp[] = [
  // Another way of paying, or another account.
  /incasso(?!kosten|bureau)|machtiging|direct debit|autopay|bitcoin|crypto|\b(?:btc|eth|usdt|usdc)\b|wallet|paypal|credit ?card|creditkaart|\bideal\b|tikkie|gift ?card|cadeaukaart/i,
  /\b(?:andere?|nieuwe?|gewijzigde?|other|another|new|different|changed)\s+(?:bank ?)?(?:account|rekening|bankrekening|rekeningnummer|iban|bank)/i,
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{2,4}){3,}/,
  // Taken off already, only for some, or over.
  /\b(?:toegepast|afgehaald|afgetrokken|meegenomen|opgenomen|verrekend|verwerkt|gegeven|gekregen|deducted|applied|taken off|was taken|has been|credited|alleen|uitsluitend|only|solely|provided|vervallen|verlopen|expired|(?:does|do) not apply|niet van toepassing)\b/i,
  // The same with a word before it, or none at all.
  /\b(?:reeds|al|already|inclusief|incl\.?|including|includes|na aftrek|after|less|net of|minus|verrekend|verwerkt)\b[^.;]{0,40}(?:korting|discount|verrekend|verwerkt|afgetrokken|in mindering|deducted|applied|included|taken off)/i,
  /\b(?:geen|zonder|niet|no|not|without|vervalt|never|nooit)\b/i,
  // On something else than this bill's total.
  /\b(?:volgende?|next|future|toekomstige?)\b|\b(?:vanaf|boven|meer dan|above|over|minimaal|minimum|from)\s+(?:€|eur|an? (?:amount|order))/i,
  /\bexcl|\bbtw\b|\bvat\b|\bnetto ?bedrag|\bnett? amount|\bgoods\b/i,
  // The discount itself was paid.
  /\b(?:korting|discount)[: ]+(?:(?:is|was|wordt)\s)?(?:betaald|paid)\b/i,
];

/** Within NEAR lines of the offer: it was taken off already, or it does not hold for this bill. */
const NEAR = 3;
const TAKEN_OR_NOT: readonly RegExp[] = [
  /\b(?:reeds|already|(?<!\b(?:op|van|voor|bij|over|aan|in) )al(?! (?:onze|ons|uw)\b)|inbegrepen|included|includes|aftrek|verdisconteerd|na (?:de )?korting|after (?:the )?(?:deduction|discount)|net of|verrekend|verwerkt|afgetrokken|afgehaald|van het totaal af|taken off|deducted|rekening (?:mee )?gehouden|taken into account|accounted for|reflect(?:s|ed)|aangepast|verlaagd|adjusted|reduced|lowered)\b/i,
  /\bin mindering\b(?! (?:te )?brengen)/i,
  /\b(?:geldt niet|gelden niet|niet (?:meer )?(?:geldig|van toepassing|voor)|no longer|not (?:valid|for|applicable)|(?:does|do) not|vervalt|vervallen|verlopen|beëindigd|gestopt|ingetrokken|withdrawn|expired|ended)\b|n['’]t (?:valid|apply)\b/i,
];
/** Within NEAR lines too: another way of paying, another account, or only for some. */
const ON_CONDITION = [NOT_AN_OFFER[0]!, NOT_AN_OFFER[1]!, /\b(?:alleen|uitsluitend|enkel|only|solely|exclusively)\b/i];
/**
 * In the line right before or after it, besides those: any "not", "without", "except" or "including", and a line that
 * points back at the offer ("Dit is ...", "This was ...", "Hiermee ..."): code does not know what it says of it.
 */
const BESIDE = [NOT_AN_OFFER[3]!, /^(?:dit|dat|this|that|it|deze|these)\b(?! (?:factuur|levering|invoice|bill|delivery)\b)|\b(?:hier|daar)(?:van|mee|in|bij|door|op|voor)\b/i, /\b(?:geen|zonder|niet|not|without|never|nooit|cannot|behalve|uitgezonderd|except|mits|minus|less|inclusief|including|incl|exclusief|excluding|excl)\b|n['’]t\b/i];
/** What nearly every bill says beside its total or its terms, and says nothing of an offer: with or without VAT, and paying late. */
const USUAL = /\b(?:inclusief|including|incl|exclusief|excluding|excl)\s(?:\d{1,2}(?:[.,]\d{1,2})?\s?%\s)?(?:btw|vat)\b|\b(?:btw|vat)\s(?:inbegrepen|included|excluded)\b|\b(?:niet[ -]tijdige?|niet op tijd|not (?:paid |received )?on time)\b/gi;

const PCT = /(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g;
/** When it has to be paid: "binnen 14 dagen", "within 10 days", "uiterlijk (op) 3 januari 2027", "voor 3-1-2027", "by 3 January 2027". */
const TIME = /\b(?:binnen|within|in)\s+(\d{1,2})\s+(?:dagen|days)\b|(uiterlijk(?:\s+op)?|v[oó]{2}r|by|before|on or before)\s+(\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\s+[a-z]{3,9}\s+\d{4})\b/gi;
/** The paying, and the condition: what tells an offer from a trade discount that happens to stand beside the terms. */
const IF_PAID = /\b(?:bij|indien|als|wanneer|mits|if|when|for|on)\b[^.;]{0,40}?(?:betal|betaal|voldoe|voldaan|ontvang|\bpaid\b|\bpay\b|\bpaying\b|\bpayment\b|\bsettle)|\bbetaalt? (?:u|je)\b|^(?:wordt|is) (?:de|deze|uw|onze) factuur\b[^.;]{0,40}?\bbetaald\b/i;
/**
 * What an offer may say besides its percentage, its amount and its days: a phrase, then single words. One word more
 * ("op arbeid", "has been given", "by cheque") and code does not know what the line says, so nothing is shown.
 */
const PHRASES = /\b(?:(?:na|vanaf) (?:de )?(?:factuurdatum|dagtekening|ontvangst(?: van (?:de|deze|uw|onze) factuur)?)|(?:after|from|of) (?:the )?(?:date of (?:the )?invoice|invoice date)|payment is (?:received|made)|in mindering (?:te )?brengen|(?:hebt|heeft|heb) (?:u|je) recht op|net \d{2} days)\b/gi;
const KNOWN = new Set(("bij indien als wanneer mits betaling betaalt betalen voldoening voldaan voldoet betalingsconditie betalingscondities betalingsvoorwaarde betalingsvoorwaarden betalingstermijn " +
  "u je uw wij we ons mag kunt krijgt ontvangt geniet geven verlenen bieden geldt een de het dan dit deze van op over factuur factuurbedrag totaalbedrag totaal bedrag korting betalingskorting kredietbeperking " +
  "kredietbeperkingstoeslag toeslag aftrekken eur euro if when for on pay paying settled you your may can take deduct get receive a an the this of discount early prompt payment settlement cash terms term conditions " +
  "total invoice amount bill we offer give then days").split(" "));
/** "Paid" ("is paid", "betaald is") is known only as part of the condition: "discount paid" says that it was given. */
const PAID = /((?:\b(?:if|when|indien|als|mits|wanneer)\b|^(?:wordt|is)(?= (?:de|deze|uw|onze) factuur\b))(?:(?!korting|discount)[^.;:]){0,60}?)\b(?:(?:is|wordt) (?:betaald|paid)|betaald (?:is|wordt)|betaald|paid)\b/gi;
/** Whether every word left of an offer is known, and no number or foreign sign is left. */
const allKnown = (rest: string): boolean => {
  const left = rest.replace(PHRASES, " ").replace(PAID, (_all, before: string) => before.replace(/^(?:wordt|is)\b/i, ""));
  return !/[^\p{L}\s:.,()€'’"“”/–-]/u.test(left) && (left.toLowerCase().match(/\p{L}+/gu) ?? []).every((w) => KNOWN.has(w));
};
/** The trade's own short form: 2/10 net 30, or 2% 10 days, net 30. */
const SHORT = /(?<![\d./,-])(\d(?:[.,]\d{1,2})?)(?:\s?%\s+|\s?%?\/)(\d{1,2})(?:\s+days)?,?\s+net\s+\d{2}\b/i;

/** One sentence, and the printed line it stands on. */
interface Said { s: string; line: number }
/** The document in sentences: a line that runs on in small letters is one with the next, and columns are kept apart. */
function sentences(text: string): Said[] {
  // A run of blanks becomes two first, enough to keep columns apart: the joining below would otherwise try every one of them.
  // "incl." and "excl." end no sentence: "Totaal incl. korting" is one.
  return text.slice(0, MAX_TEXT).replace(/\r/g, "").replace(/[ \t\u00a0]{2,}/g, "  ").replace(/\b(incl|excl)\.(?: |(?=\S))/gi, "$1 ").replace(/[ \t\u00a0]*\n[ \t\u00a0]*(?=[a-z])/g, " ").split("\n").filter((l) => l.trim())
    .flatMap((l, line) => l.split(/;|\||\s{2,}|[.!?](?=\s|$)/).map((s) => ({ s: s.replace(/\s+/g, " ").trim(), line })).filter((x) => x.s));
}

/** One sentence's offer; null: none in it. "doubt": it makes one that cannot be read for certain. */
function offerIn(s: string, surcharge: string | null): DiscountOffer | "doubt" | null {
  const short = SHORT.exec(s);
  if (short && (s.length > MAX_LINE || !allKnown(s.replace(short[0], " ")))) return "doubt";
  if (short) return { line: s, kind: "discount", bp: Math.round(Number(short[1]!.replace(",", ".")) * 100), amount: null, days: Number(short[2]), date: null };
  if (!WORD.test(s)) return null;
  if (s.length > MAX_LINE) return "doubt";
  const times = [...s.matchAll(TIME)];
  if (!times.length || !IF_PAID.test(s)) return null;
  const rest = s.replace(PCT, " ").replace(TIME, " "), pcts = [...s.matchAll(PCT)], amounts = amountsOn(rest);
  const kind = SURCHARGE.test(s) ? "surcharge" : "discount";
  // "You may leave the kredietbeperking off": its amount often stands on its own line.
  const amount = amounts[0]?.amount ?? (kind === "surcharge" ? surcharge : null);
  if (times.length > 1 || pcts.length > 1 || amounts.length > 1 || !(pcts.length || amount)) return "doubt";
  if (!allKnown(amounts[0] ? rest.slice(0, amounts[0].start) + rest.slice(amounts[0].end) : rest)) return "doubt";
  const t = times[0]!, written = t[3] ? readDate(t[3]) : null;
  if (t[3] && !realDate(written)) return "doubt";
  // "Before 3 January" is not 3 January any more.
  const date = written && /^(?:v[oó]{2}r|before)$/i.test(t[2]!) ? new Date(Date.parse(written) - DAY).toISOString().slice(0, 10) : written;
  // Left off, not put on top; and only with its amount: over what the percentage was taken differs by supplier.
  if (kind === "surcharge" && (!amount || !/aftrekken|in mindering|weglaten|niet te betalen/i.test(s))) return "doubt";
  return { line: s, kind, bp: pcts[0] ? Math.round(Number(pcts[0][1]!.replace(",", ".")) * 100) : null, amount, days: t[1] ? Number(t[1]) : null, date };
}

/** Another percentage with days of its own, in a line that does not say "korting": which of the two holds is not code's to say. */
const secondStep = (s: string): boolean => !WORD.test(s) && s.search(PCT) >= 0 && s.search(TIME) >= 0;

const euro = (s: string): string[] => amountsOn(s.replace(PCT, " ")).map((a) => a.amount);
const NOTHING = /^0+(?:\.0+)?$/;
/**
 * Whether a line with the word for a discount, that is no offer itself, may stand beside this offer: a discount of
 * nothing, or the surcharge's own line in the totals, with the offer's own amount or none. `next`: the column after it.
 */
function elsewhere(s: string, next: string, o: DiscountOffer): boolean {
  if (s.length > MAX_LINE || !allKnown(s.replace(PCT, " ").replace(/\d[\d.,]*/g, " "))) return false;
  const here = euro(s), printed = here.length || /\p{L}/u.test(next.replace(/\beur(?:o)?\b/i, "")) ? here : euro(next), pcts = [...s.matchAll(PCT)];
  if (printed.length === 1 ? NOTHING.test(printed[0]!) : !printed.length && pcts.length === 1 && Number(pcts[0]![1]!.replace(",", ".")) === 0) return true;
  return o.kind === "surcharge" && !/korting|discount/i.test(s) && (!printed.length || (printed.length === 1 && printed[0] === o.amount));
}

/** The one discount for paying early a document prints; null for none, for two different ones, and on any doubt. */
export function readPrintedDiscount(text: string): DiscountOffer | null {
  const all = sentences(text);
  const own = new Set(all.filter(({ s }) => SURCHARGE.test(s) && s.search(TIME) < 0).flatMap(({ s }) => { const a = euro(s); return a.length === 1 ? a : a.length ? ["", "-"] : []; }));
  const surcharge = own.size === 1 ? [...own][0]! : null;
  let found: DiscountOffer | null = null;
  const at = new Set<number>(), offers = new Set<number>();
  for (const [i, { s, line }] of all.entries()) {
    const o = offerIn(s, surcharge);
    if (o === "doubt") return null;
    if (!o) continue;
    if (NOT_AN_OFFER.some((r) => r.test(s))) return null;
    if (found && JSON.stringify({ ...found, line: "" }) !== JSON.stringify({ ...o, line: "" })) return null;
    found ??= o; at.add(line); offers.add(i);
  }
  if (!found) return null;
  // What is past the part that was read may say anything of it.
  if (ANY_WORD.test(text.slice(MAX_TEXT))) return null;
  const within = (line: number, n: number): boolean => { for (let d = -n; d <= n; d++) if (at.has(line + d)) return true; return false; };
  for (const [i, { s, line }] of all.entries()) {
    if (TAKEN_OFF.some((r) => r.test(s))) return null;
    const rest = s.replace(USUAL, " ");
    if (within(line, NEAR) && TAKEN_OR_NOT.some((r) => r.test(rest))) return null;
    if (offers.has(i)) continue;
    // The discount named anywhere else is not a second word for the offer: it may well be in the total already.
    if (ANY_WORD.test(s) && !elsewhere(s, all[i + 1]?.line === line ? all[i + 1]!.s : "", found)) return null;
    // What stands near the offer belongs to it: "this only holds for a direct debit". The bill's own account line does not.
    if (within(line, NEAR) && ON_CONDITION.some((r) => r.test(rest))) return null;
    if (within(line, 1) && (secondStep(s) || BESIDE.some((r) => r.test(rest)))) return null;
  }
  return found;
}

/** What the offer comes to on this bill today, or null: no date to count from, too small or too large, or over. */
export function discountNow(o: DiscountOffer, inv: { doc_kind: string; total: string; issue_date: string; due_date: string }, today: string): PrintedDiscount | null {
  if (inv.doc_kind !== "invoice" || !realDate(inv.issue_date) || !realDate(inv.due_date) || !/^(?:0|[1-9]\d{0,12})\.\d{2}$/.test(inv.total)) return null;
  const until = o.date ?? (o.days && o.days <= MAX_DAYS ? new Date(Date.parse(inv.issue_date) + o.days * DAY).toISOString().slice(0, 10) : null);
  if (!until || until < inv.issue_date || until > inv.due_date || until < today) return null;
  const total = toCents(inv.total), byPct = o.bp === null ? null : Math.floor((total * o.bp) / 10_000);
  let keep = byPct ?? 0;
  if (o.amount !== null) {
    // An amount beside the percentage is the discount itself, or what is left to pay; anything else is a doubt.
    const printed = toCents(o.amount);
    if (byPct !== null && Math.abs(printed - byPct) > 1 && Math.abs(total - printed - byPct) > 1) return null;
    keep = byPct !== null && Math.abs(printed - byPct) > 1 ? total - printed : printed;
  }
  if (keep <= 0 || keep * 10_000 < total * MIN_BP || keep * 10_000 > total * MAX_BP) {
    // A percentage of exactly the least, rounded down to a cent, is still that percentage.
    if (keep <= 0 || o.bp === null || o.bp < MIN_BP || o.bp > MAX_BP) return null;
  }
  return { line: o.line, until, pay: fromCents(total - keep), keep: fromCents(keep), kind: o.kind };
}

// Kept with the filed document, as what it prints of phone numbers is (src/policy/printedContacts.ts): the page is not
// opened again for every list. A bill's own words only, never those of the mail it came with.
const META = "printed_discount";
export function discountMeta(text: string): Record<string, string> {
  const o = readPrintedDiscount(text);
  return o ? { [META]: JSON.stringify(o) } : {};
}

/** The same for a document that was filed before (read again, or checked again): what it prints now is what counts. */
export function noteDiscount(db: DB, docSha: string, text: string): void {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(row?.meta_json || "{}") as Record<string, unknown>; } catch { return; }
  const now = discountMeta(text)[META];
  if (!row || meta[META] === now) return;
  if (now) meta[META] = now; else delete meta[META];
  db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify(meta), docSha);
}

/** The offer kept with a document, or null. */
export function discountOf(db: DB, docSha: string): DiscountOffer | null {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  try { const kept = (JSON.parse(row?.meta_json || "{}") as Record<string, unknown>)[META]; return typeof kept === "string" ? (JSON.parse(kept) as DiscountOffer) : null; } catch { return null; }
}

/** The invoices whose document prints one. */
export const billsWithDiscount = (db: DB): string[] =>
  (db.prepare(`SELECT i.id FROM ap_invoices i JOIN ap_documents d ON d.sha256 = i.doc_sha256 WHERE i.status IN ('ready', 'waiting_cfo', 'needs_vendor', 'blocked') AND instr(d.meta_json, '"${META}"') > 0 ORDER BY i.due_date, i.id LIMIT 200`).all() as { id: string }[]).map((r) => r.id);
