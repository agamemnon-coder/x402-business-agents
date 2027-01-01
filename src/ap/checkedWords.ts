// The words of an invoice as its checks read them (./inbox.ts recheck): its document's own, and for a scan, which has none, the
// transcription of its pages. null: there are none, or they cannot be read now. Whoever decides on what an invoice names asks here,
// so that nobody takes "it could not be read" for "it does not say so".
import type { DB } from "../db/open.js";
import { readTranscription } from "../db/ledgerSeal.js";
import { readDoc } from "./docStore.js";
import { documentText } from "./docText.js";

export async function checkedWords(db: DB, invoiceId: string): Promise<string | null> {
  const d = db.prepare("SELECT d.path FROM ap_invoices i JOIN ap_documents d ON d.sha256 = i.doc_sha256 WHERE i.id = ?").get(invoiceId) as { path: string } | undefined;
  if (!d) return null;
  try {
    const { text } = await documentText(readDoc(db, d.path), db);
    const words = text.trim() ? text : readTranscription(db, db.prepare("SELECT doc_sha256, transcription FROM ap_scan_readings WHERE invoice_id = ?").get(invoiceId) as { doc_sha256: string; transcription: string | null } | undefined);
    return words?.trim() ? words : null;
  } catch { return null; }
}
