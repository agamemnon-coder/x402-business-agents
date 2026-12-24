// What goes into a sealed export (./seal.ts), gathered in the company's own browser from Purser Cloud's staged export
// (cloud/src/exports.ts): the manifest, its parts and the documents it lists, each checked against the SHA-256 the
// manifest gives before it goes in. One that does not match stops the whole export; nothing is saved. For an accountant
// only the bookkeeping goes in: no list of people, sign-ins, audit log, security events or settings.
//
//   READ-ME.txt                 what this is and how to check it
//   books/manifest.json         the manifest as Purser signed it, without its download links
//   books/<table>-<n>.json      each part, byte for byte
//   documents/<sha256>.<ext>    each invoice file, named by its own fingerprint (the name a supplier gave it is in
//                               books/documents-*.json, where it is data and names no file)

import * as z from "zod/mini";
import { json, SealedOutError, sha256Hex, utf8, type Bytes } from "./bytes.js";
import { buildPack, type PackFile } from "./pack.js";
import { MAX_SEALED } from "./seal.js";

/** The tables an accountant's file carries (cloud/src/restore.ts BOOKS without the audit log, which names who did what). */
export const BOOKS_TABLES: readonly string[] = ["vendors", "invoices", "payments", "transactions", "documents", "ledger_entries"];

const hex64 = z.string().check(z.regex(/^[0-9a-f]{64}$/));
const Manifest = z.looseObject({
  tenant: z.looseObject({ id: z.string(), name: z.string() }),
  export_id: z.string(),
  created_at: z.string(),
  parts: z.array(z.looseObject({ table: z.string().check(z.regex(/^[a-z][a-z0-9_]{0,60}$/)), n: z.int().check(z.nonnegative()), sha256: hex64, bytes: z.int().check(z.nonnegative()), url: z.string() })),
  documents_to_fetch: z.array(z.looseObject({ sha256: hex64, mime: z.string(), size: z.int().check(z.nonnegative()) })),
});

const EXT: Readonly<Record<string, string>> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "application/xml": "xml", "text/xml": "xml", "message/rfc822": "eml", "text/plain": "txt", "text/csv": "csv", "application/json": "json" };

export interface Source {
  manifest: Uint8Array;
  /** One part, by the link in the manifest. */
  part: (url: string) => Promise<Uint8Array>;
  /** One document by its SHA-256; null only when Purser says it does not have it. */
  document: (sha256: string) => Promise<Uint8Array | null>;
  progress?: (done: number, of: number) => void;
}
export interface Gathered { pack: Bytes; files: number; missing: string[]; company: { id: string; name: string }; exportId: string; madeAt: string }

const readMe = (company: string, exportId: string, at: string, scope: "all" | "books", missing: readonly string[]) => [
  `${scope === "all" ? "Everything Purser Cloud held for" : "The books of"} ${company}, export ${exportId} of ${at.slice(0, 16).replace("T", " ")} UTC.`, "",
  "books/      each table as JSON, and manifest.json: the list of every part with its SHA-256, as Purser signed it",
  "documents/  each invoice file, named by its SHA-256; its own file name is in books/documents-0.json", "",
  "Whoever opened this file with Purser's opener has had every SHA-256 checked. To check one again: sha256sum documents/*",
  "A SHA-256 is a fingerprint: it shows that a file is the same. It hides nothing. From here on these files are not sealed.",
  ...(scope === "books" ? ["", "manifest.json lists every part of the export; only the bookkeeping is in this file."] : []),
  ...(missing.length ? ["", `Not in this export, because Purser no longer had them (${missing.length}):`, ...missing] : []), "",
].join("\n");

export async function gather(s: Source, scope: "all" | "books"): Promise<Gathered> {
  const raw = json(s.manifest), r = Manifest.safeParse(raw);
  if (!r.success) throw new SealedOutError("bad_pack", "Purser's list of the export is not well formed: nothing was saved");
  const m = r.data, parts = m.parts.filter((p) => scope === "all" || BOOKS_TABLES.includes(p.table));
  const documents = [...new Map(m.documents_to_fetch.map((d) => [d.sha256, d])).values()];
  if ([...parts.map((p) => p.bytes), ...documents.map((d) => d.size)].reduce((a, b) => a + b, 0) > MAX_SEALED) {
    throw new SealedOutError("too_large", `this export is larger than ${MAX_SEALED / 1024 / 1024} MB, too large to seal in a browser: nothing was saved`);
  }
  const files: PackFile[] = [], missing: string[] = [], of = parts.length + documents.length;
  const step = () => s.progress?.(files.length + missing.length, of);
  for (const p of parts) {
    const content = await s.part(p.url), name = `books/${p.table}-${p.n}.json`;
    if ((await sha256Hex(content)) !== p.sha256) throw new SealedOutError("changed", `${name} is not what Purser listed: nothing was saved`);
    files.push({ path: name, content });
    step();
  }
  for (const d of documents) {
    const content = await s.document(d.sha256);
    if (!content) missing.push(d.sha256);
    else if ((await sha256Hex(content)) !== d.sha256) throw new SealedOutError("changed", `a document is not the one Purser listed (${d.sha256.slice(0, 12)}): nothing was saved`);
    else files.push({ path: `documents/${d.sha256}.${Object.hasOwn(EXT, d.mime) ? EXT[d.mime]! : "bin"}`, content });
    step();
  }
  // The links are good once and for minutes; the signature over the manifest never covered them.
  const signed = { ...(raw as Record<string, unknown>), parts: (raw as { parts: Record<string, unknown>[] }).parts.map(({ url: _u, link: _l, ...p }) => p) };
  const about = { company: { id: m.tenant.id, name: m.tenant.name }, export_id: m.export_id, made_at: m.created_at };
  const pack = await buildPack(about, [
    { path: "READ-ME.txt", content: utf8(readMe(m.tenant.name, m.export_id, m.created_at, scope, missing)) },
    { path: "books/manifest.json", content: utf8(JSON.stringify(signed)) }, ...files]);
  return { pack, files: files.length, missing, company: about.company, exportId: m.export_id, madeAt: m.created_at };
}
