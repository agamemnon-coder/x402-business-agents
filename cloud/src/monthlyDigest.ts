// The monthly report (22 Dec 2026, governance; "digest" in the code): once a month, for every owner, what was paid and who signed it, what was
// held and why, the limits and the suppliers that changed, and the large reads of the company's data. Kept in the
// portal (Records, Monthly) for good, with its SHA-256; mailed to every owner who has an address, unless the owners
// switched the mail off, and one owner cannot switch it off without every owner being told. The portal copy cannot be
// switched off at all.
//
// Read from the company's own records only: the read model's invoices and their payment rationale (who signed, by what
// rule, what came of it), its audit rows (policy and payee changes, as the engine wrote them) and the security log's
// exports (data.export). Every query carries the tenant id. Nothing here approves, files or pays.
//
// What became of an invoice is the pilot report's own rule (./keepsFacts.ts keepRows), so the two never differ: one paid
// through its practice copy is one invoice, a credit note is none, and a payment that failed or came back is not held.
// Practice invoices stand apart from the company's own. A month begins and ends at midnight in Amsterdam (./localDay.ts).
import { apart, KEEP_EVENTS, keepRows, PAID, type KeepRow } from "./keepsFacts.js";
import { keepMail } from "./keepsMail.js";
import { dayStart, localDay, localMonth } from "./localDay.js";
import { logEvent } from "./log.js";
import { isTombstoneName } from "./privacy.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { BANK_EVENTS, paymentLogOf, readLog, type PaymentLog } from "./paymentLog.js";
import { loadInvoices, practiceIds, type Invoice } from "./pilotFigures.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { paymentStands } from "./portalHome.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export const DIGEST_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS monthly_digests (tenant_id TEXT NOT NULL, month TEXT NOT NULL, made_at TEXT NOT NULL, digest_json TEXT NOT NULL, sha256 TEXT NOT NULL, mailed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, month))",
  "CREATE TABLE IF NOT EXISTS digest_settings (tenant_id TEXT NOT NULL PRIMARY KEY, mail_on INTEGER NOT NULL, changed_at TEXT NOT NULL, changed_by TEXT NOT NULL)",
];
const tables = async (sql: Sql) => { for (const s of DIGEST_SCHEMA) await sql.run(s); };

export interface DigestPaid { invoice: string; payee: string; amount: string; currency: string; signed_by: string; how: string; at: string }
/** `bank_day`: the bank's own day for it, where the bank gave one; `at` is when Purser learned of it. */
export interface DigestHeld { invoice: string; payee: string; amount: string; currency: string; why: string; at: string; bank_day?: string }
/** `by`: who did or signed it; for a limit, null when no signature of it is on record (said so, never left blank). */
export interface DigestChange { what: string; subject: string | null; value: string | null; by: string | null; at: string }
export interface DigestRead { what: string; route: string | null; by: string | null; at: string }
export interface MonthlyDigest {
  format: "purser.monthly-digest/v1"; month: string; from: string; to: string;
  paid: DigestPaid[]; paid_total: Record<string, string>; held: DigestHeld[];
  /** The payments whose amount does not read: in `paid`, and in no total. */ unread: string[];
  /** Sent, and then failed or came back. */ failed: DigestHeld[];
  /** Read and nothing found, and not paid: it names a real account, and a pilot pays test accounts only. */ checked: number;
  /** Holds that a person ended in the month, and invoices a person turned down in it: neither is in `held`, which is what nobody decided on. */ released: number; turned_down: number;
  /** Held when the report was made, since whenever (`held` is what the month brought). */ still: number;
  /** Paid by the company's own bank, from a file: not by Purser, so not in `paid`. */ bank: DigestHeld[];
  /** In a file for the company's own bank, and not known to be paid when the report was made. */ sent: number;
  /** Decided and on its way when the report was made. */ way: number;
  /** Sent, and no answer when the report was made: it may have been paid, so it is in none of the others. Absent from a report made before 31 Dec 2026. */ unsure?: DigestHeld[];
  /** The practice invoices, in none of the above. */ practice: { paid: DigestPaid[]; held: DigestHeld[]; failed: DigestHeld[]; still: number; unsure?: DigestHeld[] };
  /** Payments of an earlier month that reached Purser after that month's report was made: in no report before this one, and not in this month's sum. Absent from a report made before 24 Dec 2026. */
  late?: DigestPaid[];
  limits: DigestChange[]; suppliers: DigestChange[]; reads: DigestRead[] | null;
  /** A list cut at its limit (DIGEST_LIMITS): said, never silent. */
  capped: { invoices: boolean; audit: boolean; exports: boolean };
  note: string;
}

/** The month a moment falls in (YYYY-MM) for the company, and its bounds. */
export const monthOf = (d: Date): string => localMonth(d.toISOString());
const bounds = (month: string): { from: string; to: string } => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = (n: number) => dayStart(new Date(Date.UTC(y, n, 1)).toISOString().slice(0, 10));
  return { from: first(m - 1), to: first(m) };
};
const prevMonth = (d: Date): string => { const [y, m] = monthOf(d).split("-").map(Number) as [number, number]; return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };
const parse = <T>(s: string | null | undefined): T | null => { try { return s ? JSON.parse(s) as T : null; } catch { return null; } };
const short = (s: unknown, n = 160): string => String(s ?? "").slice(0, n);

type Rationale = { proposal_id?: string; outcome?: string; amount?: string; currency?: string; payee?: string; invoice_no?: string; refused?: string | null; rule?: { by_code?: boolean; note?: string | null }; approval?: { by?: string; method?: string; at?: string } | null };

/** The engine's events that change a supplier's payment details (src/payees, src/policy): not its name checks. */
export const SUPPLIER_EVENTS = ["payee.added", "payee.changed", "payee.adopted", "payee.rail_changed"] as const;
/** How many invoices (the newest) and exports one report reads at most; past it the report says so (capped), never a silent cut. The log is read to its end. */
export const DIGEST_LIMITS = { invoices: 5000, exports: 500 } as const;
const READS = /^\d{1,15}(?:\.\d{1,3})?$/;
/** How long after its month a payment can still arrive and be named as late, in days. */
const LATE_DAYS = 186;

/** Amounts added in their own currency, whatever its decimals (JPY has none, BHD three): as integers of the finest unit. */
export function sumAmounts(items: { amount: string; currency: string }[]): Record<string, string> {
  const by = new Map<string, { n: bigint; dp: number }>();
  for (const { amount, currency } of items) {
    const m = /^(\d{1,15})(?:\.(\d{1,3}))?$/.exec(String(amount).trim());
    if (!m) continue;
    const cur = by.get(currency) ?? { n: 0n, dp: 0 };
    const dp = Math.max(cur.dp, (m[2] ?? "").length);
    const scale = (v: bigint, from: number) => v * 10n ** BigInt(dp - from);
    by.set(currency, { n: scale(cur.n, cur.dp) + scale(BigInt(m[1]! + (m[2] ?? "")), (m[2] ?? "").length), dp });
  }
  return Object.fromEntries([...by].map(([c, { n, dp }]) => { const s = n.toString().padStart(dp + 1, "0"); return [c, dp ? `${s.slice(0, -dp)}.${s.slice(-dp)}` : s]; }));
}

/** One group's invoices in a month: paid (by the day it was paid), held, failed or back, paid by the own bank (by the day Purser learned of it: the statement may come a month later); `still`, `sent` and `way` as it stands now. */
function monthOfRows(rows: readonly KeepRow[], raw: ReadonlyMap<string, Invoice>, rationale: ReadonlyMap<string, Rationale & { ts: string }>, approver: ReadonlyMap<string, string>, limit: ReadonlySet<string>, log: PaymentLog, inMonth: (at: string) => boolean) {
  const paid: DigestPaid[] = [], held: DigestHeld[] = [], failed: DigestHeld[] = [], bank: DigestHeld[] = [], unsure: DigestHeld[] = []; let checked = 0, released = 0, down = 0, still = 0, sent = 0, way = 0;
  for (const k of rows) {
    const i = raw.get(k.id)!, r = k.proposal ? rationale.get(k.proposal) ?? null : null, a = r?.approval ?? null, changed = k.changed_at ?? k.received_at;
    const of = { invoice: k.id, payee: short(r?.payee ?? k.supplier, 120), amount: r?.amount ?? i.row.total, currency: r?.currency ?? k.currency };
    if (k.let_go_at && inMonth(k.let_go_at)) released++;
    if (k.turned_down && inMonth(log.turnedDownAt(k.copy?.id ?? k.id) ?? changed)) down++;
    const own = (raw.get(k.copy?.id ?? k.id) ?? i).body?.own_bank, day = own?.on && /^\d{4}-\d\d-\d\d/.test(own.on) ? own.on.slice(0, 10) : null, bankDay = day ? { bank_day: day } : {};
    if (k.held_now && (k.how === "stopped" || k.how === "waiting")) still++;
    if (k.own_bank && (k.how === "way" || k.how === "waiting")) sent++; else if (k.how === "way") way++;
    if (PAID.has(k.how)) {
      if (!k.paid_at || !inMonth(k.paid_at)) continue;
      const code = r?.rule?.by_code || a?.method === "policy" || (k.proposal !== null && limit.has(k.proposal)), who = a?.by ?? (k.proposal ? approver.get(k.proposal) : undefined);
      paid.push({ ...of, signed_by: who ? short(who, 80) : "", how: code ? "code" : a?.method ? short(a.method, 40) : "", at: k.paid_at });
    } else if (k.how === "unsure") unsure.push({ ...of, amount: i.row.total, currency: k.currency, why: "", at: changed });
    else if (k.how === "failed") {
      const at = (own ? log.bankTold(k.proposal, false) : null) ?? k.bounced?.at ?? changed;
      if (inMonth(at)) failed.push({ ...of, why: k.bounced?.kind === "returned" ? "came back" : "failed", at, ...bankDay });
    } else if (k.how === "bank") {
      // The day Purser learned of it, never the day the row was last touched: so each is in one report, and in no other.
      const at = log.bankTold(k.proposal, true) ?? day ?? changed;
      if (inMonth(at)) bank.push({ ...of, why: "", at, ...bankDay });
    }
    // Turned down, or replaced by another: not open, whatever its findings. A refused payment that a person released after that is not either.
    else if (i.status === "rejected" || k.how === "elsewhere") continue;
    else if (r?.outcome === "refused" && inMonth(r.ts) && !(k.let_go_at && k.let_go_at > r.ts)) held.push({ ...of, why: short(r.refused ?? r.outcome, 200), at: r.ts });
    else if ((k.how === "stopped" || (k.how === "waiting" && k.held_now)) && inMonth(changed)) held.push({ ...of, amount: i.row.total, currency: k.currency, why: short(r?.refused ?? parse<{ status_words?: string | null }>(i.row.body_json)?.status_words ?? i.status.replace(/_/g, " "), 200), at: changed });
    else if (k.how === "checked" && inMonth(changed)) checked++;
  }
  const by = (x: { at: string }, y: { at: string }) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0);
  return { paid: paid.sort(by), held: held.sort(by), failed: failed.sort(by), bank: bank.sort(by), unsure: unsure.sort(by), checked, released, turned_down: down, still, sent, way };
}

/** The company's own records opened once, for a month or for several: its log, its invoices apart from the practice ones, and what is in a month by any of its days. */
async function opened(sql: Sql, t: TenantDb, most: number) {
  const audit = await readLog(t, [...new Set([...KEEP_EVENTS, ...BANK_EVENTS, "policy.changed", ...SUPPLIER_EVENTS])]), { invoices, partial } = await loadInvoices(t, sql, { limit: most, audit });
  const rationale = new Map<string, Rationale & { ts: string }>(), limit = new Set<string>();
  // Who signed: the passkey's approver of a proposal (proposal.approved).
  const approver = new Map<string, string>();
  for (const a of audit) {
    // The engine writes one per payment (src/payouts/rationale.ts): its subject is the proposal's id.
    if (a.event === "payment.rationale") { const r = parse<Rationale>(a.payload_json); const pid = r?.proposal_id ?? a.subject; if (r && pid) rationale.set(pid, { ...r, ts: a.ts }); }
    else if (a.event === "proposal.within_limit" && a.subject) limit.add(a.subject);
    else if (a.event === "proposal.approved" && a.subject) { const p = parse<{ approver?: unknown }>(a.payload_json); if (typeof p?.approver === "string" && p.approver) approver.set(a.subject, p.approver); }
  }
  const raw = new Map(invoices.map((i) => [i.row.id, i])), two = apart(invoices), log = paymentLogOf(audit);
  const rowsOf = (g: readonly Invoice[]) => keepRows(t, invoices, g, audit), over = (rows: readonly KeepRow[], when: (at: string) => boolean) => monthOfRows(rows, raw, rationale, approver, limit, log, when);
  return { audit, two, rowsOf, over, approver, partial };
}

interface Sum { invoice: string; amount: string; currency: string }
export interface PaidMonths { months: Record<string, { own: Sum[]; practice: Sum[]; /** Paid by the company's own bank, by the day Purser learned of it. */ bank: Sum[] }>; partial: boolean }
/**
 * What was paid in each of these months, by the same reading as the monthly report and by the same day: with test money, practice invoices apart, and by the
 * company's own bank. A company with more invoices than the report reads gets the same from the database itself, which then looks for what was paid in those
 * months and reads nothing else. `partial`: also that was too much, so a sum would be too low.
 */
export const paidByMonth = async (sql: Sql, tenantId: string, months: readonly string[], most: number = DIGEST_LIMITS.invoices): Promise<PaidMonths> => (await paidReading(sql, tenantId, most))(months);
/** The company's records read once, for any month that is asked of them afterwards (cloud/node-host/azure/officeCells.ts keeps one for a minute). It holds what was paid and when, and nothing else of an invoice. */
export async function paidReading(sql: Sql, tenantId: string, most: number = DIGEST_LIMITS.invoices): Promise<(months: readonly string[]) => Promise<PaidMonths>> {
  const db = new TenantDb(sql, tenantId);
  if ((await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM (SELECT 1 FROM invoices WHERE tenant_id = ? LIMIT ?)", [tenantId, most + 1]))!.n > most) {
    const had = new Map<string, Promise<PaidMonths>>();
    return async (months) => {
      const miss = months.filter((m) => !had.has(m));
      if (miss.length) { const read = paidFromRows(sql, db, miss); for (const m of miss) had.set(m, read); read.catch(() => { for (const m of miss) had.delete(m); }); }
      const all = await Promise.all(months.map(async (m) => [m, await had.get(m)!] as const));
      return { partial: all.some(([, r]) => r.partial), months: Object.fromEntries(all.map(([m, r]) => [m, r.months[m]!])) };
    };
  }
  type At = Sum & { at: string };
  const { two, rowsOf, over, partial } = await opened(sql, db, most), ever = () => true, own = over(await rowsOf(two.own), ever), practice = over(await rowsOf(two.practice), ever);
  const light = (l: readonly At[]): At[] => l.map(({ invoice, amount, currency, at }) => ({ invoice, amount, currency, at })), all = { own: light(own.paid), practice: light(practice.paid), bank: [...light(own.bank), ...light(practice.bank)] };
  return async (months) => ({ partial, months: Object.fromEntries(months.map((m) => { const of = (l: readonly At[]) => l.filter((p) => localMonth(p.at) === m); return [m, { own: of(all.own), practice: of(all.practice), bank: of(all.bank) }]; })) });
}
/** As many as one answer adds up. */
const ROWS_MOST = 50_000;
async function paidFromRows(sql: Sql, db: TenantDb, months: readonly string[]): Promise<PaidMonths> {
  const sorted = [...months].sort(), out: PaidMonths = { partial: false, months: Object.fromEntries(months.map((m) => [m, { own: [], practice: [], bank: [] }])) };
  if (!sorted.length) return out;
  // A day wider on both sides: a day is Amsterdam's, and the rows have the clock of the world.
  const day = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString(), from = day(`${sorted[0]!}-01T00:00:00.000Z`, -1), [y, m] = sorted.at(-1)!.split("-").map(Number) as [number, number], to = day(new Date(Date.UTC(y, m, 1)).toISOString(), 1);
  type Light = Sum & { at: string; proposal: string | null };
  const AT = "json_extract(body_json, '$.paid_at')", STATE = "json_extract(body_json, '$.own_bank.state')";
  const paid = await sql.all<Light>(`SELECT id AS invoice, total AS amount, currency, ${AT} AS at, NULL AS proposal FROM invoices WHERE tenant_id = ? AND status = 'paid' AND COALESCE(json_extract(body_json, '$.doc_kind'), '') <> 'credit_note' AND ${AT} >= ? AND ${AT} < ? ORDER BY ${AT}, id LIMIT ?`, [db.tenantId, from, to, ROWS_MOST + 1]);
  const bank = await sql.all<Light>(`SELECT id AS invoice, total AS amount, currency, COALESCE(json_extract(body_json, '$.own_bank.on'), updated_at) AS at, json_extract(body_json, '$.proposal_id') AS proposal FROM invoices WHERE tenant_id = ? AND status NOT IN ('paid', 'paid_elsewhere', 'rejected') AND ${STATE} IN ('booked', 'confirmed') ORDER BY id LIMIT ?`, [db.tenantId, ROWS_MOST + 1]);
  out.partial = paid.length > ROWS_MOST || bank.length > ROWS_MOST;
  const made = await practiceIds(sql, db.tenantId), told = bank.length ? paymentLogOf(await readLog(db, BANK_EVENTS)) : null;
  for (const p of paid) out.months[localMonth(p.at)]?.[made.has(p.invoice) ? "practice" : "own"].push(p);
  for (const p of bank) out.months[localMonth(told!.bankTold(p.proposal, true) ?? p.at)]?.bank.push(p);
  return out;
}

/**
 * The report of one month, read from the company's records as they stand: paid is what was paid on a day of the month,
 * who signed it from the engine's own payment.rationale row (synced audit rows); held is what the checks hold for a
 * person, or what was refused; late is what was paid in an earlier month whose kept report does not name it; limits are policy.changed (from and to); suppliers are changes of their payment details;
 * exports from the security log (null: it could not be read, "not known", never 0).
 */
export async function buildDigest(sql: Sql, tenantId: string, month: string, most: number = DIGEST_LIMITS.invoices): Promise<MonthlyDigest> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("month is YYYY-MM");
  const { from, to } = bounds(month), t = new TenantDb(sql, tenantId);
  const { audit, two, rowsOf, over, approver, partial } = await opened(sql, t, most), here = (at: string) => localMonth(at) === month;
  const own = await rowsOf(two.own), { paid, held, failed, bank, checked, released, turned_down, still, sent, way, unsure } = over(own, here), other = over(await rowsOf(two.practice), here);
  // What earlier reports named, per month that has one: a payment of a month without a report is history, not late.
  const reported = new Map<string, Set<string>>(), told = new Set<string>();
  await tables(sql);
  for (const r of await sql.all<{ month: string; digest_json: string }>("SELECT month, digest_json FROM monthly_digests WHERE tenant_id = ? AND month >= ? AND month < ?", [tenantId, new Date(Date.parse(from) - LATE_DAYS * 86_400_000).toISOString().slice(0, 7), month])) {
    const k = parse<Partial<MonthlyDigest>>(r.digest_json);
    reported.set(r.month, new Set((k?.paid ?? []).map((p) => p.invoice)));
    for (const p of k?.late ?? []) told.add(p.invoice);
  }
  const late = over(own, (at) => reported.has(localMonth(at))).paid.filter((p) => !told.has(p.invoice) && !reported.get(localMonth(p.at))!.has(p.invoice));
  const inMonth = audit.filter((a) => a.ts >= from && a.ts < to);
  const change = (a: (typeof inMonth)[number]): DigestChange => {
    const p = parse<Record<string, unknown>>(a.payload_json) ?? {};
    const v = p.from !== undefined || p.to !== undefined ? `${short(p.from ?? "", 40) || "—"} → ${short(p.to ?? "", 40) || "—"}` : p.value != null ? short(p.value, 80) : null;
    return { what: a.event, subject: short(p.label ?? p.key ?? a.subject ?? "", 80) || null, value: v, by: short(p.approver ?? p.by ?? "", 80), at: a.ts };
  };
  // Who signed a limit's change: its proposal's approver, or the person who tightened it at once (by); null when neither
  // is on record, and the report says so (review a6246).
  const limits = inMonth.filter((a) => a.event === "policy.changed").map((a) => {
    const c = change(a), p = parse<{ proposal_id?: unknown }>(a.payload_json);
    const signer = c.by || (typeof p?.proposal_id === "string" ? approver.get(p.proposal_id) ?? "" : "");
    return { ...c, by: signer ? short(signer, 80) : null };
  });
  const suppliers = inMonth.filter((a) => (SUPPLIER_EVENTS as readonly string[]).includes(a.event)).map(change);
  let reads: DigestRead[] | null;
  try {
    // The three files were logged as data.access until 22 Dec 2026; rows from before then count too.
    reads = (await sql.all<{ at: string; actor: string | null; route: string | null }>(
      "SELECT at, actor, route FROM security_log WHERE tenant_id = ? AND (kind = 'data.export' OR (kind = 'data.access' AND route IN ('GET /v1/transactions/export.csv', 'GET /v1/engine/export', 'GET /v1/engine/export.pdf'))) AND at >= ? AND at < ? ORDER BY seq LIMIT ?", [tenantId, from, to, DIGEST_LIMITS.exports + 1]))
      .map((r) => ({ what: "export", route: r.route, by: r.actor, at: r.at }));
  } catch { reads = null; }
  const more = (reads?.length ?? 0) > DIGEST_LIMITS.exports;
  return {
    format: "purser.monthly-digest/v1", month, from, to, paid, paid_total: sumAmounts(paid), late, unread: paid.filter((p) => !READS.test(String(p.amount).trim())).map((p) => p.invoice), held, released, turned_down, still, failed, bank, sent, way, unsure, checked,
    practice: { paid: other.paid, held: other.held, failed: other.failed, still: other.still, unsure: other.unsure }, limits, suppliers, reads: reads?.slice(0, DIGEST_LIMITS.exports) ?? null,
    capped: { invoices: partial, audit: false, exports: more },
    note: "From the company's own records as they stood when this report was made; a payment that arrives later is named in the next one, as late. The read model's invoices (paid by paid_at), the engine's payment.rationale and policy and payee rows, and the security log's exports. The month is the company's own, from midnight to midnight in Amsterdam. Test money only.",
  };
}

/** Whether the digest's mail goes out (the portal copy always stays). */
export async function digestMailOn(sql: Sql, tenantId: string): Promise<boolean> {
  await tables(sql);
  const r = await sql.first<{ mail_on: number }>("SELECT mail_on FROM digest_settings WHERE tenant_id = ?", [tenantId]);
  return r ? r.mail_on === 1 : true;
}

/** An owner switches the mail on or off: every owner is told, whichever way, and the change is in their audit trail. */
export class DigestRefused extends Error { constructor(readonly status: number, message: string, readonly code: string) { super(message); } }

/** Whether this cloud can send e-mail at all: Resend with its two settings, or Cloudflare with its binding and sender (./mailOut.ts mailOf). */
export const mailReady = (env: Pick<OwnerNoticeEnv, "alerts">): boolean => !!env.alerts?.email;

export async function setDigestMail(env: OwnerNoticeEnv, a: { tenantId: string; userId: string; on: boolean; now: Date }): Promise<{ mail_on: boolean; owners_in_portal: number; mailed: number }> {
  // No mail on this cloud: there is nothing to switch, and nobody may read that they were mailed.
  if (!mailReady(env)) throw new DigestRefused(409, "this cloud sends no e-mail (no mail provider is set): the monthly report is kept in the portal only, and there is no e-mail to switch", "no_mail");
  await tables(env.sql);
  const iso = a.now.toISOString();
  await env.sql.run("INSERT INTO digest_settings (tenant_id, mail_on, changed_at, changed_by) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET mail_on = excluded.mail_on, changed_at = excluded.changed_at, changed_by = excluded.changed_by", [a.tenantId, a.on ? 1 : 0, iso, a.userId]);
  const r = await tellEveryOwner(env, a.tenantId, { kind: a.on ? "digest.mail_on" : "digest.mail_off", actor: a.userId, hook: "security.digest_mail", detail: { by: a.userId, mail_on: a.on ? "yes" : "no" },
    say: a.on ? "An owner switched the monthly report's e-mail back on." : "An owner switched the monthly report's e-mail off. It stays in the portal (Records, Monthly report); any owner can switch the e-mail on again." }, a.now);
  // In the portal: every owner's security events, when the row was written. By mail: only the mails that left.
  return { mail_on: a.on, owners_in_portal: r.recorded ? r.owners.length : 0, mailed: r.emails.filter((e) => e.status === "sent").length };
}

/** The digests kept, newest first (month, when made, its SHA-256). */
export async function keptDigests(sql: Sql, tenantId: string): Promise<{ month: string; made_at: string; sha256: string }[]> {
  await tables(sql);
  return sql.all("SELECT month, made_at, sha256 FROM monthly_digests WHERE tenant_id = ? ORDER BY month DESC LIMIT 36", [tenantId]);
}
export async function keptDigest(sql: Sql, tenantId: string, month: string): Promise<{ digest: MonthlyDigest; made_at: string; sha256: string } | null> {
  await tables(sql);
  const r = await sql.first<{ digest_json: string; made_at: string; sha256: string }>("SELECT digest_json, made_at, sha256 FROM monthly_digests WHERE tenant_id = ? AND month = ?", [tenantId, month]);
  return r ? { digest: JSON.parse(r.digest_json) as MonthlyDigest, made_at: r.made_at, sha256: r.sha256 } : null;
}

/** `origin`: where the portal is, for the mail's one button; without it the mail has none. */
type MonthlyEnv = OwnerNoticeEnv & { origin?: string };
/**
 * Last month's digest for every company that has none yet: kept first (one row per company and month, so a job that
 * runs twice keeps it once), then every owner told: by e-mail where an address is set and the mail is on; in the
 * portal always. Returns how many were made.
 */
export async function runMonthlyDigests(env: MonthlyEnv, now: Date): Promise<number> {
  await tables(env.sql);
  const month = prevMonth(now);
  // Open companies only: a closed, swept or purged one gets no report (its rows went, or go, with it).
  const tenants = (await env.sql.all<{ id: string; name: string }>("SELECT id, name FROM tenants WHERE created_at < ? AND closed_at IS NULL ORDER BY id", [bounds(month).to])).filter((x) => !isTombstoneName(x.name));
  let made = 0;
  for (const { id } of tenants) {
    // One company's records never stop another's report.
    try { made += await digestFor(env, id, month, now); } catch (e) { logEvent("error", "monthly_digest_failed", { tenant: id, month, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
  }
  return made;
}

/**
 * What waits for the CFO's signature now, for the mail only: the month's own report stays as it was made. The status
 * alone does not say it: a payment that is signed, allowed by code or held for something else keeps the name waiting_cfo
 * until it has settled (./portalHome.ts paymentStands).
 */
async function waitingNow(sql: Sql, id: string, now: Date): Promise<{ n: number; day: string; total: Record<string, string>; names: string[]; practice: number }> {
  const t = new TenantDb(sql, id), all: { id: string; vendor: string; total: string; currency: string; received_at: string; body_json: string }[] = [];
  for (let after = ""; ;) {
    const page = await t.select<(typeof all)[number]>("invoices", { status: "waiting_cfo", id: { op: ">", v: after } }, { order: ["id"], limit: 1000 });
    const stands = await paymentStands(t, page);
    all.push(...page.filter((r) => !stands.has(r.id) && !(parse<{ own_bank?: unknown }>(r.body_json) ?? {}).own_bank));
    if (page.length < 1000) break;
    after = page[page.length - 1]!.id;
  }
  // A practice invoice is counted apart, but not the copy that stands for one of the company's own.
  const made = await practiceIds(sql, id), copies = paymentLogOf(all.some((r) => made.has(r.id)) ? await readLog(t, ["ap.practice_copy"]) : []);
  const own = (x: string) => { const of = copies.copyOf(x); return !made.has(x) || (of !== null && !made.has(of)); }, rows = all.filter((r) => own(r.id));
  // An amount that does not read is in no sum, and a sum of some would not be right.
  const total = rows.some((r) => !/^\d{1,13}\.\d{2}$/.test(r.total)) ? {} : sumAmounts(rows.map((r) => ({ amount: r.total, currency: r.currency })));
  // The largest first, unless they are of two currencies: those are not compared, so then the longest waiting is first.
  const one = new Set(rows.map((r) => r.currency)).size === 1, older = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return { n: rows.length, practice: all.length - rows.length, day: localDay(now.toISOString()), total, names: rows.sort((a, b) => (one ? (Number(b.total) || 0) - (Number(a.total) || 0) : 0) || older(a.received_at, b.received_at)).map((r) => r.vendor) };
}

const ofBank = (rows: DigestHeld[]) => ({ n: rows.length, total: sumOrNone(rows) });
/** Their sum per currency; none at all when one of them does not read. */
const sumOrNone = (rows: DigestHeld[]) => (rows.some((x) => !READS.test(x.amount)) ? {} : sumAmounts(rows));
/** Paid by the own bank in a month before the report's: its statement came later, and the earlier mail could not say it. */
const late = (d: MonthlyDigest) => d.bank.filter((x) => x.bank_day !== undefined && x.bank_day.slice(0, 7) < d.month);
/** The month's mail (./keepsMail.ts): counts, and what was paid per currency once it is opened. */
const monthlyMail = (d: MonthlyDigest, env: MonthlyEnv, about: { language: string; name: string } | null, waiting: Awaited<ReturnType<typeof waitingNow>> | undefined) => keepMail({ kind: "monthly", ...(about ? { company: about.name } : {}), open: env.origin ? `${env.origin.replace(/\/$/, "")}/#/records` : null, month: d.month, paid: d.paid.length, signed: d.paid.filter((x) => x.how !== "code" && (x.signed_by || x.how)).length, unsigned: d.paid.filter((x) => !x.how && !x.signed_by).length,
  held: d.held.length, released: d.released, turned_down: d.turned_down, still: d.still, bank: ofBank(d.bank.filter((x) => !late(d).includes(x))), bank_late: ofBank(late(d)), sent: d.sent, way: d.way, unsure: ofBank(d.unsure ?? []), failed: { n: d.failed.length, total: sumOrNone(d.failed) }, checked: d.checked, unread: d.paid.filter((x) => d.unread.includes(x.invoice)).map((x) => x.payee), cut: d.capped.invoices || d.capped.exports,
  practice: { paid: d.practice.paid.length, held: d.practice.still, failed: d.practice.failed.length, unsure: d.practice.unsure?.length ?? 0, waiting: waiting?.practice ?? 0 }, changes: d.limits.length + d.suppliers.length, exports: d.reads === null ? null : d.reads.length, paid_total: d.paid_total, ...(waiting ? { waiting } : {}), test_money: env.alerts?.testMoney ?? true }, about?.language === "nl" ? "nl" : "en");

async function digestFor(env: MonthlyEnv, id: string, month: string, now: Date): Promise<number> {
  {
    // Kept already: nothing to read. The insert below still decides between two runs at once.
    if (await env.sql.first("SELECT 1 AS n FROM monthly_digests WHERE tenant_id = ? AND month = ?", [id, month])) return 0;
    const d = await buildDigest(env.sql, id, month);
    const json = JSON.stringify(d);
    const sha = await sha256Hex(json);
    const kept = await env.sql.run("INSERT INTO monthly_digests (tenant_id, month, made_at, digest_json, sha256, mailed) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT (tenant_id, month) DO NOTHING", [id, month, now.toISOString(), json, sha]);
    if (kept.changes !== 1) return 0;
    const detail = { month, sha256: sha, paid: String(d.paid.length), held: String(d.held.length), where: "Records, Monthly report" };
    if (mailReady(env) && await digestMailOn(env.sql, id)) {
      const r = await tellEveryOwner(env, id, { kind: "digest.monthly", actor: "purser", hook: "security.monthly_digest", detail, letter: monthlyMail(d, env, await env.sql.first<{ language: string; name: string }>("SELECT language, name FROM tenants WHERE id = ?", [id]).catch(() => null), await waitingNow(env.sql, id, now).catch(() => undefined)) }, now);
      // Counted as mailed only for the mails that left.
      await env.sql.run("UPDATE monthly_digests SET mailed = ? WHERE tenant_id = ? AND month = ?", [r.emails.filter((e) => e.status === "sent").length, id, month]);
    } else {
      const t = new TenantDb(env.sql, id);
      await t.apply([t.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: now.toISOString(), kind: "digest.monthly", actor: "purser", detail_json: JSON.stringify({ ...detail, mailed: mailReady(env) ? "no: the owners switched the e-mail off" : "no: this cloud sends no e-mail" }) })]);
    }
  }
  return 1;
}
