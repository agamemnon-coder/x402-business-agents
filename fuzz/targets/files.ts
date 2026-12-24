// Other files people and suppliers hand over; the first byte says which reader gets the rest: a UBL file from a
// connected mailbox (src/workplace/ubl.ts), a payables export (src/shadow/csv.ts), a purchase order export
// (src/ap/purchaseOrders.ts) or a photo's header (src/ap/scan.ts). Findings: anything thrown but the reader's own
// refusal; an embedded document that is not a PDF; a row whose amount is not a whole number of cents or whose currency
// is no code; or a picture without a size.
import { parseCsv, PoRefused } from "../../src/ap/purchaseOrders.js";
import { imageInfo } from "../../src/ap/scan.js";
import { parseShadowCsv, ShadowCsvError } from "../../src/shadow/csv.js";
import { WorkplaceError } from "../../src/workplace/http.js";
import { readUbl } from "../../src/workplace/ubl.js";
import { Finding, refusesOnly } from "./util.js";

function read<T>(what: string, refusal: abstract new (...a: never[]) => Error, f: () => T): T | null {
  try { return f(); } catch (e) {
    if (e instanceof refusal) return null;
    throw new Finding(`${what} threw something other than its own refusal`, e);
  }
}

export async function fuzz(data: Buffer): Promise<void> {
  if (!data.length) return;
  const body = data.subarray(1);
  switch (String.fromCharCode(data[0]!)) {
    case "u": {
      const pdf = read("the UBL reader", WorkplaceError, () => readUbl(body))?.pdf;
      if (pdf && Buffer.from(pdf.bytes.subarray(0, 1024)).indexOf("%PDF-") < 0) throw new Finding("the embedded document is not a PDF");
      return;
    }
    case "s": {
      for (const r of read("the payables export", ShadowCsvError, () => parseShadowCsv(body.toString("utf8")))?.rows ?? []) {
        if (!Number.isSafeInteger(r.amount_cents) || !/^[A-Z]{3}$/.test(r.currency)) throw new Finding(`line ${r.line}: ${r.currency} ${r.amount_cents}`);
      }
      return;
    }
    case "p": read("the purchase order export", PoRefused, () => parseCsv(body.toString("utf8"))); return;
    default: {
      const i = await refusesOnly("the picture's header", [/nothing was filed$/], () => imageInfo(body));
      if (i && !(i.width > 0 && i.height > 0)) throw new Finding(`a picture of ${i.width} x ${i.height}`);
    }
  }
}
