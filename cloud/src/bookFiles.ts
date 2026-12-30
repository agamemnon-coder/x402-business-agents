// The files a person makes for the company's bookkeeping package (30 Dec 2026; docs/connections.md "Accounting exports"). The
// formats are ./connections.ts's; what is here is what one file may hold beside another, so that nothing is booked twice:
//
//   - "new" is what no earlier file for the same package held; a period leaves that out too, unless the person asks for it again.
//   - A bill handed over as a bill never goes along again in "everything as journals", nor the other way round.
//   - A bill that was in an earlier file and is booked otherwise now, or is no longer in the books, is named: the package has it,
//     and only a person there can put it right. It is never sent a second time by itself.
//
// The UBL files (./bookUbl.ts) go out from here too, as one ZIP: the same rule, the same record.
//
// One row per file (book_exports): who, when, what was in it by id, and its SHA-256. The file is not kept. Asked for again it is
// made from the same ledger entries, and handed out only when it is byte for byte the same; otherwise the answer says it changed.
import { z } from "zod";
import type { Caller } from "./auth.js";
import type { LedgerEntryIn } from "./chains.js";
import { bookedBills, booksPerson, type JournalKey, ledgerOf, type PackageCodes, packageCodes, purchaseEntries, standingAccruals } from "./bookCodes.js";
import { billsCsv, CSV_FORMATS, type CsvFile, type CsvFormat, journalsCsv, type LeftOut, leftOutHeader } from "./connections.js";
import { canUbl, ublZip, ZIP_DOCS } from "./bookUbl.js";
import { sha256Hex } from "./crypto.js";
import { BadRequest } from "./read.js";
import type { Blobs } from "./store.js";
import { type TenantDb, WriteConflict } from "./tenant.js";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "is a day like 2026-12-31");
export const MakeFile = z.object({
  format: z.enum(["xero", "quickbooks", "exact", "lines", "ubl"]),
  what: z.enum(["bills", "journals", "all"]),
  scope: z.enum(["new", "period"]),
  from: Day.optional(), to: Day.optional(),
  /** Also what was in an earlier file: only with a period, and only because a person says so. */
  again: z.boolean().optional(),
}).strict();
export type MakeFile = z.infer<typeof MakeFile>;

/** What each package takes here: the CSV formats, and UBL files in a ZIP. */
const FILES = { ...CSV_FORMATS, ubl: ["bills"] } as const;
type FileFormat = keyof typeof FILES;
/** What a file is made with beside the database: the supplier's documents, and the company's own name, for the UBL files. */
export interface Made { blobs: Blobs; company: () => Promise<string> }

interface Row { n: number; at: string; by_user: string; format: FileFormat; what: MakeFile["what"]; scope: MakeFile["scope"]; from_day: string | null; to_day: string | null; bills: number; credits: number; entries: number; sha256: string; items_json: string; left_json: string }
/** What was in a file: each bill or credit note with the ledger entry it was written from, and the entries of a journal. */
const Items = z.object({ b: z.record(z.string(), z.number().int()), e: z.array(z.number().int()) });

/** A file that cannot be made now, or not again: said to the person, with nothing written. */
export class FileRefused extends Error { constructor(readonly code: "nothing_new" | "journal_code" | "too_big" | "changed" | "busy" | "not_found", message: string) { super(message); } }

const itemsOf = (r: Pick<Row, "items_json">): z.infer<typeof Items> => Items.parse(JSON.parse(r.items_json));

/** Why this combination is no file, in words; null when it is one. */
function noFile(a: MakeFile): string | null {
  const has = FILES[a.format] as readonly string[];
  if (!has.includes(a.what)) return `${a.format} exports ${has.join(", ")}`;
  if (a.scope === "new" && (a.from || a.to || a.again)) return "a period goes with scope: period";
  if (a.scope === "period" && (!a.from || !a.to)) return "a period has a first and a last day";
  return a.from && a.to && a.from > a.to ? "the first day is after the last one" : null;
}

/** What earlier files for this package held: each bill with the entry of its last file, and every journal entry. */
async function handedOver(db: TenantDb, format: FileFormat): Promise<{ bills: Map<string, number>; entries: Set<number>; files: number }> {
  const rows = await db.select<Row>("book_exports", { format }, { order: ["n"] }), bills = new Map<string, number>(), entries = new Set<number>();
  for (const r of rows) { const i = itemsOf(r); for (const [id, n] of Object.entries(i.b)) bills.set(id, n); for (const n of i.e) entries.add(n); }
  return { bills, entries, files: rows.length };
}

/** An earlier file that holds a purchase: its number, when it was made, and whether it had the purchases as journals. */
export interface HeldIn { file: number; made_at: string; journals: boolean }

/** Every bill and credit note that was in a file for this package, as a bill or by its ledger entry, with the newest such file. */
export async function filesHolding(db: TenantDb, format: FileFormat, ledger: LedgerEntryIn[]): Promise<Map<string, HeldIn>> {
  const rows = await db.select<Row>("book_exports", { format }, { order: ["n"] }), bought = rows.length ? purchaseEntries(ledger) : new Map<number, string>(), out = new Map<string, HeldIn>();
  for (const r of rows) {
    const i = itemsOf(r), at: HeldIn = { file: r.n, made_at: r.at, journals: r.what !== "bills" };
    for (const id of [...Object.keys(i.b), ...i.e.flatMap((n) => bought.get(n) ?? [])]) out.set(id, at);
  }
  return out;
}

/** The journal this file goes into, where the package refuses a row without its code (Exact's template marks it as required). */
const journalOf = (a: Pick<MakeFile, "format" | "what">): JournalKey | null => (a.format !== "exact" ? null : a.what === "bills" ? "purchase" : "memorial");

/**
 * The file a person asks for as it would be now, and whether an earlier one was ever made for this package. `asks`: the codes the
 * package needs and nobody filled in yet: the journal's, and each supplier's, whose bills wait for it.
 */
export async function planFile(db: TenantDb, a: MakeFile): Promise<{ file: CsvFile; first: boolean; asks: { journal: JournalKey | null; suppliers: string[] } }> {
  const no = noFile(a);
  if (no) throw new BadRequest(no);
  const [had, ledger, codes] = await Promise.all([handedOver(db, a.format), ledgerOf(db), packageCodes(db)]), journal = journalOf(a), nameless = new Map<string, string>();
  const bought = purchaseEntries(ledger), standing = standingAccruals(ledger), again = a.again === true, from = a.from ?? null, to = a.to ?? null;
  // A bill that went along inside a whole ledger is with the package as much as one that went along as a bill.
  const inJournal = new Set([...had.entries].flatMap((n) => bought.get(n) ?? []));
  // What went to Xero through the link (./books/xero.ts) is there as well, also when a person asks for an earlier file's bills
  // again; '' is one Xero refused.
  const linked = new Set(a.format === "xero" ? (await db.select<{ invoice_id: string; remote_id: string | null }>("books_pushes", { provider: "xero" })).filter((r) => r.remote_id !== "").map((r) => r.invoice_id) : []), sent = new Set<string>();
  const formless = new Set<string>(), before = new Set<string>(), changed = new Set<string>();
  const viaLink = (id: string): boolean => linked.has(id) && !!sent.add(id);
  const known = (id: string): boolean => { const e = had.bills.get(id); if (e === undefined) return false; (standing.get(id)?.entry_id === e ? before : changed).add(id); return true; };
  let file: CsvFile;
  if (a.what === "bills") {
    file = await billsCsv(db, csvOf(a.format), from, to, { ledger, bill: (b) => { if (viaLink(b.id)) return false;
      const seen = known(b.id) || (inJournal.has(b.id) && !!(had.entries.has(b.entry_id) ? before : changed).add(b.id));
      if (seen && !again) return false;
      if (a.format === "exact" && !codes.supplier(b.vendor)) { nameless.set(b.id, b.vendor); return false; }
      if (a.format === "ubl" && !canUbl(b)) { formless.add(b.id); return false; }
      return true; } });
    for (const why of ["code", "sum"] as const) file.named[why] = file.named[why]!.filter((id) => !had.bills.has(id) && !inJournal.has(id) && !linked.has(id));
  } else {
    file = await journalsCsv(db, a.format as "xero" | "exact", from, to, a.what === "all" ? "in" : "left_out", { ledger, entry: (n) => {
      const bill = bought.get(n);
      if (bill !== undefined && a.what === "all") { if (viaLink(bill)) return false; if (known(bill)) return again; }
      if (!had.entries.has(n)) return true;
      if (bill === undefined || a.what === "all") before.add(bill ?? String(n));
      return again;
    } });
  }
  // Gone from the books, and nothing that said so went along: "all" carries the entry that took a purchase back by itself.
  const last = new Map([...bought].map(([n, id]) => [id, n] as const));
  const gone = a.what === "journals" ? [] : [...had.bills.keys(), ...(a.what === "bills" ? [...inJournal].filter((id) => !had.bills.has(id) && !had.entries.has(last.get(id)!)) : [])].filter((id) => !standing.has(id));
  if (!again) Object.assign(file.named, { before: [...before].sort(), changed: [...changed].filter((id) => standing.has(id)).sort() } satisfies LeftOut);
  if (a.what === "all") { const b = await bookedBills(db, from, to, { ledger }); Object.assign(file.named, { held: b.held, unaccepted: b.unaccepted } satisfies LeftOut); }
  Object.assign(file.named, { sent: [...sent].sort(), gone: gone.sort(), supplier: [...nameless.keys()], form: [...formless] } satisfies LeftOut);
  return { file, first: had.files === 0, asks: { journal: journal && !codes.journal[journal] ? journal : null, suppliers: [...new Set(nameless.values())].sort() } };
}

/** The rows a UBL file is chosen by are the plain file's: every booked line. */
const csvOf = (f: FileFormat): CsvFormat => (f === "ubl" ? "lines" : f);

/** The file's own bytes: the CSV as text, or the ZIP. */
async function bytesOf(db: TenantDb, made: Made, r: Pick<Row, "format" | "at">, f: CsvFile): Promise<string | Uint8Array> {
  if (r.format !== "ubl") return f.text;
  const zip = await ublZip(db, made.blobs, await made.company(), [...f.bills, ...f.credits], r.at);
  if (zip === "too_big") throw new FileRefused("too_big", `this is more than one file holds (${ZIP_DOCS} invoices, or 20 MB of PDFs): choose a shorter period`);
  return zip;
}

const countOf = (f: CsvFile) => ({ bills: f.bills.length, credits: f.credits.length, entries: f.entries.length });
export type LeftSaid = Record<string, { n: number; ids: string[] }>;
const said = (l: LeftOut): LeftSaid => JSON.parse(leftOutHeader(l) ?? "{}") as LeftSaid;

/** Whose the left-out bills are, for the page: "Supplier, number" by id, only for the ids it shows. */
async function namesFor(db: TenantDb, left: LeftSaid): Promise<Record<string, string>> {
  const ids = [...new Set(Object.values(left).flatMap((x) => x.ids))].filter((id) => !/^\d+$/.test(id));
  const rows: { id: string; vendor: string; invoice_no: string }[] = [];
  // D1 takes 100 values a statement, the company's id among them.
  for (let i = 0; i < ids.length; i += 90) rows.push(...await db.select<(typeof rows)[number]>("invoices", { id: { in: ids.slice(i, i + 90) } }));
  return Object.fromEntries(rows.map((r) => [r.id, [r.vendor, r.invoice_no].filter(Boolean).join(", ")]));
}

/** Suppliers whose code the page asks for at once: the rest after these are saved. */
const ASKED_AT_ONCE = 50;

/** The codes as they stand: the journals', and each supplier's that has one. */
export async function codesOfPackage(db: TenantDb): Promise<Pick<PackageCodes, "journal" | "suppliers">> {
  const { journal, suppliers } = await packageCodes(db);
  return { journal, suppliers };
}

/**
 * How many of this file's documents were in a file for another package. Not left out: one company may keep two administrations.
 * Said before it is made, because Exact Online, say, takes both its own file and a UBL.
 */
async function alsoIn(db: TenantDb, format: FileFormat, file: CsvFile): Promise<Record<string, number>> {
  const mine = new Set([...file.bills, ...file.credits].map((b) => b.id)), out: Record<string, number> = {};
  if (!mine.size) return out;
  for (const other of Object.keys(FILES) as FileFormat[]) {
    const n = other === format ? 0 : [...(await handedOver(db, other)).bills.keys()].filter((id) => mine.has(id)).length;
    if (n) out[other] = n;
  }
  return out;
}

/** What a file would hold and what not, without making it. */
export async function previewFile(db: TenantDb, a: MakeFile): Promise<unknown> {
  const { file, first, asks } = await planFile(db, a), left = said(file.named);
  return { ...countOf(file), first, asks: { ...asks, suppliers: asks.suppliers.slice(0, ASKED_AT_ONCE) }, left, names: await namesFor(db, left), also: await alsoIn(db, a.format, file) };
}

/** Makes a file and keeps what was in it. Two people at the same moment: one of them is told to look again. */
export async function makeFile(db: TenantDb, caller: Caller, a: MakeFile, now: Date, made: Made): Promise<{ n: number }> {
  const by = booksPerson(caller);
  // Read before the plan: a file made in between has this number, and then this one is not written.
  const n = ((await db.select<{ n: number }>("book_exports", {}, { order: ["n"], desc: true, limit: 1 }))[0]?.n ?? 0) + 1;
  const { file, asks } = await planFile(db, a), c = countOf(file);
  if (asks.journal) throw new FileRefused("journal_code", `fill in the code of your ${asks.journal === "purchase" ? "purchase journal" : "general journal"} first: Exact refuses a file without it`);
  if (!c.bills && !c.credits && !c.entries) throw new FileRefused("nothing_new", a.scope === "new" ? "there is nothing new since the last file" : "there is nothing in this period that was not in an earlier file");
  const at = now.toISOString(), bytes = await bytesOf(db, made, { format: a.format, at }, file), items = { b: Object.fromEntries([...file.bills, ...file.credits].map((b) => [b.id, b.entry_id])), e: file.entries };
  try {
    await db.apply([db.callerGuard(caller, at), db.insert("book_exports", { n, at, by_user: by, format: a.format, what: a.what, scope: a.scope, from_day: a.from ?? null, to_day: a.to ?? null, ...c, sha256: await sha256Hex(bytes), items_json: JSON.stringify(items), left_json: JSON.stringify(said(file.named)) })]);
  } catch (e) {
    if (e instanceof WriteConflict) throw new FileRefused("busy", "someone else made a file at the same moment: look again before you make one");
    throw e;
  }
  return { n };
}

export const fileName = (r: Pick<Row, "n" | "at" | "format" | "what">): string => `purser-${r.format}-${r.what}-${r.at.slice(0, 10)}-${r.n}.${r.format === "ubl" ? "zip" : "csv"}`;

/** An earlier file again, from the entries it was made of: byte for byte, or refused because it is no longer the same. */
export async function fileAgain(db: TenantDb, n: number, made: Made): Promise<{ bytes: string | Uint8Array; name: string; type: string; left: string }> {
  const r = await db.one<Row>("book_exports", { n });
  if (!r) throw new FileRefused("not_found", "no such file in this company");
  const items = itemsOf(r), only = new Map(Object.entries(items.b)), entries = new Set(items.e);
  const f = r.what === "bills" ? await billsCsv(db, csvOf(r.format), null, null, { only }) : await journalsCsv(db, r.format as "xero" | "exact", null, null, "in", { entry: (e) => entries.has(e) });
  const whole = [...f.bills, ...f.credits].every((b) => r.format !== "ubl" || canUbl(b)), bytes = whole ? await bytesOf(db, made, r, f) : "";
  if (await sha256Hex(bytes) !== r.sha256) throw new FileRefused("changed", "this file can no longer be made exactly as it was: a bill, a supplier or one of your codes in it was changed since. Use the file you downloaded then");
  return { bytes, name: fileName(r), type: r.format === "ubl" ? "application/zip" : "text/csv; charset=utf-8", left: r.left_json };
}

/** Files the page lists. */
export const FILES_SHOWN = 20;
export async function filesMade(db: TenantDb, nameOf: (ids: string[]) => Promise<Record<string, string>>): Promise<unknown> {
  const rows = await db.select<Row>("book_exports", {}, { order: ["n"], desc: true, limit: FILES_SHOWN + 1 }), shown = rows.slice(0, FILES_SHOWN), names = await nameOf(shown.map((r) => r.by_user));
  return { formats: FILES, more: rows.length > FILES_SHOWN, files: shown.map((r) => ({ n: r.n, at: r.at, by: names[r.by_user], format: r.format, what: r.what, scope: r.scope, from: r.from_day, to: r.to_day, bills: r.bills, credits: r.credits, entries: r.entries, name: fileName(r), left: JSON.parse(r.left_json) as LeftSaid })) };
}
