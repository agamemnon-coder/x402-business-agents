// The routes of the books' codes and of "Change booking" (during-pilot item 1, 22 Dec 2026; docs/book-codes.md). Who does
// the books (the `books` scope: an owner, the accountant, the AP clerk; ./auth.ts) may keep the company's own accounts,
// cost centres and VAT codes and set them on a bill. That scope reaches nothing else: no amount, no payee, no approval, no
// payment, and never a key. The engine decides what a booking may be and writes it to the audit log
// (src/ap/changeBooking.ts); this file only says who asks.
import { z } from "zod";
import type { Caller } from "./auth.js";
import { booksPerson, codeTables, codesView, ImportCodes, importCodes, SaveCodes, saveCodes } from "./bookCodes.js";
import type { EngineApi } from "./engine/api.js";
import type { TenantDb } from "./tenant.js";

export interface BookCtx { db: TenantDb | null; now: Date; caller: Caller | null; url: URL; params: string[]; env: { engine?: (tenantId: string) => EngineApi } }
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
export const BOOK_BODIES: Record<string, z.ZodType> = { "POST /v1/books/codes": SaveCodes, "POST /v1/books/codes/import": ImportCodes, "POST /v1/engine/invoices/{id}/booking": ChangeBooking };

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
  return [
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
