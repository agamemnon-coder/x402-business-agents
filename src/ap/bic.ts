// The BICs a document prints, read without a model (22 Dec 2026). Two uses that must not be confused:
//   - bicsPrinted: every one behind a label (BIC, SWIFT), wherever it stands. The fraud check compares them with the one on
//     file (checkerCore.ts bankLinesDisagree), so nothing is left out silently: a doubtful one is handed over as doubtful.
//   - bicIn: the one that fills the reading: only the supplier's own bank's, and only when nothing about it is in doubt.
// "SWIFT PAYMENTS ACCEPTED" was read as the BIC PAYMENTS, and a correspondent bank's BIC as the supplier's.

import { accountToPay } from "./accountPrinted.js";

/** ISO 3166-1 alpha-2, and Kosovo's XK, which its banks' BICs carry. */
const COUNTRIES = new Set(("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ " +
  "EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY " +
  "MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ " +
  "TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW").split(" "));

/** Ordinary words of a BIC's length with a country at the fifth and sixth letter: "SWIFT DELIVERY" names no bank. */
const WORDS = new Set(("ACCEPTED REQUIRED REQUIRES PROVIDED PROVIDES DELIVERY DELIVERS DISPATCH SHIPMENT SETTINGS SUPPLIER PROVIDER PARTNERS BUSINESS PLATFORM LANGUAGE " +
  "REQUESTS VERIFIED RECOVERY REGISTER CONTINUE DATABASE BALANCES DOCUMENT CUSTOMER TRANSACTION INSTRUCTION BENEFICIARY DESTINATION OVERBOEKING BETALING " +
  "BETAALDE REKENING RECHNUNG GEGEVENS TELEFOON BANKRUPT DEPOSITS CREDITOR CREDITED COMMERCE TRAINING CLEANING PLUMBING HANDLING BUILDERS COURIERS " +
  "CARRIERS LOGISTIC TEXTILES MACHINES CHARGING CHANNELS TRACKING INTEREST MOVEMENT INDUSTRY PACKAGES PREPARED PROJECTS CONCRETE WORKSHOP TECHNIEK " +
  "DIENSTEN DESIGNED SUPPLIES PLANNING CONFIRMS ASSOCIATION INTEGRATION ENGINEERING ENVIRONMENT CONNECTIONS TRANSLATION PARTNERSHIP INSTITUTION " +
  "NETHERLANDS").split(" "));

/** The label, however it is written: "BIC", "SWIFT/BIC", "BIC (SWIFT)", "Swift code", "BIC-nummer". */
const LABEL = /(?<![A-Za-z0-9])(?:BIC|SWIFT|bank identifier code)(?:\s*[/-]\s*(?:BIC|SWIFT)(?![A-Za-z])|[ \t]*\([^()\n]{1,20}\))?(?:[ \t-]*(?:code|kode|codice|c[oó]digo|nummer|number|no|nr|address|adresse|adres)(?![A-Za-z])|代码|代碼|コード)?\.?/gi;
/** What stands between a label and its value; the first group says the label was closed ("BIC:", "BIC = ", "BIC is"). */
const MARK = /^[ \t]*(?:([:=]|is(?=[ \t]))|[-–—])?[ \t]*/i;
/** A BIC as it is printed, in one piece or as "INGB NL 2A". */
const VALUE = /^(?:[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?|[A-Z]{4} [A-Z]{2} [A-Z0-9]{2}(?: XXX)?)(?![A-Za-z0-9])/i;
/** Another bank on the way to the supplier's: always with a word for a bank ("for correspondence" and "via bank transfer" are not it). */
const ON_THE_WAY = /(?:correspond[ae]nt|intermedia(?:ry|te)|korrespondenz|zwischen|tussen|intermediair)e?[ -]?bank|\bbank(?:a|en)?\s+(?:koresponden|po[śs]rednicz)|banque\s+(?:correspondante|interm[ée]diaire)|banco\s+(?:corresponsal|correspondente|intermedi[aá]rio)|banca\s+(?:corrispondente|intermediaria)/i;
/** The supplier's own bank lines start again. */
const OWN_BANK = /\biban\b|beneficiary|begunstigde|beg[üu]nstigte|b[ée]n[ée]ficiaire|beneficiari/i;

export interface PrintedBic {
  /** Without spaces, in capitals. */
  bic: string;
  /** Printed as a correspondent or intermediary bank's. */
  onTheWay: boolean;
  /** No colon, no digit and another country than the account's, so it can be a word; or an ordinary word, or no real country in it. */
  doubtful: boolean;
}

/** Every BIC printed behind a label, in the order printed. */
export function bicsPrinted(text: string): PrintedBic[] {
  const clean = text.normalize("NFKC").replace(/\p{Cf}/gu, ""), lines = clean.split(/\r?\n/), found: PrintedBic[] = [];
  const country = /\biban\b[ \t]*(?:\([^()\n]*\))?[ \t]*:?[ \t]*([a-z]{2})\d{2}/i.exec(clean)?.[1]?.toUpperCase() ?? (accountToPay(clean).slice(0, 2) || undefined);
  let section = false;
  lines.forEach((line, i) => {
    if (!line.trim() || OWN_BANK.test(line)) section = false;
    const way = line.search(ON_THE_WAY), before = found.length;
    for (const m of line.matchAll(LABEL)) {
      const rest = line.slice(m.index + m[0].length), mark = MARK.exec(rest)!, closed = !!mark[1];
      let value = VALUE.exec(rest.slice(mark[0].length))?.[0], colon = closed;
      // A label at the end of its line: the value is on the next one, or alone on a line just below (a table's columns).
      if (!value && !rest.slice(mark[0].length).trim()) {
        const below = lines.slice(i + 1, i + 5);
        value = below.map((x, n) => {
          const own = MARK.exec(x)!, on = x.slice(own[0].length).trim(), v = VALUE.exec(on)?.[0];
          if (!v || (n > 0 && v !== on)) return undefined;
          colon ||= !!own[1];
          return v;
        }).find(Boolean);
      }
      if (!value) continue;
      const bic = value.replace(/ /g, "").toUpperCase(), capitals = value === value.toUpperCase(), digit = /\d/.test(bic);
      // Behind "BIC:" stands a BIC: an ordinary word there, or one with no country in it, is a doubtful one, not nothing.
      const named = /bic|identifier/i.test(m[0]), word = WORDS.has(bic), real = COUNTRIES.has(bic.slice(4, 6));
      if (word && !(colon && named)) continue;
      if (!real && !(colon && (digit || (capitals && named)))) continue;
      // Small letters are a sentence after a bare "swift", and in pieces ("our BIC will be in the mail").
      if (!digit && !capitals && ((!colon && !named) || / /.test(value))) continue;
      found.push({ bic, onTheWay: section || (way >= 0 && way < m.index), doubtful: !real || word || (!digit && !(colon && capitals) && !(capitals && bic.slice(4, 6) === country)) });
    }
    // A bank has one BIC: a heading is about the lines below it up to that one, a line with the BIC in it about nothing else.
    if (way >= 0) section = found.length === before;
    else if (found.length > before) section = false;
  });
  return found;
}

/** The one BIC of the supplier's own bank, or "": also when the document prints the BICs of two different banks. */
export function bicIn(text: string): string {
  const own = bicsPrinted(text).filter((x) => !x.onTheWay && !x.doubtful).map((x) => x.bic);
  return own.every((b) => b.slice(0, 6) === own[0]!.slice(0, 6)) ? own[0] ?? "" : "";
}
