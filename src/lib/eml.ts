// Payables: an e-mail as raw RFC 822 bytes (a saved .eml, or later a mailbox poller) into its sender, subject and PDF and
// XML attachments. Small on purpose: multipart (nested), base64 and quoted-printable, header folding. Nothing in a mail
// is trusted: its attachments are filed and read like any other document.
import { headersOf } from "./mailAuth.js";
import { closedFormat, type ClosedFormat } from "./closedFormats.js";
import { fewMarks } from "./marks.js";

export interface EmlAttachment { filename: string; mime: string; bytes: Buffer }
export interface ParsedEml { from: string; to: string; subject: string; date: string; message_id: string; /** What the mail itself says, its plain and HTML parts as text: data, never instructions. */ text: string; attachments: EmlAttachment[]; /** XML files attached, MAX_XML at most: an e-invoice among them is filed by the inbox (src/ap/inbox.ts ingestEmail), and each is looked at for one payment code (src/policy/directDebit.ts attachedDebit). */ xml: EmlAttachment[]; /** Attached files of a kind that is never opened (./closedFormats.ts): an Office file, an archive, a program. At most MAX_CLOSED. */ closed: (EmlAttachment & { format: ClosedFormat })[]; /** It held more parts than are read (MAX_MIME_PARTS): what stood after them is not here. */ cut?: true; /** Names of the files attached that are no PDF and no photo: not filed. */ other: string[]; /** How many parts it holds that are none of these: not read, with a name or without one. An e-invoice is not among them, nor a picture that is only shown. */ beside: number; /** Web links in it, http and https only: shown to a person as text, never opened. */ links: string[] }

interface Part { headers: Map<string, string>; body: Buffer }

function splitPart(raw: Buffer): Part {
  // The first empty line; the body stays where it is, not one more copy of the mail for each part inside a part.
  let end = raw.indexOf("\n\n"), size = 2;
  const wide = raw.indexOf("\n\r\n");
  if (wide !== -1 && (end === -1 || wide < end)) { end = wide; size = 3; }
  // Read by the check of the sender itself (./mailAuth.ts), so what is shown as the sender is what was checked: a line it takes for
  // no field is none here. The first of two counts.
  const headers = new Map<string, string>();
  for (const h of headersOf(end === -1 ? raw : raw.subarray(0, end + 1), raw.length)) if (!headers.has(h.name)) headers.set(h.name, h.value.trim());
  return { headers, body: end === -1 ? raw.subarray(raw.length) : raw.subarray(end + size) };
}

function param(header: string | undefined, name: string): string {
  if (!header) return "";
  const m = new RegExp(`${name}\\*?=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i").exec(header);
  return (m?.[1] ?? m?.[2] ?? "").trim();
}

function decode(body: Buffer, encoding: string): Buffer {
  const enc = encoding.toLowerCase();
  if (enc === "base64") return Buffer.from(body.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, ""), "base64");
  if (enc === "quoted-printable") {
    const s = body.toString("latin1").replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
    return Buffer.from(s, "latin1");
  }
  return body;
}

/** The most of a mail's own words that is read. */
const MAX_MAIL_TEXT = 100_000;
/** The most HTML of one mail that is looked through for its words (styles and pictures' markup included), and the most text parts. */
const MAX_MAIL_HTML = 4_000_000;
const MAX_TEXT_PARTS = 100;
/** The longest text that divides a mail's parts. */
const MAX_BOUNDARY = 100;
/** The most parts of one mail that are read, the nested ones counted; a real one holds a few dozen. */
const MAX_MIME_PARTS = 5_000;

/** HTML as the words a person sees, a line per block: tags, styles and scripts out, the common entities read. */
function htmlText(html: string): string {
  return withoutTags(html)
    .replace(/&(?:#0*(\d{1,7});?|#x0*([0-9a-f]{1,6});?|(nbsp|amp|lt|gt|quot|apos|euro|shy|[a-z]{1,2}(?:uml|acute|grave|circ|cedil|tilde)|szlig);)/gi, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
      if (name) return NAMED[name.toLowerCase()] ?? accented(name) ?? whole;
      const cp = dec ? Number(dec) : parseInt(hex!, 16);
      return cp > 31 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : " ";
    }).replace(/[ \t]+/g, " ");
}
/**
 * The text between the tags, in one pass from left to right (22 Dec 2026: a stranger's mail of unclosed "<style " took a
 * pattern 18 seconds). Each kind of end is looked for once from any place, and never again once there is none left. Where
 * a tag, a comment or a style never ends, what follows stays text: more words can only hold a bill, never release one.
 */
function withoutTags(html: string): string {
  const out: string[] = [], seen = new Map<RegExp, number>();
  const next = (what: RegExp, from: number): number => {
    const known = seen.get(what);
    if (known !== undefined && (known < 0 || known >= from)) return known;
    what.lastIndex = from;
    const at = what.exec(html)?.index ?? -1;
    seen.set(what, at);
    return at;
  };
  for (let i = 0; i < html.length;) {
    const lt = html.indexOf("<", i);
    if (lt < 0) { out.push(html.slice(i)); break; }
    out.push(html.slice(i, lt));
    const comment = html.startsWith("<!--", lt) ? next(ENDS.comment, lt + 2) : -1;
    if (comment >= 0) { out.push(" "); i = html.indexOf(">", comment) + 1; continue; }
    // "3 < 4": a "<" opens a tag only before a letter, "/", "!" or "?".
    const gt = /[a-z/!?]/i.test(html[lt + 1] ?? "") ? next(ENDS.tag, lt + 1) : -1;
    if (gt < 0) { out.push("<"); i = lt + 1; continue; }
    const name = /^<(\/?[a-z][a-z0-9]{0,9})(?![a-z0-9])/i.exec(html.slice(lt, lt + 12))?.[1]?.toLowerCase() ?? "";
    out.push(BLOCK_ENDS.has(name) ? "\n" : " ");
    const close = name === "style" ? next(ENDS.style, gt) : name === "script" ? next(ENDS.script, gt) : -1;
    i = close >= 0 ? close : gt + 1;
  }
  return out.join("");
}
const ENDS = { tag: />/g, comment: /--!?>/g, style: /<\/style[\s/>]/gi, script: /<\/script[\s/>]/gi };
const BLOCK_ENDS = new Set(["br", "/p", "/div", "/tr", "/li", "/h1", "/h2", "/h3", "/h4", "/h5", "/h6", "/td"]);
const NAMED: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", euro: "\u20ac", shy: "", szlig: "\u00df" };
const MARKS: Record<string, string> = { uml: "\u0308", acute: "\u0301", grave: "\u0300", circ: "\u0302", cedil: "\u0327", tilde: "\u0303" };
const accented = (name: string): string | null => { const m = /^([a-z])(uml|acute|grave|circ|cedil|tilde)$/i.exec(name); return m ? `${m[1]}${MARKS[m[2]!.toLowerCase()]}`.normalize("NFC") : null; };

/** A message's text and HTML parts as the words a person reads (a mailbox's own reader hands them over decoded). */
export function mailText(parts: readonly { mime: string; text: string }[], budget = { html: MAX_MAIL_HTML }): string {
  return fewMarks(parts.slice(0, MAX_TEXT_PARTS).map((p) => {
    if (!/^text\/html/i.test(p.mime)) return p.text.slice(0, MAX_MAIL_TEXT);
    const html = p.text.slice(0, budget.html);
    budget.html -= html.length;
    return htmlText(html).slice(0, MAX_MAIL_TEXT);
  }).join("\n\n").slice(0, 2 * MAX_MAIL_TEXT));
}

/** A text part's words in the character set it names; UTF-8 when it names none the runtime knows. */
function words(part: Part, type: string, budget: { html: number; parts?: number }, links: Set<string>): string {
  const bytes = decode(part.body, part.headers.get("content-transfer-encoding") ?? "7bit");
  let text: string;
  try { text = new TextDecoder(param(type, "charset") || "utf-8").decode(bytes); } catch { text = new TextDecoder("utf-8").decode(bytes); }
  const html = /^text\/html/i.test(type);
  for (const m of text.slice(0, html ? budget.html : MAX_MAIL_TEXT).matchAll(html ? HREF : LINK)) {
    if (links.size >= MAX_LINKS) break;
    links.add((m[1] ?? m[0]).replace(/&amp;/gi, "&").replace(/[.,;:!?)\]]+$/, ""));
  }
  return mailText([{ mime: type, text }], budget);
}
/**
 * The body cut at each divider, with the line end before it and the "--", spaces and line end after it. Found as plain
 * text: a pattern tried the divider at every character of a body that almost repeats it (dashes), seven times the cost.
 */
export function splitAt(text: string, divider: string): string[] {
  return dividedAt(text, divider).map(([from, to]) => text.slice(from, to));
}
/** The same as places in the text: a part of a mail is then read where it lies, and not copied once more at each depth. */
function dividedAt(text: string, divider: string): [number, number][] {
  const out: [number, number][] = [];
  let from = 0;
  for (let at = text.indexOf(divider); at !== -1; at = text.indexOf(divider, from)) {
    let start = at, end = at + divider.length;
    if (start > from && text[start - 1] === "\n") start--;
    if (start > from && text[start - 1] === "\r") start--;
    if (text.startsWith("--", end)) end += 2;
    while (text[end] === " " || text[end] === "\t") end++;
    if (text[end] === "\r") end++;
    if (text[end] === "\n") end++;
    out.push([from, start]);
    from = end;
  }
  return [...out, [from, text.length]];
}

const MAX_LINKS = 50;
const HREF = /href\s*=\s*["']?(https?:\/\/[^\s"'<>]{1,500})/gi;
const LINK = /https?:\/\/[^\s"'<>]{1,500}/gi;

/** A header as a person reads it: its encoded words decoded (RFC 2047), without control and direction characters. */
export function headerWords(s: string, max = 200): string {
  return s.slice(0, 4_000).replace(/(\?=)\s+(=\?)/g, "$1$2").replace(/=\?([\w-]{1,40})\?([bq])\?([^?\s]{0,1000})\?=/gi, (whole, charset: string, enc: string, body: string) => {
    try { return new TextDecoder(charset).decode(decode(Buffer.from(enc.toLowerCase() === "b" ? body : body.replace(/_/g, " "), "latin1"), enc.toLowerCase() === "b" ? "base64" : "quoted-printable")); } catch { return whole; }
  }).replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** The most XML files of one e-mail that are looked at. */
const MAX_XML = 10;
/** The most of an e-mail's Office files, archives and programs that are named. */
const MAX_CLOSED = 20;
/** Nothing but white space. */
function blank(b: Uint8Array): boolean {
  for (const x of b) if (x > 32 && x !== 160) return false;
  return true;
}
function walk(part: Part, out: EmlAttachment[], said: string[], xml: ParsedEml["xml"], closed: ParsedEml["closed"], budget: { html: number; parts?: number }, seen: { other: string[]; links: Set<string>; beside: number }, depth = 0): void {
  if (depth > 8) { seen.beside++; return; }
  // A mail of a few MB can hold a million empty parts: the first ones are read, and the mail says it was cut.
  if (budget.parts !== undefined && budget.parts-- <= 0) { seen.beside++; return; }
  const type = part.headers.get("content-type") ?? "text/plain";
  const mime = type.split(";")[0]!.trim().toLowerCase();
  if (mime.startsWith("multipart/")) {
    const boundary = param(type, "boundary");
    // RFC 2046 allows 70 characters. A body that almost repeats a boundary may cost its length times the boundary's, at each
    // depth: 1,000 characters took 26 seconds for 15 MB. One of 100,000 made the runtime throw.
    if (!boundary || boundary.length > MAX_BOUNDARY) { seen.beside++; return; }
    // One character for each byte, so a place in the text is a place in the body.
    const pieces = dividedAt(part.body.toString("latin1"), `--${boundary}`).slice(1).map(([from, to]) => part.body.subarray(from, to));
    for (const piece of pieces) {
      if (blank(piece)) continue;
      walk(splitPart(piece), out, said, xml, closed, budget, seen, depth + 1);
    }
    return;
  }
  const filename = param(part.headers.get("content-disposition"), "filename") || param(type, "name");
  const disposition = (part.headers.get("content-disposition") ?? "").trim().toLowerCase();
  const other = (): void => { if (filename && seen.other.length < 20) seen.other.push(filename); };
  // 25 Dec 2026: an invoice in a Word file or a zip was passed by without a word. By its content, whatever it is called or
  // said to be: one named invoice.pdf too.
  if (filename || mime === "application/pdf" || disposition.startsWith("attachment")) {
    const bytes = decode(part.body, part.headers.get("content-transfer-encoding") ?? "7bit"), format = closedFormat(bytes);
    if (format) { other(); seen.beside++; if (closed.length < MAX_CLOSED) closed.push({ filename: filename || "attachment", mime, bytes, format }); return; }
  }
  if (mime === "application/pdf" || /\.pdf$/i.test(filename) || (mime === "application/octet-stream" && /\.pdf$/i.test(filename))) {
    out.push({ filename: filename || "attachment.pdf", mime: "application/pdf", bytes: decode(part.body, part.headers.get("content-transfer-encoding") ?? "7bit") });
    return;
  }
  if (/^(?:application|text)\/(?:[\w.-]+\+)?xml$/.test(mime) || /\.xml$/i.test(filename)) {
    other();
    if (xml.length >= MAX_XML) seen.beside++;
    else xml.push({ filename: filename || "attachment.xml", mime: "application/xml", bytes: decode(part.body, part.headers.get("content-transfer-encoding") ?? "7bit") });
    return;
  }
  // The mail's own words. A text file attached to it is no part of what it says.
  if ((mime === "text/plain" || mime === "text/html") && !filename && !(part.headers.get("content-disposition") ?? "").trim().toLowerCase().startsWith("attachment")) {
    if (said.length < MAX_TEXT_PARTS && budget.html > 0 && said.reduce((n, x) => n + x.length, 0) < MAX_MAIL_TEXT) said.push(words(part, type, budget, seen.links).slice(0, MAX_MAIL_TEXT));
    return;
  }
  // A photo of an invoice attached as a file. Not an inline picture (a logo in the signature: shown in the body, or it
  // has a Content-ID) and not a tiny one: those would each cost a model's reading for nothing.
  const image = mime === "image/png" || mime === "image/jpeg" || /\.(png|jpe?g)$/i.test(filename);
  if (image && disposition.startsWith("attachment") && !part.headers.get("content-id")) {
    const bytes = decode(part.body, part.headers.get("content-transfer-encoding") ?? "7bit");
    if (bytes.length >= EML_MIN_IMAGE_BYTES) out.push({ filename: filename || "attachment.jpg", mime: /\.png$/i.test(filename) || mime === "image/png" ? "image/png" : "image/jpeg", bytes });
    return;
  }
  // Anything else it brought that is not read, with a name or without one. A picture that is only shown in the mail is none.
  const attached = disposition.startsWith("attachment");
  if (!image && (attached || !mime.startsWith("image/"))) seen.beside++;
  if (!image && attached) other();
}

/** A picture smaller than this in an e-mail is a logo or an icon, not a photo of an invoice. */
export const EML_MIN_IMAGE_BYTES = 8 * 1024;

/** Sender, subject and the PDFs (and photos attached as files) of a raw e-mail. Never throws on a malformed mail: it finds what it can. */
export function parseEml(raw: Buffer): ParsedEml {
  const top = splitPart(raw);
  const attachments: EmlAttachment[] = [];
  const said: string[] = [];
  const xml: ParsedEml["xml"] = [];
  const seen = { other: [] as string[], links: new Set<string>(), beside: 0 };
  const budget = { html: MAX_MAIL_HTML, parts: MAX_MIME_PARTS };
  const closed: ParsedEml["closed"] = [];
  walk(top, attachments, said, xml, closed, budget, seen);
  const h = (k: string) => fewMarks(top.headers.get(k) ?? "");
  return { from: h("from"), to: h("to"), subject: h("subject"), date: h("date"), message_id: h("message-id"), text: said.join("\n\n"), attachments, xml, closed, other: seen.other, beside: seen.beside, links: [...seen.links], ...(budget.parts < 0 ? { cut: true as const } : {}) };
}
