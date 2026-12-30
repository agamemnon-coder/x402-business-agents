// The company's own ledger accounts, cost centres and VAT codes, and its bills as booked (during-pilot item 1, 22 Dec
// 2026; docs/book-codes.md). One table (book_codes): a code of the company's, and the code of Purser's it stands for,
// from a CSV of its bookkeeping package or typed in. The files for a package (./connections.ts) and the drafts for Xero
// (./books/xero.ts) are built here from the lines the ledger booked, one row per booked line.
//
// Nothing is guessed. A VAT rate comes from the line's VAT code, never from dividing VAT by net; a bill with a line that
// has no code is left out of the file as a whole and stands on the list "needs a code", with the reason. A code can only
// name things: no amount, no payee and no approval is read or written here.
import { z } from "zod";
import { creditStands } from "../../src/lib/creditNote.js";
import { isBill } from "../../src/lib/isBill.js";
import { AP_CHART, CHART, COST_CENTRE_NAMES, LEDGER_CHART } from "../../src/config/gl.js";
import { VAT_CODES } from "../../src/ledger/vat.js";
import { AuthError, type Caller } from "./auth.js";
import type { LedgerEntryIn, LedgerLineIn } from "./chains.js";
import { BadRequest } from "./read.js";
import type { TenantDb } from "./tenant.js";
import { amountCents, csvRows } from "./valueRoutes.js";

export const CODE_KINDS = ["account", "cost_centre", "vat"] as const;
export type CodeKind = (typeof CODE_KINDS)[number];
/** Codes of one kind a company may keep. */
export const CODES_MAX = 1000;
/** A code of the company's, as its package writes it; never the start of a spreadsheet formula. The engine's own rule: src/ledger/core.ts OWN_CODE. */
const THEIRS = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,19}$/;

const ACCOUNT_NAMES: Record<string, string> = { ...CHART, ...AP_CHART, ...LEDGER_CHART };
const OURS: Record<CodeKind, (code: string) => boolean> = {
  account: (c) => Object.hasOwn(ACCOUNT_NAMES, c),
  cost_centre: (c) => Object.hasOwn(COST_CENTRE_NAMES, c),
  vat: (c) => Object.hasOwn(VAT_CODES, c),
};

interface CodeRow { kind: CodeKind; theirs: string; ours: string; name: string; updated_at: string; updated_by: string }
export interface OwnCode { code: string; name: string }
/** One kind of the company's codes: the codes, and for each code of Purser's the one that stands for it. */
export interface CodeTable { codes: OwnCode[]; map: Record<string, string> }
export type CodeTables = Record<CodeKind, CodeTable>;

export async function codeTables(db: TenantDb): Promise<CodeTables & { updated_at: string | null }> {
  const rows = await db.select<CodeRow>("book_codes", {}, { order: ["kind", "theirs", "ours"] });
  const out: CodeTables & { updated_at: string | null } = { account: { codes: [], map: {} }, cost_centre: { codes: [], map: {} }, vat: { codes: [], map: {} }, updated_at: null };
  for (const r of rows) {
    const t = out[r.kind];
    if (!t.codes.some((c) => c.code === r.theirs)) t.codes.push({ code: r.theirs, name: r.name });
    if (r.ours) t.map[r.ours] = r.theirs;
    if (!out.updated_at || r.updated_at > out.updated_at) out.updated_at = r.updated_at;
  }
  return out;
}

const Kind = z.enum(CODE_KINDS);
const Name = z.string().max(120);
/** The company's codes of one kind, whole: what is not named is gone. */
export const SaveCodes = z.object({
  kind: Kind,
  codes: z.array(z.object({ code: z.string().max(40), name: Name }).strict()).max(CODES_MAX),
  map: z.array(z.object({ ours: z.string().max(12), theirs: z.string().max(40) }).strict()).max(200),
}).strict();
export const ImportCodes = z.object({ kind: Kind, csv: z.string().max(200_000) }).strict();

const KIND_WORDS: Record<CodeKind, string> = { account: "ledger account", cost_centre: "cost centre", vat: "VAT code" };
const tidy = (s: string) => s.replace(/[\p{C}\s]+/gu, " ").trim();

/** Who changes the company's codes or a booking: a signed-in person who does the books, never a key. */
export function booksPerson(c: Caller): string {
  if (c.kind !== "session" || !c.user) throw new AuthError(403, "only a signed-in person does the books; a key cannot");
  return c.user;
}

/** Writes one kind of codes as a whole, in one transaction: a wrong row refuses all of it. */
export async function saveCodes(db: TenantDb, caller: Caller, b: z.infer<typeof SaveCodes>, now: Date): Promise<{ kind: CodeKind; codes: number; linked: number }> {
  const by = booksPerson(caller), what = KIND_WORDS[b.kind];
  const names = new Map<string, string>();
  for (const c of b.codes) {
    const code = c.code.trim();
    if (!THEIRS.test(code)) throw new BadRequest(`${JSON.stringify(code.slice(0, 40))} is not a ${what}: up to 20 letters, digits, spaces and . _ / -, starting with a letter or a digit; nothing was saved`);
    if (names.has(code)) throw new BadRequest(`${what} ${code} is there twice; nothing was saved`);
    names.set(code, tidy(c.name));
  }
  const map = new Map<string, string>();
  for (const m of b.map) {
    if (!OURS[b.kind](m.ours)) throw new BadRequest(`Purser has no ${what} ${JSON.stringify(m.ours)}; nothing was saved`);
    if (!names.has(m.theirs.trim())) throw new BadRequest(`${what} ${JSON.stringify(m.theirs.slice(0, 40))} is not on your own list; nothing was saved`);
    if (map.has(m.ours)) throw new BadRequest(`Purser's ${what} ${m.ours} stands for two of yours; nothing was saved`);
    map.set(m.ours, m.theirs.trim());
  }
  const at = now.toISOString();
  const rows: { theirs: string; ours: string; name: string }[] = [...names].flatMap(([theirs, name]) => {
    const ours = [...map].filter(([, t]) => t === theirs).map(([o]) => o);
    return (ours.length ? ours : [""]).map((o) => ({ theirs, ours: o, name }));
  });
  await db.apply([db.callerGuard(caller, at), db.delete("book_codes", { kind: b.kind }), ...rows.map((r) => db.insert("book_codes", { kind: b.kind, ...r, updated_at: at, updated_by: by }))]);
  return { kind: b.kind, codes: names.size, linked: map.size };
}

const HEAD_CODE = ["code", "number", "account", "account_code", "nummer", "grootboekrekening", "grootboeknummer", "rekening", "rekeningnummer", "kostenplaats", "btw_code", "vat_code", "tax_code"];
const HEAD_NAME = ["name", "description", "account_name", "naam", "omschrijving", "label", "benaming"];
const HEAD_OURS = ["purser", "purser_code"];

/**
 * A list out of the company's own package: a code and its name per row, and `purser` (the code of Purser's it stands
 * for) when the person added that column. Codes are added or renamed; none is taken away, and a link already made stays.
 */
export async function importCodes(db: TenantDb, caller: Caller, b: z.infer<typeof ImportCodes>, now: Date): Promise<{ kind: CodeKind; added: number; renamed: number; codes: number; linked: number }> {
  booksPerson(caller);
  const rows = csvRows(b.csv);
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const at = (names: readonly string[]) => head.findIndex((h) => names.includes(h));
  const cCode = at(HEAD_CODE), cName = at(HEAD_NAME), cOurs = at(HEAD_OURS);
  if (cCode < 0 || cName < 0) throw new BadRequest("the first row names the columns: code and name (or nummer and omschrijving); nothing was imported");
  if (rows.length < 2) throw new BadRequest("the file has no codes under its first row; nothing was imported");
  const had = (await codeTables(db))[b.kind];
  const names = new Map(had.codes.map((c) => [c.code, c.name] as const));
  const map = new Map(Object.entries(had.map));
  let added = 0, renamed = 0;
  const seen = new Set<string>();
  for (const [i, r] of rows.slice(1).entries()) {
    const code = (r[cCode] ?? "").trim(), name = tidy(r[cName] ?? "").slice(0, 120), ours = cOurs < 0 ? "" : (r[cOurs] ?? "").trim();
    if (!THEIRS.test(code)) throw new BadRequest(`row ${i + 2}: ${code ? "a code is up to 20 letters, digits, spaces and . _ / -" : "no code"}; nothing was imported`);
    if (seen.has(code) && names.get(code) !== name) throw new BadRequest(`row ${i + 2}: code ${code} is in the file twice, with two names; nothing was imported`);
    if (!names.has(code)) added += 1; else if (!seen.has(code) && names.get(code) !== name) renamed += 1;
    seen.add(code);
    names.set(code, name);
    if (ours) {
      if (!OURS[b.kind](ours)) throw new BadRequest(`row ${i + 2}: Purser has no ${KIND_WORDS[b.kind]} ${JSON.stringify(ours.slice(0, 12))}; nothing was imported`);
      map.set(ours, code);
    }
  }
  if (names.size > CODES_MAX) throw new BadRequest(`at most ${CODES_MAX} codes of one kind; nothing was imported`);
  const saved = await saveCodes(db, caller, { kind: b.kind, codes: [...names].map(([code, name]) => ({ code, name })), map: [...map].map(([ours, theirs]) => ({ ours, theirs })) }, now);
  return { ...saved, added, renamed };
}

// ---- What the package calls a journal and a supplier -------------------------------------------------------------------

/** Exact's own words for the two journals a file goes into: the purchase journal, and the general one. */
export const JOURNAL_KEYS = ["purchase", "memorial"] as const;
export type JournalKey = (typeof JOURNAL_KEYS)[number];
export interface PackageCodes { journal: Partial<Record<JournalKey, string>>; supplier: (name: string) => string; suppliers: { name: string; code: string }[] }
const supplierKey = (name: string): string => name.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 200);

export async function packageCodes(db: TenantDb): Promise<PackageCodes> {
  const rows = await db.select<{ kind: string; key: string; name: string; code: string }>("book_export_codes", {}, { order: ["kind", "key"] });
  const by = new Map(rows.filter((r) => r.kind === "supplier").map((r) => [r.key, r.code] as const));
  return { journal: Object.fromEntries(rows.filter((r) => r.kind === "journal").map((r) => [r.key, r.code])), supplier: (name) => by.get(supplierKey(name)) ?? "", suppliers: rows.filter((r) => r.kind === "supplier").map((r) => ({ name: r.name, code: r.code })) };
}

const Code = z.string().max(40);
/** Only what is named changes; an empty code takes it away. Nothing else can be said: no amount, no account, no payee. */
export const SavePackageCodes = z.object({ journals: z.object({ purchase: Code.optional(), memorial: Code.optional() }).strict().optional(), suppliers: z.array(z.object({ name: z.string().trim().min(1).max(200), code: Code }).strict()).max(500).optional() }).strict();

export async function savePackageCodes(db: TenantDb, caller: Caller, b: z.infer<typeof SavePackageCodes>, now: Date): Promise<{ saved: number }> {
  const by = booksPerson(caller), at = now.toISOString(), rows = new Map<string, { kind: string; key: string; name: string; code: string }>();
  for (const [key, code] of Object.entries(b.journals ?? {})) rows.set(`journal|${key}`, { kind: "journal", key, name: key, code: code.trim() });
  for (const s of b.suppliers ?? []) { const key = supplierKey(s.name); rows.set(`supplier|${key}`, { kind: "supplier", key, name: tidy(s.name), code: s.code.trim() }); }
  for (const r of rows.values()) if (r.code && !THEIRS.test(r.code)) throw new BadRequest(`${JSON.stringify(r.code.slice(0, 40))} is not a code: up to 20 letters, digits, spaces and . _ / -, starting with a letter or a digit; nothing was saved`);
  await db.apply([db.callerGuard(caller, at), ...[...rows.values()].flatMap((r) => [db.delete("book_export_codes", { kind: r.kind, key: r.key }), ...(r.code ? [db.insert("book_export_codes", { ...r, updated_at: at, updated_by: by })] : [])])]);
  return { saved: rows.size };
}

// ---- The bills as booked ----------------------------------------------------------------------------------------------

export interface Bill { id: string; vendor: string; invoice_no: string; issue_date?: string; due_date: string; currency: string; subtotal?: string; tax?: string; total: string; gl_account?: string; doc_kind?: string; status: string; findings?: { code: string; level: string; cleared?: string }[] }

/** One booked line of a bill, with the company's code where it has one and Purser's where the company keeps no list. */
export interface BillLine {
  account: string; account_name: string; cost_centre: string; vat_code: string;
  /** Percent, from the VAT code; null where the bill charges none (reverse charge, no VAT). */
  rate: number | null;
  net_cents: number; vat_cents: number;
  /** Whether the VAT may be claimed back in the Dutch return: another country's VAT is "abroad". */
  claimed: "yes" | "no" | "abroad";
  /** Whether `vat_code` is the company's own. */
  own_vat: boolean;
  /** Purser's own VAT code of the line, whatever the company calls it. */
  ours: string;
}
export interface BookedBill extends Bill { lines: BillLine[]; /** The ledger entry it was read from. */ entry_id: number }
/** Why a bill is left out: a line without a VAT code; lines that are not its total (`sum`); a VAT code, or an account, of Purser's that none of the company's stands for. `credit`: it is a credit note. */
export interface NeedsCode { credit?: true; invoice_id: string; vendor: string; invoice_no: string; issue_date: string; currency: string; total: string; needs: ("vat" | "your_vat" | "your_account" | "sum")[]; codes: string[] }

const ACCRUAL = /^ap-accrual\|(.+?)(?:@v\d+)?$/;
/** Accounts that are not the cost: VAT to reclaim, VAT owed under reverse charge, and what is owed to the supplier. */
const NOT_COST = new Set(["1510", "1515", "2210", "2100"]);

export async function ledgerOf(db: TenantDb): Promise<LedgerEntryIn[]> {
  return (await db.select<{ entry_json: string }>("ledger_entries", {}, { order: ["entry_id"] })).map((r) => JSON.parse(r.entry_json) as LedgerEntryIn);
}

/** The accrual that stands for each bill: not a reversal, and not taken back by one. */
export function standingAccruals(entries: readonly LedgerEntryIn[]): Map<string, LedgerEntryIn> {
  const back = new Set(entries.map((e) => e.reverses).filter((n): n is number => n !== null));
  const out = new Map<string, LedgerEntryIn>();
  for (const e of entries) {
    const id = e.reverses === null && !back.has(e.entry_id) ? ACCRUAL.exec(e.source_key ?? "")?.[1] : undefined;
    if (id) out.set(id, e);
  }
  return out;
}

/**
 * The entries that book a purchase, each with its bill or credit note: the accrual, one posted again after a change, and the
 * entry that took one back. In a package that has the bills themselves these would book every purchase a second time.
 */
export function purchaseEntries(entries: readonly LedgerEntryIn[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const e of entries) {
    const id = e.reverses === null ? ACCRUAL.exec(e.source_key ?? "")?.[1] : out.get(e.reverses);
    if (id) out.set(e.entry_id, id);
  }
  return out;
}

/** A ledger line's account in the company's own chart: booked there by a person, else the one that stands for ours; null when it keeps a chart and none does. */
const accountOf = (l: LedgerLineIn, t: CodeTables): string | null => l.own_account ?? t.account.map[l.account] ?? (t.account.codes.length ? null : l.account);

/** A line's cost centre as the company writes it; empty when none of its own stands for ours (a file goes without one). */
const centreOf = (c: string | null, t: CodeTables): string => !c ? "" : t.cost_centre.codes.length === 0 || t.cost_centre.codes.some((x) => x.code === c) ? c : t.cost_centre.map[c] ?? "";

/**
 * Supplier invoices and credit notes (no reminder or unread document), issued between two days, oldest first. Their status is
 * not asked: whether one is in the books is what the ledger says (standingAccruals), and a blocked or rejected one is not.
 */
const isCredit = (b: Pick<Bill, "doc_kind">): boolean => b.doc_kind === "credit_note";

async function bills(db: TenantDb, from: string | null, to: string | null): Promise<Bill[]> {
  const rows = await db.select<{ id: string; body_json: string; status: string }>("invoices", {}, { order: ["id"] });
  return rows.map((r) => ({ ...(JSON.parse(r.body_json) as Bill), id: r.id, status: r.status }))
    .filter((b) => isCredit(b) || (b.doc_kind ?? "invoice") === "invoice")
    // One that prints no date goes by its last day to pay; one with neither is in every period, never in none.
    .filter((b) => { const on = b.issue_date || b.due_date || ""; return !on || ((!from || on >= from) && (!to || on <= to)); });
}

/** The words of a bill's line; a bill that shows no subtotal says that its amount comes from its total. */
export const billLine = (b: BookedBill): string => `${b.vendor} ${isCredit(b) ? "credit note" : "invoice"} ${b.invoice_no} (Purser ${b.id})${b.subtotal !== "" ? "" : `; no subtotal on the invoice, so this is its total${amountCents(b.tax ?? "0.00") ? " less VAT" : ""}`}`;

/**
 * The bills in the books, line by line, and those that need a code first. A bill not in the books yet (held for a check)
 * is in neither: there is nothing booked to hand over. It is named (`held`), unless it is rejected or blocked, or is no bill
 * by what was found on it (src/lib/isBill.ts: a receipt, a reminder).
 *
 * `credits`: the credit notes a person accepted, apart, so that nobody takes one for a bill to pay. Their lines are a
 * purchase's with a minus, as they stand in the ledger. One nobody has accepted yet is named (`unaccepted`).
 *
 * `given.only`: an earlier file again: these documents and no other, each from the entry that booked it then.
 */
export async function bookedBills(db: TenantDb, from: string | null, to: string | null, given?: { tables?: CodeTables; ledger?: LedgerEntryIn[]; only?: ReadonlyMap<string, number> }): Promise<{ bills: BookedBill[]; credits: BookedBill[]; needs: NeedsCode[]; held: string[]; unaccepted: string[] }> {
  const t = given?.tables ?? await codeTables(db);
  const ledger = given?.ledger ?? await ledgerOf(db), only = given?.only, byId = only && new Map(ledger.map((e) => [e.entry_id, e] as const));
  const standing = only ? new Map([...only].flatMap(([id, n]) => { const e = byId!.get(n); return e ? [[id, e] as const] : []; })) : standingAccruals(ledger);
  const nameOf = new Map(t.account.codes.map((c) => [c.code, c.name] as const));
  const out: Awaited<ReturnType<typeof bookedBills>> = { bills: [], credits: [], needs: [], held: [], unaccepted: [] };
  for (const b of (await bills(db, from, to)).filter((x) => !only || only.has(x.id))) {
    const e = standing.get(b.id), credit = isCredit(b);
    if (!e && credit) { if (creditStands(b)) out.unaccepted.push(b.id); continue; }
    if (!e) { if (isBill(b) && b.status !== "rejected" && b.status !== "blocked") out.held.push(b.id); continue; }
    const needs = new Set<NeedsCode["needs"][number]>(), codes = new Set<string>();
    const lines: BillLine[] = [];
    for (const l of e.lines.filter((x) => !NOT_COST.has(x.account))) {
      const v = l.vat_code ? VAT_CODES[l.vat_code] : undefined;
      const account = accountOf(l, t);
      const vat = v ? t.vat.map[v.code] ?? (t.vat.codes.length ? null : v.code) : null;
      if (!v) needs.add("vat"); else if (vat === null) { needs.add("your_vat"); codes.add(v.code); }
      if (account === null) { needs.add("your_account"); codes.add(l.account); }
      // Reverse charge: the VAT on the line is the company's own to declare, not on the bill.
      const charged = v && !v.reverse ? l.vat_cents ?? 0 : 0;
      lines.push({
        account: account ?? "", account_name: (l.own_account || t.account.codes.length ? nameOf.get(account ?? "") : ACCOUNT_NAMES[l.account]) ?? "", cost_centre: centreOf(l.cost_centre, t),
        vat_code: vat ?? "", ours: v?.code ?? "", own_vat: !!v && Object.hasOwn(t.vat.map, v.code), rate: v && !v.reverse && v.rate > 0 ? v.rate : null,
        net_cents: l.debit_cents - l.credit_cents - (v?.notClaimed ? charged : 0), vat_cents: charged, claimed: v?.notClaimed ? "no" : v?.foreign ? "abroad" : "yes",
      });
    }
    // The lines must be the whole bill, to the cent; if not, nothing is made up for it.
    if (!needs.has("vat") && lines.reduce((s, l) => s + l.net_cents + l.vat_cents, 0) !== (credit ? -1 : 1) * (amountCents(b.total) ?? NaN)) needs.add("sum");
    if (needs.size) out.needs.push({ ...(credit ? { credit: true as const } : {}), invoice_id: b.id, vendor: b.vendor, invoice_no: b.invoice_no, issue_date: b.issue_date ?? "", currency: b.currency, total: b.total, needs: [...needs], codes: [...codes].sort() });
    else (credit ? out.credits : out.bills).push({ ...b, lines, entry_id: e.entry_id });
  }
  return out;
}

/** The ledger's entries between two days in the company's codes, and what stands in the way: codes of ours none of theirs stands for. `take`: which of them. */
export async function bookedEntries(db: TenantDb, from: string | null, to: string | null, given?: { ledger?: LedgerEntryIn[]; take?: (entryId: number) => boolean }): Promise<{ entries: { entry: LedgerEntryIn; lines: { account: string; vat_code: string; cost_centre: string; line: LedgerLineIn }[] }[]; left_out: number[]; missing: string[] }> {
  const t = await codeTables(db);
  const missing = new Set<string>();
  const left: number[] = [];
  const entries: Awaited<ReturnType<typeof bookedEntries>>["entries"] = [];
  for (const entry of (given?.ledger ?? await ledgerOf(db)).filter((e) => (given?.take?.(e.entry_id) ?? true) && (!from || e.posting_date >= from) && (!to || e.posting_date <= to))) {
    let ok = true;
    const lines = entry.lines.map((line) => {
      const account = accountOf(line, t);
      const vat = line.vat_code ? t.vat.map[line.vat_code] ?? (t.vat.codes.length ? null : line.vat_code) : "";
      if (account === null) { ok = false; missing.add(line.account); }
      if (vat === null) { ok = false; missing.add(line.vat_code!); }
      return { account: account ?? "", vat_code: vat ?? "", cost_centre: centreOf(line.cost_centre, t), line };
    });
    if (ok) entries.push({ entry, lines }); else left.push(entry.entry_id);
  }
  return { entries, left_out: left, missing: [...missing].sort() };
}

/** Bills on the list "needs a code" the page shows; the count is of all of them. */
export const NEEDS_SHOWN = 100;

/**
 * GET /v1/books/codes: the company's codes, the ones of Purser's they stand for, and what still needs a code. `only`: the
 * codes and the choices alone, for the card on a bill's own page; the ledger and the bills are then not read at all.
 */
export async function codesView(db: TenantDb, only = false): Promise<unknown> {
  const [tables, ledger] = await Promise.all([codeTables(db), only ? [] : ledgerOf(db)]);
  // Only what the books use, and the cost accounts a bill can go to: a short list to fill in, not a whole chart.
  const used = new Set(ledger.flatMap((e) => e.lines.map((l) => l.account)));
  const usedVat = new Set(ledger.flatMap((e) => e.lines.map((l) => l.vat_code)).filter((v): v is string => !!v));
  const accounts = Object.entries(ACCOUNT_NAMES).filter(([c]) => used.has(c) || /^[56]\d{3}$/.test(c)).sort(([a], [b]) => a.localeCompare(b));
  const { updated_at, ...own } = tables;
  const codes = {
    own, updated_at,
    ours: {
      account: accounts.map(([code, name]) => ({ code, name, cost: /^[56]\d{3}$/.test(code), used: used.has(code) })),
      cost_centre: Object.entries(COST_CENTRE_NAMES).map(([code, name]) => ({ code, name })),
      vat: Object.values(VAT_CODES).filter((v) => v.kind === "purchase" || usedVat.has(v.code)).map((v) => ({ code: v.code, name: v.label, rate: v.rate, used: usedVat.has(v.code), claimed: !v.notClaimed })),
    },
  };
  if (only) return codes;
  const { needs, bills: ready, credits } = await bookedBills(db, null, null, { tables, ledger });
  const booked = new Set([...standingAccruals(ledger).values()].flatMap((e) => e.lines.map((l) => l.own_account)).filter((a): a is string => !!a));
  return { ...codes, booked: [...booked].sort(), needs: needs.slice(0, NEEDS_SHOWN), needs_total: needs.length, ready: ready.length + credits.length };
}
