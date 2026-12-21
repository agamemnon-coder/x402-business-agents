// The official sanctions lists, as Purser keeps them (regulatory perimeter row 5, 21 Dec 2026): parsed from the files
// the EU, the UN and OFAC publish, checked, and reduced to a compact dataset of names, list ids and countries only
// (and, from OFAC, the EVM addresses it lists, for the Alta rail). Nothing else of the official files is kept: no date of
// birth, no address, no remark beyond the aliases. Pure: scripts/sanctions-update.ts downloads, this parses and checks.
//
//   EU    the consolidated list of persons, groups and entities subject to EU financial sanctions (the Financial
//         Sanctions Files, XML 1.1): the list that binds in the Netherlands (Sanctiewet 1977). Required.
//   UN    the UN Security Council consolidated list (XML). Optional.
//   OFAC  the US Treasury's SDN list (CSV). Optional.
//
// A file is refused, and nothing is written, when it is outside its size bounds, is not the XML or CSV its publisher
// writes (the strict XML parser: no DTD, no entities; src/ap/xmlStrict.ts), carries fewer entries than its floor, has an
// entry the schema (zod) refuses, or says it was generated longer ago than MAX_SOURCE_AGE_DAYS.

import { createHash } from "node:crypto";
import { z } from "zod";
import { attr, child, kids, parseXmlStrict, type XmlElement } from "../../ap/xmlStrict.js";
import { nameTokens, sortedKey } from "./normalise.js";

export const SANCTIONS_SCHEMA = "purser.sanctions/v1";

/** The official addresses the update script downloads (public, no key; checked 21 Dec 2026). */
export const SOURCES = {
  EU: {
    url: "https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw",
    page: "https://data.europa.eu/data/datasets/consolidated-list-of-persons-groups-and-entities-subject-to-eu-financial-sanctions",
    minBytes: 1_000_000, maxBytes: 200_000_000, minEntries: 1_000,
  },
  UN: {
    url: "https://scsanctions.un.org/resources/xml/en/consolidated.xml",
    page: "https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list",
    minBytes: 200_000, maxBytes: 50_000_000, minEntries: 200,
  },
  OFAC: {
    url: "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV",
    page: "https://ofac.treasury.gov/specially-designated-nationals-and-blocked-persons-list-sdn-human-readable-lists",
    minBytes: 500_000, maxBytes: 100_000_000, minEntries: 2_000,
  },
} as const;
export type ListName = keyof typeof SOURCES;

/** A source file generated longer ago than this is refused at ingestion: the publisher's own date, not ours. */
export const MAX_SOURCE_AGE_DAYS = 60;

export const SanctionsEntry = z.object({
  id: z.string().min(1).max(64),
  list: z.enum(["EU", "UN", "OFAC"]),
  type: z.enum(["person", "entity", "vessel", "aircraft"]),
  names: z.array(z.string().min(1).max(300)).min(1).max(300),
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).max(40),
  addresses: z.array(z.string().regex(/^0x[0-9a-f]{40}$/)).max(100).optional(),
}).strict();
export type SanctionsEntry = z.infer<typeof SanctionsEntry>;

export const SanctionsSource = z.object({
  list: z.enum(["EU", "UN", "OFAC"]),
  url: z.string().url(),
  /** When the publisher says it generated the file (ISO 8601). */
  generated_at: z.string().datetime({ offset: true }),
  fetched_at: z.string().datetime(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().positive(),
  entries: z.number().int().nonnegative(),
}).strict();
export type SanctionsSource = z.infer<typeof SanctionsSource>;

export const SanctionsDataset = z.object({
  schema: z.literal(SANCTIONS_SCHEMA),
  /** Names this version: the lists and their publishers' dates. */
  version: z.string().min(1).max(300),
  built_at: z.string().datetime(),
  sources: z.array(SanctionsSource).min(1).max(3),
  entries: z.array(SanctionsEntry).max(100_000),
}).strict().superRefine((d, ctx) => {
  if (!d.sources.some((s) => s.list === "EU")) ctx.addIssue({ code: "custom", message: "the EU consolidated list is required" });
});
export type SanctionsDataset = z.infer<typeof SanctionsDataset>;

/** The record committed beside the dataset: what was fetched, its checksums and counts. */
export const SanctionsRecord = z.object({
  schema: z.literal("purser.sanctions-record/v1"),
  version: z.string(),
  built_at: z.string().datetime(),
  dataset_file: z.string(),
  dataset_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  dataset_bytes: z.number().int().positive(),
  entries: z.number().int().nonnegative(),
  names: z.number().int().nonnegative(),
  sources: z.array(SanctionsSource),
  kept: z.string(),
}).strict();
export type SanctionsRecord = z.infer<typeof SanctionsRecord>;

export class SanctionsIngestRefused extends Error {
  constructor(readonly list: string, readonly code: "size" | "format" | "schema" | "count" | "stale", message: string) {
    super(`${list}: ${message}; nothing was written`);
    this.name = "SanctionsIngestRefused";
  }
}

const XML_LIMITS = { maxBytes: 200_000_000, maxDepth: 16, maxElements: 5_000_000, maxAttrs: 64, maxNameLength: 128, maxTextLength: 1_000_000 };
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/** A test's smaller bounds for its fixture files (the floors of size and entries); the published files use SOURCES'. */
export interface Bounds { minBytes?: number; minEntries?: number }

function checkSize(list: ListName, bytes: Uint8Array, b: Bounds = {}): void {
  const s = { ...SOURCES[list], ...b };
  if (bytes.length < s.minBytes || bytes.length > s.maxBytes) throw new SanctionsIngestRefused(list, "size", `${bytes.length} bytes, outside ${s.minBytes} to ${s.maxBytes}`);
}

function xml(list: ListName, bytes: Uint8Array): XmlElement {
  try {
    return parseXmlStrict(bytes, XML_LIMITS);
  } catch (e) {
    throw new SanctionsIngestRefused(list, "format", `not well-formed XML (${(e as Error).message.slice(0, 200)})`);
  }
}

/** Names as listed, de-duplicated by how screening reads them; names with no Latin letters are left out. */
function distinctNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const n = raw.replace(/\s+/g, " ").trim().slice(0, 300);
    const key = sortedKey(nameTokens(n));
    if (!n || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  return out;
}

const iso2 = (v: string | null | undefined) => (v && /^[A-Z]{2}$/.test(v) && v !== "00" ? v : null);
const uniq = <T>(xs: readonly T[]) => [...new Set(xs)];

function entry(list: ListName, raw: unknown): SanctionsEntry {
  const r = SanctionsEntry.safeParse(raw);
  if (!r.success) throw new SanctionsIngestRefused(list, "schema", `an entry the schema refuses (${r.error.issues[0]?.path.join(".")}: ${r.error.issues[0]?.message})`);
  return r.data;
}

function generated(list: ListName, at: string | null, now: Date): string {
  const t = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) throw new SanctionsIngestRefused(list, "format", "no generation date the publisher's format carries");
  if (t > now.getTime() + 86_400_000) throw new SanctionsIngestRefused(list, "format", `generated in the future (${at})`);
  if (now.getTime() - t > MAX_SOURCE_AGE_DAYS * 86_400_000) throw new SanctionsIngestRefused(list, "stale", `generated ${at}, more than ${MAX_SOURCE_AGE_DAYS} days ago`);
  return new Date(t).toISOString();
}

function floor(list: ListName, n: number, b: Bounds = {}): void {
  const min = b.minEntries ?? SOURCES[list].minEntries;
  if (n < min) throw new SanctionsIngestRefused(list, "count", `${n} entries, fewer than the ${min} this list always has`);
}

export interface Parsed { generated_at: string; entries: SanctionsEntry[] }

/** The EU Financial Sanctions Files, XML 1.1 (root <export> in http://eu.europa.ec/fpi/fsd/export). */
export function parseEu(bytes: Uint8Array, now: Date, b: Bounds = {}): Parsed {
  checkSize("EU", bytes, b);
  const root = xml("EU", bytes);
  const NS = "http://eu.europa.ec/fpi/fsd/export";
  if (root.local !== "export" || root.ns !== NS) throw new SanctionsIngestRefused("EU", "format", `root <${root.local}> in "${root.ns}", not the EU's <export>`);
  const at = generated("EU", attr(root, "generationDate"), now);
  const entries: SanctionsEntry[] = [];
  for (const e of kids(root, NS, "sanctionEntity")) {
    const code = attr(child(e, NS, "subjectType"), "code");
    const type = code === "person" ? "person" : code === "enterprise" ? "entity" : null;
    if (!type) throw new SanctionsIngestRefused("EU", "schema", `an entity of subject type "${String(code)}"`);
    const names = distinctNames(kids(e, NS, "nameAlias").map((n) => attr(n, "wholeName") ?? ""));
    if (!names.length) continue; // only names in another script: nothing screening can read
    const countries = uniq([...kids(e, NS, "citizenship"), ...kids(e, NS, "address")].map((c) => iso2(attr(c, "countryIso2Code"))).filter((c): c is string => c !== null)).slice(0, 40);
    const id = attr(e, "euReferenceNumber") || `EU-logical-${attr(e, "logicalId") ?? ""}`;
    entries.push(entry("EU", { id, list: "EU", type, names, countries }));
  }
  floor("EU", entries.length, b);
  return { generated_at: at, entries };
}

/** The UN Security Council consolidated list (root <CONSOLIDATED_LIST>). Countries are given as names there: not kept. */
export function parseUn(bytes: Uint8Array, now: Date, b: Bounds = {}): Parsed {
  checkSize("UN", bytes, b);
  const root = xml("UN", bytes);
  if (root.local !== "CONSOLIDATED_LIST") throw new SanctionsIngestRefused("UN", "format", `root <${root.local}>, not the UN's <CONSOLIDATED_LIST>`);
  const at = generated("UN", attr(root, "dateGenerated"), now);
  const text = (el: XmlElement | null) => el?.text.trim() ?? "";
  const entries: SanctionsEntry[] = [];
  const read = (el: XmlElement, type: "person" | "entity", aliasTag: string) => {
    const whole = ["FIRST_NAME", "SECOND_NAME", "THIRD_NAME", "FOURTH_NAME"].map((t) => text(child(el, "", t))).filter(Boolean).join(" ");
    const aliases = kids(el, "", aliasTag).map((a) => text(child(a, "", "ALIAS_NAME")));
    const names = distinctNames([whole, ...aliases]);
    if (!names.length) return;
    const id = text(child(el, "", "REFERENCE_NUMBER")) || `UN-${text(child(el, "", "DATAID"))}`;
    entries.push(entry("UN", { id: id.slice(0, 64), list: "UN", type, names, countries: [] }));
  };
  for (const i of kids(child(root, "", "INDIVIDUALS"), "", "INDIVIDUAL")) read(i, "person", "INDIVIDUAL_ALIAS");
  for (const e of kids(child(root, "", "ENTITIES"), "", "ENTITY")) read(e, "entity", "ENTITY_ALIAS");
  floor("UN", entries.length, b);
  return { generated_at: at, entries };
}

/** One CSV line's fields (RFC 4180 quoting). */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

/**
 * OFAC's SDN list as CSV (12 columns, "-0-" for none, no header). OFAC's file carries no generation date: the time it
 * was fetched stands for it (the update script fetches the current publication).
 */
export function parseOfac(bytes: Uint8Array, now: Date, b: Bounds = {}): Parsed {
  checkSize("OFAC", bytes, b);
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw new SanctionsIngestRefused("OFAC", "format", "not UTF-8 text"); }
  // OFAC ends its file with the old end-of-file mark (0x1A): not a row.
  text = text.replace(new RegExp(`${String.fromCharCode(0x1a)}\\s*$`), "");
  if (/^\s*</.test(text)) throw new SanctionsIngestRefused("OFAC", "format", "markup, not the SDN CSV");
  const none = (v: string | undefined) => (v === undefined || v.trim() === "-0-" ? "" : v.trim());
  const entries: SanctionsEntry[] = [];
  for (const r of csvRows(text)) {
    if (r.length !== 12 || !/^\d+$/.test(r[0]!.trim())) throw new SanctionsIngestRefused("OFAC", "format", `a row of ${r.length} fields (or without its number), not the SDN CSV's 12`);
    const remarks = none(r[11]);
    const aka = [...remarks.matchAll(/a\.k\.a\.\s+'([^']{1,300})'/g)].map((m) => m[1]!);
    const addresses = uniq([...remarks.matchAll(/Digital Currency Address - [A-Z0-9]+ (0x[0-9a-fA-F]{40})\b/g)].map((m) => m[1]!.toLowerCase()));
    const kind = none(r[2]).toLowerCase();
    const type = kind === "individual" ? "person" : kind === "vessel" ? "vessel" : kind === "aircraft" ? "aircraft" : "entity";
    const names = distinctNames([none(r[1]).replace(/,/g, " "), ...aka]);
    if (!names.length) continue;
    entries.push(entry("OFAC", { id: `SDN-${r[0]!.trim()}`, list: "OFAC", type, names, countries: [], ...(addresses.length ? { addresses } : {}) }));
  }
  floor("OFAC", entries.length, b);
  return { generated_at: now.toISOString(), entries };
}

export const PARSERS: Record<ListName, (bytes: Uint8Array, now: Date, b?: Bounds) => Parsed> = { EU: parseEu, UN: parseUn, OFAC: parseOfac };

/** The dataset from the parsed files: entries sorted by list and id; the version names each list and its date. */
export function buildDataset(files: { list: ListName; url: string; bytes: Uint8Array; fetched_at: string }[], now: Date, b: Bounds = {}): SanctionsDataset {
  if (!files.some((f) => f.list === "EU")) throw new SanctionsIngestRefused("EU", "count", "the EU consolidated list is required");
  const sources: SanctionsSource[] = [];
  const entries: SanctionsEntry[] = [];
  for (const f of files) {
    const p = PARSERS[f.list](f.bytes, now, b);
    sources.push({ list: f.list, url: f.url, generated_at: p.generated_at, fetched_at: f.fetched_at, sha256: sha256(f.bytes), bytes: f.bytes.length, entries: p.entries.length });
    entries.push(...p.entries);
  }
  entries.sort((a, b) => (a.list === b.list ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.list < b.list ? -1 : 1));
  const version = sources.map((s) => `${s.list} ${s.generated_at.slice(0, 10)} ${s.sha256.slice(0, 12)}`).join(", ");
  return SanctionsDataset.parse({ schema: SANCTIONS_SCHEMA, version, built_at: now.toISOString(), sources, entries });
}

/** The dataset as committed: one entry a line, so a list update reads as a diff of entries. */
export function datasetText(d: SanctionsDataset): string {
  const { entries, ...head } = d;
  return `${JSON.stringify(head).slice(0, -1)},"entries":[\n${entries.map((e) => JSON.stringify(e)).join(",\n")}\n]}\n`;
}

export function recordOf(d: SanctionsDataset, text: string, file: string): SanctionsRecord {
  return {
    schema: "purser.sanctions-record/v1", version: d.version, built_at: d.built_at, dataset_file: file, dataset_sha256: sha256(text),
    dataset_bytes: Buffer.byteLength(text), entries: d.entries.length, names: d.entries.reduce((n, e) => n + e.names.length, 0), sources: d.sources,
    kept: "names, list ids, entry type and countries (ISO 3166 alpha-2), and OFAC's EVM addresses; nothing else of the official files",
  };
}

/** Reads a committed dataset: its SHA-256 must be the record's, and it must pass the schema. Throws otherwise. */
export function readDataset(text: string, record: unknown): SanctionsDataset {
  const r = SanctionsRecord.parse(record);
  if (sha256(text) !== r.dataset_sha256) throw new Error(`the sanctions dataset does not match its record (SHA-256 ${sha256(text).slice(0, 16)}… is not ${r.dataset_sha256.slice(0, 16)}…)`);
  return SanctionsDataset.parse(JSON.parse(text));
}
