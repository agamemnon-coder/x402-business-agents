// Which invoices name a person (24 Dec 2026, GDPR Art. 15): the answer an owner passes on to someone who asks. So it
// looks in everything Purser can read of an invoice, and names each one it could not look into whole.
//
//   looked in      the words on the page (a PDF's text, also what a page hides), its notes, form fields and links, the
//                  words a stamp or signature draws on it, the descriptions of its pictures and the file's own
//                  details (author, title); a scan's text as Purser read it; every value of an e-invoice, read by the
//                  parser the intake uses, its comments too; what was read and noted of it, the file's name, and the
//                  sender and subject of the e-mail it came in
//   not looked in  the rest of that e-mail; words inside a picture (SEARCHED in src/lib/personSearch.ts says so with every
//                  answer)
//   not opened     whatever was not read whole and does not name the person in what was: a file that does not open or could
//                  not be read in time, another file inside it, a page with a picture or drawing and no text, a scan without
//                  a text or with one cut short, a font that does not say which letters it shows, a page that hides text (its
//                  pieces are looked at, not what they say together with the rest). Listed, never counted as "not found"
//
// Reads only. The invoices are searched in parts (SEARCH_DOCS), since reading a PDF takes time: `next` is where the next
// part starts, and only when it is null were all of them looked at.
import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn } from "../db/sealedColumns.js";
import { readTranscription } from "../db/ledgerSeal.js";
import type { DB } from "../db/open.js";
import { PERSON_SEARCH_MIN } from "../lib/personSearch.js";
import { withoutPrinted } from "../policy/printedContacts.js";
import { readDoc } from "./docStore.js";
import { looksLikeXml, PEPPOL_MAX_BYTES } from "./peppol.js";
import { carriesFile, lettersUnknown, pdfText } from "./pdfText.js";
import { TRANSCRIPTION_MAX } from "./scan.js";
import { parseXmlStrict, type XmlElement, type XmlLimits } from "./xmlStrict.js";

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

/** Every sign used as an apostrophe: they look the same to a person. Before NFKD, which makes a space of the last one. */
const APOSTROPHE = /[\u2018\u2019\u201B\u02B9\u02BB\u02BC\u2032\uFF07`\u00B4]/g;
/** Letters that Unicode does not take apart into a letter and a mark. */
const JOINED: Record<string, string> = { ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", æ: "ae", œ: "oe", ß: "ss" };
/** Letters without their accents, in lower case, one apostrophe, and every run of spaces (and a line's end as JSON writes it) as one. */
const plain = (s: string): string => s.replace(APOSTROPHE, "'").normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").toLowerCase().replace(/[øłđðþæœß]/g, (c) => JOINED[c]!).replace(/(\\[nrt]|\s)+/g, " ").trim();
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
  // The letters beside it are looked at, so "jan@x.nl" is not found in "marjan@x.nl", nor "Jansen" in "Janseniers". A
  // longer one is also found spaced out or broken off at a line's end ("M a r i e k e", "Hof- stra"), or without its apostrophe ("van t Hof"), an address wrapped.
  const mail = want.includes("@"), gap = want.replace(/ /g, "").length < 5 ? "" : mail ? " ?" : "[ '\\p{Pd}]*";
  const letters = [...(gap && !mail ? want.replace(/[ '\p{Pd}]/gu, "") : want)].map((ch) => (ch === " " ? " " : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  const whole = new RegExp(`(^|[^\\p{L}\\p{N}${mail ? "._%+-" : ""}])${letters.join(gap)}(?![\\p{L}\\p{N}])`, "u");
  return (text) => whole.test(plain(text));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", shy: "", szlig: "ß", lsquo: "\u2018", rsquo: "\u2019", oslash: "ø", aelig: "æ", oelig: "œ" };
const MARK: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303", cedil: "\u0327", caron: "\u030C", ring: "\u030A" };
/** Text with its &references; as letters; `whole` is false when one of them is not known. */
function decoded(s: string): { text: string; whole: boolean } {
  let whole = true;
  const text = s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z][a-z0-9]{1,30}));/gi, (all, hex?: string, dec?: string, name = "") => {
    const n = hex ? parseInt(hex, 16) : dec ? Number(dec) : -1;
    if (n >= 0) return n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    const m = /^([a-z])(acute|grave|circ|uml|tilde|cedil|caron|ring)$/i.exec(name);
    const known = m ? m[1]! + MARK[m[2]!.toLowerCase()]! : ENTITIES[name.toLowerCase()];
    if (known === undefined) whole = false;
    return known ?? all;
  });
  return { text, whole };
}
/** The text without its tags, `by` in the place of each: words to search in, never markup for a page. */
const untagged = (s: string, by: string): string => s.split("<").map((x, i) => (i === 0 ? x : x.includes(">") ? by + x.slice(x.indexOf(">") + 1) : `<${x}`)).join("");
/** The ways a value may be written: as it stands, and, when it holds a web page's code (tags, references), as a person reads it. */
function readings(s: string): { texts: string[]; whole: boolean } {
  if (!/[<&]/.test(s)) return { texts: [s], whole: true };
  const one = decoded(s), two = decoded(one.text), bare = two.text.replace(/<!\[CDATA\[|\]\]>/g, "");
  // A tag may stand inside a word (<b>) or between two (<br>): both ways.
  return { texts: [s, two.text, untagged(bare, ""), untagged(bare, " ")], whole: one.whole && two.whole };
}

/** At least what the intake takes (src/ap/peppol.ts, ksef.ts): what it filed is read here too. */
const XML: XmlLimits = { maxBytes: PEPPOL_MAX_BYTES, maxDepth: 64, maxElements: 200_000, maxAttrs: 64, maxNameLength: 256, maxTextLength: PEPPOL_MAX_BYTES };
/** Another file as text: UBL's and CII's binary objects, any element that names a mime type, or one long run of base64. */
const isFile = (e: XmlElement): boolean => /BinaryObject$/i.test(e.local) || e.attrs.some((a) => /^mime/i.test(a.local)) || (/\S{60}/.test(e.text) && e.text.replace(/\s+/g, "").length >= 200 && /^[A-Za-z0-9+/=_\s-]+$/.test(e.text)) || /\bdata:[^,\s]{0,80};base64,/.test(e.text);

/**
 * Every value of an e-invoice, in the order of the document: each element's text (CDATA too) and its attributes, by the
 * same strict parser the intake uses, and the document's comments. Not whole when it carries another file, or when it does
 * not parse: then only its bytes are looked at as they stand.
 */
function xmlWords(bytes: Buffer): { texts: string[]; whole: boolean } {
  const raw = bytes.toString("utf8"), words: string[] = [], beside: string[] = [];
  let whole = true, root: XmlElement;
  try { root = parseXmlStrict(bytes, XML); } catch { return { texts: readings(raw).texts, whole: false }; }
  const walk = (e: XmlElement): void => {
    for (const a of e.attrs) beside.push(a.value);
    if (isFile(e)) whole = false; else words.push(e.text);
    // Text around other elements: the parser keeps it, not where it stood, so nobody can say what it read as.
    if (e.children.length && e.text.trim()) whole = false;
    e.children.forEach(walk);
  };
  walk(root);
  // Whichever opens first holds the other: "<!--" in a CDATA block is text, a CDATA block in a comment a part of it.
  for (const m of raw.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<!--([\s\S]*?)-->/g)) if (m[1]) beside.push(m[1]);
  // The values apart from the attributes, so that a first and a last name in two elements stand next to each other.
  const each = readings([...words, ...beside].join("\n"));
  return { texts: each.texts, whole: whole && each.whole };
}

const NO_LETTER = "(?![\\t\\n\\f\\r])[\\p{Cc}\\p{Co}\\uFFFD]";
const NO_LETTER_IN_WORD = new RegExp(`${NO_LETTER}(?:[^\\S\\n]*${NO_LETTER}|\\p{L})|\\p{L}${NO_LETTER}`, "u");
/**
 * Whether signs without a meaning stand where a word may be: next to a letter or to each other, however few, since one
 * line can be the name. One alone is a list's dot or a tick from a symbol font. Also the letters that a joined "ti" or
 * "tt" comes out as when its number is taken for a letter (U+0180 and on; no name on an invoice here has them). Pure.
 */
export const garbled = (s: string): boolean => /[\u0180-\u01C3\u0220-\u0225]/.test(s) || NO_LETTER_IN_WORD.test(s);

/** A file's name as it stands, and with the signs that stand for a space in one ("Factuur_Marieke_Hofstra.pdf") as a space. */
const nameWays = (s: string): string[] => {
  let whole = s;
  try { whole = decodeURIComponent(s); } catch { /* a % that is only a % */ }
  return [s, whole, whole.replace(/[_.+]/g, " ")];
};

interface Row { id: string; reading_json: string; findings_json: string; review_note: string | null; path: string | null; filename: string | null; meta_json: string | null }

/** Whether one invoice names the person: "unknown" when it does not in what was read, and not all of it could be read. */
async function namedIn(db: DB, r: Row, carries: (text: string) => boolean): Promise<"yes" | "no" | "unknown"> {
  // Without the numbers and addresses set apart for the call-back check: they stand on the page itself.
  let mail: string[];
  try { mail = Object.values(JSON.parse(withoutPrinted(r.meta_json) || "{}") as Record<string, unknown>).map((v) => (typeof v === "string" ? v : JSON.stringify(v))); } catch { mail = [r.meta_json ?? ""]; }
  // What was read of it is kept encrypted in some ledgers; one that does not open is not known.
  let read = "", whole = true;
  try { read = openColumn(db, "ap_invoices.reading_json", r.id, r.reading_json); } catch (e) { if (!(e instanceof DocUnopenable)) throw e; whole = false; }
  if ([read, r.findings_json, r.review_note ?? "", ...nameWays(r.filename ?? ""), ...mail].some(carries)) return "yes";
  // A scan's text as Purser read it; kept encrypted and it does not open, or cut at its longest: not all of it is known.
  let scan: string | null = null;
  try { scan = readTranscription(db, db.prepare("SELECT doc_sha256, transcription FROM ap_scan_readings WHERE invoice_id = ?").get(r.id) as { doc_sha256: string; transcription: string | null } | undefined); } catch { whole = false; }
  if (scan && carries(scan)) return "yes";
  if (scan && scan.length >= TRANSCRIPTION_MAX) whole = false;
  try {
    if (!r.path) return "unknown";
    const bytes = readDoc(db, r.path);
    if (looksLikeXml(bytes)) {
      const xml = xmlWords(bytes);
      return xml.texts.some(carries) ? "yes" : whole && xml.whole ? "no" : "unknown";
    }
    const { text, hidden = [], beside, unchecked } = await pdfText(bytes, { ledger: db, beside: true });
    // What a page hides comes in pieces: each, and all of them in a row, with and without a space where one ends.
    const pieces = hidden.map((h) => h.text), about = readings(beside?.text ?? "");
    // A line past 1,000 characters is cut in shorter ones (./pdfText.ts), maybe in the middle of a name: also as one.
    if ([text, ...(unchecked ? [text.replace(/\n/g, "")] : []), ...pieces, pieces.join(" "), pieces.join(""), ...about.texts].some(carries)) return "yes";
    // Not found, and the page hides text: that comes in pieces, only so much of it is kept, and what they say together
    // with the words a person sees, nobody can tell.
    if (hidden.length) return "unknown";
    // A page without text is a scan, known only by the text Purser read of it.
    const scanned = !text.trim();
    if (scanned && !scan?.trim()) return "unknown";
    if (!beside || !about.whole || garbled(text) || garbled(beside.text) || beside.unread.some((u) => u !== "page" || !scanned)) return "unknown";
    if (carriesFile(bytes) !== false || lettersUnknown(bytes)) return "unknown";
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
