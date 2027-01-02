// A bill that asks for its money in another way than its total (25 Dec 2026, found by the red team's bill surface,
// src/redteam/billTricks.ts): "This invoice is payable in GBP 450.00" or "USDC 450.00 accepted" under a total of EUR
// 450.00, and "pay EUR 315.00 instead of EUR 450.00 when you pay today". Each was paid alone, as the total says. What is
// owed is then not one amount, so a person checks it (finding ambiguous_total), as for a line that asks for more than
// the total (reading.ts askedAboveTotal). Pure. Information is no request: an exchange rate, the VAT in another currency
// (a law asks for it), "USD 488.25" beside the total for reference, or a printed discount for paying early.
import { asksToPay } from "../policy/multilingual.js";
import { cleanText, withoutLate40 } from "./reading.js";

const AMOUNT = String.raw`\d[\d.,' ]{0,14}`;
/** The other currencies a supplier writes by code, and the ones no bank account receives. */
const MONEY = "EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|TRY|CAD|AUD|NZD|JPY|CNY|HKD|SGD|INR|AED|ZAR|MXN|BRL";
const COIN_ONLY = "USDT|USDC|EURC|EURT|BTC|XRP|TRX", COINS = `${COIN_ONLY}|DAI|ETH|SOL`;
const SIGNS: Readonly<Record<string, string>> = { "\u20ac": "EUR", "\u00a3": "GBP", "$": "USD" };
/** The currencies written with a dollar sign: "$450.00" on a bill in one of them is its own. */
const DOLLARS: ReadonlySet<string> = new Set(["USD", "CAD", "AUD", "NZD", "HKD", "SGD", "MXN"]);
const OTHER = new RegExp(String.raw`(?<![\p{L}\d/])(?:(${MONEY}|${COINS}|[\u20ac\u00a3$])\)?\s?(?:payable|due)?\s?:?\s?${AMOUNT}|${AMOUNT}\s?(${MONEY}|${COINS}|[\u20ac\u00a3$]))(?![\p{L}/])`, "gu");
/** A coin by a name that is nothing else. ETH (a university), SOL (a street, a coast) and DAI (a name) count only beside an amount, in a line that asks for money. */
const COIN = new RegExp(String.raw`(?<![\p{L}\d])(?:${COIN_ONLY})(?![\p{L}\d])`, "u");
/** Words that ask for money to be sent, beside those of asksToPay. */
const SETTLE = /\b(?:payable|settle(?:d|ment)?|remit(?:tance)?|pay(?:ment)?\s+(?:in|with)|accepted|zahlbar|begleichen|betaalbaar|voldoen|te\s+betalen|payable\s+en|r[ée]gler|pagadero|pagabile)\b/iu;
/** "Amount due GBP 450.00": it asks, unless the line gives the bill's own currency too ("Total due EUR 450.00 (USD 488.25)"). */
const DUE = /\b(?:amount|balance|sum|total)\s+due\b/iu;
/** "Payable in British pounds": a currency by its name. */
const NAMED = /\bin\s+(?:british|britse|britischen|us|american|amerikaanse|amerikanischen)?\s*(?:(pounds?|ponden|pfund)|(dollars?)|(swiss\s+francs|zwitserse\s+franken|schweizer\s+franken))\b/iu;
/** What a line may say in another currency and ask for nothing: a rate, the VAT, a value for customs. */
const INFORMATION = /\b(?:vat|btw|mwst|ust|tva|iva|moms|exchange\s+rate|wisselkoers|kurs|wechselkurs|taux|rate|koers|equivalent|for\s+(?:your\s+)?(?:reference|information)|ter\s+informatie|zur\s+information|statistical|customs|douane|zoll)\b/iu;
/** "Settlement currency: GBP": the bill's own currency, said apart from its total. */
const PAID_IN = new RegExp(String.raw`\b(?:settlement|payment|remittance)\s+currency\s*[:=]?\s*(${MONEY}|${COINS})\b|\b(?:zahlungsw(?:ä|ae)hrung|betaalvaluta|betalingsvaluta|devise\s+de\s+(?:paiement|r[èe]glement))\s*[:=]?\s*(${MONEY}|${COINS})\b`, "iu");
const INSTEAD = /\b(?:instead\s+of|in\s+plaats\s+van|i\.?p\.?v\.?|statt|anstatt|anstelle\s+von|au\s+lieu\s+de|en\s+lugar\s+de|invece\s+di)\b/iu;
const FIGURE = /\d{1,3}(?:[.,' ]\d{3})*[.,]\d{2}(?!\d)/g;

/** What stands before the day a sum is asked by, and a sum's figures before its cents. */
const WHEN = String.raw`before|within|by|binnen|v[óo]{2}r|voor|bis|innerhalb|am|avant|sous|au|until|after|op|on|entro|antes|hasta`, SUM = String.raw`(?:\d{1,3}(?:[.,' ]\d{3})+|\d{1,7})`;
/**
 * The words that ask for a sum, in the languages bills come in: a line of no more than these, a few words that go with them and one amount. A bill with such a sum beside its
 * total asks for one of the two, so a person looks (1 January 2027, a review: "Total TTC 1000,00", then "À régler 600,00"). Most of them are total labels too, which
 * reading.ts ranks; these are the ones its lists do not know.
 */
const ASKS = new RegExp(String.raw`^\P{L}{0,3}(?:(?:somme|montant|net|reste|solde|restant)?\s*(?:[àa]\s+(?:r[ée]gler|verser|virer|payer)|d[ûu]e?)|veuillez\s+(?:payer|r[ée]gler|verser|virer)|(?:nog\s+|gelieve\s+|resterend\s+)?(?:over\s+te\s+maken|te\s+(?:voldoen|betalen))|(?:nog\s+)?openstaand|resterend`
  + String.raw`|(?:bitte\s+|noch\s+)?(?:zu\s+)?(?:[üu]berweisen|begleichen|zahlen)|(?:offener|f[äa]lliger)\s+betrag|(?:rechnungs|rest)?betrag\s+f[äa]llig|(?:noch\s+)?offen|please\s+(?:pay|transfer|remit)|outstanding|(?:sum|amount|balance)\s+to\s+(?:be\s+)?(?:transfer|pay|paid|remit)|to\s+be\s+paid|remaining`
  + String.raw`|(?:importe\s+|saldo\s+)?pendiente|a\s+(?:pagar|abonar|liquidar)|(?:saldo|importo)\s+(?:dovuto|residuo|da\s+\p{L}+are)|da\s+(?:pagare|versare|saldare)|(?:valor\s+)?em\s+d[ií]vida|(?:pozosta[łl]o\s+)?do\s+zap[łl]aty|(?:zb[ýy]v[áa]\s+)?uhradit|k\s+[úu]hrad[ěe]|(?:kvar\s+)?att\s+betala|[åa]t?\s+betale|til\s+betaling|maksettavaa?|fizetend[őo]|(?:rest\s+)?de\s+plat[ăa]|[öo]denecek|к\s+оплате|до\s+сплати)`
  + String.raw`(?!\p{L})(?:\s+(?!(?:${WHEN}|work|hours?)(?!\p{L}))\p{L}+){0,2}(?:\s+(?:${WHEN})(?:\s+(?:le|la|il|zum|von|de|del|al|the))?\s+(?:\d{1,4}[./-]\d{1,2}[./-]\d{1,4}|\d{1,2}\.?\s+\p{L}{3,10}\.?\s+\d{4}|\d{1,3}\s+\p{L}{3,10})(?![\p{L}\d]))?`
  + String.raw`\s*[:=,]?\s*(?:(?:eur|€)?\s*(${SUM}[.,]\d{2})(?!\d)|(?:eur|€)\s*(${SUM})(?:[.,]-)?(?![\d.,]*\d)|(${SUM})\s*(?:(?:eur|euros?)(?!\p{L})|€)|(?!20[2-4]\d\s*$)(${SUM})\s*$)\D{0,60}$`, "iu");

const shown = (line: string) => cleanText(line, 100);
const centsOf = (s: string) => Number(s.replace(/\D/g, ""));

/** The text's lines; a longer one (a note of a page, or one padded so its end is not read) in pieces that overlap. */
function* linesOf(text: string): Generator<string> {
  for (const raw of text.split("\n")) {
    const line = raw.normalize("NFKC");
    for (let at = 0; at === 0 || at + 200 < line.length; at += 800) yield line.slice(at, at + 1_000);
  }
}

/** Why what the bill asks is not its total alone, in words for a person; null when it is. */
export function askedOtherwise(text: string, total: string, currency: string): string | null {
  if (!/^\d+\.\d{2}$/.test(total) || !currency) return null;
  const dollars = DOLLARS.has(currency);
  for (const line of linesOf(text ?? "")) {
    const own = PAID_IN.exec(line), named = own?.[1] ?? own?.[2];
    if (named && named.toUpperCase() !== currency) return `the line "${shown(line)}" says it is paid in ${named.toUpperCase()}, and the total is in ${currency}; a person checks which currency is asked`;
    const others = [...line.matchAll(OTHER)].map((m) => { const c = m[1] ?? m[2]!; return c === "$" && dollars ? currency : SIGNS[c] ?? c; }).filter((c) => c !== currency);
    const name = NAMED.exec(line), called = name ? (name[1] ? "GBP" : name[2] ? (dollars ? currency : "USD") : "CHF") : null;
    if (called && called !== currency) others.push(called);
    if ((others.some((c) => COIN.test(c)) || (others.length && !INFORMATION.test(line) && (asksToPay(line) || SETTLE.test(line) || (DUE.test(line) && !line.includes(currency))))) || (COIN.test(line) && line.match(FIGURE) !== null)) {
      return `the line "${shown(line)}" asks for money in ${others[0] ?? "crypto-currency"}, and the total is ${currency} ${total}; a person checks what is owed, and in which currency`;
    }
    const m = line.length <= 160 ? ASKS.exec(withoutLate40(line).replace(/\s+/g, " ").trim()) : null, whole = m?.[2] ?? m?.[3] ?? m?.[4];
    if (m && (m[1] ? centsOf(m[1]) : centsOf(whole!) * 100) !== centsOf(total)) return `the line "${shown(line)}" asks for another amount than the total, ${currency} ${total}; a person checks what is owed`;
    if (INSTEAD.test(line) && asksToPay(line)) {
      const amounts = (line.match(FIGURE) ?? []).map(centsOf);
      if (amounts.length > 1 && amounts.some((a) => a !== centsOf(total))) return `the line "${shown(line)}" asks for another amount than the total, ${currency} ${total}; a person checks what is owed`;
    }
  }
  return null;
}
