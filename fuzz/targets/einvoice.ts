// E-invoices as a supplier writes them (src/ap/structured.ts: UBL / Peppol BIS and KSeF FA(2), over src/ap/xmlStrict.ts).
// The input is the file's bytes. Findings: anything thrown but the reader's own refusal; a total or an IBAN in the
// reading that no element of the document holds; a total that is not a plain amount with two decimals; or a second
// reading of the same bytes that differs from the first.
import { PeppolRefused } from "../../src/ap/peppol.js";
import { receiveStructured } from "../../src/ap/structured.js";
import { parseXmlStrict, type XmlElement } from "../../src/ap/xmlStrict.js";
import { Finding } from "./util.js";

const texts = (el: XmlElement, names: ReadonlySet<string>, out: string[] = []): string[] => {
  if (names.has(el.local)) out.push(el.text.replace(/\s+/g, ""));
  for (const c of el.children) texts(c, names, out);
  return out;
};
/** Integer cents of a decimal as a document writes it ("738", "738.0", "-38.00"), sign dropped; null when it is none. */
const cents = (s: string): string | null => {
  const m = /^[+-]?(\d+)(?:\.(\d*))?$/.exec(s);
  return m ? `${m[1]!.replace(/^0+(?=\d)/, "")}.${(m[2] ?? "").padEnd(2, "0").replace(/^(\d\d)0*$/, "$1")}` : null;
};
const TOTALS = new Set(["PayableAmount", "P_15"]);
const ACCOUNTS = new Set(["ID", "NrRB"]);

export function fuzz(data: Buffer): void {
  const read = () => {
    try { return receiveStructured(data); } catch (e) {
      if (e instanceof PeppolRefused) return null;
      throw new Finding("the e-invoice reader threw something other than its own refusal", e);
    }
  };
  const r = read();
  if (JSON.stringify(read()) !== JSON.stringify(r)) throw new Finding("the same bytes were read two ways");
  if (!r) return;
  const root = parseXmlStrict(data);
  const { total, iban } = r.reading;
  if (total && !/^-?\d+\.\d{2}$/.test(total)) throw new Finding(`the total ${JSON.stringify(total)} is not a plain amount`);
  if (total && !texts(root, TOTALS).some((t) => cents(t) === total.replace("-", ""))) throw new Finding(`the total ${total} is not in the document`);
  if (iban && !texts(root, ACCOUNTS).some((t) => t.toUpperCase() === iban)) throw new Finding(`the IBAN ${iban} is not in the document`);
}
