// The company's booked invoices and credit notes as UBL files with the supplier's own PDF inside (30 Dec 2026;
// src/lib/ublCopy.ts, docs/integrations/ubl-for-bookkeeping.md): one by one, and as a ZIP for the files page (./bookFiles.ts).
// Read from the ledger's booked lines like every other file. A PDF goes in only when it is byte for byte the document the
// invoice was read from; one that is not, or is no PDF, is said to be missing, never replaced by another.
import { VAT_CODES } from "../../src/ledger/vat.js";
import { noUbl, ublCopy, type UblSource } from "../../src/lib/ublCopy.js";
import { zipStore } from "../../src/lib/zip.js";
import { type BookedBill, bookedBills } from "./bookCodes.js";
import { sha256Hex } from "./crypto.js";
import { invoiceDocument } from "./read.js";
import type { Blobs } from "./store.js";
import type { TenantDb } from "./tenant.js";

/** One PDF at most, and all of them in one ZIP: what a Worker holds in memory at once, with room. */
const PDF_MAX = 5 * 1024 * 1024, ZIP_PDF_MAX = 20 * 1024 * 1024;
/** Documents in one ZIP. */
export const ZIP_DOCS = 200;

type Body = BookedBill & { reading?: { vat_id?: string }; credits_no?: string | null };

function sourceOf(b: BookedBill, buyer: string, pdf: Uint8Array | null): UblSource {
  const x = b as Body, credit = b.doc_kind === "credit_note", s = credit ? -1 : 1;
  return {
    kind: credit ? "credit_note" : "invoice", id: b.id, number: b.invoice_no, issue_date: b.issue_date ?? "", due_date: b.due_date, currency: b.currency, supplier: { name: b.vendor, vat_id: x.reading?.vat_id ?? "" }, buyer, credits: x.credits_no ?? "", pdf,
    lines: b.lines.map((l) => { const v = VAT_CODES[l.ours]!; return { name: l.account_name || l.account, account: l.account, net_cents: s * l.net_cents, vat_cents: s * l.vat_cents, vat: { code: v.code, rate: v.rate, reverse: v.reverse === true, anyRate: v.anyRate === true } }; }),
  };
}

/** Whether a booked document can be written as UBL without making something up (a day, a number, a rate). */
export const canUbl = (b: BookedBill): boolean => noUbl(sourceOf(b, "", null)) === null;

/** The document as it came in, when it is a PDF, small enough and still the one the invoice was read from. */
async function pdfOf(db: TenantDb, blobs: Blobs, id: string): Promise<Uint8Array | null> {
  const [d, inv] = [await invoiceDocument(db, id), await db.one<{ doc_sha256: string }>("invoices", { id })], bytes = d && d.mime === "application/pdf" ? await blobs.get(d.blob_key) : null;
  return bytes && inv && bytes.length <= PDF_MAX && await sha256Hex(bytes) === inv.doc_sha256 ? new Uint8Array(bytes) : null;
}

const safe = (s: string): string => s.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const nameOf = (b: BookedBill): string => [safe(b.id), safe(b.vendor), safe(b.invoice_no)].filter(Boolean).join("_") + ".xml";

/** One document as a UBL file; null when it is not in the books, or a line has no code; `no`: it cannot be written as one. */
export async function oneUbl(db: TenantDb, blobs: Blobs, buyer: string, id: string): Promise<{ text: string; name: string; pdf: boolean } | { no: true } | null> {
  const { bills, credits } = await bookedBills(db, null, null), b = [...bills, ...credits].find((x) => x.id === id);
  if (!b) return null;
  if (!canUbl(b)) return { no: true };
  const pdf = await pdfOf(db, blobs, id);
  return { text: ublCopy(sourceOf(b, buyer, pdf)), name: nameOf(b), pdf: !!pdf };
}

/** "too_big": more than one ZIP holds; the person takes a shorter period. */
export async function ublZip(db: TenantDb, blobs: Blobs, buyer: string, docs: readonly BookedBill[], at: string): Promise<Uint8Array | "too_big"> {
  if (docs.length > ZIP_DOCS) return "too_big";
  const files: { path: string; content: string }[] = [], bare: string[] = [];
  let sum = 0;
  for (const b of docs) {
    const pdf = await pdfOf(db, blobs, b.id);
    if ((sum += pdf?.length ?? 0) > ZIP_PDF_MAX) return "too_big";
    if (!pdf) bare.push(`${b.id}  ${b.vendor}  ${b.invoice_no}`);
    files.push({ path: nameOf(b), content: ublCopy(sourceOf(b, buyer, pdf)) });
  }
  const say = (nl: string, en: string) => `${nl}\n${en}\n\n`;
  const read = say("Elk .xml-bestand is een factuur of creditnota van een leverancier als UBL, met de eigen PDF van de leverancier erin.", "Each .xml file is a supplier's invoice or credit note as UBL, with the supplier's own PDF inside.")
    + say("Upload of mail ze naar je boekhoudpakket. Pak dit ZIP-bestand eerst uit.", "Upload or mail them to your bookkeeping package. Unpack this ZIP file first.")
    + say("Purser maakte deze bestanden en is niet de leverancier. Ze zijn geen betaalverzoek: betaal ze niet nog eens.", "Purser made these files and is not the supplier. They are no request for payment: do not pay them again.")
    + (bare.length ? say("Zonder PDF van de leverancier (geen PDF, te groot of niet meer hetzelfde bestand):", "Without the supplier's PDF (no PDF, too large, or no longer the same file):") + bare.join("\n") + "\n" : "");
  return zipStore([{ path: "LEES-MIJ_READ-ME.txt", content: read }, ...files], at);
}
