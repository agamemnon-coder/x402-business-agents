// The routes of the books' codes and of "Change booking" (during-pilot item 1, 22 Dec 2026; docs/book-codes.md). Who does
// the books (the `books` scope: an owner, the accountant, the AP clerk; ./auth.ts) may keep the company's own accounts,
// cost centres and VAT codes and set them on a bill. That scope reaches nothing else: no amount, no payee, no approval, no
// payment, and never a key. The engine decides what a booking may be and writes it to the audit log
// (src/ap/changeBooking.ts); this file only says who asks.
import { z } from "zod";
import type { Caller } from "./auth.js";
import { booksPerson, codeTables, codesView, ImportCodes, importCodes, SaveCodes, saveCodes, SavePackageCodes, savePackageCodes } from "./bookCodes.js";
import { codesOfPackage, fileAgain, FileRefused, filesMade, makeFile, MakeFile, previewFile } from "./bookFiles.js";
import { oneUbl } from "./bookUbl.js";
import type { EngineApi } from "./engine/api.js";
import { BadRequest } from "./read.js";
import type { Blobs, Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

export interface BookCtx { db: TenantDb | null; now: Date; caller: Caller | null; url: URL; params: string[]; env: { engine?: (tenantId: string) => EngineApi; blobs: Blobs; sql: Sql } }
export interface BookKit<C extends BookCtx> { json(status: number, body: unknown): Response; err(status: number, error: string): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }
export interface BookRoute<C extends BookCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "books"; run: (c: C) => Promise<Response> }

/** One line as a person books it: an account of the company's (`own_account`) or one of Purser's (`account`), never an amount. */
const BookingLine = z.object({
  line_no: z.number().int().min(1).max(500),
  account: z.string().max(4).optional(),
  own_account: z.string().max(20).nullable().optional(),
  cost_centre: z.string().max(20),
  vat_code: z.string().max(12).nullable(),
  dutch_vat: z.boolean().optional(),
}).strict();
export const ChangeBooking = z.object({ reason: z.string().trim().min(1).max(200), from_bill: z.boolean().optional(), lines: z.array(BookingLine).min(1).max(100) }).strict();

/** The request bodies the OpenAPI document shows (cloud/src/app.ts BODIES). */
export const BOOK_BODIES: Record<string, z.ZodType> = { "POST /v1/books/codes": SaveCodes, "POST /v1/books/codes/import": ImportCodes, "POST /v1/books/files": MakeFile, "POST /v1/books/files/codes": SavePackageCodes, "POST /v1/engine/invoices/{id}/booking": ChangeBooking };

/** Each person's name now, for the ids in a booking's history; an erased person is said as such. */
async function namesOf(db: TenantDb, ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const id of new Set(ids)) {
    const p = await db.one<{ display_name: string; erased_at: string | null }>("users", { id });
    out[id] = !p ? "a person no longer here" : p.erased_at ? "an erased person" : p.display_name;
  }
  return out;
}

export function bookRoutes<C extends BookCtx>(kit: BookKit<C>): BookRoute<C>[] {
  const engine = (c: C): EngineApi | null => c.env.engine?.(c.caller!.tenantId) ?? null;
  const booking = async (c: C, e: EngineApi): Promise<Response> => {
    const b = await e.booking({ invoice_id: c.params[0]! });
    if (!b) return kit.err(404, "no such invoice");
    const names = await namesOf(c.db!, b.changes.map((x) => x.by));
    return kit.json(200, { ...b, changes: b.changes.map((x) => ({ ...x, by: names[x.by] })) });
  };
  const company = async (c: C) => (await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [c.caller!.tenantId]))?.name ?? "";
  const made = (c: C) => ({ blobs: c.env.blobs, company: () => company(c) });
  // A file that is refused is said with its code: the page tells "nothing new" from "changed since".
  const refusable = async (run: () => Promise<Response>): Promise<Response> => {
    try { return await run(); } catch (e) { if (e instanceof FileRefused) return kit.json(e.code === "not_found" ? 404 : 409, { error: e.message, code: e.code }); throw e; }
  };
  const asked = (q: URLSearchParams): MakeFile => {
    const r = MakeFile.safeParse({ ...Object.fromEntries(["format", "what", "scope", "from", "to"].flatMap((k) => { const v = q.get(k); return v ? [[k, v]] : []; })), ...(q.get("again") === "true" ? { again: true } : {}) });
    if (!r.success) throw new BadRequest(`${String(r.error.issues[0]!.path[0] ?? "the question")}: ${r.error.issues[0]!.message}`);
    return r.data;
  };
  return [
    { method: "GET", path: "/v1/books/files", summary: "The files people made for the bookkeeping package, newest first (at most 20, more beyond): { files: [{ n, at, by, format, what, scope, from, to, bills, credits, entries, name, left }], formats (what each package takes) }. left: what was not in it, per reason { n, ids }. Reads only.", need: "read", run: async (c) =>
      kit.json(200, await filesMade(c.db!, (ids) => namesOf(c.db!, ids))) },
    { method: "GET", path: "/v1/books/files/preview", summary: "What a file would hold, without making it: ?format= (xero, quickbooks, exact, lines, or ubl: UBL files in a ZIP, bills only) &what= (bills: bills and credit notes; journals: without the purchases, for beside bills; all: the whole ledger as journals, only for a package without a purchase journal) &scope= (new: what no earlier file for this package held; period, with from and to) &again=true (a period only: also what an earlier file held). Answers { bills, credits, entries, first (no file was made for this package yet), left (per reason { n, ids }: held, unaccepted, code, sum, currency, format, bills, before, changed, gone, supplier, form), names, also (how many of these were in a file for another package, by package), asks (the codes the package needs and nobody filled in: { journal, suppliers }) }. Reads only.", need: "read", run: async (c) =>
      kit.json(200, await previewFile(c.db!, asked(c.url.searchParams))) },
    { method: "POST", path: "/v1/books/files", summary: "Make a file for the bookkeeping package (a signed-in person who does the books: an owner, the accountant or the AP clerk; a key is refused, 403): { format, what, scope, from?, to?, again? } as in the preview. Who, when and what was in it are kept, so the next file leaves it out; the file itself is not kept. 409 nothing_new when it would be empty, 409 journal_code while Exact's journal has no code (POST /v1/books/files/codes), 409 too_big for more than one ZIP holds, 409 busy when someone made one at the same moment. Answers { n, files }; download it at /v1/books/files/{n}/file.", need: "books", run: (c) => refusable(async () => {
      const { n } = await makeFile(c.db!, c.caller!, await kit.body(c, MakeFile, 1_000), c.now, made(c));
      return kit.json(200, { n, ...(await filesMade(c.db!, (ids) => namesOf(c.db!, ids)) as object) });
    }) },
    { method: "GET", path: "/v1/books/files/codes", summary: "What the company's bookkeeping package calls its journals and suppliers, asked once and filled in every file after: { journal: { purchase, memorial }, suppliers: [{ name, code }] }. Exact Online's import refuses a row without them. Reads only.", need: "read", run: async (c) =>
      kit.json(200, await codesOfPackage(c.db!)) },
    { method: "POST", path: "/v1/books/files/codes", summary: "Keep those codes (a signed-in person who does the books; a key is refused, 403): { journals: { purchase?, memorial? }, suppliers: [{ name, code }] }, only what is named; an empty code takes one away. They change what a file says and nothing in the books. Any code that does not read refuses all of it (400).", need: "books", run: async (c) => {
      await savePackageCodes(c.db!, c.caller!, await kit.body(c, SavePackageCodes, 120_000), c.now);
      return kit.json(200, await codesOfPackage(c.db!));
    } },
    { method: "GET", path: "/v1/books/files/{n}/file", summary: "An earlier file again, a CSV or the ZIP of UBL files, made from the ledger entries it was made of: byte for byte the same (its SHA-256 is compared), or 409 changed when a bill, a supplier or a code in it was changed since. x-purser-not-in-file: what was not in it then.", need: "read", run: (c) => refusable(async () => {
      if (!/^\d{1,9}$/.test(c.params[0]!)) return kit.err(404, "no such file in this company");
      const f = await fileAgain(c.db!, Number(c.params[0]), made(c));
      return new Response(typeof f.bytes === "string" ? f.bytes : new Uint8Array(f.bytes), { status: 200, headers: { "content-type": f.type, "content-disposition": `attachment; filename="${f.name}"`, ...(f.left === "{}" ? {} : { "x-purser-not-in-file": f.left }), "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }) },
    { method: "GET", path: "/v1/invoices/{id}/ubl", summary: "One booked invoice or credit note as a UBL 2.1 file (Peppol BIS Billing 3.0 as far as Purser knows its fields) with the supplier's own PDF inside, to upload or mail to a bookkeeping package. Purser made it and is not the supplier: the file says so, carries no bank account, and is blocked when it comes back in. It keeps no record that it was handed over (POST /v1/books/files does, format ubl). 409 not_booked while it is not in the books or a line needs a code, 409 no_ubl without a day, a number or a VAT rate Purser knows. x-purser-pdf: whether the PDF is in it.", need: "read", run: async (c) => {
      const id = c.params[0]!;
      if (!(await c.db!.one("invoices", { id }))) return kit.err(404, "no such invoice");
      const f = await oneUbl(c.db!, c.env.blobs, await company(c), id);
      if (!f) return kit.json(409, { error: "this document is not in the books yet, or a line of it needs a code first", code: "not_booked" });
      if ("no" in f) return kit.json(409, { error: "this document has no day, no number or no VAT rate Purser knows, so it is not made into a UBL file", code: "no_ubl" });
      return new Response(f.text, { status: 200, headers: { "content-type": "application/xml; charset=utf-8", "content-disposition": `attachment; filename="${f.name}"`, "x-purser-pdf": String(f.pdf), "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    } },
    { method: "GET", path: "/v1/books/codes", summary: "The company's own codes: its ledger accounts, cost centres and VAT codes (own), which of Purser's each stands for (own.*.map: Purser's code to the company's), Purser's codes to choose from (ours), and the bills left out of the export files because a line needs a code (needs, at most 100; needs_total): vat, no VAT code on the line; your_vat or your_account, a code of Purser's (codes) none of the company's stands for. ready: the bills that are complete. booked: the accounts of the company's that a booked bill stands on. With ?only=codes, own and ours alone, without reading the books. Reads only.", need: "read", run: async (c) =>
      kit.json(200, await codesView(c.db!, c.url.searchParams.get("only") === "codes")) },
    { method: "POST", path: "/v1/books/codes", summary: "Save one kind of the company's codes as a whole (a signed-in person who does the books: an owner, the accountant or the AP clerk; a key is refused, 403): { kind (account, cost_centre or vat), codes: [{ code, name }], map: [{ ours, theirs }] }. One code may stand for several of Purser's, one of Purser's for one code only. Any wrong row refuses all of it (400). It changes how files name things and nothing in the books.", need: "books", run: async (c) =>
      kit.json(200, await saveCodes(c.db!, c.caller!, await kit.body(c, SaveCodes, 300_000), c.now)) },
    { method: "POST", path: "/v1/books/codes/import", summary: "Bring a list of codes from the company's own bookkeeping package (a signed-in person who does the books; a key is refused, 403): { kind, csv } (at most 200 KB), its first row naming the columns code and name (or nummer and omschrijving), and purser when the file says which of Purser's codes each stands for; a comma or a semicolon between cells. Codes are added or renamed, never taken away. Any row that does not read refuses the whole file (400, the row named).", need: "books", run: async (c) =>
      kit.json(200, await importCodes(c.db!, c.caller!, await kit.body(c, ImportCodes, 210_000), c.now)) },
    { method: "GET", path: "/v1/engine/invoices/{id}/booking", summary: "How one bill is booked now, line by line (account, own_account, cost centre, VAT code, net and VAT in integer cents), the month a change would land in (posts_in: the bill's own month, or the first open one after closed_through), the country of the supplier's VAT id (vat_country; null when none was read), Purser's own booking once a person changed it (first), and every change of its booking with the booking before it, who, when and why. Reads only.", need: "read", run: async (c) => {
      const e = engine(c);
      return e ? booking(c, e) : kit.err(404, "no engine");
    } },
    { method: "POST", path: "/v1/engine/invoices/{id}/booking", summary: "Change how a bill is booked (a signed-in person who does the books: an owner, the accountant or the AP clerk; a key, an agent or a model is refused, 403): { reason, lines: [{ line_no, own_account or account, cost_centre, vat_code, dutch_vat? }], from_bill? }. vat_code is one of Purser's, or two of them to split a line: P9+P21 for both rates, P21+P0 or P9+P0 for one rate and a part without VAT (P9N+P21N, P21N+P0, P9N+P0: may not be claimed back). VAT of another country is PF. When the supplier's VAT id is not Dutch, or none was read, a Dutch code needs dutch_vat: true, the person's word that the bill charges Dutch VAT; a line of a supplier with a VAT id from abroad is never split. from_bill: true starts from Purser's own booking again, and asks for dutch_vat the same way when the booking that stands is not Dutch. It takes no amount, payee or status, and approves and pays nothing; the old entry is taken back and the new one posted, never in a closed month; the old booking stays readable and the change is in the audit log. 409 with the reason when it is refused.", need: "books", run: async (c) => {
      const person = booksPerson(c.caller!), e = engine(c);
      if (!e) return kit.err(404, "no engine");
      const b = await kit.body(c, ChangeBooking, 40_000);
      const [now, t] = await Promise.all([e.booking({ invoice_id: c.params[0]! }), codeTables(c.db!)]);
      if (!now) return kit.err(404, "no such invoice");
      const base = b.from_bill ? now.first ?? now.lines : now.lines, lines = [];
      for (const l of b.lines) {
        const own = l.own_account ?? null, stands = base.find((x) => x.line_no === l.line_no);
        if (own === null && l.account === "") return kit.err(400, `choose an account for line ${l.line_no}; nothing was changed`);
        // An account that left the list stays on a line that already has it, and goes on no other.
        if (own !== null && own !== stands?.own_account && !t.account.codes.some((x) => x.code === own)) return kit.err(400, `account ${own} is not on your own list; nothing was changed`);
        // The account of ours it counts under in Purser's own reports: the one it stands for, else the one the line has.
        const under = own === null ? [] : Object.entries(t.account.map).filter(([ours, theirs]) => theirs === own && /^[56]\d{3}$/.test(ours)).map(([ours]) => ours);
        const was = stands?.account;
        const account = l.account ?? (was && (under.length === 0 || under.includes(was)) ? was : under[0]);
        if (!account) return kit.err(400, `there is no line ${l.line_no} on this bill; nothing was changed`);
        lines.push({ line_no: l.line_no, account, own_account: own, cost_centre: l.cost_centre, vat_code: l.vat_code, ...(l.dutch_vat === undefined ? {} : { dutch_vat: l.dutch_vat }) });
      }
      const out = await e.changeBooking({ person, invoice_id: c.params[0]!, reason: b.reason, lines, from_bill: b.from_bill === true });
      return out.ok ? booking(c, e) : kit.err(409, out.reason);
    } },
  ];
}
