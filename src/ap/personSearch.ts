// Which invoices name a person (24 Dec 2026, GDPR Art. 15): the answer an owner passes on to someone who asks. So it
// looks in everything Purser can read of an invoice, and names each one it could not look into whole.
//
//   looked in      the words on the page (a PDF's text, also what a page hides; a scan's text as Purser read it; every
//                  value of an e-invoice), what was read and noted of it, the file's name, and the sender and subject of
//                  the e-mail it came in
//   not looked in  the rest of that e-mail; words inside a picture, a form field or a note on the page (SEARCHED in
//                  src/lib/personSearch.ts says so with every answer)
//   not opened     a file that does not open or could not be read in time, a scan without a text or with one cut short,
//                  an e-invoice with another file inside it: listed, never counted as "not found"
//
// Reads only. The invoices are searched in parts (SEARCH_DOCS), since reading a PDF takes time: `next` is where the next
// part starts, and only when it is null were all of them looked at.
import { readTranscription } from "../db/ledgerSeal.js";
import type { DB } from "../db/open.js";
import { PERSON_SEARCH_MIN } from "../lib/personSearch.js";
import { withoutPrinted } from "../policy/printedContacts.js";
import { readDoc } from "./docStore.js";
import { HIDDEN_MAX_CHARS, HIDDEN_MAX_RUNS } from "./pdfHidden.js";
import { looksLikeXml } from "./peppol.js";
import { pdfText } from "./pdfText.js";
import { TRANSCRIPTION_MAX } from "./scan.js";

/** The most invoices one part looks into, and the time after which it stops with what it has. */
export const SEARCH_DOCS = 50;
const SEARCH_MS = 10_000;

export interface PersonFound {
  /** The invoices that name the person. */
  found_in: string[];
  /** Those that could not be read whole and do not name the person in what was read: nothing is known of them. */
  not_opened: string[];
  /** How many this part looked at, of how many there are. */
  looked: number;
  total: number;
  /** Where the next part starts (`after`), or null when this was the last. */
  next: string | null;
}

/** Letters without their accents, in lower case, with every run of spaces (and a line's end as JSON writes it) as one. */
const plain = (s: string): string => s.normalize("NFKD").replace(/[\p{M}\u00AD\u200B-\u200D\uFEFF]/gu, "").toLowerCase().replace(/(\\[nrt]|\s)+/g, " ").trim();
const tight = (s: string): string => s.replace(/\\[nrt]/g, "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();

/**
 * What a person asks about themselves as a test of a text: an IBAN whatever its spaces, an e-mail address whole (not the
 * end of a longer one), or a name whatever its case and accents. Null when there is too little to go on. Pure.
 */
export function personMatcher(q: string): ((text: string) => boolean) | null {
  const iban = tight(q);
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban) && !q.includes("@")) return (text) => tight(text).includes(iban);
  const want = plain(q);
  if (want.replace(/[^\p{L}\p{N}]/gu, "").length < PERSON_SEARCH_MIN) return null;
  // The letters beside it are looked at, so "jan@x.nl" is not found in "marjan@x.nl", nor "Jansen" in "Janseniers".
  const whole = new RegExp(`(^|[^\\p{L}\\p{N}${want.includes("@") ? "._%+-" : ""}])${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u");
  return (text) => whole.test(plain(text));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
const EMBEDDED = /<((?:\w+:)?EmbeddedDocumentBinaryObject)\b[^>]*>[\s\S]*?<\/\1\s*>/g;
/** Every value of an e-invoice as text, and whether it carries another file, which is not read. */
function xmlWords(bytes: Buffer): { text: string; whole: boolean } {
  const xml = bytes.toString("utf8"), own = xml.replace(EMBEDDED, " ");
  const text = own.replace(/<[^>]*>/g, "\n").replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex?: string, dec?: string, name?: string) => {
    const n = hex ? parseInt(hex, 16) : dec ? Number(dec) : -1;
    return n >= 0 ? (n <= 0x10ffff ? String.fromCodePoint(n) : " ") : ENTITIES[(name ?? "").toLowerCase()] ?? all;
  });
  return { text, whole: own.length === xml.length };
}

interface Row { id: string; reading_json: string; findings_json: string; review_note: string | null; path: string | null; filename: string | null; meta_json: string | null }

/** Whether one invoice names the person: "unknown" when it does not in what was read, and not all of it could be read. */
async function namedIn(db: DB, r: Row, carries: (text: string) => boolean): Promise<"yes" | "no" | "unknown"> {
  // Without the numbers and addresses set apart for the call-back check: they stand on the page itself.
  let mail: string[];
  try { mail = Object.values(JSON.parse(withoutPrinted(r.meta_json) || "{}") as Record<string, unknown>).map((v) => (typeof v === "string" ? v : JSON.stringify(v))); } catch { mail = [r.meta_json ?? ""]; }
  if ([r.reading_json, r.findings_json, r.review_note ?? "", r.filename ?? "", ...mail].some(carries)) return "yes";
  // A scan's text as Purser read it; kept encrypted and it does not open, or cut at its longest: not all of it is known.
  let scan: string | null = null, whole = true;
  try { scan = readTranscription(db, db.prepare("SELECT doc_sha256, transcription FROM ap_scan_readings WHERE invoice_id = ?").get(r.id) as { doc_sha256: string; transcription: string | null } | undefined); } catch { whole = false; }
  if (scan && carries(scan)) return "yes";
  if (scan && scan.length >= TRANSCRIPTION_MAX) whole = false;
  try {
    if (!r.path) return "unknown";
    const bytes = readDoc(db, r.path);
    if (looksLikeXml(bytes)) {
      const xml = xmlWords(bytes);
      return carries(xml.text) ? "yes" : whole && xml.whole ? "no" : "unknown";
    }
    const { text, hidden = [] } = await pdfText(bytes, { ledger: db });
    if ([text, ...hidden.map((h) => h.text)].some(carries)) return "yes";
    // Of what a page hides only so much is kept; a page without text is a scan, known only by the text Purser read of it.
    if (hidden.length >= HIDDEN_MAX_RUNS || hidden.some((h) => h.text.length >= HIDDEN_MAX_CHARS)) return "unknown";
    if (!text.trim() && !scan?.trim()) return "unknown";
  } catch { return "unknown"; }
  return whole ? "no" : "unknown";
}

/** One part of the search, from the invoice after `after`; null when the question is too short to answer. */
export async function invoicesNaming(db: DB, q: string, o: { after?: string; docs?: number; ms?: number } = {}): Promise<PersonFound | null> {
  const carries = personMatcher(q);
  if (!carries) return null;
  const total = (db.prepare("SELECT COUNT(*) AS n FROM ap_invoices").get() as { n: number }).n, most = o.docs ?? SEARCH_DOCS, stop = Date.now() + (o.ms ?? SEARCH_MS);
  const rows = db.prepare("SELECT i.id, i.reading_json, i.findings_json, i.review_note, d.path, d.filename, d.meta_json FROM ap_invoices i LEFT JOIN ap_documents d ON d.sha256 = i.doc_sha256 WHERE i.id > ? ORDER BY i.id LIMIT ?").all(o.after ?? "", most + 1) as Row[];
  let last: string | null = null;
  const out: PersonFound = { found_in: [], not_opened: [], looked: 0, total, next: null };
  for (const r of rows) {
    // At least one a part, so a search always comes to its end.
    if (out.looked >= most || (out.looked > 0 && Date.now() > stop)) { out.next = last; break; }
    const named = await namedIn(db, r, carries);
    if (named === "yes") out.found_in.push(r.id); else if (named === "unknown") out.not_opened.push(r.id);
    out.looked++; last = r.id;
  }
  return out;
}
