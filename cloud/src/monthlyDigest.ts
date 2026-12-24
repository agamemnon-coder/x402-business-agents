// The monthly report (22 Dec 2026, governance; "digest" in the code): once a month, for every owner, what was paid and who signed it, what was
// held and why, the limits and the suppliers that changed, and the large reads of the company's data. Kept in the
// portal (Records, Monthly) for good, with its SHA-256; mailed to every owner who has an address, unless the owners
// switched the mail off, and one owner cannot switch it off without every owner being told. The portal copy cannot be
// switched off at all.
//
// Read from the company's own records only: the read model's invoices and their payment rationale (who signed, by what
// rule, what came of it), its audit rows (policy and payee changes, as the engine wrote them) and the security log's
// exports (data.export). Every query carries the tenant id. Nothing here approves, files or pays.
import { keepMail } from "./keepsMail.js";
import { localDay } from "./localDay.js";
import { logEvent } from "./log.js";
import { isTombstoneName } from "./privacy.js";
import { randomToken, sha256Hex } from "./crypto.js";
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
export interface DigestHeld { invoice: string; payee: string; amount: string; currency: string; why: string; at: string }
/** `by`: who did or signed it; for a limit, null when no signature of it is on record (said so, never left blank). */
export interface DigestChange { what: string; subject: string | null; value: string | null; by: string | null; at: string }
export interface DigestRead { what: string; route: string | null; by: string | null; at: string }
export interface MonthlyDigest {
  format: "purser.monthly-digest/v1"; month: string; from: string; to: string;
  paid: DigestPaid[]; paid_total: Record<string, string>; held: DigestHeld[];
  limits: DigestChange[]; suppliers: DigestChange[]; reads: DigestRead[] | null;
  /** A list cut at its limit (DIGEST_LIMITS): said, never silent. */
  capped: { invoices: boolean; audit: boolean; exports: boolean };
  note: string;
}

/** The month a day falls in (YYYY-MM), and its bounds. */
export const monthOf = (d: Date): string => d.toISOString().slice(0, 7);
const bounds = (month: string): { from: string; to: string } => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { from: new Date(Date.UTC(y, m - 1, 1)).toISOString(), to: new Date(Date.UTC(y, m, 1)).toISOString() };
};
const prevMonth = (d: Date): string => monthOf(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)));
const parse = <T>(s: string | null | undefined): T | null => { try { return s ? JSON.parse(s) as T : null; } catch { return null; } };
const short = (s: unknown, n = 160): string => String(s ?? "").slice(0, n);

type Rationale = { proposal_id?: string; outcome?: string; amount?: string; currency?: string; payee?: string; invoice_no?: string; refused?: string | null; rule?: { by_code?: boolean; note?: string | null }; approval?: { by?: string; method?: string; at?: string } | null };

/** An invoice that waits for a person or was stopped: not paid, and not merely waiting for the CFO's signature. */
export const HELD_STATUSES = ["needs_review", "needs_vendor", "held", "blocked", "quarantined", "on_hold"] as const;
/** The engine's events that change a supplier's payment details (src/payees, src/policy): not its name checks. */
export const SUPPLIER_EVENTS = ["payee.added", "payee.changed", "payee.adopted", "payee.rail_changed"] as const;
/** How many rows one report reads at most; a month past it says so (capped), never a silent cut. */
export const DIGEST_LIMITS = { invoices: 5000, audit: 20_000, exports: 500 } as const;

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

/**
 * The report of one month, read from the company's records as they stand: paid is the read model's "paid" with its
 * paid_at in the month, who signed it from the engine's own payment.rationale row (synced audit rows); held is what
 * waits for a person or was refused; limits are policy.changed (from and to); suppliers are changes of their payment
 * details; exports from the security log (null: it could not be read, "not known", never 0).
 */
export async function buildDigest(sql: Sql, tenantId: string, month: string): Promise<MonthlyDigest> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("month is YYYY-MM");
  const { from, to } = bounds(month);
  const t = new TenantDb(sql, tenantId);
  const inv = await t.select<{ id: string; vendor: string; invoice_no: string; currency: string; total: string; status: string; updated_at: string; body_json: string }>("invoices", {}, { order: ["updated_at", "id"], desc: true, limit: DIGEST_LIMITS.invoices });
  const rationale = new Map<string, Rationale & { ts: string }>();
  const audit = await t.select<{ ts: string; actor: string; event: string; subject: string | null; payload_json: string }>("audit_rows", { ts: { op: ">=", v: new Date(Date.parse(from) - 62 * 86_400_000).toISOString() } }, { order: ["seq"], limit: DIGEST_LIMITS.audit });
  // The engine writes one per payment (src/payouts/rationale.ts): its subject is the proposal's id.
  for (const a of audit) if (a.event === "payment.rationale") { const r = parse<Rationale>(a.payload_json); const pid = r?.proposal_id ?? a.subject; if (r && pid) rationale.set(pid, { ...r, ts: a.ts }); }
  const paid: DigestPaid[] = [], held: DigestHeld[] = [];
  for (const i of inv) {
    const b = parse<{ paid_at?: string | null; proposal_id?: string | null; status_words?: string | null }>(i.body_json) ?? {};
    const r = b.proposal_id ? rationale.get(b.proposal_id) ?? null : null;
    if (i.status === "paid") {
      const at = b.paid_at ?? "";
      if (!(at >= from && at < to)) continue;
      const a = r?.approval ?? null;
      paid.push({ invoice: i.id, payee: short(r?.payee ?? i.vendor, 120), amount: r?.amount ?? i.total, currency: r?.currency ?? i.currency, signed_by: a?.by ? short(a.by, 80) : "", how: r?.rule?.by_code ? "code" : a?.method ? short(a.method, 40) : "", at });
    } else if ((HELD_STATUSES as readonly string[]).includes(i.status) && i.updated_at >= from && i.updated_at < to) {
      held.push({ invoice: i.id, payee: short(i.vendor, 120), amount: i.total, currency: i.currency, why: short(r?.refused ?? b.status_words ?? i.status.replace(/_/g, " "), 200), at: i.updated_at });
    } else if (r && (r.outcome === "refused" || r.outcome === "failed") && r.ts >= from && r.ts < to) {
      held.push({ invoice: i.id, payee: short(r.payee ?? i.vendor, 120), amount: r.amount ?? i.total, currency: r.currency ?? i.currency, why: short(r.refused ?? r.outcome, 200), at: r.ts });
    }
  }
  paid.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
  held.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
  const inMonth = audit.filter((a) => a.ts >= from && a.ts < to);
  const change = (a: (typeof inMonth)[number]): DigestChange => {
    const p = parse<Record<string, unknown>>(a.payload_json) ?? {};
    const v = p.from !== undefined || p.to !== undefined ? `${short(p.from ?? "", 40) || "—"} → ${short(p.to ?? "", 40) || "—"}` : p.value != null ? short(p.value, 80) : null;
    return { what: a.event, subject: short(p.label ?? p.key ?? a.subject ?? "", 80) || null, value: v, by: short(p.approver ?? p.by ?? "", 80), at: a.ts };
  };
  // Who signed a limit's change: the passkey's approver of its proposal (proposal.approved), or the person who tightened
  // it at once (by); null when neither is on record, and the report says so (review a6246).
  const approver = new Map<string, string>();
  for (const a of audit) if (a.event === "proposal.approved" && a.subject) { const p = parse<{ approver?: unknown }>(a.payload_json); if (typeof p?.approver === "string" && p.approver) approver.set(a.subject, p.approver); }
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
      "SELECT at, actor, route FROM security_log WHERE tenant_id = ? AND (kind = 'data.export' OR (kind = 'data.access' AND route IN ('GET /v1/transactions/export.csv', 'GET /v1/engine/export', 'GET /v1/engine/export.pdf'))) AND at >= ? AND at < ? ORDER BY seq LIMIT ?", [tenantId, from, to, DIGEST_LIMITS.exports]))
      .map((r) => ({ what: "export", route: r.route, by: r.actor, at: r.at }));
  } catch { reads = null; }
  return {
    format: "purser.monthly-digest/v1", month, from, to, paid, paid_total: sumAmounts(paid), held, limits, suppliers, reads,
    capped: { invoices: inv.length >= DIGEST_LIMITS.invoices, audit: audit.length >= DIGEST_LIMITS.audit, exports: (reads?.length ?? 0) >= DIGEST_LIMITS.exports },
    note: "From the company's own records: the read model's invoices (paid by paid_at), the engine's payment.rationale and policy and payee rows, and the security log's exports. Test money only.",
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

/** Whether this cloud can send e-mail at all (RESEND_API_KEY and ALERT_EMAIL_FROM set: env.alerts.email). */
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
async function waitingNow(sql: Sql, id: string, now: Date): Promise<{ n: number; day: string; total: Record<string, string>; names: string[] }> {
  const t = new TenantDb(sql, id), rows: { id: string; vendor: string; total: string; currency: string; received_at: string; body_json: string }[] = [];
  for (let after = ""; ;) {
    const page = await t.select<(typeof rows)[number]>("invoices", { status: "waiting_cfo", id: { op: ">", v: after } }, { order: ["id"], limit: 1000 });
    const stands = await paymentStands(t, page);
    rows.push(...page.filter((r) => !stands.has(r.id) && !(parse<{ own_bank?: unknown }>(r.body_json) ?? {}).own_bank));
    if (page.length < 1000) break;
    after = page[page.length - 1]!.id;
  }
  // An amount that does not read is in no sum, and a sum of some would not be right.
  const total = rows.some((r) => !/^\d{1,13}\.\d{2}$/.test(r.total)) ? {} : sumAmounts(rows.map((r) => ({ amount: r.total, currency: r.currency })));
  // The largest first, unless they are of two currencies: those are not compared, so then the longest waiting is first.
  const one = new Set(rows.map((r) => r.currency)).size === 1, older = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return { n: rows.length, day: localDay(now.toISOString()), total, names: rows.sort((a, b) => (one ? (Number(b.total) || 0) - (Number(a.total) || 0) : 0) || older(a.received_at, b.received_at)).map((r) => r.vendor) };
}

/** The month's mail (./keepsMail.ts): counts, and what was paid per currency once it is opened. */
const monthlyMail = (d: MonthlyDigest, env: MonthlyEnv, about: { language: string; name: string } | null, waiting: Awaited<ReturnType<typeof waitingNow>> | undefined) => keepMail({ kind: "monthly", ...(about ? { company: about.name } : {}), open: env.origin ? `${env.origin.replace(/\/$/, "")}/#/records` : null, month: d.month, paid: d.paid.length, signed: d.paid.filter((x) => x.how !== "code" && x.signed_by).length,
  held: d.held.length, changes: d.limits.length + d.suppliers.length, exports: d.reads === null ? null : d.reads.length, paid_total: d.paid_total, ...(waiting ? { waiting } : {}), test_money: env.alerts?.testMoney ?? true }, about?.language === "nl" ? "nl" : "en");

async function digestFor(env: MonthlyEnv, id: string, month: string, now: Date): Promise<number> {
  {
    const d = await buildDigest(env.sql, id, month);
    const json = JSON.stringify(d);
    const sha = await sha256Hex(json);
    const kept = await env.sql.run("INSERT INTO monthly_digests (tenant_id, month, made_at, digest_json, sha256, mailed) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT (tenant_id, month) DO NOTHING", [id, month, now.toISOString(), json, sha]);
    if (kept.changes !== 1) return 0;
    const detail = { month, sha256: sha, paid: String(d.paid.length), held: String(d.held.length), where: "Records, Monthly report" };
    if (mailReady(env) && await digestMailOn(env.sql, id)) {
      const r = await tellEveryOwner(env, id, { kind: "digest.monthly", actor: "purser", hook: "security.monthly_digest", detail, mail: monthlyMail(d, env, await env.sql.first<{ language: string; name: string }>("SELECT language, name FROM tenants WHERE id = ?", [id]).catch(() => null), await waitingNow(env.sql, id, now).catch(() => undefined)) }, now);
      // Counted as mailed only for the mails that left.
      await env.sql.run("UPDATE monthly_digests SET mailed = ? WHERE tenant_id = ? AND month = ?", [r.emails.filter((e) => e.status === "sent").length, id, month]);
    } else {
      const t = new TenantDb(env.sql, id);
      await t.apply([t.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: now.toISOString(), kind: "digest.monthly", actor: "purser", detail_json: JSON.stringify({ ...detail, mailed: mailReady(env) ? "no: the owners switched the e-mail off" : "no: this cloud sends no e-mail" }) })]);
    }
  }
  return 1;
}
