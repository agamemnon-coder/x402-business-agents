// The pilot sandbox (10 Dec 2026; docs/pilot/sandbox.md, docs/cloud.md "Sandbox mode"): a company that runs Purser on
// test money with realistic generated invoices, also on the production deployment, and never anything else.
//
//   the flag      company_modes (cloud/migrations/0022_pilot_sandbox.sql), set when the platform makes the company (POST
//                 /v1/admin/tenants { sandbox, pilot }) or by the platform owner later (POST /v1/admin/tenants/{id}/pilot,
//                 which may tighten or loosen caps and the quota but never takes a company out of the sandbox). No
//                 company route writes it: a sandbox company cannot leave the sandbox itself.
//   confinement   a sandbox company is an ordinary company (t_...), so DEPLOYMENT=production lets it in (it refuses the
//                 demo and /try's companies only), and every way it could reach real money is closed:
//                 - its payments run on the cloud's engine, which is test money only (ENGINE_MODE test_money: the stand-in
//                   bank, or the shared Airwallex sandbox through kit11's AwxGateway, under the caps below);
//                 - the routes that would bind a live account or a live key answer 403 sandbox_live_refused before they
//                   run (SANDBOX_LIVE_ROUTES: Airwallex accounts through Purser, OAuth connections, a runner's binding and
//                   token, a runner's push, which could carry live payments);
//                 - a typed IBAN that is not a published test IBAN is refused before anything is filed
//                   (src/config/testIbans.ts), and the engine blocks an uploaded or mailed invoice whose IBAN is not one,
//                   and refuses to add it as a supplier (src/engine/host.ts, sandbox).
//   the quota     invoices a month taken in (generated, manual, AI, upload and mail all count), counted before a document
//                 is filed and given back when the inbox refuses it or it is the same file again: GET /v1/usage.
//   the caps      the pilot's test money at the shared Airwallex sandbox: the most one payment, a UTC day and a UTC month
//                 move, and the pilot's whole budget (its balance), per company; checked before a payment is filed (a
//                 clear 409, nothing filed) and again, atomically, immediately before any create at the sandbox
//                 (cloud/src/engine/awxGuard.ts spend: over a cap, nothing is sent). Recorded per request id in
//                 awx_act_spend, the table the deployment's own daily caps use.
//
// Every query names the company (tenant_id or tenant), as every Purser Cloud query does.
import { isTestIban, plainIban, REAL_IBAN_REFUSED, TEST_IBANS } from "../../src/config/testIbans.js";
import type { Sql } from "./store.js";
import { OWN_CHANNELS, pilotWindow, requireOpenPilot } from "./pilotWindow.js";
import { kybOf } from "./pilotKyb.js";

/** A pilot company's defaults; the platform owner sets others per company (POST /v1/admin/tenants/{id}/pilot). */
export const PILOT_DEFAULTS = {
  /** Invoices a month taken in (generated, manual, AI, upload and mail). */
  invoice_quota: 100,
  /** EUR 5,000.00: the most one payment moves at the sandbox. */
  invoice_max_cents: 500_000,
  /** EUR 20,000.00 a UTC day. */
  day_cents: 2_000_000,
  /** EUR 100,000.00 a UTC month. */
  month_cents: 10_000_000,
  /** EUR 250,000.00 for the whole pilot: its balance, so no pilot drains the shared sandbox's test money. */
  budget_cents: 25_000_000,
} as const;
/** The meter's milestones (part 2 shows a pop-up at each): a share of the quota, in percent. */
export const MILESTONES = [25, 50, 75, 100] as const;

export const INTAKE_CHANNELS = ["mail", "upload", "generated", "manual", "ai"] as const;
export type IntakeChannel = (typeof INTAKE_CHANNELS)[number];

export interface PilotCaps { invoice_max_cents: number; day_cents: number; month_cents: number; budget_cents: number }
export interface CompanyMode { sandbox: boolean; pilot: boolean; invoice_quota: number | null; caps: PilotCaps | null; set_at: string; set_by: string }

/** A refusal of the sandbox or the pilot, with its own status and stable code (cloud/src/app.ts answers it as { error, code }). */
export class PilotRefused extends Error {
  constructor(readonly status: 400 | 403 | 409 | 429, readonly code: "sandbox_real_iban" | "sandbox_live_refused" | "invoice_quota" | "pilot_cap" | "pilot_ended" | "not_sandbox" | "not_pilot" | "pilot_role" | "pilot_started" | "pilot_not_started" | "pilot_kyb", message: string) { super(message); this.name = "PilotRefused"; }
}

type ModeRow = { sandbox: number; pilot: number; invoice_quota: number | null; invoice_max_cents: number | null; day_cents: number | null; month_cents: number | null; budget_cents: number | null; set_at: string; set_by: string };

/** The company's mode; null for an ordinary company (no row), which is exactly as before. */
export async function companyMode(sql: Sql, tenantId: string): Promise<CompanyMode | null> {
  let r: ModeRow | null;
  try {
    r = await sql.first<ModeRow>("SELECT sandbox, pilot, invoice_quota, invoice_max_cents, day_cents, month_cents, budget_cents, set_at, set_by FROM company_modes WHERE tenant_id = ? AND id = 'main'", [tenantId]);
  } catch (e) {
    // A database the migration has not reached holds no sandbox company; any other failure is thrown (callers fail closed).
    if (/no such table/i.test(e instanceof Error ? e.message : String(e))) return null;
    throw e;
  }
  if (!r) return null;
  const caps = r.invoice_max_cents !== null && r.day_cents !== null && r.month_cents !== null && r.budget_cents !== null
    ? { invoice_max_cents: r.invoice_max_cents, day_cents: r.day_cents, month_cents: r.month_cents, budget_cents: r.budget_cents } : null;
  return { sandbox: r.sandbox === 1, pilot: r.pilot === 1, invoice_quota: r.invoice_quota, caps, set_at: r.set_at, set_by: r.set_by };
}

export async function isSandbox(sql: Sql, tenantId: string): Promise<boolean> {
  return (await companyMode(sql, tenantId))?.sandbox ?? false;
}

/**
 * The platform's word on a company's mode: made a sandbox (or a pilot, always a sandbox) with the pilot's defaults, or
 * its quota and caps changed. A company that is a sandbox stays one: `sandbox: false` on such a company is refused.
 */
export async function setCompanyMode(sql: Sql, tenantId: string, m: { sandbox: boolean; pilot: boolean; invoice_quota?: number | null; caps?: Partial<PilotCaps> }, by: string, now: Date): Promise<CompanyMode> {
  const was = await companyMode(sql, tenantId);
  if (was?.sandbox && !m.sandbox) throw new PilotRefused(409, "not_sandbox", "a sandbox company stays a sandbox: a company on real money is a new company, made without sandbox");
  if (m.pilot && !m.sandbox) throw new PilotRefused(409, "not_sandbox", "a pilot company is always a sandbox company");
  // 21 Dec 2026 (docs/pilot/kyb.md): no company becomes a pilot without its completed business identity check (company,
  // registration number, country, signatory, e-mail domain, sanctions screening), confirmed by the platform owner.
  if (m.pilot && !was?.pilot && !(await kybOf(sql, tenantId))) throw new PilotRefused(409, "pilot_kyb", "this company has no completed business identity check (KYB): record it first (POST /v1/admin/tenants/{id}/kyb, or kyb when the company is made; docs/pilot/kyb.md); it is not a pilot");
  const caps = { ...PILOT_DEFAULTS, ...(was?.caps ?? {}), ...(m.caps ?? {}) };
  const quota = m.invoice_quota !== undefined ? m.invoice_quota : was ? was.invoice_quota : PILOT_DEFAULTS.invoice_quota;
  await sql.run(`INSERT INTO company_modes (tenant_id, id, sandbox, pilot, invoice_quota, invoice_max_cents, day_cents, month_cents, budget_cents, set_at, set_by)
    VALUES (?, 'main', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, id) DO UPDATE SET sandbox = excluded.sandbox, pilot = excluded.pilot, invoice_quota = excluded.invoice_quota, invoice_max_cents = excluded.invoice_max_cents,
      day_cents = excluded.day_cents, month_cents = excluded.month_cents, budget_cents = excluded.budget_cents, set_at = excluded.set_at, set_by = excluded.set_by`,
  [tenantId, m.sandbox ? 1 : 0, m.pilot ? 1 : 0, quota, caps.invoice_max_cents, caps.day_cents, caps.month_cents, caps.budget_cents, now.toISOString(), by]);
  return (await companyMode(sql, tenantId))!;
}

// ---- Live accounts and keys: never for a sandbox company ----------------------------------------------------------------

/**
 * The routes that bind a live payment account or a live key, or carry a runner's own (possibly live) payments: 403 for
 * a sandbox company, before the route runs (cloud/src/app.ts). An ordinary company is not affected.
 */
export const SANDBOX_LIVE_ROUTES: ReadonlySet<string> = new Set([
  "POST /v1/airwallex/account", "POST /v1/airwallex/onboarding-link", "POST /v1/airwallex/account/refresh", "GET /v1/airwallex/binding",
  "POST /v1/connect/{provider}/start", "POST /v1/connect/{provider}/finish", "GET /v1/connect/{provider}/token", "POST /v1/connect/xero/bills",
  "POST /v1/sync",
  // The shared Airwallex sandbox account's own views (money-path review): they show every pilot's test payments.
  "GET /v1/airwallex-live/{view}",
]);
export const LIVE_REFUSED = "a sandbox company pays test money only: it never binds a live payment account, a live key or a runner's own payments, and never reads the shared Airwallex sandbox account, which shows other pilots (docs/pilot/sandbox.md); nothing was changed";

/** A route of SANDBOX_LIVE_ROUTES asked by a sandbox company: refused. Anything else: nothing. */
export async function refuseLiveForSandbox(sql: Sql, tenantId: string, routeKey: string): Promise<void> {
  if (!SANDBOX_LIVE_ROUTES.has(routeKey)) return;
  if (await isSandbox(sql, tenantId)) throw new PilotRefused(403, "sandbox_live_refused", LIVE_REFUSED);
}

/** A typed IBAN for a sandbox company: a published test IBAN, or refused before anything is filed. */
export function requireTestIban(iban: string): string {
  if (!isTestIban(iban)) throw new PilotRefused(400, "sandbox_real_iban", REAL_IBAN_REFUSED);
  return plainIban(iban);
}
export { TEST_IBANS };

// ---- The monthly invoice quota --------------------------------------------------------------------------------------

export const monthOf = (d: Date): string => d.toISOString().slice(0, 7);
/** The first day of the next UTC month (YYYY-MM-DD): when the month's invoice count starts again. */
export const nextMonthStart = (d: Date): string => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);

/**
 * Where a pilot company asks Purser for more (a higher quota or cap, a top-up): the console's Feedback box, on the Pilot
 * programme and Onboarding progress pages and in Settings (POST /v1/feedback), or the e-mail agreed at the intro call.
 */
export const ASK_WHERE = "(the Feedback box on the Pilot programme page or in Settings, or the e-mail agreed at the intro call)";

/**
 * The refusal at the monthly invoice quota, in words a busy owner acts on (pilot readiness, 16 Dec 2026): what happened,
 * that nothing was filed, when it starts again, and who raises it. The console says it in Dutch too (./consoleNl.ts).
 */
export function quotaUsedWords(quota: number, now: Date): string {
  return `this company's ${quota} invoices for ${monthOf(now)} are used (the pilot's fair use); nothing was filed. The count starts again on ${nextMonthStart(now)}; to go on sooner, ask Purser to raise the quota ${ASK_WHERE}`;
}
/** How the inbox marks an e-mail it refused at the quota (./edge/inbox.ts), so the month's count of them can be read. */
export const QUOTA_MAIL_NOTE = "invoice_quota: ";

/**
 * One invoice taken in through `channel`, counted before it is filed: the answer gives it back (a refusal by the inbox,
 * the same file again). Past the company's quota it is refused (429 invoice_quota) and nothing is counted. A company
 * with no quota (an ordinary company, or a mode without one) is not counted at all: exactly as before.
 * Atomic: the count moves in one UPDATE that also checks the month's total across every channel.
 */
export async function reserveIntake(sql: Sql, tenantId: string, channel: IntakeChannel, now: Date): Promise<() => Promise<void>> {
  const mode = await companyMode(sql, tenantId);
  // 18 Dec 2026: a pilot's window (./pilotWindow.ts): after its 30 days nothing new is taken in; at its invoice limit none
  // of the company's own. The count below checks the limit again in the same statement, so two at once cannot pass it.
  const own = channel !== "generated";
  const win = mode?.pilot ? await pilotWindow(sql, tenantId, now) : null;
  if (win) await requireOpenPilot(sql, tenantId, now, own ? "intake" : "practice");
  if (!mode || mode.invoice_quota === null) return async () => {};
  const month = monthOf(now), at = now.toISOString();
  await sql.run("INSERT OR IGNORE INTO intake_counts (tenant_id, month, channel, n, updated_at) VALUES (?, ?, ?, 0, ?)", [tenantId, month, channel, at]);
  const windowSql = win && own ? ` AND (SELECT COALESCE(SUM(n), 0) FROM intake_counts WHERE tenant_id = ? AND month >= ? AND channel IN (${OWN_CHANNELS.map(() => "?").join(", ")})) < ?` : "";
  const windowParams = win && own ? [tenantId, win.started_at.slice(0, 7), ...OWN_CHANNELS, win.invoice_limit] : [];
  const done = await sql.run(`UPDATE intake_counts SET n = n + 1, updated_at = ? WHERE tenant_id = ? AND month = ? AND channel = ?
    AND (SELECT COALESCE(SUM(n), 0) FROM intake_counts WHERE tenant_id = ? AND month = ?) < ?${windowSql}`, [at, tenantId, month, channel, tenantId, month, mode.invoice_quota, ...windowParams]);
  if (done.changes !== 1) {
    if (win && own) await requireOpenPilot(sql, tenantId, now, "intake");
    throw new PilotRefused(429, "invoice_quota", quotaUsedWords(mode.invoice_quota, now));
  }
  let given = false;
  return async () => {
    if (given) return;
    given = true;
    await sql.run("UPDATE intake_counts SET n = MAX(n - 1, 0), updated_at = ? WHERE tenant_id = ? AND month = ? AND channel = ?", [new Date().toISOString(), tenantId, month, channel]);
  };
}

export interface IntakeUsage {
  month: string; used: number; quota: number | null; remaining: number | null; percent: number | null;
  by_channel: Record<IntakeChannel, number>;
  /** The milestones (25, 50, 75 and 100 percent of the quota) this month's count has reached. */
  milestones_reached: number[];
  /** When the count starts again (the first of the next UTC month). */
  resets_on: string;
  /** E-mails the inbox refused this month because the quota was used: nothing of them was filed. */
  mail_refused_at_quota: number;
}

/** This month's count for the meter (part 2 draws it and its pop-ups): read only. */
export async function intakeUsage(sql: Sql, tenantId: string, now: Date): Promise<IntakeUsage> {
  const mode = await companyMode(sql, tenantId);
  const month = monthOf(now);
  const rows = await sql.all<{ channel: IntakeChannel; n: number }>("SELECT channel, n FROM intake_counts WHERE tenant_id = ? AND month = ?", [tenantId, month]);
  const by = Object.fromEntries(INTAKE_CHANNELS.map((c) => [c, 0])) as Record<IntakeChannel, number>;
  for (const r of rows) by[r.channel] = r.n;
  const used = rows.reduce((s, r) => s + r.n, 0);
  const quota = mode?.invoice_quota ?? null;
  const percent = quota ? Math.min(100, Math.floor((used * 100) / quota)) : null;
  let mailRefused = 0;
  if (quota !== null) {
    try {
      mailRefused = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM inbound_mail WHERE tenant_id = ? AND status = 'refused' AND substr(note, 1, ?) = ? AND substr(received_at, 1, 7) = ?",
        [tenantId, QUOTA_MAIL_NOTE.length, QUOTA_MAIL_NOTE, month]))?.n ?? 0;
    } catch (e) {
      if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }
  return { month, used, quota, remaining: quota === null ? null : Math.max(0, quota - used), percent, by_channel: by, milestones_reached: percent === null ? [] : MILESTONES.filter((m) => percent >= m),
    resets_on: nextMonthStart(now), mail_refused_at_quota: Number(mailRefused) };
}

// ---- The pilot's test money at the shared Airwallex sandbox ---------------------------------------------------------

/** What every money call at the Airwallex sandbox speaks for (cloud/src/engine/awxGuard.ts); kept here so the pilot's reads need no engine code. */
export const SPEND_TABLE = `CREATE TABLE IF NOT EXISTS awx_act_spend (
  key TEXT PRIMARY KEY, tenant TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, currency TEXT NOT NULL, cents INTEGER NOT NULL, at TEXT NOT NULL
)`;
/** Money out to a supplier counts against a pilot's caps; a conversion inside the company's own account does not. */
export const PILOT_KINDS = ["transfer", "batch_item"] as const;
const KINDS_SQL = "kind IN ('transfer', 'batch_item')";

export const money = (cents: number): string => `EUR ${(cents / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface PilotUse { day_cents: number; month_cents: number; total_cents: number }

/** What the company moved at the sandbox today, this month and in all (money out only). */
export async function pilotUse(sql: Sql, tenantId: string, now: Date): Promise<PilotUse> {
  await sql.exec(SPEND_TABLE);
  const day = now.toISOString().slice(0, 10), month = monthOf(now);
  const r = await sql.first<{ d: number | null; m: number | null; t: number | null }>(
    `SELECT SUM(CASE WHEN day = ? THEN cents ELSE 0 END) AS d, SUM(CASE WHEN substr(day, 1, 7) = ? THEN cents ELSE 0 END) AS m, SUM(cents) AS t
     FROM awx_act_spend WHERE tenant = ? AND ${KINDS_SQL}`, [day, month, tenantId]);
  return { day_cents: Number(r?.d ?? 0), month_cents: Number(r?.m ?? 0), total_cents: Number(r?.t ?? 0) };
}

/** Why `cents` more would pass one of the caps, in words, or null. Pure: the guard and the pre-check say the same. */
export function overCap(caps: PilotCaps, use: PilotUse, cents: number): string | null {
  const n = (x: number) => money(x);
  if (cents > caps.invoice_max_cents) return `this pilot's cap per payment is ${n(caps.invoice_max_cents)} of test money and this payment is ${n(cents)}`;
  if (use.day_cents + cents > caps.day_cents) return `this pilot's cap a day is ${n(caps.day_cents)} of test money; ${n(use.day_cents)} moved today and this payment is ${n(cents)}`;
  if (use.month_cents + cents > caps.month_cents) return `this pilot's cap a month is ${n(caps.month_cents)} of test money; ${n(use.month_cents)} moved this month and this payment is ${n(cents)}`;
  if (use.total_cents + cents > caps.budget_cents) return `this pilot's balance is ${n(Math.max(0, caps.budget_cents - use.total_cents))} of its ${n(caps.budget_cents)} of test money, and this payment is ${n(cents)}`;
  return null;
}

/** An amount as written ("1234.56") in cents, or null. */
export function centsOf(amount: string): number | null {
  return /^\d{1,12}\.\d{2}$/.test(amount) ? Math.round(Number(amount) * 100) : null;
}

/**
 * Before a payment is filed (POST /v1/engine/invoices/{id}/pay, the batch, MCP's propose): a pilot company's payment
 * that would pass a cap is refused with the reason, and nothing is filed. A company without caps: nothing.
 */
export async function pilotPrecheck(sql: Sql, tenantId: string, amounts: string[], now: Date): Promise<void> {
  const mode = await companyMode(sql, tenantId);
  if (!mode?.caps) return;
  // 18 Dec 2026: after a pilot's 30 days no payment is filed (./pilotWindow.ts).
  if (mode.pilot) await requireOpenPilot(sql, tenantId, now, "pay");
  const use = await pilotUse(sql, tenantId, now);
  let sum = 0;
  for (const a of amounts) {
    const c = centsOf(a);
    if (c === null) continue; // an invoice without a plain amount is refused by the engine itself
    const one = overCap({ ...mode.caps, day_cents: Infinity, month_cents: Infinity, budget_cents: Infinity }, use, c);
    if (one) throw new PilotRefused(409, "pilot_cap", capRefusedWords(one, now));
    sum += c;
  }
  const all = overCap({ ...mode.caps, invoice_max_cents: Infinity }, use, sum);
  if (all) throw new PilotRefused(409, "pilot_cap", capRefusedWords(all, now));
}

/**
 * A pilot cap's refusal before a payment is filed, in words a busy owner acts on (pilot readiness, 16 Dec 2026): the
 * cap and the figures (overCap's words), that nothing was filed or sent, and what to do next for that cap. Words only:
 * the refusal itself is pilotPrecheck's, and the guard refuses again, atomically, before anything is sent.
 */
export function capRefusedWords(reason: string, now: Date): string {
  const next = /cap per payment/.test(reason) ? `pay a smaller invoice, or ask Purser to raise the cap per payment ${ASK_WHERE}`
    : /cap a day/.test(reason) ? `try again after midnight UTC, when the day's cap starts again, or ask Purser to raise it ${ASK_WHERE}`
    : /cap a month/.test(reason) ? `the month's cap starts again on ${nextMonthStart(now)}; to go on sooner, ask Purser to raise it ${ASK_WHERE}`
    : `ask Purser to top up the pilot's test money ${ASK_WHERE}`;
  return `${reason}: nothing was filed and nothing is sent. What to do: ${next}`;
}

/** The guard's extra conditions for a pilot (atomic with its insert): SQL and parameters, or none. */
export function pilotSpendSql(caps: PilotCaps | null, tenantId: string, kind: string, cents: number, now: Date): { sql: string; params: (string | number)[] } {
  if (!caps || !(PILOT_KINDS as readonly string[]).includes(kind)) return { sql: "", params: [] };
  const day = now.toISOString().slice(0, 10), month = monthOf(now);
  return {
    sql: ` AND ? <= ?
      AND (SELECT COALESCE(SUM(cents), 0) FROM awx_act_spend WHERE tenant = ? AND day = ? AND ${KINDS_SQL}) + ? <= ?
      AND (SELECT COALESCE(SUM(cents), 0) FROM awx_act_spend WHERE tenant = ? AND substr(day, 1, 7) = ? AND ${KINDS_SQL}) + ? <= ?
      AND (SELECT COALESCE(SUM(cents), 0) FROM awx_act_spend WHERE tenant = ? AND ${KINDS_SQL}) + ? <= ?`,
    params: [cents, caps.invoice_max_cents, tenantId, day, cents, caps.day_cents, tenantId, month, cents, caps.month_cents, tenantId, cents, caps.budget_cents],
  };
}

/** The pilot's test money as the console and GET /v1/sandbox show it: caps, what moved, the balance left. */
/**
 * The pilot's money for its pages. `caps` and `used` each under their own name: PilotCaps and PilotUse share day_cents
 * and month_cents, so in the flat fields (kept for older readers) those two are the use, not the caps.
 */
export async function pilotMoney(sql: Sql, tenantId: string, now: Date): Promise<null | (PilotCaps & PilotUse & { caps: PilotCaps; used: PilotUse; balance_cents: number; currency_note: string })> {
  const mode = await companyMode(sql, tenantId);
  if (!mode?.caps) return null;
  const use = await pilotUse(sql, tenantId, now);
  return { ...mode.caps, ...use, caps: { ...mode.caps }, used: { ...use }, balance_cents: Math.max(0, mode.caps.budget_cents - use.total_cents), currency_note: "cents of test money at the shared Airwallex sandbox; EUR, USD and GBP are counted together, as the deployment's own caps count them" };
}
