// The words an invoice puts before its fields, in the languages suppliers write in, and how it writes its days: one list for both
// readers, the engine's parser (src/ap/reading.ts) and a person's own device (cloud/src/ownRead.ts). Compared without regard to case; a
// longer label stands before the shorter one it begins with. The labels in Dutch, English and German are in each reader's own rules. Pure.

/** What asks to be paid ("the amount to pay"), and a document's total. */
export const DUE_AMOUNT: readonly string[] = [
  "total a pagar", "importe a pagar", "a pagar", "totale da pagare", "importo da pagare", "da pagare", "valor a pagar", "razem do zapłaty", "do zapłaty", "celkem k úhradě", "k úhradě",
  "ödenecek tutar", "tổng tiền thanh toán", "số tiền phải trả", "số tiền thanh toán", "total yang harus dibayar", "jumlah yang harus dibayar", "total tagihan", "jumlah perlu dibayar",
  "итого к оплате", "всего к оплате", "к оплате", "сума до сплати", "до сплати", "сума за плащане", "за плащане", "πληρωτέο ποσό", "πληρωτέο",
  "应付金额", "應付金額", "应付总额", "應付總額", "价税合计", "價稅合計", "ご請求金額", "請求金額", "お支払い金額", "お支払金額", "税込合計",
  "청구 금액", "결제 금액", "지급 금액", "ยอดที่ต้องชำระ", "จำนวนเงินที่ต้องชำระ", "ยอดชำระ", "סה״כ לתשלום", "סה\"כ לתשלום", "לתשלום",
  "المبلغ المستحق", "المبلغ الواجب الدفع", "مبلغ قابل پرداخت", "قابل پرداخت", "कुल देय राशि", "देय राशि", "कुल देय",
  // 19 Nov (after eval v7: totals under labels in Ukrainian, Bengali, Khmer and Tamil were read as none by the parser), and
  // the languages of the suppliers on file since: Georgian, Armenian, Amharic, Urdu, Baltic, Nordic.
  "разом до сплати", "усього до сплати", "всього до сплати", "მოსაკრებელი თანხა", "გადასახდელი თანხა", "სულ გადასახდელი", "გადასახდელი", "վճարման ենթակա գումար", "վճարման ենթակա",
  "মোট প্রদেয়", "প্রদেয় অর্থ", "প্রদেয়", "செலுத்த வேண்டிய மொத்தம்", "செலுத்த வேண்டிய தொகை", "செலுத்த வேண்டியது", "የሚከፈል ጠቅላላ", "የሚከፈል መጠን", "የሚከፈል",
  "کل واجب الادا", "واجب الادا رقم", "واجب الادا", "قابل ادائیگی", "ចំនួនទឹកប្រាក់ត្រូវបង់", "ត្រូវបង់", "mokėtina suma", "iš viso mokėti", "apmaksai", "kopā apmaksai", "samtals til greiðslu", "til greiðslu", "att betala", "å betale", "at betale", "maksettava",
];
export const TOTAL_AMOUNT: readonly string[] = [
  "total general", "importe total", "totale fattura", "totale", "valor total", "suma", "razem", "celkem", "genel toplam", "toplam tutar", "tổng cộng", "tổng tiền", "jumlah total",
  "итого", "всего", "разом", "общо", "σύνολο", "合计金额", "合計金額", "总计", "總計", "合计", "合計", "総額", "합계 금액", "합계", "총 금액", "총액",
  "รวมทั้งสิ้น", "ยอดรวม", "סה״כ", "סה\"כ", "الإجمالي", "الاجمالي", "المجموع", "جمع کل", "مجموع", "कुल राशि", "कुल योग",
  "усього", "ჯამი", "სულ", "ընդամենը", "ընդհանուր", "মোট", "সর্বমোট", "மொத்தம்", "மொத்த தொகை", "ጠቅላላ ድምር", "ጠቅላላ", "ድምር", "کل رقم", "میزان", "សរុប", "សរុបទាំងអស់",
  "iš viso", "viso", "kopā", "summa", "samtals", "alls", "yhteensä", "summa yhteensä", "i alt", "totalt", "tổng",
];
/** What the VAT is over. */
export const NET_AMOUNT: readonly string[] = [
  "total ht", "montant ht", "sous-total", "base imponible", "imponibile", "base tributável", "razem netto", "wartość netto", "základ daně", "cena bez dph", "sum eks. mva", "sum ekskl. mva", "ara toplam",
  "καθαρή αξία", "данъчна основа", "сумма без ндс", "veroton", "adóalap", "小計", "小计", "סכום ביניים",
];
/** The bill's own number. */
export const BILL_NUMBER: readonly string[] = [
  "numéro de facture", "numero de facture", "n° de facture", "nº de facture", "n° facture", "facture n°", "facture nº", "facture no", "facture numéro",
  "número de factura", "numero de factura", "nº de factura", "n.º de factura", "n° de factura", "factura n.º", "factura nº", "factura n°", "factura no", "factura núm", "factura nr", "factura número",
  "numero fattura", "n. fattura", "fattura numero", "fattura n.", "fattura n°", "fattura nr", "numer faktury", "nr faktury", "faktura vat nr", "faktura nr", "číslo faktury", "faktura číslo", "faktura č.",
  "fakturanummer", "fakturanr", "faktura nummer", "número da fatura", "n.º da fatura", "fatura n.º", "fatura nº", "fatura n°", "fatura numarası", "fatura no", "αριθμός τιμολογίου", "αρ. τιμολογίου", "τιμολόγιο αρ.",
  "фактура №", "номер на фактура", "номер фактури", "счет №", "laskun numero", "laskunumero", "numărul facturii", "számla sorszáma", "חשבונית מספר", "מספר חשבונית", "請求書番号", "发票号码", "發票號碼",
];
/** The day it was made. */
export const ISSUE_DAY: readonly string[] = [
  "date de la facture", "date de facture", "date facture", "date d'émission", "date d\u2019émission", "fecha de la factura", "fecha de factura", "fecha factura", "fecha de emisión", "data della fattura", "data fattura", "data di emissione", "data emissione",
  "data wystawienia", "datum vystavení", "fakturadatum", "fakturadato", "data da fatura", "data de emissão", "fatura tarihi", "düzenleme tarihi", "ημερομηνία έκδοσης", "ημερομηνία τιμολογίου", "дата на издаване", "дата на фактура",
  "laskun päivämäärä", "laskun päiväys", "data facturii", "számla kelte", "תאריך חשבונית", "発行日", "請求日", "开票日期", "開票日期",
];
/** A word for "date" by itself: the day it was made, where a day stands right behind it. */
export const BARE_DAY: readonly string[] = ["fecha", "data", "tarih", "ημερομηνία", "дата", "päivämäärä", "päiväys", "kelt", "תאריך", "dato"];
/** Behind such a word: not two days at once. "Data 15 en 16 april 2026" on a Dutch bill is when the course is, no invoice date. */
export const NO_DAYS = "(?![ \\t]*:?[ \\t]*\\d{1,2}\\.?[ \\t]*(?:,|&|\\+|\\u2013|t/m|tot|en|e|y|et|und|and|i)[ \\t]*\\d)";
/** The day it has to be paid. */
export const DUE_DAY: readonly string[] = [
  "date d'échéance", "date d\u2019échéance", "échéance", "à payer avant le", "à payer avant", "fecha de vencimiento", "vencimiento", "data di scadenza", "data scadenza", "scadenza", "termin płatności", "termin zapłaty", "datum splatnosti", "splatnost",
  "forfaldsdato", "förfallodatum", "förfallodag", "forfallsdato", "betalingsfrist", "data de vencimento", "vencimento", "son ödeme tarihi", "vade tarihi", "ημερομηνία λήξης", "λήξη", "срок за плащане", "срок оплаты", "падеж",
  "eräpäivä", "data scadenței", "scadența", "scadent la", "fizetési határidő", "fälligkeitsdatum", "fällig bis", "לתשלום עד", "お支払期限", "支払期限", "付款期限", "到期日",
];
/** What a paper calls itself: never who sent it. */
export const TITLES: readonly string[] = [
  "facture", "avoir", "factura", "fattura", "faktura", "fatura", "τιμολόγιο", "фактура", "счет", "счёт", "рахунок", "lasku", "számla", "חשבונית", "請求書", "发票", "發票", "청구서", "arve", "sąskaita",
];
/** VAT by its name. */
export const VAT_NAMES: readonly string[] = ["vat", "btw", "mwst", "ust", "tva", "iva", "igic", "dph", "moms", "mva", "kdv", "φπα", "ддс", "ндс", "пдв", "alv", "áfa", "מע״מ", "מע\"מ", "消費税", "增值税"];

/** The months as an invoice writes them, whole or cut short, in small letters: 1 to 12. */
const YEAR: readonly string[] = [
  "january januari januar jan janvier janv enero ene gen gennaio janeiro stycznia styczeń ledna leden ocak ιανουαρίου января януари січня tammikuuta ianuarie",
  "february februari februar feb février févr fevrier febrero febbraio fevereiro lutego luty února únor şubat φεβρουαρίου февраля февруари лютого helmikuuta februarie",
  "march maart märz maerz mar mrt mars marzo março marca marzec března březen marts mart μαρτίου марта март березня maaliskuuta martie",
  "april apr avril avr abril abr aprile kwietnia kwiecień dubna duben nisan απριλίου апреля април квітня huhtikuuta aprilie",
  "may mei mai mayo maggio mag maio maja maj května květen mayıs μαΐου μαίου мая май травня toukokuuta",
  "june juni jun juin junio giugno giu junho czerwca czerwiec června červen haziran ιουνίου июня юни червня kesäkuuta iunie",
  "july juli jul juillet juil julio luglio lug julho lipca lipiec července červenec temmuz ιουλίου июля юли липня heinäkuuta iulie",
  "august augustus augusti aug août aout agosto ago sierpnia sierpień srpna srpen ağustos αυγούστου августа август серпня elokuuta",
  "september sep sept septembre septiembre setiembre settembre set setembro września wrzesień září eylül σεπτεμβρίου сентября септември вересня syyskuuta septembrie",
  "october oktober oct okt octobre octubre ottobre ott outubro out października październik října říjen ekim οκτωβρίου октября октомври жовтня lokakuuta octombrie",
  "november nov novembre noviembre novembro listopada listopad listopadu kasım νοεμβρίου ноября ноември marraskuuta noiembrie",
  "december dezember dec dez déc décembre decembre diciembre dic dicembre dezembro grudnia grudzień prosince prosinec desember aralık δεκεμβρίου декабря декември грудня joulukuuta decembrie",
];
export const MONTHS: Readonly<Record<string, number>> = Object.fromEntries(YEAR.flatMap((w, i) => w.split(" ").map((m) => [m, i + 1])));

/**
 * In which order a paper writes the days with a stroke ("12/03/2026"): the day first, as nearly everywhere, or the month first, as
 * in the United States. Another day on the paper settles it: no month is above 12. With none, a bill in American dollars is
 * "open": nobody can tell, so such a day is not read (29 Dec 2026: 3 December was read as 12 March).
 */
export function strokeOrder(text: string): "day" | "month" | "open" {
  let day = false, month = false;
  for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})\/(?:\d{4}|\d{2})(?![\d/])/g)) { if (Number(m[1]) > 12 && Number(m[2]) <= 12) day = true; if (Number(m[2]) > 12 && Number(m[1]) <= 12) month = true; }
  if (day !== month) return month ? "month" : "day";
  return /(?<![A-Z])(?:US|USD\s*)?\$\s*\d|\bUSD\b/.test(text) && !/(?:CA|AU|NZ|HK|SG|C|A)\$|\b(?:CAD|AUD|NZD|HKD|SGD)\b/.test(text) ? "open" : "day";
}
