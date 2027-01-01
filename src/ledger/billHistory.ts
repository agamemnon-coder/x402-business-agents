// What the ledger says happened to each bill (1 January 2027; docs/month-end.md): its entries one after another, the day it was turned down,
// the VAT corrections a person approved on it, and where its months count it wrong, because an entry was once taken back on another day than
// its own. Reads only; the feed (./feed.ts) and the month's end (src/accounting/monthEnd.ts) act on it, each by its own rules.
import type { ApInvoiceRow } from "../ap/store.js";
import type { DB } from "../db/open.js";
import { FOREIGN_VAT, INPUT_VAT, isProfitAndLoss } from "./accounts.js";
import { closedThrough, type LineInput } from "./core.js";
import { VAT_CODES } from "./vat.js";

export const ACCRUAL = "ap-accrual|";
/** The key of an approved VAT correction (src/agents/controllerAgent.ts decideProposal). */
export const correctionKey = (proposalId: string): string => `controller:${proposalId}`;

interface Head { entry_id: number; posting_date: string; doc_date: string; source_key: string | null; created_at: string; reverses: number | null; lines: LineInput[] }
/** One entry of a bill, and the entry that took it back. */
export interface Version extends Head { back: Head | null }

const has = (db: DB, table: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
interface Row { entry_id: number; posting_date: string; doc_date: string; source_key: string | null; created_at: string; reverses: number | null; account: string; debit_cents: number; credit_cents: number; currency: string; cost_centre: string | null; vat_code: string | null; vat_cents: number | null; party: string | null; due_date: string | null; doc_ref: string | null; memo: string | null; own_account: string | null }
/** Entries chosen by `where`, each with its lines as they would be posted. */
function heads(db: DB, where: string, ...args: unknown[]): Head[] {
  const out = new Map<number, Head>();
  for (const r of db.prepare(`SELECT e.entry_id, e.posting_date, e.doc_date, e.source_key, e.created_at, e.reverses, l.account, l.debit_cents, l.credit_cents, l.currency, l.cost_centre, l.vat_code, l.vat_cents, l.party, l.due_date, l.doc_ref, l.memo, l.own_account
    FROM ledger_entries e JOIN ledger_lines l ON l.entry_id = e.entry_id WHERE ${where} ORDER BY e.entry_id, l.line_no`).all(...args) as Row[]) {
    const h = out.get(r.entry_id) ?? { entry_id: r.entry_id, posting_date: r.posting_date, doc_date: r.doc_date, source_key: r.source_key, created_at: r.created_at, reverses: r.reverses, lines: [] };
    h.lines.push({ account: r.account, ...(r.debit_cents ? { debit: r.debit_cents } : { credit: r.credit_cents }), currency: r.currency, ...(r.cost_centre ? { cost_centre: r.cost_centre } : {}), ...(r.vat_code ? { vat_code: r.vat_code, vat_cents: r.vat_cents ?? 0 } : {}),
      ...(r.party ? { party: r.party } : {}), ...(r.due_date ? { due_date: r.due_date } : {}), ...(r.doc_ref ? { doc_ref: r.doc_ref } : {}), ...(r.memo ? { memo: r.memo } : {}), ...(r.own_account ? { own_account: r.own_account } : {}) });
    out.set(r.entry_id, h);
  }
  return [...out.values()];
}
const billOf = (key: string): string => key.slice(ACCRUAL.length).replace(/@v\d+$/, "");
/** Every bill's entries, the oldest first. */
export function billHistory(db: DB): Map<string, Version[]> {
  const back = new Map(heads(db, "e.reverses IN (SELECT entry_id FROM ledger_entries WHERE source_key LIKE 'ap-accrual|%')").map((h) => [h.reverses!, h])), out = new Map<string, Version[]>();
  for (const h of heads(db, "e.source_key LIKE 'ap-accrual|%'")) { const id = billOf(h.source_key!); out.set(id, [...(out.get(id) ?? []), { ...h, back: back.get(h.entry_id) ?? null }]); }
  return out;
}
const month = (day: string): string => day.slice(0, 7);

/** An approved proposal that a bill came twice: the entry it was about, and the reversal the approval posted. */
export interface TakenOut { proposal: string; entry_id: number; back: number; decided_at: string }
export const takenOutTwice = (db: DB): TakenOut[] => (has(db, "controller_proposals") ? db.prepare(`SELECT id AS proposal, entry_id, posted_entry AS back, decided_at FROM controller_proposals
  WHERE status = 'approved' AND json_extract(correction_json, '$.action') = 'reverse_entry' AND posted_entry IS NOT NULL ORDER BY decided_at, id`).all() as TakenOut[] : []);

/**
 * The bills that were turned down while they stood in the books: on which day, and the entry they had. One that was held first had left the
 * books on its own day by then, so it was never in them. `today`: for one whose entry still has to be taken back.
 */
export function turnedDown(bills: readonly ApInvoiceRow[], history: ReadonlyMap<string, Version[]>, twice: readonly TakenOut[], today: (i: ApInvoiceRow) => string): Map<string, { day: string; lines: LineInput[] }> {
  const copies = new Set(twice.map((t) => t.back)), out = new Map<string, { day: string; lines: LineInput[] }>();
  for (const i of bills) {
    const v = i.status === "rejected" ? history.get(i.id)?.at(-1) : undefined;
    if (!v || (v.back && (copies.has(v.back.entry_id) || v.back.doc_date === v.doc_date))) continue;
    out.set(i.id, { day: v.back?.doc_date ?? today(i), lines: v.lines });
  }
  return out;
}

/** What an entry says of VAT: per code, and what its VAT accounts hold. Two entries that say the same are the same bill to a VAT correction. */
export function vatSaid(lines: readonly { account: string; debit?: number | undefined; credit?: number | undefined; vat_code?: string | null | undefined; vat_cents?: number | null | undefined }[]): string {
  const by = new Map<string, number>(), add = (k: string, n: number): void => void by.set(k, (by.get(k) ?? 0) + n);
  for (const l of lines) { if (l.vat_code) add(l.vat_code, l.vat_cents ?? 0); if (l.account === INPUT_VAT || l.account === FOREIGN_VAT) add(l.account, (l.debit ?? 0) - (l.credit ?? 0)); }
  return JSON.stringify([...by].filter(([, n]) => n !== 0).sort());
}
export interface VatFix { account: string; vat_code: string; difference_cents: number; expected_vat_cents: number; currency: string }
/** The two lines of a VAT correction: the difference between the cost and its VAT account, and what the bill's own lines are off in the overview. */
export function vatFixLines(id: string, k: VatFix, carried: number, account = k.account): LineInput[] {
  const d = Math.abs(k.difference_cents), over = k.difference_cents > 0;
  // A foreign code's VAT sits on 1515 (src/ap/books.ts), so its correction moves 1515, never Dutch input VAT.
  const vatAccount = VAT_CODES[k.vat_code]?.foreign ? FOREIGN_VAT : INPUT_VAT;
  // The VAT overview adds up what the coded lines say (./reports.ts), so this entry says how far the bill's own lines are off: not always
  // what its VAT account is off by. Both lines carry the code, so the net under that VAT stays what it was.
  const cost = { vat_code: k.vat_code, vat_cents: k.expected_vat_cents - carried }, vat = { vat_code: k.vat_code, vat_cents: 0 }, memo = `controller ${id}`;
  return [{ account: over ? account : vatAccount, debit: d, currency: k.currency, memo, ...(over ? cost : vat) }, { account: over ? vatAccount : account, credit: d, currency: k.currency, memo, ...(over ? vat : cost) }];
}
export const carriedVat = (lines: readonly LineInput[], code: string): number => lines.reduce((n, l) => n + (l.vat_code === code ? l.vat_cents ?? 0 : 0), 0);

/** An approved VAT correction: the bill it is on (null: an entry that is no bill of the inbox), and what it says. */
export interface Correction { id: string; key: string; bill: string | null; entry_id: number; fix: VatFix; on: Head; said: string; date: string; month: string; description: string; /** Its lines carry their code, so the VAT overview counts it: not so before 31 December 2026. */ coded: boolean; stands: boolean; /** When it was last taken back. */ gone_at: string | null }
export function corrections(db: DB): Correction[] {
  if (!has(db, "controller_proposals")) return [];
  const rows = db.prepare(`SELECT id, entry_id, correction_json, posted_entry FROM controller_proposals WHERE status = 'approved' AND json_extract(correction_json, '$.action') = 'adjust_vat' AND posted_entry IS NOT NULL ORDER BY decided_at, id`).all() as { id: string; entry_id: number; correction_json: string; posted_entry: number }[];
  if (!rows.length) return [];
  const stands = db.prepare("SELECT 1 FROM ledger_entries e WHERE (e.source_key = ? OR e.source_key LIKE ?) AND NOT EXISTS (SELECT 1 FROM ledger_entries x WHERE x.reverses = e.entry_id)"), gone = db.prepare("SELECT MAX(x.created_at) AS at FROM ledger_entries x JOIN ledger_entries e ON e.entry_id = x.reverses WHERE e.source_key = ? OR e.source_key LIKE ?"), text = db.prepare("SELECT description FROM ledger_entries WHERE entry_id = ?");
  return rows.flatMap((r): Correction[] => {
    const on = heads(db, "e.entry_id = ?", r.entry_id)[0], mine = heads(db, "e.entry_id = ?", r.posted_entry)[0]; if (!on || !mine) return [];
    const key = correctionKey(r.id), like = `${key}@v%`;
    return [{ id: r.id, key, bill: on.source_key?.startsWith(ACCRUAL) ? billOf(on.source_key) : null, entry_id: r.entry_id, fix: JSON.parse(r.correction_json) as VatFix, on, said: vatSaid(on.lines), date: mine.doc_date, month: month(on.posting_date),
      description: (text.get(r.posted_entry) as { description: string }).description, coded: mine.lines.some((l) => l.vat_code), stands: !!stands.get(key, like), gone_at: (gone.get(key, like) as { at: string | null }).at }];
  });
}
/** The one correction that fits a bill's entry as it is: the first of them, for the same VAT is never put right twice. */
export const fits = (of: readonly Correction[], bill: string, lines: readonly LineInput[]): Correction | null => of.find((c) => c.bill === bill && c.said === vatSaid(lines)) ?? null;

/** An entry of a bill that was taken back in another month than the one it stood in, though that one was open: the month it stood in still counts it. */
export interface Misplaced { entry: Version; back: Head }
/** The pair that puts it right: taken back on its own day, and what was taken back later given back there. */
export const movePair = (m: { entry: Head; back: Head }): { key: string; date: string; lines: LineInput[] }[] => [{ key: "|own", date: m.entry.doc_date, lines: m.back.lines }, { key: "|day", date: m.back.doc_date, lines: m.entry.lines }];

/** What a person should know of a bill whose months changed, or are wrong. `vat`: box 5b, in cents; `sums`: the cost, per currency. */
export interface Notice {
  bill: string;
  /** double: an earlier Purser counted it twice in a month; held: it is on hold, and the month it stood in still has it; again: a copy that was taken out and posted again is out of it now; closed: the month is closed and has it too often; date: it moved to the month of its own date; correction: an approved VAT correction went, for the bill itself was corrected or had left the books before. */
  how: "double" | "held" | "again" | "closed" | "date" | "correction";
  month: string; into: string; vat: number; sums: Record<string, number>;
  moves: Misplaced[];
}
const amounts = (signed: readonly [sign: 1 | -1, lines: readonly LineInput[]][]): { vat: number; sums: Record<string, number> } => {
  let vat = 0; const sums: Record<string, number> = {};
  for (const [sign, lines] of signed) for (const l of lines) {
    const c = l.vat_code ? VAT_CODES[l.vat_code] : undefined; if (c?.deductible && !c.reverse) vat += sign * (l.vat_cents ?? 0);
    if (isProfitAndLoss(l.account)) sums[l.currency] = (sums[l.currency] ?? 0) + sign * ((l.debit ?? 0) - (l.credit ?? 0));
  }
  return { vat, sums: Object.fromEntries(Object.entries(sums).filter(([, n]) => n !== 0)) };
};
const positive = (x: { vat: number; sums: Record<string, number> }): { vat: number; sums: Record<string, number> } => ({ vat: Math.abs(x.vat), sums: Object.fromEntries(Object.entries(x.sums).map(([c, n]) => [c, Math.abs(n)])) });

/**
 * The entries a person may put right with one press: taken back in another month than the one they stood in, though that one was open. Not
 * those of a copy that was taken out, which the feed puts right itself. `down`: the bill was turned down, and its last entry left the books
 * on that day, as it should; the last entry of one that is held did not.
 */
export function misplaced(db: DB, versions: readonly Version[], twice: readonly TakenOut[], down: boolean): Misplaced[] {
  const copies = new Set(twice.map((t) => t.back)), lock = db.prepare("SELECT 1 FROM ledger_locks WHERE month >= ? AND last_entry_id < ?");
  return versions.flatMap((v, n) => (v.back && !(down && n === versions.length - 1) && !copies.has(v.back.entry_id) && month(v.back.posting_date) !== month(v.posting_date) && !lock.get(month(v.posting_date), v.back.entry_id) ? [{ entry: v, back: v.back }] : []));
}
/** A copy's old reversal, dated on the day of the approval, where its own month was open. */
export function copiesToMove(twice: readonly TakenOut[], db: DB): Misplaced[] {
  return twice.flatMap((t) => { const e = heads(db, "e.entry_id = ?", t.entry_id)[0], r = heads(db, "e.entry_id = ?", t.back)[0]; return e && r && r.doc_date !== e.doc_date && month(r.posting_date) !== month(e.posting_date) ? [{ entry: { ...e, back: r }, back: r }] : []; });
}
export const moveKey = (back: number): string => `month-end|moved|auto|${back}`;

export function notices(db: DB, history: ReadonlyMap<string, Version[]>, answered: ReadonlySet<string>, down: Pick<ReadonlySet<string>, "has">): Notice[] {
  const twice = takenOutTwice(db), through = closedThrough(db) ?? "", out: Notice[] = [], said = new Set<string>();
  const handFirst = ["ap_booking_changes|changed_at", "ap_corrections|at"].map((x) => x.split("|") as [string, string]).filter(([t]) => has(db, t)).map(([t, at]) => db.prepare(`SELECT MIN(${at}) AS at FROM ${t} WHERE invoice_id = ? AND ${at} > ?`));
  for (const t of twice) {
    const id = [...history].find(([, vs]) => vs.some((v) => v.entry_id === t.entry_id))?.[0]; if (!id || said.has(id)) continue;
    const vs = history.get(id)!, e = vs.find((v) => v.entry_id === t.entry_id)!, m = month(e.posting_date), pair = heads(db, "e.source_key LIKE ? AND NOT EXISTS (SELECT 1 FROM ledger_entries x WHERE x.reverses = e.entry_id)", `${moveKey(t.back)}|%`), inM = (h: Head | null): h is Head => !!h && month(h.posting_date) === m;
    // What the month has of it now, and what it ought to have: only the entry that stands.
    const now: [1 | -1, LineInput[]][] = [...vs.flatMap((v): [1 | -1, LineInput[]][] => [...(inM(v) && v.back ? [[1, v.lines] as [1, LineInput[]]] : []), ...(inM(v.back) ? [[1, v.back.lines] as [1, LineInput[]]] : [])]), ...pair.filter(inM).map((h): [1, LineInput[]] => [1, h.lines])], over = amounts(now);
    const into = month(vs.find((v) => v.back && !inM(v.back))?.back?.posting_date ?? e.posting_date);
    if (over.vat || Object.keys(over.sums).length) { said.add(id); out.push({ bill: id, how: m <= through ? "closed" : "double", month: m, into, ...positive(over), moves: [] }); continue; }
    // Posted again by an earlier Purser, and taken out by this one: before any person said that it was no copy, for what was booked by hand was
    // taken back then, and changed nothing now. One stands at a time, so it is the last of them.
    const hand = handFirst.map((q) => (q.get(id, t.decided_at) as { at: string | null }).at).filter((x): x is string => !!x).sort()[0] ?? "9999", again = vs.filter((v) => v.entry_id > t.back && v.created_at < hand && v.back && v.back.created_at < hand && inM(v)).slice(-1);
    if (pair.length || again.length) { said.add(id); out.push({ bill: id, how: "again", month: m, into, ...positive(amounts([...(pair.length ? [[1, e.lines] as [1, LineInput[]]] : []), ...again.map((v): [1, LineInput[]] => [1, v.lines])])), moves: [] }); }
  }
  for (const [id, vs] of history) {
    if (said.has(id)) continue;
    const off = misplaced(db, vs, twice, down.has(id)), movable = answered.has(id) ? off : off.filter((x) => month(x.entry.posting_date) > through), use = movable.length ? movable : off;
    if (use.length) { said.add(id); out.push({ bill: id, how: !movable.length ? "closed" : vs.at(-1)!.back && !down.has(id) ? "held" : "double", month: month(use[0]!.entry.posting_date), into: month(use[0]!.back.posting_date), ...positive(amounts(use.map((x) => [1, x.entry.lines]))), moves: movable }); continue; }
    const first = vs[0]!, last = vs.at(-1)!;
    if (!last.back && first !== last && first.doc_date !== last.doc_date && month(first.posting_date) !== month(last.posting_date) && first.back && month(first.back.posting_date) === month(first.posting_date)) { said.add(id); out.push({ bill: id, how: "date", month: month(first.posting_date), into: month(last.posting_date), ...positive(amounts([[1, last.lines]])), moves: [] }); }
  }
  const all = corrections(db);
  for (const c of all) {
    const last = c.bill ? history.get(c.bill)?.at(-1) : undefined;
    // It went by itself: with the bill, in one sync, is no news.
    if (!c.stands && last && last.back?.created_at !== c.gone_at && !said.has(c.bill!) && !all.some((x) => x.bill === c.bill && x.stands)) { said.add(c.bill!); out.push({ bill: c.bill!, how: "correction", month: c.month, into: month(c.date), vat: Math.abs(c.fix.expected_vat_cents - carriedVat(c.on.lines, c.fix.vat_code)), sums: {}, moves: [] }); }
  }
  return out;
}
