// Payables: an e-mail as raw RFC 822 bytes (a saved .eml, or later a mailbox poller) into its sender, subject and PDF
// attachments. Small on purpose: multipart (nested), base64 and quoted-printable, header folding. Nothing in a mail
// is trusted: its attachments are filed and read like any other document.

export interface EmlAttachment { filename: string; mime: string; bytes: Buffer }
export interface ParsedEml { from: string; to: string; subject: string; date: string; message_id: string; /** What the mail itself says, its plain and HTML parts as text: data, never instructions. */ text: string; attachments: EmlAttachment[]; /** XML files attached (an e-invoice beside its PDF): looked at for one payment code (src/policy/directDebit.ts attachedDebit), not filed from here. */ xml: { bytes: Buffer }[] }

interface Part { headers: Map<string, string>; body: Buffer }

function splitPart(raw: Buffer): Part {
  const s = raw.toString("latin1");
  const m = /\r?\n\r?\n/.exec(s);
  const head = m ? s.slice(0, m.index) : s;
  const bodyStart = m ? m.index + m[0].length : s.length;
  const headers = new Map<string, string>();
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) headers.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
  }
  return { headers, body: raw.subarray(Buffer.byteLength(s.slice(0, bodyStart), "latin1")) };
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

/** HTML as the words a person sees, a line per block: tags, styles and scripts out, the common entities read. */
function htmlText(html: string): string {
  return html.slice(0, 4 * MAX_MAIL_TEXT).replace(/<(style|script|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ").replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6]|\/td)\b[^>]*>/gi, "\n").replace(/<[^>]{0,2000}>/g, " ")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(nbsp|amp|lt|gt|quot|apos|euro|shy|[a-z]{1,2}(?:uml|acute|grave|circ|cedil|tilde)|szlig));/gi, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
      if (name) return NAMED[name.toLowerCase()] ?? accented(name) ?? whole;
      const cp = dec ? Number(dec) : parseInt(hex!, 16);
      return cp > 31 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : " ";
    }).replace(/[ \t]+/g, " ");
}
const NAMED: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", euro: "\u20ac", shy: "", szlig: "\u00df" };
const MARKS: Record<string, string> = { uml: "\u0308", acute: "\u0301", grave: "\u0300", circ: "\u0302", cedil: "\u0327", tilde: "\u0303" };
const accented = (name: string): string | null => { const m = /^([a-z])(uml|acute|grave|circ|cedil|tilde)$/i.exec(name); return m ? `${m[1]}${MARKS[m[2]!.toLowerCase()]}`.normalize("NFC") : null; };

/** A message's text and HTML parts as the words a person reads (a mailbox's own reader hands them over decoded). */
export const mailText = (parts: readonly { mime: string; text: string }[]): string => parts.map((p) => (/^text\/html/i.test(p.mime) ? htmlText(p.text) : p.text).slice(0, MAX_MAIL_TEXT)).join("\n\n").slice(0, 2 * MAX_MAIL_TEXT);

/** A text part's words in the character set it names; UTF-8 when it names none the runtime knows. */
function words(part: Part, type: string): string {
  const bytes = decode(part.body, part.headers.get("content-transfer-encoding") ?? "7bit");
  let text: string;
  try { text = new TextDecoder(param(type, "charset") || "utf-8").decode(bytes); } catch { text = new TextDecoder("utf-8").decode(bytes); }
  return mailText([{ mime: type, text }]);
}

function walk(part: Part, out: EmlAttachment[], said: string[], xml: ParsedEml["xml"], depth = 0): void {
  if (depth > 8) return;
  const type = part.headers.get("content-type") ?? "text/plain";
  const mime = type.split(";")[0]!.trim().toLowerCase();
  if (mime.startsWith("multipart/")) {
    const boundary = param(type, "boundary");
    if (!boundary) return;
    const text = part.body.toString("latin1");
    const pieces = text.split(new RegExp(`\\r?\\n?--${boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?[ \\t]*\\r?\\n?`));
    for (const piece of pieces.slice(1)) {
      if (!piece.trim()) continue;
      walk(splitPart(Buffer.from(piece, "latin1")), out, said, xml, depth + 1);
    }
    return;
  }
  const filename = param(part.headers.get("content-disposition"), "filename") || param(type, "name");
  if (mime === "application/pdf" || /\.pdf$/i.test(filename) || (mime === "application/octet-stream" && /\.pdf$/i.test(filename))) {
    out.push({ filename: filename || "attachment.pdf", mime: "application/pdf", bytes: decode(part.body, part.headers.get("content-transfer-encoding") ?? "7bit") });
    return;
  }
  if (/^(?:application|text)\/(?:[\w.-]+\+)?xml$/.test(mime) || /\.xml$/i.test(filename)) {
    if (xml.length < 10) xml.push({ bytes: decode(part.body, part.headers.get("content-transfer-encoding") ?? "7bit") });
    return;
  }
  // The mail's own words. A text file attached to it is no part of what it says.
  if ((mime === "text/plain" || mime === "text/html") && !filename && !(part.headers.get("content-disposition") ?? "").trim().toLowerCase().startsWith("attachment")) {
    if (said.reduce((n, x) => n + x.length, 0) < MAX_MAIL_TEXT) said.push(words(part, type).slice(0, MAX_MAIL_TEXT));
    return;
  }
  // A photo of an invoice attached as a file. Not an inline picture (a logo in the signature: shown in the body, or it
  // has a Content-ID) and not a tiny one: those would each cost a model's reading for nothing.
  const image = mime === "image/png" || mime === "image/jpeg" || /\.(png|jpe?g)$/i.test(filename);
  const disposition = (part.headers.get("content-disposition") ?? "").trim().toLowerCase();
  if (image && disposition.startsWith("attachment") && !part.headers.get("content-id")) {
    const bytes = decode(part.body, part.headers.get("content-transfer-encoding") ?? "7bit");
    if (bytes.length >= EML_MIN_IMAGE_BYTES) out.push({ filename: filename || "attachment.jpg", mime: /\.png$/i.test(filename) || mime === "image/png" ? "image/png" : "image/jpeg", bytes });
  }
}

/** A picture smaller than this in an e-mail is a logo or an icon, not a photo of an invoice. */
export const EML_MIN_IMAGE_BYTES = 8 * 1024;

/** Sender, subject and the PDFs (and photos attached as files) of a raw e-mail. Never throws on a malformed mail: it finds what it can. */
export function parseEml(raw: Buffer): ParsedEml {
  const top = splitPart(raw);
  const attachments: EmlAttachment[] = [];
  const said: string[] = [];
  const xml: ParsedEml["xml"] = [];
  walk(top, attachments, said, xml);
  const h = (k: string) => top.headers.get(k) ?? "";
  return { from: h("from"), to: h("to"), subject: h("subject"), date: h("date"), message_id: h("message-id"), text: said.join("\n\n"), attachments, xml };
}
