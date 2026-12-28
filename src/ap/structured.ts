// Structured e-invoices (v1.7.0): an XML invoice is read by code from its own fields, never by a model, whichever of the
// two formats Purser reads it is: UBL 2.1 / Peppol BIS Billing 3.0 (src/ap/peppol.ts) or the Polish KSeF FA(2)
// (src/ap/ksef.ts). The root element decides which; anything else is refused and nothing is filed. The inbox
// (src/ap/inbox.ts) and the filed document's words (src/ap/docText.ts) ask here.
//
// Receiving such invoices from the networks themselves is not built: a Peppol invoice reaches a company through a
// certified Peppol Access Point (a partner Purser would need; docs/integrations/peppol.md), and a KSeF invoice is fetched
// from KSeF with the company's own token or certificate. Here, the XML is uploaded, mailed or posted to the inbox.

import { receiveKsef } from "./ksef.js";
import { PeppolRefused, receivePeppol, type PeppolResult } from "./peppol.js";
import { cleanText, type ApReading } from "./reading.js";

export type StructuredFormat = "peppol-ubl" | "ksef-fa2";
export type StructuredResult = PeppolResult & { format: StructuredFormat };

/**
 * The supplier's own words in the reading, cleaned as a PDF's are (./read.ts tidy). An XML field may hold line breaks: a
 * name with them stood as lines of their own in the facts the CFO signs by and in the owners' e-mail (24 Dec 2026).
 */
const line = (s: string, max: number) => cleanText(s.replace(/\s+/g, " "), max);
const cleaned = (r: ApReading): ApReading => ({ ...r, vendor: line(r.vendor, 120), invoice_no: line(r.invoice_no, 60), reference: line(r.reference, 200), vat_id: line(r.vat_id, 60).replace(/ /g, "").toUpperCase(), currency: line(r.currency, 20), bic: line(r.bic, 40), account_number: line(r.account_number, 60) });
/** What is said of it quotes the invoice too, and a person signs over those words when they carry on with a held one. */
const clean = (r: PeppolResult): PeppolResult => ({ ...r, reading: cleaned(r.reading), findings: r.findings.map((f) => ({ ...f, detail: line(f.detail, 1_000) })) });

/** Reads a structured invoice by its root: UBL to the Peppol reader, FA(2) to the KSeF reader; throws PeppolRefused otherwise. `filed`: see receivePeppol. */
export function receiveStructured(bytes: Uint8Array | string, opts: { filed?: boolean } = {}): StructuredResult {
  try {
    return { ...clean(receivePeppol(bytes, opts)), format: "peppol-ubl" };
  } catch (e) {
    if (!(e instanceof PeppolRefused) || e.code !== "not_ubl") throw e;
  }
  try {
    return { ...clean(receiveKsef(bytes)), format: "ksef-fa2" };
  } catch (e) {
    if (e instanceof PeppolRefused && e.code === "not_ksef") throw new PeppolRefused(`neither a UBL invoice nor a KSeF FA(2) invoice: ${e.message.slice(0, 160)}`, "not_structured");
    throw e;
  }
}
