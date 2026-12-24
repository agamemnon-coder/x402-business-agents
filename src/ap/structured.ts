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

export type StructuredFormat = "peppol-ubl" | "ksef-fa2";
export type StructuredResult = PeppolResult & { format: StructuredFormat };

/** Reads a structured invoice by its root: UBL to the Peppol reader, FA(2) to the KSeF reader; throws PeppolRefused otherwise. `filed`: see receivePeppol. */
export function receiveStructured(bytes: Uint8Array | string, opts: { filed?: boolean } = {}): StructuredResult {
  try {
    return { ...receivePeppol(bytes, opts), format: "peppol-ubl" };
  } catch (e) {
    if (!(e instanceof PeppolRefused) || e.code !== "not_ubl") throw e;
  }
  try {
    return { ...receiveKsef(bytes), format: "ksef-fa2" };
  } catch (e) {
    if (e instanceof PeppolRefused && e.code === "not_ksef") throw new PeppolRefused(`neither a UBL invoice nor a KSeF FA(2) invoice: ${e.message.slice(0, 160)}`, "not_structured");
    throw e;
  }
}
