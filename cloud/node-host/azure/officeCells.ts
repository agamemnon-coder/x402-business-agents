// The figures behind Purser's own functions in Excel: =PURSER.DUE(), =PURSER.PAID(), =PURSER.VAT() and their family (./officeCellsJs.ts asks and
// sets them; infra/azure/services/teams.md). One request gives a whole workbook what it needs, however many cells it has, and nothing in it is
// added up by a model. Each figure has one source, which the cell names:
//
//   DUE, STOPPED, OPEN, INVOICE   the tab's own list and rules (./teamsView.ts)
//   PAID                          the monthly report's own reading (../../src/monthlyDigest.ts), by the day a payment was made
//   VAT                           the ledger's quarter, as Books shows it (../../src/read.ts report "vat"): an overview, no return
//
// A sum that would leave something out is no sum: an amount that does not read, or more invoices than are read at once, is said (`whole`), and
// the cell shows that instead of a figure. For whoever tied this account, an owner or the CFO; it only reads, and no account number is in it.
import { z } from "zod";
import type { ROUTES } from "../../src/app.js";
import { paidByMonth, type PaidMonths } from "../../src/monthlyDigest.js";
import { report } from "../../src/read.js";
import { TenantDb } from "../../src/tenant.js";
import type { Sql } from "../../src/store.js";
import { json, type Ctx, type OutlookDeps } from "./teamsOutlook.js";
import type { Share } from "./teams.js";
import { PANE_CLIENTS } from "./teamsToken.js";
import { INVOICE_ID, pageOf, paymentsOf, stillToPay, whyWords, type Payment } from "./teamsView.js";
import { langOf } from "./teamsTab.js";
import { word, type Lang } from "./teamsWords.js";

type Route = (typeof ROUTES)[number];
/** A workbook asks once a minute, and once more when a cell wants a period it has not got; somebody may have a few of them open. */
const CELLS: Share = { of: "teams-cells", address: 200, person: 30 };
/** What one request may name: two years of months, as many quarters as they have, and a page of single invoices. */
export const MONTHS = 24, QUARTERS = 8, INVOICES = 60, ROWS = 2_000;
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/, QUARTER = /^\d{4}Q[1-4]$/;
const list = (one: RegExp, most: number) => z.string().max(4_000).transform((s, x) => { const all = [...new Set(s.split(",").filter(Boolean))]; if (all.length > most || all.some((v) => !one.test(v))) { x.addIssue({ code: "custom", message: "does not fit" }); return z.NEVER; } return all; });
const Asked = z.object({ paid: list(MONTH, MONTHS).default([]), vat: list(QUARTER, QUARTERS).default([]), invoices: list(INVOICE_ID, INVOICES).default([]), lang: z.string().max(20).optional() }).strict();

/** One open invoice. `counts`: whether it is still to be paid: what waits for a signature, is ready, or is signed and not gone yet. */
export interface CellRow { id: string; no: string; supplier: string; cents: number | null; currency: string; due: string; state: Payment["state"]; label: string; says: string; counts: boolean; url: string }
export interface Sum { cents: number; n: number; practice: number; /** Of these, paid by the company's own bank. */ own_bank: number }
export interface CellsAnswer {
  as_of: string; /** The currency most of what is open is in: what a cell without one means. */ currency: string;
  open: CellRow[]; /** Not everything is in `open`: no sum may be made of it. */ whole: boolean;
  paid: Record<string, { sums: Record<string, Sum>; whole: boolean }>;
  vat: Record<string, { input: number; owed: number; balance: number; abroad: number; uncoded: number; other_currency: number }>;
  /** Single invoices that were asked for and are not open; null: Purser has none of that id. */ others: Record<string, CellRow | null>;
}

/** 1309.00 as whole cents; null for anything that is no amount, or has more than cents. */
export const centsOf = (amount: string): number | null => { const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(amount.trim()); return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null; };

const rowOf = (p: Payment, l: Lang, origin: string): CellRow => ({ id: p.id, no: p.number ?? "", supplier: p.supplier, cents: centsOf(p.amount), currency: p.currency, due: p.due ?? "", state: p.state, label: word(l, p.label), says: `${whyWords(p.why, l)}.`, counts: stillToPay(p), url: pageOf(origin, p.id) });
function sums(m: PaidMonths["months"][string]): CellsAnswer["paid"][string] {
  const out: Record<string, Sum> = {};
  let whole = true;
  for (const way of ["own", "practice", "bank"] as const) for (const p of m[way]) {
    const c = centsOf(p.amount);
    if (c === null) { whole = false; continue; }
    const s = out[p.currency] ??= { cents: 0, n: 0, practice: 0, own_bank: 0 };
    s.cents += c; s.n++; if (way === "practice") s.practice++; else if (way === "bank") s.own_bank++;
  }
  return { sums: out, whole };
}

/** What was paid is a long read, and a workbook asks once a minute, so a company's answer is kept for most of one: by month, and by company alone. */
const KEEP_MS = 55_000, KEPT_MOST = 2_000;
function paidKept(sql: Sql) {
  const kept = new Map<string, { at: number; of: Promise<{ month: PaidMonths["months"][string]; partial: boolean }> }>();
  return async (tenantId: string, months: readonly string[], now: Date): Promise<PaidMonths> => {
    const t = now.getTime(), name = (m: string) => `${tenantId}|${m}`;
    for (const [k, v] of kept) if (t - v.at >= KEEP_MS || v.at > t || kept.size > KEPT_MOST) kept.delete(k);
    const miss = months.filter((m) => !kept.has(name(m)));
    if (miss.length) { const read = paidByMonth(sql, tenantId, miss); for (const m of miss) { const of = read.then((r) => ({ month: r.months[m]!, partial: r.partial })); of.catch(() => { kept.delete(name(m)); }); kept.set(name(m), { at: t, of }); } }
    const all = await Promise.all(months.map(async (m) => [m, await kept.get(name(m))!.of] as const));
    return { months: Object.fromEntries(all.map(([m, x]) => [m, x.month])), partial: all.some(([, x]) => x.partial) };
  };
}

export function cellRoutes(d: OutlookDeps): Route[] {
  const { sql, origin } = d, paidOf = paidKept(sql);
  return [{
    method: "GET", path: "/v1/teams/outlook/cells", need: "public",
    summary: `What Purser's functions in Excel show (=PURSER.DUE() and the others), for the person whose Microsoft account this is, an owner or CFO: what is open, invoice by invoice; ?paid= months (2026-12, ${MONTHS} at most) and ?vat= quarters (2026Q4, ${QUARTERS} at most), separated by commas; ?invoices= single ones. Whole cents per currency; "whole": false where something could not be counted, so no sum is shown. No account number. Authorization as on /v1/teams/outlook/me. It only reads.`,
    run: async (c: Ctx): Promise<Response> => {
      const t = await d.who(c, PANE_CLIENTS, CELLS);
      if (t instanceof Response) return t;
      const q = Asked.safeParse(Object.fromEntries(c.url.searchParams));
      if (!q.success) return json(400, { error: "the periods or ids do not fit", code: "asked" });
      const { paid, vat, invoices } = q.data, l = q.data.lang ? langOf(q.data.lang) : t.lang, db = new TenantDb(sql, t.tenant_id);
      const { items, cut } = await paymentsOf(sql, { tenantId: t.tenant_id, role: t.role }, c.now, invoices), open = items.filter((p) => p.state !== "paid" && p.state !== "ended").sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.id.localeCompare(b.id));
      const by = new Map(items.map((p) => [p.id, p])), count = new Map<string, number>();
      for (const p of open) count.set(p.currency, (count.get(p.currency) ?? 0) + 1);
      const months = paid.length ? await paidOf(t.tenant_id, paid, c.now) : null, quarters: CellsAnswer["vat"] = {};
      for (const k of vat) {
        const v = await report(db, "vat", new URLSearchParams({ quarter: k }), c.now) as { input_5b_cents: number; owed_5a_cents: number; balance_5c_cents: number; uncoded_lines: number; other_currency_lines: number; foreign_vat: { vat_cents: number } };
        quarters[k] = { input: v.input_5b_cents, owed: v.owed_5a_cents, balance: v.balance_5c_cents, abroad: v.foreign_vat.vat_cents, uncoded: v.uncoded_lines, other_currency: v.other_currency_lines };
      }
      return json(200, {
        as_of: c.now.toISOString(), currency: [...count].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0]?.[0] ?? "EUR",
        open: open.slice(0, ROWS).map((p) => rowOf(p, l, origin)), whole: !cut && open.length <= ROWS,
        paid: Object.fromEntries(Object.entries(months?.months ?? {}).map(([m, x]) => { const s = sums(x); return [m, { ...s, whole: s.whole && !months!.partial }]; })), vat: quarters,
        others: Object.fromEntries(invoices.filter((id) => !open.some((p) => p.id === id)).map((id) => { const p = by.get(id); return [id, p ? rowOf(p, l, origin) : null]; })),
      } satisfies CellsAnswer);
    },
  }];
}
