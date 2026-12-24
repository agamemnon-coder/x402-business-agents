// What a leak could reach at one company, counted from the records and never written by hand: kinds of data, people,
// suppliers, the period, the encryption and its key, and what the security log saw. Every query carries the tenant id
// but one, which only asks whether the log's own limit was hit. Names are read to tell suppliers apart and dropped at
// once: only numbers leave this file. What does not answer is null, never 0.
import type { EngineApi } from "../engine/api.js";
import { filesAtRest } from "../sealedFilesView.js";
import { fileSealTables } from "../sealedFiles.js";
import { SECURITY_LOG_ROWS_PER_MINUTE, securityLogTable } from "../securityLog.js";
import type { Blobs, Sql } from "../store.js";
import { customerKeyOf } from "../tenantKeys.js";
import type { Group, Impact, Unknown } from "../../../src/breach/impact.js";

/** Nobody knows since when: what was added is then looked for this far back. */
export const UNKNOWN_SINCE_DAYS = 30;
const YEAR_MS = 365 * 86_400_000;
const nameKey = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export interface AffectedEnv { sql: Sql; blobs: Blobs; engine?: ((tenantId: string) => Pick<EngineApi, "invoices" | "payees">) | undefined }

export async function countAffected(env: AffectedEnv, tenantId: string, o: { from: string | null; to: string; now: Date }): Promise<Impact> {
  const { sql } = env, T = [tenantId], unknown = new Set<Unknown>(["whether_read"]);
  const n = async (q: string, p = T) => Number((await sql.first<{ n: number }>(q, p))?.n ?? 0);
  const people = await n("SELECT COUNT(*) AS n FROM users WHERE tenant_id = ? AND erased_at IS NULL");
  const names = new Set<string>(), withAccount = new Set<string>(), docs = new Set<string>(), days: string[] = [];
  let inPeriod = 0, payments = await n("SELECT COUNT(*) AS n FROM payments WHERE tenant_id = ?");
  const seeName = (name: string, account: boolean) => { const k = nameKey(name); if (!k) return; names.add(k); if (account) withAccount.add(k); };
  const seeInvoice = (id: string, at: string | null | undefined) => { if (docs.has(id)) return; docs.add(id); if (!at) return; days.push(at.slice(0, 10)); if ((!o.from || at >= o.from) && at <= o.to) inPeriod++; };
  for (const v of await sql.all<{ name: string; acct: number }>("SELECT name, body_json LIKE '%\"iban%' AS acct FROM vendors WHERE tenant_id = ?", T)) seeName(v.name, !!v.acct);
  for (const v of await sql.all<{ name: string }>("SELECT name FROM supplier_list WHERE tenant_id = ?", T)) seeName(v.name, true);
  for (const i of await sql.all<{ id: string; vendor: string; doc_sha256: string | null; received_at: string }>("SELECT id, vendor, doc_sha256, received_at FROM invoices WHERE tenant_id = ?", T)) { seeName(i.vendor, false); seeInvoice(i.doc_sha256 || i.id, i.received_at); }

  // The company's engine keeps its own book beside these rows; one that does not answer makes the counts unknown.
  let engineOk = true;
  const has = env.engine ? await sql.first("SELECT 1 AS n FROM engine_companies WHERE tenant_id = ?", T).catch(() => null) : null;
  if (has) try {
    const e = env.engine!(tenantId);
    const invoices = await e.invoices();
    for (const i of invoices) { seeName(i.vendor, false); seeInvoice(i.doc_sha256 || i.id, i.received_at ?? null); }
    for (const p of (await e.payees()).items) seeName(p.name, true);
    payments += invoices.filter((i) => i.paid_at).length;
  } catch { engineOk = false; unknown.add("engine_not_counted"); }

  await fileSealTables(sql);
  const at = await filesAtRest(sql, env.blobs, tenantId, { engine: !!has, now: o.now }).catch(() => null);
  const s = await sql.first<{ engine_encrypted: number | null; engine_plain_left: number | null }>("SELECT engine_encrypted, engine_plain_left FROM file_seal_state WHERE tenant_id = ? AND id = 'main'", T);
  const stored = (await env.blobs.list(`t/${tenantId}/`)).length;
  const files = has ? (s?.engine_encrypted === null || s?.engine_encrypted === undefined || s.engine_plain_left === null ? null : stored + s.engine_encrypted + s.engine_plain_left) : stored;
  const state = !at || at.state === "unopenable" || at.state === "key_missing" || (has && files === null) ? "unknown" : at.state === "encrypted" ? "all" : at.state === "partly" ? "some" : at.state === "off" ? (files ? "none" : "no_files") : files ? "all" : "no_files";
  if (state === "unknown" || files === null) unknown.add("files_not_counted");
  const mail = await n("SELECT COUNT(*) AS n FROM inbound_mail WHERE tenant_id = ?");
  if (files !== 0 || mail) unknown.add("names_inside_files");
  const own = await customerKeyOf(tenantId);
  const deks = await sql.all<{ version: number }>("SELECT version FROM tenant_deks WHERE tenant_id = ? AND purpose = 'documents' ORDER BY version", T).catch(() => []);

  // The security log over the period (all of it that is kept, when nobody knows since when).
  await securityLogTable(sql);
  const from = o.from ?? "", P = [tenantId, from, o.to];
  const L = "FROM security_log WHERE tenant_id = ? AND at >= ? AND at <= ?";
  const [reads, exports, signIns, networks] = [await n(`SELECT COUNT(*) AS n ${L} AND kind = 'data.access'`, P), await n(`SELECT COUNT(*) AS n ${L} AND kind = 'data.export'`, P), await n(`SELECT COUNT(*) AS n ${L} AND kind = 'passkey.success'`, P), await n(`SELECT COUNT(DISTINCT ip) AS n ${L} AND ip <> 'unknown'`, P)];
  const countries = (await sql.all<{ c: string | null }>(`SELECT DISTINCT json_extract(detail_json, '$.country') AS c ${L}`, P)).map((r) => r.c).filter((c): c is string => typeof c === "string" && /^[A-Z]{2}$/.test(c)).sort().slice(0, 40);
  if (await n(`SELECT COUNT(*) AS n ${L} AND kind IN ('data.access', 'data.export') AND actor GLOB 'k????????????' AND json_extract(detail_json, '$.country') IS NULL`, P)) unknown.add("key_country");
  // The log keeps a limited number of rows per kind and network in a minute: when that was reached, counts are a minimum.
  if (await sql.first("SELECT 1 AS n FROM security_log WHERE at >= ? AND at <= ? AND kind IN ('data.access', 'data.export') GROUP BY kind, ip, substr(at, 1, 16) HAVING COUNT(*) >= ? LIMIT 1", [from, o.to, SECURITY_LOG_ROWS_PER_MINUTE])) unknown.add("log_partial");
  const born = (await sql.first<{ created_at: string }>("SELECT created_at FROM tenants WHERE id = ?", T))?.created_at ?? o.to;
  if ((o.from && o.from > born ? o.from : born) < new Date(o.now.getTime() - YEAR_MS).toISOString()) unknown.add("log_year");

  // What was added in the period: the keys and invitations still open, and the people, passkeys and addresses.
  const began = o.from ?? new Date(o.now.getTime() - UNKNOWN_SINCE_DAYS * 86_400_000).toISOString(), at0 = o.now.toISOString();
  let addresses = 0;
  for (const t of ["webhooks", "chat_hooks", "alert_targets", "evidence_sinks"]) addresses += await n(`SELECT COUNT(*) AS n FROM ${t} WHERE tenant_id = ? AND created_at >= ?`, [tenantId, began]);
  const left_behind = {
    keys: await n("SELECT COUNT(*) AS n FROM api_keys WHERE tenant_id = ? AND created_at >= ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)", [tenantId, began, at0]),
    people: await n("SELECT COUNT(*) AS n FROM users WHERE tenant_id = ? AND created_at >= ? AND erased_at IS NULL", [tenantId, began]),
    passkeys: await n("SELECT COUNT(*) AS n FROM credentials WHERE tenant_id = ? AND created_at >= ?", [tenantId, began]),
    invitations: await n("SELECT COUNT(*) AS n FROM enrolments WHERE tenant_id = ? AND created_at >= ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?", [tenantId, began, at0]), addresses,
  };

  const k = (v: number) => (engineOk ? v : null);
  const groups: Record<Group, number | null> = { people, suppliers: k(names.size), accounts: k(withAccount.size), invoices: k(docs.size), payments: k(payments), files, mail, ledger: await n("SELECT COUNT(*) AS n FROM ledger_entries WHERE tenant_id = ?") };
  days.sort();
  return {
    format: "purser.breach-impact/v1", at: o.now.toISOString(), from: o.from, to: o.to, groups, invoices_in_period: k(inPeriod), oldest: days[0] ?? null, newest: days.at(-1) ?? null,
    encryption: { files: state, plain: at?.waiting ?? null, key: files === 0 || state === "none" || state === "no_files" ? null : own.mode === "platform" ? "purser" : "customer", key_versions: deks.map((d) => `documents/${d.version}`).slice(0, 20), rows: "disk_only" },
    log: { reads, exports, sign_ins: signIns, networks, countries }, left_behind, unknown: [...unknown],
  };
}
