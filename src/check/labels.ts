// The free invoice check: the labels suppliers print in other languages, as the product's parser knows them. A line that
// starts with one ("Sous-total", "Rechnungs-Nr.", "Fecha de emisión") is read under the English word; the paper on the
// page keeps the supplier's own. Pure, and only for reading: no line is changed in what the visitor sees.
import { amountsOn, labelled } from "../ap/reading.js";

const END = "(?![\\p{L}\\p{N}])";
const start = (words: string) => Object.assign(new RegExp(`^\\s*(?:${words})${END}[\\s:#.]*`, "iu"), { whole: new RegExp(`^(?:${words})$`, "iu") });
const INVOICE_NO = start("n\\. ?fattura|[čc][íi]slo (?:dokladu|faktury)|faktura [čc]\\.?|s[ąa]skaitos nr\\.?|n[uú]m[ée]ro (?:de (?:la )?)?(?:facture|factura|fatura|fattura)|n[°ºo]\\.?\\s*(?:de |da )?(?:la )?(?:facture|factura|fatura|fattura)|nr\\.?\\s*(?:fattura|faktury)|numer faktury|(?:facture|factura|fatura|fattura|faktura)(?:\\s+vat)?\\s*(?:n[°ºor]*|num[ée]ro|numero)?[.°º]*|faktura-?\\s?(?:nummer|nr)\\.?|rechnungs?-?\\s?(?:nummer|nr)\\.?|beleg-?\\s?(?:nummer|nr)\\.?|(?:factuur|nota)-?\\s?(?:nummer|nr)\\.?|(?:tax )?invoice\\s*(?:no|number|nr|ref(?:erence)?|#)\\.?");
const DUE = start("betales? senest|betalas senast|[àa] r[ée]gler avant(?: le)?|(?:datum )?splatnosti?|apmok[ėe]ti iki|betalen uiterlijk|vervalt op|vervaldag|zap[łl]ata do(?: dnia)?|pagar antes del?|(?:pagamento |da pagare )?entro il|date limite de r[èe]glement|payable by|date due|payment due|(?:date )?d[ée]lai de paiement|data de vencimento|(?:date )?(?:d['’]\\s?)?[ée]ch[ée]ance|date limite(?: de paiement)?|[àa] payer (?:avant|pour) le|(?:fecha de )?vencimiento|(?:data (?:di )?)?scadenza|(?:data de )?vencimento|termin p[łl]atno[śs]ci|(?:betalings)?frist|forfalds?-?(?:dato)?|f[öo]rfallo-?dato?u?m?|f[äa]llig(?:keit(?:sdatum)?)?(?: am| bis)?|zahlbar bis(?: zum)?|zu zahlen bis|verval-?\\s?(?:datum)?|uiterste betaaldatum|te betalen (?:voor|vóór|uiterlijk)|betalen (?:voor|vóór)|(?:payment )?due(?: date| by)?|pay by");
const DATE = start("(?:datum )?vystaven[íio]|i[šs]ra[šs]ymo data|d\\.\\s?d\\.?|tax point|datum (?:van de )?factuur|wystawiono(?: dnia)?|[ée]mise? le|del|date (?:de (?:la )?)?(?:facture|facturation)|date d['’]\\s?[ée]mission|date|fecha(?: de)?(?: la)?(?: factura| emisi[óo]n| expedici[óo]n)?|data(?: d[aei]l?l?a?)?(?: fattura| fatura| emiss[ãa]o| emissione| documento| wystawienia| emiss[ãa]o)?|fakturadat(?:o|um)|dato|rechnungsdatum|belegdatum|factuur-?\\s?datum|datum|invoice date|date of issue|issued?(?: on| date)?");
const SUBTOTAL = start("z[áa]klad dan[ěe]|sou[čc]et bez dph|celkem bez dph|suma be pvm|goods and services|som van de regels|totale merc[ei]|total marchandises|incid[êe]ncia|base h\\.?t\\.?|suma|(?:total|valor|montante) il[íi]quido|sous-?\\s?total(?: h\\.?t\\.?)?|(?:total|montant)\\s+(?:net\\s+)?h\\.?t\\.?(?:va)?\\.?|total (?:hors tva|sin iva|sem iva)|base (?:imponible|tribut[áa]vel|imposable)|(?:totale )?imponibile|subtotal|razem netto|suma netto|warto[śs][ćc] netto|bel[øo]b (?:ekskl|eks)\\.? moms|(?:i alt|total|subtotal|summa|sum|delsumma|delsum) (?:ekskl|eks|exkl|ex|excl)\\.? (?:moms|mva)|delsumm?a?|netto-?\\s?(?:betrag|summe|bedrag|totaal|belopp|bel[øo]p|bel[øo]b)?|summe netto|gesamt netto|zwischensumme|(?:totaal)?bedrag (?:excl|exclusief)\\.?(?: btw)?|(?:total|totaal|amount) (?:excl|exclusief|excluding|ex|before)\\.?(?: btw| vat)?|net (?:amount|total)");
const TAX = start("dph|da[ňn]|pvm|(?:montant |total )?t\\.?v\\.?a\\.?|(?:cuota |totale |importo |total |valor )?i\\.?v\\.?a\\.?|(?:heraf |total |utg[åa]ende )?moms|mva|merverdiavgift|podatek(?: vat)?|kwota vat|imposta|(?:zzgl\\.?|zuz[üu]glich|\\+) (?:mwst|ust|umsatzsteuer)\\.?|mehrwertsteuer|umsatzsteuer|(?:totaal )?btw(?:-?bedrag)?|vat(?: amount)?");
/** What is left to pay, after a deposit or on top of the total: it wins over a total. */
const TO_PAY = start("k [úu]hrad[ěe]|zb[ýy]v[áa] uhradit|valor em d[íi]vida|net [àa] payer|(?:montant |total |reste |solde )?[àa] payer|total a pagar|(?:resto |saldo |importe |valor |queda |falta )?(?:por|a) pagar|(?:totale |netto |saldo |resta )?da pagare|netto a pagare|(?:kwota |razem |pozosta[łl]o )?do zap[łl]aty|(?:i alt |bel[øo]b |rest )?(?:at|[åa]) betale|(?:summa |kvar )?att betala|(?:nog |door u |resteert |resterend |totaal|bedrag|restant |restbedrag )?\\s?te (?:betalen|voldoen)(?: bedrag)?|restbedrag|(?:nog )?openstaand bedrag|verschuldigd bedrag|(?:noch |rest )?zu (?:zahlen|[üu]berweisen)(?:der betrag)?|(?:rest|zahl)betrag|noch offen|offener betrag|(?:left|remaining|balance|amount|total|still) (?:to pay|payable|due)|balance|outstanding(?: amount| balance)?");
const TOTAL_DUE = start("celkem(?: s dph)?|bendra suma|(?:invoice|bill|gross) total|montant(?: total)? ttc|(?:montant )?total ttc|total (?:tvac|factura|fatura|do documento|documento|con iva|com iva)|importe total|totale(?: documento| fattura)?|razem(?: brutto)?|warto[śs][ćc] brutto|(?:i alt|total|summa|sum) (?:inkl|incl)\\.? (?:moms|mva)|bel[øo]b i alt|(?:factuur|eind)-?totaal|(?:totaal)?bedrag (?:incl|inclusief)\\.?(?: btw)?|rechnungs(?:betrag|summe)|gesamt(?:betrag|summe)?(?: brutto)?|brutto(?:betrag|summe)?|end(?:betrag|summe)|(?:total|totaal|amount) (?:incl|including|inclusief|with)\\.?(?: btw| vat)?");

const MONTHS = [["ledna", "sausio", "janvier", "enero", "gennaio", "janeiro", "stycznia", "januari", "januar"], ["února", "février", "fevrier", "febrero", "febbraio", "fevereiro", "lutego", "februari", "februar"], ["března", "mars", "marzo", "março", "marca", "marts", "maart"], ["dubna", "avril", "abril", "aprile", "kwietnia", "april"], ["května", "mai", "mayo", "maggio", "maio", "maja", "maj", "mei"], ["června", "juin", "junio", "giugno", "junho", "czerwca", "juni"],
  ["července", "juillet", "julio", "luglio", "julho", "lipca", "juli"], ["srpna", "août", "aout", "agosto", "sierpnia", "augusti", "august", "augustus"], ["září", "septembre", "septiembre", "settembre", "setembro", "września", "september"], ["října", "octobre", "octubre", "ottobre", "outubro", "października", "oktober"], ["listopadu", "novembre", "noviembre", "novembro", "listopada", "november"], ["prosince", "décembre", "decembre", "diciembre", "dicembre", "dezembro", "grudnia", "desember", "december", "dezember"]];
const MONTH = new Map(MONTHS.flatMap((names, i) => names.map((n) => [n, i + 1] as const)));
const WORDY = /(?<!\d)(\d{1,2})(?:er|[.º°])?\s+(?:de\s+)?([\p{L}]{3,12})\.?\s+(?:de\s+)?(\d{4})(?!\d)/gu;
/** Dates in words, or with the year first or in two digits, as day-month-year in figures. */
export const plainDates = (l: string): string => l.replace(/(?<![\d./-])(\d{1,2})\. (\d{1,2})\. (?=\d{4}(?!\d))/g, "$1-$2-").replace(WORDY, (all, d: string, m: string, y: string) => { const n = MONTH.get(m.toLowerCase()); return n ? `${d}-${n}-${y}` : all; })
  .replace(/(?<!\d)(20\d{2})[./](\d{1,2})[./](\d{1,2})(?!\d)/g, "$3-$2-$1").replace(/(?<![\d./-])(\d{1,2})([./-])(\d{1,2})\2(\d{2})(?![\d./-]*\d)/g, "$1-$3-20$4");

/** Tax printed as part of the total, not on top of it. */
export const INCLUDED = /^\s*(?:waarvan|inbegrepen|inclusief|incl\.?|darin(?: enthalten(?:e)?)?|enthaltene?|inkl\.?|dont|di cui|w tym|heraf|varav|herav|of which|includes?|including|included|incluye|inclu[íi]d[oa])\b[^\d]{0,30}(?:btw|vat|mwst|ust|tva|iva|moms|mva)/i;

/** Amounts so written that each is read whole: "4 229,28" without its space, two amounts beside each other held apart. */
const apart = (l: string): string => l.replace(/(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f\u2009]\d{3})+(?=[.,]\d{2}(?!\d))/g, (n) => n.replace(/\D/g, "")).replace(/(\d) {2,}(?=\d)/g, "$1  |  ");
/** "22% su 754,10  165,90": what the tax is of stands after another small word in every language. */
const TAX_OF = /^([^\d%]{0,12}\d{1,2}(?:[.,]\d+)?\s?%\s*)(?:su|sur|s\/|p[åa]|auf|od|sobre|de|av|af|von|van|di)\s+(?=[^\d]{0,5}\d)/iu;
const amount2 = (l: string) => amountsOn(l).length > 1;
/** One line under the label the parser knows. */
export function plainLabel(written: string): string {
  // A round amount with a dash for its cents ("€ 7,-") as the parser reads it.
  const l = apart(written.replace(/(\d)([.,])(?:-{1,2})(?![\d\p{L}])/gu, "$1$200"));
  const amount = amountsOn(l).length > 0;
  if (amount) {
    if (INCLUDED.test(l)) return `VAT ${l.replace(/\p{L}/gu, " ")}`;
    // "21% btw", "zzgl. 19% MwSt.": the word first, then the rate.
    const rate = /^\s*(?:zzgl\.?|zuz[üu]glich|plus|add|\+)?\s*(\d{1,2}(?:[.,]\d+)?\s?%)\s+(?:btw|b\.t\.w\.|vat|mwst\.?|ust\.?|umsatzsteuer|t\.?v\.?a\.?|i\.?v\.?a\.?|moms|mva)(?![\p{L}])\.?/iu.exec(l);
    if (rate) return `VAT ${rate[1]} ${l.slice(rate[0].length)}`;
    for (const [re, word] of [[TO_PAY, "Balance due"], [SUBTOTAL, "Subtotal"], [TOTAL_DUE, "Total"], [TAX, "VAT"]] as const) { const m = re.exec(l); if (m) return `${word}: ${(amount2(l) ? l.slice(m[0].length).replace(TAX_OF, "$1over ") : l.slice(m[0].length)).replace(/^\(?(?:excl|incl|ex|exkl|inkl)[\p{L}.]*\s*(?:btw|vat|mwst|ust|tva|iva|moms)\.?\)?\s*:?/iu, "")}`; }
    return l;
  }
  if (!/\d/.test(l)) return l;
  const dated = plainDates(l);
  for (const [re, word] of [[DUE, "Due date"], [DATE, "Invoice date"]] as const) { const m = re.exec(dated); if (m && /^[^\d]{0,12}\d{1,4}[-./ ]/.test(dated.slice(m[0].length))) return `${word}: ${dated.slice(m[0].length)}`; }
  const no = INVOICE_NO.exec(l);
  if (no && /^[A-Z]{0,6}[\p{L}\d/.-]*\d/iu.test(l.slice(no[0].length)) && !/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(l.slice(no[0].length))) return `Invoice number: ${l.slice(no[0].length)}`;
  return dated;
}

/** A label that asks for the money, not only a total. */
export const TO_PAY_WORDS = /(?<!\p{L})(?:te (?:betalen|voldoen)|amount (?:due|payable)|(?:total|balance) due|to pay|payable|zu zahlen\p{L}*|zahlbetrag|[àa] (?:payer|r[ée]gler)|a pagar|da pagare|do zap[łl]aty)(?!\p{L})/iu;
/** The cells of a line: two spaces, or a dash, a dot or a bar between spaces, end one. */
export const cellsOf = (l: string): string[] => l.trim().split(/ {2,}| [-\u2013\u00b7|] /).map((c) => c.trim());
/** A table of rates with the totals beside it, on the same height: "21%  400,00  84,00  Btw 21%  84,00", or its headings before "Subtotaal  500,00". The table's part and the total's part, each a row of its own; headings alone are none. */
function besideTable(l: string): string[] | null {
  const c = l.trim().split(/ {2,}/), n = c.length;
  if (n < 4 || !/\p{L}{2}/u.test(c[n - 2]!) || amountsOn(plainLabel(c[n - 1]!)).length !== 1 || !labelled(plainLabel(`${c[n - 2]}  ${c[n - 1]}`).trim())?.kind) return null;
  const left = c.slice(0, n - 2), row = /^\d{1,2}(?:[.,]\d+)? ?%$/.test(left[0]!) && left.slice(1).every((x) => !/\p{L}{4}/u.test(x) && amountsOn(plainLabel(x)).length === 1);
  const total = `${c[n - 2]}  ${c[n - 1]}`;
  return row ? [left.join("  "), total] : left.every((x) => !/\d/.test(x)) ? [total] : null;
}
/** "Btw 21%  105,00 over 500,00": the tax before what it is of, turned round. */
const baseFirst = (l: string) => (/%/.test(l) ? l.replace(/((?:[€$£]|EUR)?\s?\d[\d.,]*[.,]\d{2})\s+(?:over|on|of|auf|von|sur|sobre|su|od)\s+((?:[€$£]|EUR)?\s?\d[\d.,]*[.,]\d{2})\s*$/iu, "over $2  $1") : l);
/** The lines with every row of amounts under a row of labels ("Subtotaal  Btw 21%  Totaal", then three amounts) as labelled lines of its own, each with the line it came from. */
export function amountRows(lines: readonly string[]): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const split = besideTable(lines[i]!);
    if (split) { for (const text of split) out.push({ text, line: i }); continue; }
    const at = lines[i + 1]?.trim() ? i + 1 : i + 2, after = lines[at + 1]?.trim() ? at + 1 : at + 2; // a gap between the rows is an empty line
    const heads = lines[i]!.trim().split(/ {2,}/), values = (lines[at] ?? "").trim().split(/ {2,}/), known = (h: string) => { const k = labelled(plainLabel(`${h}  1,00`).trim())?.kind; return k ?? null; };
    // A table of rates with one rate in it is the subtotal and the tax; with two it is not.
    const rated = (l: string) => /^\s*\d{1,2}(?:[.,]\d+)? ?%(?!\S)/.test(l), oneRate = rated(lines[at] ?? "") && !rated(lines[after] ?? "");
    if (heads.length > 1 && heads.length === values.length && values.every((v, k) => v.length < 24 && (amountsOn(plainLabel(v)).length === 1 || (oneRate && k === 0))) && (oneRate ? heads.slice(1).some((h) => known(h) === "subtotal") && heads.slice(1).some((h) => known(h) === "tax") : heads.some((h) => known(h) === "total"))) { heads.forEach((h, k) => { if (amountsOn(plainLabel(values[k]!)).length) out.push({ text: `${h}  ${values[k]!}`, line: at }); }); i = at; }
    else out.push({ text: baseFirst(lines[i]!), line: i });
  }
  return out;
}

/** Whether this is a label for an amount or a number, whole. */
export const isLabel = (s: string): boolean => [TO_PAY, TOTAL_DUE, SUBTOTAL, TAX, DUE, DATE, INVOICE_NO].some((re) => re.whole.test(s.trim().replace(/[\s:#.]+$/, "")));
/** What a label alone in a table's heading is. */
export function headOf(cell: string): "Invoice number" | "Invoice date" | "Due date" | "" {
  const name = cell.trim().replace(/[\s:#.]+$/, ""), whole = (re: { whole: RegExp }) => re.whole.test(name) || re.whole.test(`${name}.`);
  return whole(DUE) ? "Due date" : whole(DATE) ? "Invoice date" : whole(INVOICE_NO) ? "Invoice number" : "";
}
