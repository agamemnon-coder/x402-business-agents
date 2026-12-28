// XSD validation of an incoming UBL 2.1 invoice or credit note (ASVS 4.0.3 V13.3.1; 5 December 2026), against the
// schema compiled from OASIS's official XSDs (src/ap/xsdUbl.gen.ts, npm run xsd:compile): before any field is read
// (src/ap/peppol.ts receivePeppol), every element is one the schema allows at that place, in its order, as often as it
// allows; every attribute is one its type declares, and the required ones are there; and the text of each simple
// value is of its built-in type (decimal, date, time, boolean, ...). The extension block (ext:UBLExtensions) holds
// anything, as the XSD says (xsd:any). The first violation is returned with its line; nothing is filed.
import { createHash } from "node:crypto";
import { brotliDecompressSync } from "node:zlib";
import { UBL21_TABLE } from "./xsdUbl.gen.js";
import type { XmlElement } from "./xmlStrict.js";

const XS = "http://www.w3.org/2001/XMLSchema";
type Packed = { ns: readonly string[]; e: Readonly<Record<string, string>>; t: Readonly<Record<string, readonly [readonly string[] | null, readonly string[], string | null]>> };
let opened: Packed | null = null;
/** The compiled schema, opened on first use; one that is not what was compiled is refused, and with it every document. */
export function ubl21(): Packed {
  if (opened) return opened;
  const json = brotliDecompressSync(Buffer.from(UBL21_TABLE.brotli, "base64"), { maxOutputLength: 1 << 20 });
  if (createHash("sha256").update(json).digest("hex") !== UBL21_TABLE.sha256) throw new Error("the UBL 2.1 schema is not the one that was compiled");
  return (opened = JSON.parse(json.toString("utf8")) as Packed);
}

const full = (short: string) => { const i = short.indexOf(":"); return { ns: ubl21().ns[Number(short.slice(0, i))]!, local: short.slice(i + 1) }; };
const shortOf = (ns: string, local: string) => { const i = ubl21().ns.indexOf(ns); return i < 0 ? null : `${i}:${local}`; };

/** The built-in types UBL's values rest on, each with the lexical check XSD Part 2 gives it (whitespace collapsed). */
const LEXICAL: Record<string, RegExp> = {
  decimal: /^[+-]?(\d+(\.\d*)?|\.\d+)$/,
  integer: /^[+-]?\d+$/,
  boolean: /^(true|false|1|0)$/,
  date: /^-?\d{4,}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(Z|[+-]\d{2}:\d{2})?$/,
  time: /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/,
  /** Read without its white space, which may stand anywhere in it (checkText). */
  base64Binary: /^[A-Za-z0-9+/]*={0,2}$/,
};

export interface XsdViolation { line: number; path: string; message: string }

function checkText(el: XmlElement, base: string | null, path: string): XsdViolation | null {
  if (!base) return null;
  const { ns, local } = full(base);
  if (ns !== XS) return null;
  const re = LEXICAL[local];
  const v = local === "base64Binary" ? el.text.replace(/\s+/g, "") : el.text.trim();
  if (re && !re.test(v)) return { line: el.line, path, message: local === "base64Binary" ? "an attached file is not valid base64" : `"${v.slice(0, 40)}" is not a valid xsd:${local}` };
  return null;
}

function checkElement(el: XmlElement, typeShort: string, path: string): XsdViolation | null {
  const t = ubl21().t[typeShort];
  if (!t) return { line: el.line, path, message: `type ${typeShort} is not in the schema` };
  const [seq, attrs, text] = t;
  const declared = new Map(attrs.map((a) => [a.replace(/!$/, ""), a.endsWith("!")]));
  for (const a of el.attrs) {
    if (a.ns) continue; // xmlns declarations and xml:lang-style qualified attributes are not the type's own
    if (!declared.has(a.local)) return { line: el.line, path, message: `attribute ${a.local} is not allowed here` };
  }
  for (const [a, required] of declared) if (required && !el.attrs.some((x) => !x.ns && x.local === a)) return { line: el.line, path, message: `attribute ${a} is required` };
  if (seq === null) {
    if (el.children.length) return { line: el.children[0]!.line, path, message: "a simple value holds elements" };
    return checkText(el, text, path);
  }
  if (el.text.trim()) return { line: el.line, path, message: "text where only elements are allowed" };
  // The sequence: each particle in its order, between its minimum and maximum occurrences.
  let i = 0;
  for (const p of seq) {
    const [name, minS, maxS] = p.split("/") as [string, string, string];
    const min = Number(minS), max = Number(maxS) < 0 ? Infinity : Number(maxS);
    let n = 0;
    if (name === "*") { i = el.children.length; continue; }
    const want = full(name);
    while (i < el.children.length && n < max && el.children[i]!.ns === want.ns && el.children[i]!.local === want.local) {
      const c = el.children[i]!;
      const ct = ubl21().e[name];
      if (!ct) return { line: c.line, path, message: `element ${want.local} has no declaration` };
      const bad = checkElement(c, ct, `${path}/${c.local}`);
      if (bad) return bad;
      n++; i++;
    }
    if (n < min) return { line: el.children[i]?.line ?? el.line, path, message: `${want.local} is required here${el.children[i] ? ` (found ${el.children[i]!.local})` : ""}` };
  }
  if (i < el.children.length) {
    const c = el.children[i]!;
    return { line: c.line, path, message: `${c.local} is not allowed here (an unknown element, out of its order, or more often than the schema allows)` };
  }
  return null;
}

/** Validates a parsed UBL document against UBL 2.1's XSD; null when it is valid. */
export function validateUbl(root: XmlElement): XsdViolation | null {
  const short = shortOf(root.ns, root.local);
  const type = short ? ubl21().e[short] : undefined;
  if (!type || !(root.local === "Invoice" || root.local === "CreditNote")) return { line: root.line, path: root.local, message: "the root is not a UBL 2.1 Invoice or CreditNote" };
  return checkElement(root, type, root.local);
}
