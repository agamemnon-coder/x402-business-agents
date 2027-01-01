// The supplier's name as it stands on the picture, for the person who looks at a held scan (1 January 2027): the line cut out of
// the page (./pdfCrop.ts), to be laid beside the name on file. No model said it; those are the page's own dots. On that day two
// models had read "Verpakkinqen" as the supplier it copies, and only a person who sees the letters can settle such a thing.
//
// It is a piece of the document, so it is kept as the scan's text is: under the company's own key or not at all, in the row of
// the scan (boxes_json, beside the places), and it is opened for nobody but who may open the document (cloud/node-host/azure/
// scanName.ts). It goes to no model from here, into no log, no export and no copy in the cloud's database.
import { DocUnopenable, LEDGER_SEALED, ledgerSealOf, openLedgerText, sealLedgerText } from "../db/ledgerSeal.js";
import type { DB } from "../db/open.js";
import { assessAgainst } from "../policy/fraudCore.js";
import { suppliersOnFile } from "./bank.js";
import type { Box } from "./scan.js";
import { apInvoice } from "./store.js";

/** A line longer than this is no line: not kept (base64). */
const CUT_MAX = 400_000;
const aad = (docSha: string): string => `ap_scan_readings.boxes_json.name|${docSha}`;
interface SealedCut { cut: "name"; sealed: string }
const isCut = (x: unknown): x is SealedCut => !!x && typeof x === "object" && (x as Partial<SealedCut>).cut === "name" && typeof (x as Partial<SealedCut>).sealed === "string";

/** What is kept of where things stand on a scan's page, and the cut of the name with it where this ledger has a key to keep it under. */
export function boxesJson(db: DB, docSha: string, boxes: readonly Box[], name: string | null | undefined): string {
  return JSON.stringify(name && name.length <= CUT_MAX && ledgerSealOf(db)?.on() ? [...boxes, { cut: "name", sealed: sealLedgerText(db, name, aad(docSha)) } satisfies SealedCut] : boxes);
}
/** The places alone. */
export const boxesIn = (json: string): Box[] => (JSON.parse(json) as unknown[]).filter((x) => !isCut(x)) as Box[];

/** `read`: the name as it was read; `on_file`: the supplier it is taken for, or looks like; null: none is like it. */
export interface ScanName { png: string; read: string; on_file: string | null }
const HELD: ReadonlySet<string> = new Set(["needs_review", "blocked", "needs_vendor"]);

/** The name on a held scan, or null: no such invoice, not held, no cut was kept, or it does not open. */
export function scanName(db: DB, invoiceId: string): ScanName | null {
  const inv = apInvoice(db, invoiceId);
  if (!inv || !HELD.has(inv.status)) return null;
  const row = db.prepare("SELECT doc_sha256, boxes_json FROM ap_scan_readings WHERE invoice_id = ?").get(inv.id) as { doc_sha256: string; boxes_json: string } | undefined, kept = row && (JSON.parse(row.boxes_json) as unknown[]).find(isCut);
  // One that stands there unencrypted was put there by somebody else.
  if (!row || !kept || row.doc_sha256 !== inv.doc_sha256 || !kept.sealed.startsWith(LEDGER_SEALED)) return null;
  let png: string;
  try { png = openLedgerText(db, kept.sealed, aad(row.doc_sha256)); } catch (e) { if (e instanceof DocUnopenable) return null; throw e; }
  if (!/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(png)) return null;
  const found = assessAgainst(suppliersOnFile(db), { vendor: inv.vendor, iban: "", bic: "" }, "", "");
  return { png, read: inv.vendor, on_file: found.allowlisted?.name ?? found.signals.find((s) => s.code === "lookalike_vendor")?.on_file ?? null };
}
