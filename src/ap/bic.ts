// The BIC a document prints for the supplier's own bank, read without a model (22 Dec 2026, the reviewer's two false
// alarms: "SWIFT PAYMENTS ACCEPTED" gave PAYMENTS, and a correspondent bank's BIC printed first was taken for the
// supplier's; since the printed BIC is compared with the one on file, either blocked a genuine invoice). A BIC counts only
// behind its own label, with a country at its fifth and sixth letter, and not where the document speaks of a correspondent
// or intermediary bank. When in doubt there is none: the reader's own BIC is still checked.

/** ISO 3166-1 alpha-2, and Kosovo's XK, which its banks' BICs carry. */
const COUNTRIES = new Set(("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ " +
  "EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY " +
  "MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ " +
  "TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW").split(" "));

const LABEL = /\b(?:BIC|SWIFT)(?:\s*[/-]\s*(?:BIC|SWIFT)|[ \t]*\((?:BIC|SWIFT)\))?(?:[ \t-]*code)?/;
/** The label, a colon or not, and the BIC; what follows it on the line. */
const LINE = new RegExp(`${LABEL.source}[ \\t]*(:?)[ \\t]*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)(?![A-Za-z0-9])(.*)$`, "i");
const ALONE = new RegExp(`${LABEL.source}[ \\t]*:?[ \\t]*$`, "i");
/** Another bank on the way to the supplier's, in the languages suppliers write in. */
const ON_THE_WAY = /correspond[ea]n|corr\.?\s*bank|intermedia|interm[ée]diaire|korrespondenz|zwischenbank|tussenbank|corresponsal|corrispondent|po[śs]rednicz|via\s+(?:the\s+)?bank/i;
/** The supplier's own bank lines start again. */
const OWN_BANK = /\biban\b|beneficiary|begunstigde|beg[üu]nstigte|b[ée]n[ée]ficiaire|beneficiari/i;

/** Every BIC the document prints for the supplier's own bank, in the order printed. */
export function bicsIn(text: string): string[] {
  const lines = text.normalize("NFKC").replace(/\p{Cf}/gu, "").split(/\r?\n/), found: string[] = [];
  const bank = /\biban[ \t]*:?[ \t]*([a-z]{2})\d{2}/i.exec(text)?.[1]?.toUpperCase();
  let onTheWay = false;
  lines.forEach((line, i) => {
    // A line that has that bank's BIC in it is about nothing else; a heading is about the lines below it.
    if (ON_THE_WAY.test(line)) { onTheWay = !LINE.test(line); return; }
    if (!line.trim() || OWN_BANK.test(line)) onTheWay = false;
    if (onTheWay) return;
    const m = LINE.exec(line) ?? (ALONE.test(line) ? /^()[ \t]*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)()[ \t]*$/.exec(lines[i + 1] ?? "") : null);
    // As banks write it, in capitals ("Swift delivery" is no BIC).
    if (!m || !/^[A-Z0-9]+$/.test(m[2]!) || !COUNTRIES.has(m[2]!.slice(4, 6))) return;
    // Without a colon a word in capitals can have a country in it (ACCEPTED, DELIVERY): then only with nothing behind it,
    // and with a digit in it or the country of the account printed.
    if (!m[1] && (/[A-Za-z]/.test(m[3]!.replace(/\biban\b.*$/i, "")) || !(/\d/.test(m[2]!) || m[2]!.slice(4, 6) === bank))) return;
    found.push(m[2]!);
  });
  return found;
}

/** The one BIC of the supplier's own bank, or "": also when the document prints the BICs of two different banks. */
export function bicIn(text: string): string {
  const all = bicsIn(text);
  return all.every((b) => b.slice(0, 6) === all[0]!.slice(0, 6)) ? all[0] ?? "" : "";
}
