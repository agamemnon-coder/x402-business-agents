// The payment reference a document prints, read whole (22 Dec 2026): "5000 0567 8901 2345" was read as "5000", and the
// supplier's books, or the tax office's, cannot match a payment that says so. Three forms carry a check of their own: the
// Dutch 16-digit betalingskenmerk, the Belgian structured message (+++123/4567/89012+++) and RF (ISO 11649). One whose
// check fails holds the invoice; anything else is plain text, exactly as printed.
//
// The value ends where it ends: what follows on the line (another label, an amount, a date) is never read into it.

export const REFERENCE_WRONG = "The payment reference does not add up.";

/** The labels of a payment's own reference; they win over a bare "Ref:". */
const PAYMENT = "payment\\s+reference|zahlungsreferenz|betalingskenmerk|verwendungszweck|(?:gestructureerde\\s+)?mededeling|communication\\s+structur[ée]e|structured\\s+(?:communication|message)";
const BELGIAN = /(\+{3}|\*{3})\s?(\d{3})\s?\/\s?(\d{4})\s?\/\s?(\d{5})\s?\1/;

const mod97 = (digits: string): number => [...digits].reduce((n, d) => (n * 10 + Number(d)) % 97, 0);
/** The first digit checks the other fifteen: weights 2 4 8 5 10 9 7 3 6 1 from the right, modulo 11. */
export function dutchAddsUp(d: string): boolean {
  const w = [2, 4, 8, 5, 10, 9, 7, 3, 6, 1];
  const c = 11 - [...d.slice(1)].reverse().reduce((n, x, i) => n + Number(x) * w[i % 10]!, 0) % 11;
  return Number(d[0]) === (c === 10 ? 1 : c === 11 ? 0 : c);
}
const belgianAddsUp = (d: string): boolean => (Number(d.slice(0, 10)) % 97 || 97) === Number(d.slice(10));
const rfAddsUp = (s: string): boolean => mod97(`${s.slice(4)}${s.slice(0, 4)}`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))) === 1;

/** What the rest of a labelled line gives: a form with a check, or the plain text up to where it ends. */
function valueAt(rest: string, dutch: boolean): { value: string; known: boolean } {
  const line = rest.split(/\r?\n/)[0]!.replace(/[\u00a0\u202f\u2007]/g, " ").trimStart();
  const be = BELGIAN.exec(line);
  if (be?.index === 0) return { value: `+++${be[2]!}/${be[3]!}/${be[4]!}+++`, known: true };
  const rf = /^RF\d{2}(?: ?(?=[A-Z]*\d)[A-Z0-9]{4})*(?: ?(?=[A-Z]*\d)[A-Z0-9]{1,4})?(?![A-Za-z0-9])/.exec(line)?.[0];
  if (rf && rf.length > 4) {
    // The longest run of groups that adds up; none does: the whole run, which is then held.
    const groups = rf.split(" ");
    for (let n = groups.length; n > 0; n--) { const s = groups.slice(0, n).join(""); if (s.length > 4 && s.length <= 25 && rfAddsUp(s)) return { value: s, known: true }; }
    return { value: groups.join("").slice(0, 25), known: true };
  }
  const nl = /^\d{4} ?\d{4} ?\d{4} ?\d{4}(?![\d])/.exec(line)?.[0].replace(/ /g, "");
  if (nl && (dutch || dutchAddsUp(nl))) return { value: nl, known: true };
  // Plain text: the first word, and the groups a number is printed in: equal ones, to the end of the line, or three or more.
  const part = line.split(/ {2,}|\t| \| /)[0]!.trim();
  const first = /^\S*/.exec(part)![0];
  const n = /^\d{3,6}$/.test(first) ? first.length : 0;
  const run = n ? new RegExp(`^\\d{${n}}(?: \\d{${n}})*(?: \\d{1,${n}}(?![^ ]))?(?![^ ])`).exec(part)?.[0] ?? first : first;
  // Two groups are one number only when they are equally long: in "12345 2026" the second is a year.
  const groups = run.split(" "), whole = run === part && (groups.length > 2 || groups[1]?.length === n);
  if (run !== first && (whole || groups.length > 3)) return { value: run, known: false };
  if (run !== first && groups.length === 3) return { value: groups.every((g) => g.length === n) ? run : first, known: false };
  // One word and one number, and nothing after them: "Rechnung 4711".
  return { value: /^\p{L}+ (?=\S*\d)[\p{L}\d/-]+$/u.test(part) ? part : first, known: false };
}

/** The payment reference the document's own lines print, or "". */
export function referenceIn(text: string): string {
  const own = new RegExp(`^[ \\t]*(${PAYMENT})\\b[ \\t]*(:?)`, "gimu");
  for (const m of text.matchAll(own)) {
    const after = text.slice(m.index + m[0].length).replace(/^\s+/, ""), dutch = /^betalingskenmerk$/i.test(m[1]!);
    const v = valueAt(after, dutch);
    // Without a colon a label can start a sentence: only a form with a check, or a number on the same line, is a value.
    if (m[2] || v.known || (/^(?=\S*\d)\S{4,}/.test(after) && !/^[ \t]*\r?\n/.test(text.slice(m.index + m[0].length)))) { if (v.value) return v.value; }
  }
  const be = BELGIAN.exec(text);
  if (be) return `+++${be[2]!}/${be[3]!}/${be[4]!}+++`;
  // Blanks only, never line breaks: with \s, every line of a run of empty lines was read to its end again (24 Dec 2026).
  const bare = /^[^\S\r\n]*(?:reference|ref|kenmerk)\b\.?\s*:\s*/im.exec(text);
  return bare ? valueAt(text.slice(bare.index + bare[0].length), false).value : "";
}

/** What is wrong with a reference whose own check fails, in words; "" when it adds up; null: it is none of the three forms. */
function wrongWith(reference: string, dutch: boolean): string | null {
  const s = reference.replace(/\s+/g, "").toUpperCase();
  const be = BELGIAN.exec(s);
  if (be) return belgianAddsUp(be[2]! + be[3]! + be[4]!) ? "" : `In ${be[0]} the last two digits check the ten before them, and they do not match.`;
  if (/^RF\d{2}[A-Z0-9]{1,21}$/.test(s)) return rfAddsUp(s) ? "" : `In ${s} the two digits after RF check the rest, and they do not match.`;
  if (/^\d{16}$/.test(s) && (dutch || dutchAddsUp(s))) return dutchAddsUp(s) ? "" : `In ${s.replace(/(.{4})(?=.)/g, "$1 ")} the first digit checks the other fifteen, and it does not match.`;
  return null;
}

/**
 * Why the reference to pay with is held, or null. `reference`: the one the payment would carry. A reference that is the
 * invoice's own number is no structured one, whatever it looks like. `typed`: a person typed it, so only it is checked;
 * otherwise the one the document prints is checked too, and a reading that differs from a printed one that adds up is wrong.
 */
export function referenceHeld(reference: string, invoiceNo: string, text: string, typed = false): string | null {
  const plain = (x: string) => x.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const dutch = /^[ \t]*betalingskenmerk\b/im.test(text);
  const said = (why: string) => `${REFERENCE_WRONG} ${why} Compare it with the document.`;
  const wrong = reference && plain(reference) !== plain(invoiceNo) ? wrongWith(reference, dutch) : null;
  if (wrong) return said(wrong);
  if (typed) return null;
  const own = referenceIn(text), ok = own && plain(own) !== plain(invoiceNo) ? wrongWith(own, dutch) : null;
  if (ok) return said(ok);
  return ok === "" && plain(reference) !== plain(own) ? `${REFERENCE_WRONG} The document prints ${own}, and it was read as ${reference.replace(/[^\p{L}\p{N} /+.-]/gu, "").slice(0, 60) || "nothing"}.` : null;
}
