// The platform operator's view of the companies on Purser Cloud (GET /v1/admin/companies, the platform admin only): per
// company its Airwallex account as Airwallex's webhooks reported it, the supplier payouts that moved, the payouts still
// waiting, and Purser's platform fees that were taken. Everything comes from the rows the companies' runners pushed
// (the transactions register) and the awx_accounts table; nothing is estimated. Never a key, never an account number.
import type { Sql } from "./store.js";
import { feedAlarms, type FeedAlarm } from "./engine/feedMark.js";
import { companyMode, PILOT_DEFAULTS } from "./pilot.js";
import { agreementsByCompany, type CompanyAgreement } from "./pilotAgreement.js";
import { pilotWindow } from "./pilotWindow.js";

type Totals = Record<string, string>;
export interface CompanyRow {
  /** The company's id (18 Dec 2026: the platform owner extends a pilot by it). */
  id: string;
  /** A pilot company's window (./pilotWindow.ts) once it started; null otherwise. */
  pilot: { ends_at: string; used: number; invoice_limit: number; ended: "days" | "invoices" | null } | null;
  /** Not started yet (nobody has or had a passkey): until when its start link works, or null when none does. Null once it started. (./starterLink.ts) */
  start: { link_until: string | null } | null;
  /** A sandbox company's limits (./pilot.ts), whole euros; invoices a month, null for none. */
  limits: { invoice_max_eur: number; day_eur: number; month_eur: number; budget_eur: number; invoice_quota: number | null } | null;
  slug: string; name: string; created_at: string; closed: boolean;
  /** The signed agreement on record (./pilotAgreement.ts): its version and day, or null: none, so no invoice of its own comes in. */
  agreement: CompanyAgreement | null;
  airwallex: { account_id: string | null; status: string } | null;
  payouts: { count: number; totals: Totals };
  waiting: number;
  fees: Totals;
  last_push: string | null;
  /** Its engine's feed of the books is refused, or rows of it were changed (./engine/feedAlarm.ts), since when; null: nothing wrong. */
  books: FeedAlarm | null;
}

const cents = (s: unknown): number => { const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(s ?? "")); if (!m) return 0; const v = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0")); return m[1] ? -v : v; };
const fmt = (c: number): string => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
const add = (m: Map<string, number>, cur: string, c: number) => m.set(cur, (m.get(cur) ?? 0) + c);
const out = (m: Map<string, number>): Totals => Object.fromEntries([...m].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, fmt(v)]));

export async function platformCompanies(sql: Sql, now: Date = new Date()): Promise<{ companies: CompanyRow[]; totals: { companies: number; active_accounts: number; payouts: Totals; fees: Totals } }> {
  const tenants = await sql.all<{ id: string; slug: string; name: string; created_at: string; closed_at: string | null }>("SELECT id, slug, name, created_at, closed_at FROM tenants ORDER BY name, slug");
  const accounts = new Map((await sql.all<{ tenant_id: string; account_id: string | null; status: string }>("SELECT tenant_id, account_id, status FROM awx_accounts WHERE id = 'main'")).map((a) => [a.tenant_id, a]));
  const pushes = new Map((await sql.all<{ tenant_id: string; at: string }>("SELECT tenant_id, MAX(at) AS at FROM push_log GROUP BY tenant_id")).map((p) => [p.tenant_id, p.at]));
  const rows = await sql.all<{ tenant_id: string; id: string; currency: string; moved: number; body_json: string }>(
    "SELECT tenant_id, id, currency, moved, body_json FROM transactions WHERE rail = 'airwallex_transfer' AND direction = 'out'");
  const per = new Map<string, { payouts: Map<string, number>; count: number; waiting: number; fees: Map<string, number> }>();
  const all = { payouts: new Map<string, number>(), fees: new Map<string, number>() };
  for (const r of rows) {
    const p = per.get(r.tenant_id) ?? { payouts: new Map(), count: 0, waiting: 0, fees: new Map() };
    per.set(r.tenant_id, p);
    let amount = "0";
    try { amount = String((JSON.parse(r.body_json) as { amount?: unknown }).amount ?? "0"); } catch { /* a row the cloud accepted is JSON; skip if not */ }
    const c = cents(amount);
    if (r.id.startsWith("platform_fee:")) { if (r.moved) { add(p.fees, r.currency, c); add(all.fees, r.currency, c); } continue; }
    if (r.moved) { p.count++; add(p.payouts, r.currency, c); add(all.payouts, r.currency, c); } else p.waiting++;
  }
  const windows = new Map<string, CompanyRow["pilot"]>();
  for (const t of tenants) {
    const w = await pilotWindow(sql, t.id, now, { open: false });
    windows.set(t.id, w ? { ends_at: w.ends_at, used: w.used, invoice_limit: w.invoice_limit, ended: w.ended } : null);
  }
  const agreements = await agreementsByCompany(sql);
  const started = new Set((await sql.all<{ tenant_id: string }>("SELECT tenant_id FROM credentials UNION SELECT tenant_id FROM security_events WHERE kind = 'passkey.enrolled'")).map((r) => r.tenant_id));
  const links = new Map((await sql.all<{ tenant_id: string; until: string }>("SELECT tenant_id, MAX(expires_at) AS until FROM api_keys WHERE purpose = 'first-owner' AND revoked_at IS NULL AND expires_at > ? GROUP BY tenant_id", [now.toISOString()])).map((r) => [r.tenant_id, r.until]));
  const limits = new Map<string, CompanyRow["limits"]>();
  for (const t of tenants) {
    const m = t.closed_at ? null : await companyMode(sql, t.id), k = m?.sandbox ? m.caps ?? PILOT_DEFAULTS : null;
    limits.set(t.id, k ? { invoice_max_eur: k.invoice_max_cents / 100, day_eur: k.day_cents / 100, month_eur: k.month_cents / 100, budget_eur: k.budget_cents / 100, invoice_quota: m!.invoice_quota } : null);
  }
  const alarms = await feedAlarms(sql);
  const companies = tenants.map((t): CompanyRow => {
    const a = accounts.get(t.id); const p = per.get(t.id);
    return { id: t.id, start: started.has(t.id) || t.closed_at ? null : { link_until: links.get(t.id) ?? null }, limits: limits.get(t.id) ?? null, pilot: windows.get(t.id) ?? null, agreement: agreements.get(t.id) ?? null, slug: t.slug, name: t.name, created_at: t.created_at, closed: !!t.closed_at,
      airwallex: a ? { account_id: a.account_id, status: a.status } : null,
      payouts: { count: p?.count ?? 0, totals: p ? out(p.payouts) : {} }, waiting: p?.waiting ?? 0, fees: p ? out(p.fees) : {}, last_push: pushes.get(t.id) ?? null, books: alarms.get(t.id) ?? null };
  });
  return { companies, totals: { companies: companies.length, active_accounts: companies.filter((x) => x.airwallex?.status === "active").length, payouts: out(all.payouts), fees: out(all.fees) } };
}
