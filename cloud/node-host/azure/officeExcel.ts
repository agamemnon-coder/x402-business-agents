// What Excel can do more, for the person whose account is tied (./teamsOutlook.ts, infra/azure/services/teams.md): lay the supplier's
// statement of account that is open beside the company's books, and set what is open as a table where the person wants it. Both only read. The
// comparison is the one of the statement's own page (../../../src/statement/), over the text of the sheet, a row of it a line: no file is made of
// it, nothing of it is kept, and no model sees it. The list is the tab's (./teamsView.ts), by the same rules for the same person.
//
// What goes back into a sheet are cells with a kind: a text, a number or a day. A supplier's words are always of the kind text; the pane sets
// those so that Excel takes none for a formula (./officePaneJs.ts asText).
import { z } from "zod";
import { withinRate } from "../../src/auth.js";
import { STATEMENT_WORDS } from "../../src/consoleStatement.js";
import { TODAY_WORDS } from "../../src/consoleToday.js";
import { saidOutside } from "../../src/statement.js";
import { TenantDb } from "../../src/tenant.js";
import type { SheetView, StatementMark } from "../../../src/statement/ledger.js";
import type { StatementItem } from "../../../src/statement/compare.js";
import { json, type Ctx, type OutlookDeps, type Pane } from "./teamsOutlook.js";
import { pageOf, paymentsOf, rowOf } from "./teamsView.js";
import { dayWords, localClock, money, type Lang } from "./teamsWords.js";
import { ROUTES } from "../../src/app.js";
import { localDay } from "../../src/localDay.js";
import { plain } from "../../src/alertWords.js";
import { officeSay } from "./officeWords.js";

type Route = (typeof ROUTES)[number];

/** The most of a sheet that is read: what the reading of a statement takes (../../../src/statement/read.ts). */
export const SHEET_ROWS = 1_000, SHEET_COLUMNS = 40, OPEN_ROWS = 500;
const Sheet = z.object({ rows: z.array(z.array(z.string().max(1_000)).max(SHEET_COLUMNS)).min(1).max(SHEET_ROWS) }).strict();
/** How often one person may have a sheet read, or the list made, in a minute. */
const READS = 20;

export interface SheetRow { no: string; note: string; amount: string; url: string }
export interface SheetMark { row: number; no: string; tone: "well" | "stop" | "look"; say: string }
export interface SheetAnswer { stop: boolean; head: string; supplier: string; say: string; notes: string[]; lists: { title: string; say: string; rows: SheetRow[] }[]; marks: SheetMark[]; draft: { title: string; say: string; subject: string; body: string; lang: string } | null }

const dec = (cents: number): string => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

/** The comparison in the words of its own page in Purser (../../src/consoleStatement.ts). */
export function sheetAnswer(v: SheetView, o: { lang: Lang; origin: string; now: Date }): SheetAnswer {
  const { lang: l } = o, W = STATEMENT_WORDS[l] as Record<string, string>, today = localDay(o.now.toISOString()), supplier = plain(v.supplier) || "?", sum = (c: number | null, cur: string) => (c === null ? "" : money(dec(c), cur || v.currency, l));
  const w = (k: string, more: Record<string, string | number> = {}): string => (W[k] ?? "").replace(/\{(\w+)\}/g, (_m, n: string) => String({ v: supplier, ...more }[n] ?? "")), day = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? dayWords(d, today, l) : d);
  const notes: string[] = [];
  if (v.other_account === "yes") notes.push(w("acct", { w: TODAY_WORDS[l].w_bank })); else if (v.other_account === "unknown") notes.push(w("acct0"));
  if (v.newer) notes.push(w("newer", { day: day(v.newer.as_of) }));
  if (v.stop) return { stop: true, supplier: "", head: `${w(v.stop)}.`, say: w(`${v.stop}_p`), notes, lists: [], marks: [], draft: null };
  if (v.check === "differs" && v.total) notes.unshift(w("differs", { t: sum(v.total.cents, v.currency) }));
  if (v.left_out) notes.push(w(v.left_out === 1 ? "left1" : "left", { n: v.left_out }));
  if (v.check === "no_total" || v.check === "unclear") notes.push(w(v.check));
  if (v.loose_payments) notes.push(w(v.loose_payments === 1 ? "loose1" : "loose", { n: v.loose_payments }));
  if (v.currency_from === "books") notes.push(w("cur", { c: v.currency }));
  const L = v.lists, note = (x: StatementItem): string => (x.why === "after" ? w("after", { day: day(x.paid_on ?? "") }) : x.paid_on ? w("on", { day: day(x.paid_on) }) : x.why === "other_amount" ? (x.booked?.cents == null ? "" : w("other", { amt: sum(x.booked.cents, x.booked.currency) })) : x.why ? w(x.kind === "credit" && x.why === "not_there" ? "used" : x.why) : day(x.date));
  const row = (x: StatementItem): SheetRow => ({ no: plain(x.no, 40) || "-", note: note(x), amount: sum(x.cents, x.currency), url: x.id ? pageOf(o.origin, x.id) : "" });
  const lists = ([["missing", L.missing.map(row)], ["paid", L.paid_here.map(row)], ["gone", L.not_there.map(row)], ["credits", L.credits.map(row)],
    ["ask", L.questions.map((q): SheetRow => ({ no: plain(q.no, 40) || "-", note: w(q.why === "looks_like" ? "like" : q.why, { no: plain(q.other.no, 40), day: day(q.other.date) }), amount: sum(q.cents, q.currency), url: pageOf(o.origin, q.id) }))]] as [string, SheetRow[]][]).filter(([, r]) => r.length).map(([k, rows]) => ({ title: w(k), say: w(`${k}_p`), rows }));
  // What was paid after the statement was made is told, and is nothing to look at.
  const n = lists.reduce((s, x) => s + x.rows.length, 0) - L.paid_here.filter((x) => x.why === "after").length, sure = v.check === "fits" && !v.left_out, by = new Map(L.not_there.map((x) => [x.no, x]));
  const MARK: Record<StatementMark["is"], [SheetMark["tone"], (m: StatementMark) => string]> = { same: ["well", () => officeSay(l, "x_same")], missing: ["stop", () => w("missing")], paid_here: ["look", () => w("paid")], other_amount: ["stop", (m) => { const x = by.get(m.no); return x ? note(x) || w("gone") : w("gone"); }], credit: ["look", () => w("credits")], question: ["look", () => w("ask")] };
  return {
    stop: false, supplier, head: `${n ? (n === 1 ? w("some1") : w("some", { n })) : sure ? w("ok") : officeSay(l, "x_unsure")}.`, say: `${supplier}. ${v.as_of ? w("lede", { day: day(v.as_of) }) : ""}`.trim(), notes, lists,
    marks: v.marks.map((m) => ({ row: m.at, no: plain(m.no, 40), tone: MARK[m.is][0], say: MARK[m.is][1](m) })),
    draft: v.draft ? { title: w("mail"), say: w("mail_p"), subject: v.draft.subject, body: v.draft.body, lang: v.draft.lang } : null,
  };
}

export type Cell = { text: string } | { sum: number } | { day: string } | { url: string; text: string };
export interface OpenAnswer { head: string[]; rows: Cell[][]; note: string; more: string }

export function excelRoutes(d: OutlookDeps, pane: Pane): Route[] {
  const { sql, origin } = d;
  const may = async (c: Ctx, tenant: string, user: string, l: Lang): Promise<Response | null> => (await withinRate(sql, `teams-sheet:${tenant}:${user}`, c.now, { windowSec: 60, max: READS }) ? null : json(429, { code: "limit", say: officeSay(l, "busy", { n: READS }) }));
  return [
    { method: "POST", path: "/v1/teams/outlook/statement", summary: `A supplier's statement of account that is open in Excel, beside the company's own invoices: { rows }, the sheet's cells as they are shown, ${SHEET_ROWS} rows of ${SHEET_COLUMNS} at most. Read and matched by code, as GET /v1/statements/{id} does for a document; nothing of it is kept and nothing is made or changed. Answers in words: { stop, head, say, notes, lists, marks (what each row came to), draft }. Authorization as on /v1/teams/outlook/me.`, need: "public", run: async (c) => {
      const t = await pane.person(c);
      if (t instanceof Response) return t;
      const l = pane.lang(c, t), busy = await may(c, t.tenant_id, t.user_id, l), engine = c.env.engine?.(t.tenant_id);
      if (busy) return busy;
      const b = await pane.body(c, l, Sheet, 2_000_000);
      if (b instanceof Response) return b;
      if (!engine) return json(404, { error: "the engine is not switched on for this cloud", code: "away" });
      const { paid, refused, unsure } = await saidOutside(new TenantDb(sql, t.tenant_id));
      // A row is a line and stays one: whatever breaks a line inside a cell is a blank.
      const text = b.rows.map((r) => r.map((x) => x.replace(/[\r\n\u2028\u2029\v\f\t]+/g, " ").trim()).join("  ").trimEnd()).join("\n");
      return json(200, sheetAnswer(await engine.statementText(text, paid, refused, unsure), { lang: l, origin, now: c.now }));
    } },
    { method: "GET", path: "/v1/teams/outlook/open", summary: `What is open for the person whose account this is, to set in a sheet: { head, rows, note, more }, the first due first, ${OPEN_ROWS} at most; each cell a text, a sum or a day. The same payments, words and rules as GET /v1/teams/mine; no account number. Authorization as on /v1/teams/outlook/me. It only reads.`, need: "public", run: async (c) => {
      const t = await pane.person(c);
      if (t instanceof Response) return t;
      const l = pane.lang(c, t), busy = await may(c, t.tenant_id, t.user_id, l);
      if (busy) return busy;
      const { items } = await paymentsOf(sql, { tenantId: t.tenant_id, role: t.role }, c.now), open = items.filter((p) => !["paid", "ended"].includes(p.state)).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.id.localeCompare(b.id));
      const rows = open.slice(0, OPEN_ROWS).map((p): Cell[] => { const r = rowOf(p, { now: c.now, lang: l, origin }); return [{ text: r.supplier }, /^-?\d{1,13}(\.\d{1,2})?$/.test(p.amount) ? { sum: Number(p.amount) } : { text: p.amount }, { text: p.currency }, p.due ? { day: p.due } : { text: "" }, { text: r.label }, { text: r.says }, { text: p.id, url: r.url }]; });
      const day = localDay(c.now.toISOString());
      return json(200, { head: officeSay(l, "x_head").split("|"), rows, note: officeSay(l, "x_asof", { t: `${dayWords(day, day, l)}, ${localClock(c.now)}` }), more: open.length > OPEN_ROWS ? officeSay(l, "x_more", { n: open.length - OPEN_ROWS }) : "" } satisfies OpenAnswer);
    } },
  ];
}
