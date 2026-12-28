// The files a company is sent or puts in itself (P18-014, 25 December), each read before any person looks at it. The
// first input byte picks the reader; the rest is the file:
//   0  an e-mail with its attachments (src/lib/eml.ts parseEml), which promises never to throw;
//   1  an e-invoice: the strict XML reader and, on what it reads, UBL and KSeF (src/ap/structured.ts receiveStructured);
//   2  a bank statement, camt.053 (src/payouts/camt053.ts parseCamt053);
//   3  the list of past payments for shadow mode (src/shadow/csv.ts parseShadowCsv);
//   4  a list of purchase orders (src/ap/purchaseOrders.ts parseCsv).
// Findings: anything thrown but the reader's own refusal; a pass over 2 s; a statement's or a list's amount that is no
// whole number of cents; an attachment larger than the e-mail; a statement read from a file with a DTD.
import { parseEml } from "../../src/lib/eml.js";
import { PeppolRefused } from "../../src/ap/peppol.js";
import { parseCsv, PoRefused } from "../../src/ap/purchaseOrders.js";
import { receiveStructured } from "../../src/ap/structured.js";
import { XmlRefused } from "../../src/ap/xmlStrict.js";
import { Camt053Refused, parseCamt053 } from "../../src/payouts/camt053.js";
import { parseShadowCsv, ShadowCsvError } from "../../src/shadow/csv.js";
import { Finding, only } from "./util.js";

/** How many files each reader read whole: a target whose inputs are all refused at the door watches little. */
export const read = { eml: 0, eInvoice: 0, statement: 0, shadow: 0, orders: 0 };

const cents = (what: string, n: number) => { if (!Number.isSafeInteger(n)) throw new Finding(`${what}: ${n} is no whole number of cents`); };

export function fuzz(data: Buffer): void {
  if (!data.length) return;
  const file = data.subarray(1), text = file.toString("utf8");
  switch (data[0]! % 5) {
    case 0: {
      const m = only("parseEml", [], () => parseEml(file))!;
      read.eml++;
      for (const a of [...m.attachments, ...m.xml]) if (a.bytes.length > file.length) throw new Finding(`an attachment of ${a.bytes.length} bytes in an e-mail of ${file.length}`);
      return;
    }
    case 1: if (only("receiveStructured", [PeppolRefused, XmlRefused], () => receiveStructured(file))) read.eInvoice++; return;
    case 2: {
      const s = only("parseCamt053", [Camt053Refused], () => parseCamt053(file));
      if (!s) return;
      read.statement++;
      if (/<!DOCTYPE/.test(text.replace(/<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>/g, " "))) throw new Finding("a statement with a DTD was read");
      for (const st of s.statements) for (const e of st.entries) { cents("an entry", e.amountCents); for (const t of e.transactions) cents("a transaction", t.amountCents); }
      return;
    }
    case 3: if (only("parseShadowCsv", [ShadowCsvError], () => parseShadowCsv(text))) read.shadow++; return;
    default: if (only("parseCsv", [PoRefused], () => parseCsv(text))) read.orders++;
  }
}
