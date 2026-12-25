/**
 * The SEPA character set (EPC guidance: a-z A-Z 0-9 / - ? : ( ) . , ' + space): letters with marks lose them, ß becomes
 * ss, anything else a space; at most `max` characters. A supplier's name and reference are data, never markup.
 * A leaf without imports: the file is written with it (src/payouts/bankFile.ts), and the bank's own check compares with it,
 * on the page /bank-check too (src/bankcheck/check.ts, src/redesign/browserCode.ts).
 */
export function sepaText(s: string, max: number): string {
  const t = s.replace(/ß/g, "ss").replace(/[ÄÆ]/g, "Ae").replace(/[äæ]/g, "ae").replace(/Ö/g, "Oe").replace(/ö/g, "oe").replace(/Ü/g, "Ue").replace(/ü/g, "ue")
    .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9/\-?:().,'+ ]/g, " ").replace(/\s+/g, " ").trim();
  return t.slice(0, max).trim();
}
