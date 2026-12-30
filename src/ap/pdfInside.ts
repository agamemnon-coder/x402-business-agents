// An e-invoice often carries the supplier's PDF inside. Where that very PDF is on file already, by its SHA-256, the e-invoice
// is a second copy of that bill, whatever number, date or amount it names (30 Dec 2026): blocked as a duplicate, on arrival
// and on every later check. Where that first one was rejected nothing of it will be paid, so this one waits for an owner's
// look instead (`rejected_before`): an honest bill sent again is not stuck for good. The file inside is compared by its hash only: it is not opened and nothing in it is read.
import type { DB } from "../db/open.js";
import type { Finding } from "./checkerCore.js";

/**
 * The document on file that one of the files inside this one is; null for none. Only one that was here before it: of two
 * that are each other's copy the first stays payable. A paper that was filed and is no bill at all (a supplier's general
 * terms, which go with every invoice) makes no copy. `before`: what was found on it at its last check; null as it comes in.
 */
export function pdfInside(db: DB, sha: string, inside: readonly string[], before: readonly Finding[] | null): Finding | null {
  for (const file of new Set(inside)) {
    if (file === sha) continue;
    const on = db.prepare(`SELECT d.received_at AS at, (SELECT received_at FROM ap_documents WHERE sha256 = ?) AS mine, i.id, i.doc_kind, i.status FROM ap_documents d LEFT JOIN ap_invoices i ON i.doc_sha256 = d.sha256 WHERE d.sha256 = ?`)
      .get(sha, file) as { at: string; mine: string | null; id: string | null; doc_kind: string | null; status: string | null } | undefined;
    if (!on || on.doc_kind === "other") continue;
    const found: Finding = on.id && on.status === "rejected" ? { code: "rejected_before", level: "review", of: on.id, detail: `the PDF inside this file is that of ${on.id}, which was rejected before; a person decides whether this one is to be paid` } : { code: "duplicate", level: "block", ...(on.id ? { of: on.id } : {}), detail: `the PDF inside this file is on file already (${on.id ?? `SHA-256 ${file.slice(0, 12)}`}): this is a copy of it, and a second copy is never paid` };
    if (before === null || (on.mine !== null && on.at < on.mine) || before.some((f) => f.of === found.of && f.detail.startsWith("the PDF inside this file is "))) return found;
  }
  return null;
}
