// The monthly report (22 Dec 2026, governance; "digest" in the code): once a month, for every owner, what was paid and who signed it, what was
// held and why, the limits and the suppliers that changed, and the large reads of the company's data. Kept in the
// portal (Records, Monthly) for good, with its SHA-256; mailed to every owner who has an address, unless the owners
// switched the mail off, and one owner cannot switch it off without every owner being told. The portal copy cannot be
// switched off at all.
//
// Read from the company's own records only: the read model's invoices and their payment rationale (who signed, by what
// rule, what came of it), its audit rows (policy and payee changes, as the engine wrote them) and the security log's
// exports (data.export). Every query carries the tenant id. Nothing here approves, files or pays.
import { fromCents, toCents } from "../../src/lib/money.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export const DIGEST_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS monthly_digests (tenant_id TEXT NOT NULL, month TEXT NOT NULL, made_at TEXT NOT NULL, digest_json TEXT NOT NULL, sha256 TEXT NOT NULL, mailed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, month))",
  "CREATE TABLE IF NOT EXISTS digest_settings (tenant_id TEXT NOT NULL PRIMARY KEY, mail_on INTEGER NOT NULL, changed_at TEXT NOT NULL, changed_by TEXT NOT NULL)",
];
const tables = async (sql: Sql) => { for (const s of DIGEST_SCHEMA) await sql.run(s); };

export interface DigestPaid { invoice: string; payee: string; amount: string; currency: string; signed_by: string; how: string; at: string }
export interface DigestHeld { invoice: string; payee: string; amount: string; currency: string; why: string; at: string }
export interface DigestChange { what: string; subject: string | null; value: string | null; by: string; at: string }
export interface DigestRead { what: string; route: string | null; by: string | null; at: string }
export interface MonthlyDigest {
  format: "purser.monthly-digest/v1"; month: string; from: string; to: string;
  paid: DigestPaid[]; paid_total: Record<string, string>; held: DigestHeld[];
  limits: DigestChange[]; suppliers: DigestChange[]; reads: DigestRead[];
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

type Rationale = { outcome?: string; amount?: string; currency?: string; payee?: string; invoice_no?: string; refused?: string | null; rule?: { by_code?: boolean; note?: string | null }; approval?: { by?: string; method?: string; at?: string } | null };

/** The digest of one month, read from the company's records as they stand. */
export async function buildDigest(sql: Sql, tenantId: string, month: string): Promise<MonthlyDigest> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("month is YYYY-MM");
  const { from, to } = bounds(month);
  const t = new TenantDb(sql, tenantId);
  const inv = await t.select<{ id: string; vendor: string; invoice_no: string; currency: string; total: string; status: string; updated_at: string; body_json: string }>("invoices", { updated_at: { op: ">=", v: from } }, { order: ["updated_at", "id"], limit: 5000 });
  const paid: DigestPaid[] = [], held: DigestHeld[] = [];
  for (const i of inv.filter((x) => x.updated_at < to)) {
    const r = parse<{ rationale?: Rationale; findings?: { level?: string; detail?: string }[] }>(i.body_json)?.rationale ?? null;
    const name = `${i.vendor} ${i.invoice_no}`.trim();
    if (i.status === "paid" || r?.outcome === "executed") {
      const a = r?.approval ?? null;
      paid.push({ invoice: i.id, payee: short(r?.payee ?? i.vendor, 120), amount: r?.amount ?? i.total, currency: r?.currency ?? i.currency, signed_by: a?.by ? short(a.by, 80) : "", how: r?.rule?.by_code ? "code" : a?.method ? short(a.method, 40) : "", at: a?.at ?? i.updated_at });
    } else if (r?.outcome === "refused" || r?.outcome === "failed" || /held|blocked|rejected/.test(i.status)) {
      held.push({ invoice: i.id, payee: short(r?.payee ?? i.vendor, 120), amount: r?.amount ?? i.total, currency: r?.currency ?? i.currency, why: short(r?.refused ?? i.status, 200) || name, at: i.updated_at });
    }
  }
  const sums = new Map<string, number>();
  for (const p of paid) sums.set(p.currency, (sums.get(p.currency) ?? 0) + toCents(p.amount));
  const audit = await t.select<{ ts: string; actor: string; event: string; subject: string | null; payload_json: string }>("audit_rows", { ts: { op: ">=", v: from } }, { order: ["seq"], limit: 20_000 });
  const inMonth = audit.filter((a) => a.ts < to);
  const change = (a: (typeof inMonth)[number]): DigestChange => { const p = parse<Record<string, unknown>>(a.payload_json) ?? {}; return { what: a.event, subject: a.subject, value: p.value != null ? short(p.value, 80) : null, by: short(p.approver ?? p.by ?? a.actor, 80), at: a.ts }; };
  const limits = inMonth.filter((a) => a.event === "policy.changed").map(change);
  const suppliers = inMonth.filter((a) => /^(payee|supplier|beneficiary|counterparty)\./.test(a.event)).map(change);
  const reads = (await sql.all<{ at: string; actor: string | null; route: string | null; detail_json: string }>(
    "SELECT at, actor, route, detail_json FROM security_log WHERE tenant_id = ? AND kind = 'data.export' AND at >= ? AND at < ? ORDER BY seq LIMIT 500", [tenantId, from, to]).catch(() => []))
    .map((r) => ({ what: "export", route: r.route, by: r.actor, at: r.at }));
  return {
    format: "purser.monthly-digest/v1", month, from, to, paid, paid_total: Object.fromEntries([...sums].map(([c, v]) => [c, fromCents(v)])), held, limits, suppliers, reads,
    note: "From the company's own records: the read model's invoices and their payment rationale, its audit rows and the security log's exports. Test money only.",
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

const sayOf = (d: MonthlyDigest): string => {
  const total = Object.entries(d.paid_total).map(([c, v]) => `${c} ${v}`).join(", ");
  return `Purser's monthly report for ${d.month}: ${d.paid.length} paid${total ? ` (${total})` : ""}, ${d.held.length} held, ${d.limits.length} limit change${d.limits.length === 1 ? "" : "s"}, ${d.suppliers.length} supplier change${d.suppliers.length === 1 ? "" : "s"}, ${d.reads.length} export${d.reads.length === 1 ? "" : "s"} of data. Read it in Records, Monthly report.`;
};

/**
 * Last month's digest for every company that has none yet: kept first (one row per company and month, so a job that
 * runs twice keeps it once), then every owner told: by e-mail where an address is set and the mail is on; in the
 * portal always. Returns how many were made.
 */
export async function runMonthlyDigests(env: OwnerNoticeEnv, now: Date): Promise<number> {
  await tables(env.sql);
  const month = prevMonth(now);
  const tenants = await env.sql.all<{ id: string }>("SELECT id FROM tenants WHERE created_at < ? AND (closed_at IS NULL OR closed_at >= ?) ORDER BY id", [bounds(month).to, bounds(month).from]);
  let made = 0;
  for (const { id } of tenants) {
    const d = await buildDigest(env.sql, id, month);
    const json = JSON.stringify(d);
    const sha = await sha256Hex(json);
    const kept = await env.sql.run("INSERT INTO monthly_digests (tenant_id, month, made_at, digest_json, sha256, mailed) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT (tenant_id, month) DO NOTHING", [id, month, now.toISOString(), json, sha]);
    if (kept.changes !== 1) continue;
    made++;
    const detail = { month, sha256: sha, paid: String(d.paid.length), held: String(d.held.length), where: "Records, Monthly report" };
    if (mailReady(env) && await digestMailOn(env.sql, id)) {
      const r = await tellEveryOwner(env, id, { kind: "digest.monthly", actor: "purser", hook: "security.monthly_digest", detail, say: sayOf(d) }, now);
      // Counted as mailed only for the mails that left.
      await env.sql.run("UPDATE monthly_digests SET mailed = ? WHERE tenant_id = ? AND month = ?", [r.emails.filter((e) => e.status === "sent").length, id, month]);
    } else {
      const t = new TenantDb(env.sql, id);
      await t.apply([t.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: now.toISOString(), kind: "digest.monthly", actor: "purser", detail_json: JSON.stringify({ ...detail, mailed: mailReady(env) ? "no: the owners switched the e-mail off" : "no: this cloud sends no e-mail" }) })]);
    }
  }
  return made;
}
