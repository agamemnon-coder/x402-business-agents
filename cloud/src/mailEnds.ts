// E-mail that is no bookkeeping goes (24 Dec 2026, GDPR Art. 5(1)(e)). Every e-mail to a company's invoice address is
// kept whole (./mail.ts). The seven years are for its books; a private message or an application that came to that address
// is no part of them. So once a person of the company said "not an invoice" (inbound_mail.settled_as, ./mailLeft.ts),
// the stored message is deleted MAIL_KEEP_DAYS later. That it came, when, its size and its fingerprint stay.
//
//   deleted         one that brought no invoice, and one Purser refused when the company's engine says that no document
//                   came from it
//   never deleted   a mail with a filed invoice, also one refused in the end after an earlier try had filed one of its
//                   files (a refused mail has no count, so its engine is asked; no answer, and it stays for that day); one whose file was brought in by hand; one still on its way; one filed
//                   before the count of its files was kept (filed is null); one a reset of the test company set aside;
//                   anything of a company under a legal hold
//   never silent    a mail nobody looked at is not deleted: after the same days its owners are asked, once per mail, all
//                   mails of a day in one notice, with a number and nothing of what is in them
//   never "done"    a delete is written down only after the store no longer has the message; else it is tried again
//
// The backups keep what was deleted up to 30 days, and the copy outside Cloudflare, once it is on, longer (./yourData.ts
// says so). Until the columns a person's answer is kept in are there, the job does nothing. Each query carries the tenant id.
import type { EngineApi } from "./engine/api.js";
import { isDemoTenant } from "./guest/guest.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { legalHold } from "./privacy.js";
import type { Blobs, Sql } from "./store.js";

/** How long a message stays after someone said it was no invoice: the time to find out that it was one after all. */
export const MAIL_KEEP_DAYS = 30;
/** What one run takes of one company; the rest goes the next day. */
const PER_COMPANY = 500;
const RESET_NOTE = "set aside by the sandbox reset; not filed";

export const MAIL_ENDS_SCHEMA = ["CREATE TABLE IF NOT EXISTS mail_ends (tenant_id TEXT NOT NULL, mail_id TEXT NOT NULL, reminded_at TEXT, deleted_at TEXT, PRIMARY KEY (tenant_id, mail_id))"] as const;
export const mailEndsTable = oncePerDb(MAIL_ENDS_SCHEMA);
type Env = OwnerNoticeEnv & { blobs: Blobs; /** Each company's engine; without it a refused mail is never deleted. */ engine?: ((tenantId: string) => EngineApi) | undefined };

/** When each of the company's deleted messages went: { mail id: time }. */
export async function mailEndsOf(sql: Sql, tenantId: string): Promise<Record<string, string>> {
  await mailEndsTable(sql);
  return Object.fromEntries((await sql.all<{ mail_id: string; deleted_at: string }>("SELECT mail_id, deleted_at FROM mail_ends WHERE tenant_id = ? AND deleted_at IS NOT NULL ORDER BY mail_id", [tenantId])).map((r) => [r.mail_id, r.deleted_at]));
}

const REFUSED = `m.status = 'refused' AND COALESCE(m.note, '') <> '${RESET_NOTE}'`;
const NO_INVOICE = `m.settled_as = 'not_invoice' AND m.settled_at <= ? AND ((m.status = 'done' AND m.filed = 0) OR (${REFUSED} AND COALESCE(m.filed, 0) = 0))`;
const UNSEEN = `m.settled_at IS NULL AND m.received_at <= ? AND ((m.status = 'done' AND (m.filed = 0 OR m.left_json IS NOT NULL)) OR (${REFUSED}))`;
const DUE = `SELECT m.id, m.blob_key, m.filed FROM inbound_mail m LEFT JOIN mail_ends e ON e.tenant_id = m.tenant_id AND e.mail_id = m.id WHERE m.tenant_id = ? AND ${NO_INVOICE} AND e.deleted_at IS NULL ORDER BY m.settled_at, m.id LIMIT ${PER_COMPANY}`;
const ASK = `SELECT m.id FROM inbound_mail m LEFT JOIN mail_ends e ON e.tenant_id = m.tenant_id AND e.mail_id = m.id WHERE m.tenant_id = ? AND ${UNSEEN} AND e.reminded_at IS NULL ORDER BY m.received_at, m.id LIMIT ${PER_COMPANY}`;

/**
 * Whether a person can say "not an invoice" here at all: the columns their answer is kept in come with "E-mails that
 * became no invoice" (migration 0054). Without them nothing was ever said, so nothing goes, and no page says that it does.
 */
export async function mailCanEnd(sql: Sql): Promise<boolean> {
  try { await sql.first("SELECT settled_as, filed, left_json FROM inbound_mail WHERE tenant_id = ? LIMIT 1", [""]); return true; } catch (e) {
    if (/no such column/i.test(e instanceof Error ? e.message : String(e))) return false;
    throw e;
  }
}

/** The daily job over every open company. One company's failure never stops another's. */
export async function runMailEnds(env: Env, now: Date): Promise<{ deleted: number; failed: number; reminded: number }> {
  const out = { deleted: 0, failed: 0, reminded: 0 };
  if (!(await mailCanEnd(env.sql))) return out;
  await mailEndsTable(env.sql);
  const before = new Date(now.getTime() - MAIL_KEEP_DAYS * 86_400_000).toISOString();
  for (const { id } of await env.sql.all<{ id: string }>("SELECT id FROM tenants WHERE closed_at IS NULL ORDER BY id")) {
    if (isDemoTenant(id)) continue;
    try {
      // Under a legal hold every record stays as it is; a hold that cannot be read counts as one (it throws).
      if (await legalHold(env.sql, id)) continue;
      const due = await env.sql.all<Due>(DUE, [id, before]), kept = await notSure(env, id, due, now);
      if (kept === null) out.failed++;
      for (const m of due) {
        if (m.filed === null && (kept === null || kept.has(m.id))) continue;
        if (await deleteOne(env, id, m, now)) out.deleted++; else out.failed++;
      }
      if (await askOwners(env, id, before, now)) out.reminded++;
    } catch (e) { out.failed++; logEvent("error", "mail_ends_company_failed", { tenant: id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
  }
  return out;
}

interface Due { id: string; blob_key: string; filed: number | null }
/**
 * Of the mails without a count (Purser refused them), those a document in the company's books came from: an earlier try
 * may have filed one file before a later one failed. Its engine says which; without an engine, all of them. Null when it
 * did not answer: then none of them goes today.
 */
async function notSure(env: Env, tenantId: string, due: Due[], now: Date): Promise<ReadonlySet<string> | null> {
  const ids = due.filter((m) => m.filed === null).map((m) => m.id);
  if (!ids.length) return new Set();
  if (!env.engine) return new Set(ids);
  try { return new Set(await env.engine(tenantId).mailsWithDocument(ids)); } catch (e) {
    logEvent("error", "mail_ends_engine_away", { tenant: tenantId, mails: ids.length, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now);
    return null;
  }
}

async function deleteOne(env: Env, tenantId: string, m: { id: string; blob_key: string }, now: Date): Promise<boolean> {
  try {
    // The key is this company's own (./mail.ts mailBlobKey): never another company's place, whatever a row says.
    if (!m.blob_key.startsWith(`t/${tenantId}/mail/`)) throw new Error("the message is not in this company's own place");
    await env.blobs.delete(m.blob_key);
    if (await env.blobs.get(m.blob_key)) throw new Error("the message is still there after its delete");
    await env.sql.run("INSERT INTO mail_ends (tenant_id, mail_id, deleted_at) VALUES (?, ?, ?) ON CONFLICT (tenant_id, mail_id) DO UPDATE SET deleted_at = excluded.deleted_at", [tenantId, m.id, now.toISOString()]);
    return true;
  } catch (e) {
    logEvent("error", "mail_delete_failed", { tenant: tenantId, mail: m.id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now);
    return false;
  }
}

async function askOwners(env: Env, tenantId: string, before: string, now: Date): Promise<boolean> {
  const mails = await env.sql.all<{ id: string }>(ASK, [tenantId, before]);
  if (!mails.length) return false;
  const n = mails.length, r = await tellEveryOwner(env, tenantId, { kind: "mail.nobody_looked", actor: "purser", hook: "security.mail_nobody_looked", detail: { mails: String(n), older_than_days: String(MAIL_KEEP_DAYS) } }, now);
  if (!r.recorded) return false;
  for (let i = 0; i < n; i += 50) await env.sql.batch(mails.slice(i, i + 50).map((m) => ({ sql: "INSERT INTO mail_ends (tenant_id, mail_id, reminded_at) VALUES (?, ?, ?) ON CONFLICT (tenant_id, mail_id) DO UPDATE SET reminded_at = excluded.reminded_at", params: [tenantId, m.id, now.toISOString()] })));
  return true;
}
