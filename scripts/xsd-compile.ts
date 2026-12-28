// npm run xsd:compile: OASIS UBL 2.1's official XSDs (https://docs.oasis-open.org/ubl/os-UBL-2.1/xsd/), fetched, held
// to their SHA-256s below, and compiled into the compact schema src/ap/xsdUbl.gen.ts that src/ap/xsd.ts validates every
// incoming UBL invoice and credit note against before any field is read (ASVS 4.0.3 V13.3.1). The XSDs are not kept in
// the repository (2.8 MB, mostly documentation); their hashes are, in the generated file, so a change upstream fails
// the fetch instead of changing the schema silently.
//
// The subset of XSD UBL 2.1 uses, and nothing else (an XSD construct outside it fails the compile): global elements
// with a named type, complex types with a sequence of element references (minOccurs, maxOccurs), simpleContent
// extensions and restrictions with attributes (name, use), xsd:any (UBLExtensions' content, kept as "anything"), imports.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { brotliCompressSync, constants } from "node:zlib";
import { pathToFileURL } from "node:url";
import { parseXmlStrict, type XmlElement } from "../src/ap/xmlStrict.js";

const BASE = "https://docs.oasis-open.org/ubl/os-UBL-2.1/xsd";
/** Each file and its SHA-256 as fetched on 5 December 2026. */
export const XSD_FILES: Record<string, string> = {
  "maindoc/UBL-Invoice-2.1.xsd": "40fae8cb436f3a9506d7acce65ba162caef3b0bed4d5cbc0992b2153ded4edf4", "maindoc/UBL-CreditNote-2.1.xsd": "a54651b1225052f811bf2ba01346f13f2454e7cc3e0be290c91dd680dc7b7b1a", "common/UBL-CommonAggregateComponents-2.1.xsd": "939172ad8dd057cd403e7f763f6532184dd5ed4b9de24c42ebb35db4792ba613",
  "common/UBL-CommonBasicComponents-2.1.xsd": "bd4ad043ee1d9da1c7f8018dabf739cfafdfb59143d0d16b9ef769e6b7c408a7", "common/UBL-UnqualifiedDataTypes-2.1.xsd": "09052d406b4293e2a5f9c2bfee6df10ad4d8d5f0b36e24a6349d7f7936d89eb6", "common/UBL-QualifiedDataTypes-2.1.xsd": "7dcb156e610239c97ae70940cf4653b88e48c3595bf5f56a2204a32e2893e6cf",
  "common/UBL-CommonExtensionComponents-2.1.xsd": "ad7a4e490978adfbcfc5ec0bb20941cf11ac960ccf0c4de8791a7c731a8dbe87", "common/UBL-ExtensionContentDataType-2.1.xsd": "fcee77a11870208e6377ea6311b9f2a050bca24bdad8606ea02d71e9f9e72f8d", "common/CCTS_CCT_SchemaModule-2.1.xsd": "dd546e4809df86b6445589f69f0d6c9df162840ae386574ddfc1da7638103e15",
};
const XS = "http://www.w3.org/2001/XMLSchema";

/** A particle: an element by its {ns}local name with its occurrences, or "*" for xsd:any. */
export type Particle = [name: string, min: number, max: number];
/** A compiled type: its content (particles in order) or null for simple content; its attributes (name, required); its text's built-in type. */
export interface CompiledType { seq: Particle[] | null; attrs: [string, boolean][]; text: string | null }
export interface CompiledSchema { elements: Record<string, string>; types: Record<string, CompiledType> }

const kidsOf = (e: XmlElement, local: string) => e.children.filter((c) => c.ns === XS && c.local === local);
const at = (e: XmlElement, n: string) => e.attrs.find((a) => a.ns === "" && a.local === n)?.value ?? null;

/** {ns}local for a QName written in a schema, from the namespace declarations the strict parser kept on the schema root. */
function resolver(root: XmlElement, prefixes: Record<string, string>) {
  return (q: string): string => {
    const [p, l] = q.includes(":") ? q.split(":") as [string, string] : ["", q];
    if (p === "xsd" || p === "xs") return `{${XS}}${l}`;
    const ns = prefixes[p];
    if (ns === undefined) throw new Error(`unknown prefix ${p} in ${q} (schema ${at(root, "targetNamespace")})`);
    return `{${ns}}${l}`;
  };
}

/** The xmlns declarations of a schema's text (the strict parser resolves names but does not keep the declarations). */
function prefixesOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const head = text.slice(0, text.indexOf(">", text.indexOf("<xsd:schema")) + 1);
  for (const m of head.matchAll(/xmlns(?::([A-Za-z0-9_-]+))?\s*=\s*"([^"]*)"/g)) out[m[1] ?? ""] = m[2]!;
  return out;
}

export function compileSchemas(texts: string[]): CompiledSchema {
  const out: CompiledSchema = { elements: {}, types: {} };
  const prohibited = new Set<string>();
  const ALLOWED = new Set(["annotation", "documentation", "import", "include", "element", "complexType", "simpleContent", "extension", "restriction", "sequence", "attribute", "any", "schema"]);
  for (const text of texts) {
    const root = parseXmlStrict(text, { maxBytes: 4 * 1024 * 1024, maxDepth: 64, maxElements: 200_000, maxAttrs: 32, maxNameLength: 256, maxTextLength: 1024 * 1024 });
    const tns = at(root, "targetNamespace") ?? "";
    const q = resolver(root, prefixesOf(text));
    const walk = (e: XmlElement) => { if (e.ns === XS && !ALLOWED.has(e.local)) throw new Error(`xsd:${e.local} is outside the subset this compiler reads (line ${e.line})`); e.children.forEach(walk); };
    walk(root);
    for (const el of kidsOf(root, "element")) out.elements[`{${tns}}${at(el, "name")}`] = q(at(el, "type")!);
    for (const ct of kidsOf(root, "complexType")) {
      const name = `{${tns}}${at(ct, "name")}`;
      const seq = kidsOf(ct, "sequence")[0];
      const sc = kidsOf(ct, "simpleContent")[0];
      if (seq) {
        out.types[name] = { seq: seq.children.filter((c) => c.ns === XS && (c.local === "element" || c.local === "any")).map((c): Particle => {
          const min = Number(at(c, "minOccurs") ?? "1"), maxS = at(c, "maxOccurs") ?? "1";
          return [c.local === "any" ? "*" : q(at(c, "ref")!), min, maxS === "unbounded" ? Infinity : Number(maxS)];
        }), attrs: [], text: null };
      } else if (sc) {
        const d = sc.children.find((c) => c.ns === XS && (c.local === "extension" || c.local === "restriction"))!;
        const attrs = kidsOf(d, "attribute").flatMap((a): [string, boolean][] => {
          const n = at(a, "name");
          if (!n) throw new Error(`complexType ${name}: an attribute without a name (line ${a.line})`);
          if (at(a, "use") !== "prohibited") return [[n, at(a, "use") === "required"]];
          // Only a restriction can take an attribute away; in an extension the word does nothing.
          if (d.local === "restriction") prohibited.add(`${name} ${n}`);
          return [];
        });
        out.types[name] = { seq: null, attrs, text: q(at(d, "base")!) };
      } else if (ct.children.every((c) => c.ns === XS && c.local === "annotation")) {
        out.types[name] = { seq: [], attrs: [], text: null };
      } else throw new Error(`complexType ${name}: content outside the subset (line ${ct.line})`);
    }
  }
  // Simple content resolved to its built-in base, attributes gathered from the derivation chain (UDT -> CCT).
  const resolve = (n: string, seen = 0): CompiledType => {
    const t = out.types[n];
    if (!t || t.seq || !t.text || t.text.startsWith(`{${XS}}`) || seen > 8) return t!;
    const base = resolve(t.text, seen + 1);
    if (!base) throw new Error(`type ${t.text} (base of ${n}) is not in the schemas`);
    // XSD 1.0 part 1, 3.4.2: every attribute of the base stays, in a restriction as in an extension; one named again takes
    // its new use, and only a restriction's use="prohibited" takes one away. (Until 24 December 2026 a restriction kept only the ones it
    // names: a file's filename and the version of a currency list were refused in valid invoices.)
    const attrs = [...new Map([...base.attrs, ...t.attrs])].filter(([a]) => !prohibited.has(`${n} ${a}`));
    return { seq: null, attrs, text: base.text };
  };
  for (const n of Object.keys(out.types)) out.types[n] = resolve(n);
  return out;
}

/** The compact form written to the generated file: Infinity as -1, names shortened by their namespace's index. */
export function packSchema(s: CompiledSchema): { ns: string[]; e: Record<string, string>; t: Record<string, [string[] | null, string[], string | null]> } {
  const nsList: string[] = [];
  const short = (n: string) => { const m = /^\{([^}]*)\}(.*)$/.exec(n); if (!m) return n; let i = nsList.indexOf(m[1]!); if (i < 0) { nsList.push(m[1]!); i = nsList.length - 1; } return `${i}:${m[2]}`; };
  const e: Record<string, string> = {}, t: Record<string, [string[] | null, string[], string | null]> = {};
  for (const [k, v] of Object.entries(s.elements)) e[short(k)] = short(v);
  for (const [k, v] of Object.entries(s.types)) {
    t[short(k)] = [v.seq ? v.seq.map(([n, min, max]) => `${n === "*" ? "*" : short(n)}/${min}/${max === Infinity ? -1 : max}`) : null, v.attrs.map(([a, r]) => (r ? `${a}!` : a)), v.text ? short(v.text) : null];
  }
  return { ns: nsList, e, t };
}

/**
 * The module as committed. The table is 238 KB of JSON that says little: Brotli keeps it in 23 KB, and it is opened on the
 * first e-invoice that needs it, held to its own SHA-256 (the Worker's size has no room for it as it is).
 */
export function moduleText(packed: ReturnType<typeof packSchema>, hashes: Record<string, string>): string {
  const json = JSON.stringify(packed), small = brotliCompressSync(json, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: json.length } });
  return `// Generated by npm run xsd:compile (scripts/xsd-compile.ts) from OASIS UBL 2.1's official XSDs, ${BASE}/:\n` +
    Object.entries(hashes).map(([f, h]) => `//   ${f} sha256 ${h}`).join("\n") +
    `\n// Do not edit by hand. src/ap/xsd.ts validates against it (ASVS V13.3.1).\n` +
    `export const UBL21_XSD_SHA256: Readonly<Record<string, string>> = ${JSON.stringify(hashes)};\n` +
    `/** The compiled table's JSON, Brotli, base64; and that JSON's SHA-256 (src/ap/xsd.ts opens it). */\n` +
    `export const UBL21_TABLE = { sha256: "${createHash("sha256").update(json).digest("hex")}", brotli: "${small.toString("base64")}" };\n`;
}

async function main(): Promise<void> {
  const texts: string[] = [];
  const hashes: Record<string, string> = {};
  for (const f of Object.keys(XSD_FILES)) {
    const res = await fetch(`${BASE}/${f}`);
    if (!res.ok) throw new Error(`${f}: ${res.status}`);
    const text = await res.text();
    hashes[f] = createHash("sha256").update(text).digest("hex");
    if (XSD_FILES[f] && XSD_FILES[f] !== hashes[f]) throw new Error(`${f} changed upstream: ${hashes[f]}, expected ${XSD_FILES[f]}`);
    texts.push(text);
  }
  const packed = packSchema(compileSchemas(texts));
  const body = moduleText(packed, hashes);
  writeFileSync("src/ap/xsdUbl.gen.ts", body);
  console.log(`src/ap/xsdUbl.gen.ts: ${Object.keys(packed.e).length} elements, ${Object.keys(packed.t).length} types, ${body.length} bytes`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
