// Restore: a company's export (GET /v1/export plus each document from /v1/documents/{sha256}) imported into a company
// that holds nothing yet, in this database or a fresh one. Both hash chains are checked before anything is written and
// every document is checked against its SHA-256. Secrets do not travel: API keys, enrolments and the webhook's secret
// are not in an export, so the restored company's owners make new keys and set the webhook again.
//
// Nor does it give anybody back an access that ended after the backup (P07-023, 25 Dec 2026; ./accessKept.ts). Where
// the company the backup is of still stands in this database, its people, passkeys and links of now decide. Where it
// does not, the operator says who is still with the company (`stillHere`, asked of the company itself); without that the
// import is refused. Everybody else stands deactivated until an owner decides.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { markedWith } from "../../src/lib/accountForm.js";
import { withAccount } from "./accountMarks.js";
import { ACCESS_KINDS, ACCESS_READS, endAgainSql, type AccessRow } from "./accessKept.js";
import { auditRowHash, continues, GENESIS, ledgerEntryHash, type AuditRowIn, type LedgerEntryIn } from "./chains.js";
import { foreignRow } from "../../src/lib/ledgerTag.js";
import { sha256Hex } from "./crypto.js";
import type { Blobs, Sql, SqlValue } from "./store.js";
import { docBlobKey } from "./sync.js";
import { TENANT_TABLES, TenantDb, type Table } from "./tenant.js";
import { FULL_GIVEN } from "./valueRoutes.js";

export class RestoreRefused extends Error {}

/**
 * Tables a restore does not write: their rows carry secrets the export leaves out, or the target already has its own,
 * or (awx_accounts) only the platform links an Airwallex account to a company, never an uploaded file, or (exports)
 * they point at parts that were not restored, or (sync_channel_*, 4 Dec) a runner key is pinned to an API key, which is
 * not restored, nonces are spent, and the new company already holds its own setting; or (pending_changes,
 * key_ip_allowlist, 5 Dec) a change a key proposed names keys and people that were not restored, and the new company's
 * owners set its own network for keys; or (passkey_aaguid_policy, 12 Dec) the new company's owners choose the models
 * of authenticator they enrol approval keys from, and (security_choices, 25 Dec) how long their sessions and e-mail last;
 * or (note_answers, 28 Dec) they are the words of Purser's owner, which only that owner writes, never an uploaded file;
 * or (own_read_consents, 29 Dec) a permission is given by a person of the new company in person, never by a file;
 * or (supplier_questions, payday_settings, told_messages, 31 Dec) they are about invoices held in the other company's engine,
 * a day that only an owner sets, in person, and what that company was told: a file that says so would keep this one's messages back;
 * or (key_checks, 1 Jan 2027) who gave their key in which call: a passkey of the new company signed none of them.
 */
const NOT_RESTORED = new Set<Table>(["api_keys", "enrolments", "webhooks", "alert_targets", "awx_accounts", "exports", "chat_hooks", "identity_links", "evidence_sinks", "sync_channel_keys", "sync_channel_nonces", "sync_channel_settings", "pending_changes", "key_ip_allowlist", "passkey_aaguid_policy", "security_choices", "pilot_program", "pilot_releases", "claude_reads", "time_told", "pilot_next", "pilot_answers", "note_answers", "own_read_consents", "finder_answers", "supplier_questions", "payday_settings", "told_messages", "key_checks", "sandbox_generated", "agent_passports", "agent_spend_nonces", "agent_spend_days", "agent_spend_months", "agent_spend_asks", "agent_delegations", "agent_status_entries", "try_second_invites", "try_ask_rules", "headless_asks", "headless_channel_links", "headless_email_senders", "headless_quarantine", "headless_delegations", "headless_delegation_proofs", "headless_auditor_links", "headless_push_subs", "headless_kyb", "a2a_tasks", "breach_notices", "engine_events", "a2a_corrections"]);
/** The bookkeeping tables: the target must hold none of these yet. */
const BOOKS: Table[] = ["vendors", "invoices", "payments", "transactions", "documents", "ledger_entries", "audit_rows"];

/** Null when both chains in an export verify from their genesis; otherwise what is wrong. */
export async function verifyChains(data: Record<string, unknown>): Promise<string | null> {
  const audit = [...((data.audit_rows ?? []) as AuditRowIn[])].sort((x, y) => x.seq - y.seq);
  const a = await continues(audit, { n: 0, hash: GENESIS }, (r) => r.seq, (r) => r.row_hash, auditRowHash);
  if (a) return `audit chain: ${a}`;
  // P14-002: rows that name two companies. A restore may write one company's log under a new id, so which one is not asked.
  const f = foreignRow(audit);
  if (f) return `audit chain: number ${f.seq}: ${f.reason}`;
  const rows = [...((data.ledger_entries ?? []) as { entry_id: number; entry_json: string; prev_hash: string; entry_hash: string }[])].sort((x, y) => x.entry_id - y.entry_id);
  const entries: LedgerEntryIn[] = [];
  for (const r of rows) {
    const e = JSON.parse(r.entry_json) as LedgerEntryIn;
    if (e.entry_id !== r.entry_id || e.prev_hash !== r.prev_hash || e.entry_hash !== r.entry_hash) return `ledger entry ${r.entry_id}: its columns differ from its body`;
    entries.push(e);
  }
  const l = await continues(entries, { n: 0, hash: GENESIS }, (e) => e.entry_id, (e) => e.entry_hash, ledgerEntryHash);
  return l ? `ledger chain: ${l}` : null;
}

/**
 * A staged export (POST /v1/export/staged: a manifest and its parts) joined back into the one-object form importTenant
 * reads: each table's parts in order. `partOf` gives a part's rows by its name (`<table>-<n>`).
 */
export function joinStagedExport(manifest: { format: string; tenant: unknown; parts: { table: string; n: number }[]; documents_to_fetch: unknown[] }, partOf: (name: string) => unknown[]): Record<string, unknown> {
  if (manifest.format !== "purser-cloud-export/v3-staged") throw new RestoreRefused(`not a staged Purser Cloud export (format ${JSON.stringify(manifest.format)})`);
  const out: Record<string, unknown> = { format: "purser-cloud-export/v2", tenant: manifest.tenant };
  for (const p of [...manifest.parts].sort((a, b) => a.n - b.n)) out[p.table] = [...((out[p.table] as unknown[] | undefined) ?? []), ...partOf(`${p.table}-${p.n}`)];
  out.documents_to_fetch = manifest.documents_to_fetch;
  return out;
}

const ACCESS_TABLES = [...new Set([...ACCESS_KINDS.map((k) => ACCESS_READS[k].table as string), "people_access", "sessions", "security_events", "cfo_old_passkeys"])];
const accessTables = async (sql: Sql): Promise<Set<string>> =>
  new Set((await sql.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${ACCESS_TABLES.map(() => "?").join(", ")})`, ACCESS_TABLES)).map((r) => r.name));

/** Who and what may get in once the backup is in: what the new company has already, and what still counted of the old one. */
async function accessNow(sql: Sql, data: Record<string, unknown>, target: { tenantId: string; stillHere?: { people: readonly string[]; passkeys?: readonly string[] } }): Promise<AccessRow[]> {
  const tables = await accessTables(sql), read = async (tenant: string): Promise<AccessRow[]> => {
    const rows: AccessRow[] = [];
    for (const kind of ACCESS_KINDS) if (kind !== "operator_passkey" && tables.has(ACCESS_READS[kind].table)) for (const r of await sql.all<{ ref: string; v: string }>(`SELECT ref, v FROM (${ACCESS_READS[kind].sql}) WHERE t = ?`, [tenant])) rows.push({ kind, t: target.tenantId, ref: r.ref, v: r.v });
    return rows;
  };
  const own = await read(target.tenantId), have = new Set(own.map((r) => `${r.kind} ${r.ref}`));
  const from = (data.tenant as { id?: unknown } | null | undefined)?.id;
  const stands = typeof from === "string" && from !== target.tenantId && (await sql.first("SELECT 1 AS x FROM tenants WHERE id = ? AND closed_at IS NULL", [from])) !== null;
  let old: AccessRow[];
  if (stands) old = await read(from);
  else {
    if (!target.stillHere) throw new RestoreRefused("the company this backup is of does not stand open in this database, so nobody can tell who left it since: ask the company, and give the people who are still with it; nothing was restored");
    const people = new Set(target.stillHere.people), keys = target.stillHere.passkeys ? new Set(target.stillHere.passkeys) : null;
    old = [
      ...((data.users ?? []) as { id: string; role: string }[]).filter((u) => people.has(u.id)).map((u) => ({ kind: "person" as const, t: target.tenantId, ref: u.id, v: u.role })),
      ...((data.credentials ?? []) as { credential_id: string; user_id: string }[]).filter((k) => people.has(k.user_id) && (!keys || keys.has(k.credential_id))).map((k) => ({ kind: "passkey" as const, t: target.tenantId, ref: k.credential_id, v: k.user_id })),
    ];
  }
  return [...own, ...old.filter((r) => !have.has(`${r.kind} ${r.ref}`))];
}

export async function importTenant(sql: Sql, blobs: Blobs, data: Record<string, unknown>, docs: Record<string, Uint8Array>, target: { tenantId: string; now: Date; stillHere?: { people: readonly string[]; passkeys?: readonly string[] } }): Promise<{ rows: number; documents: number }> {
  if (data.format !== "purser-cloud-export/v2") throw new RestoreRefused(`not a Purser Cloud export (format ${JSON.stringify(data.format)})`);
  const broken = await verifyChains(data);
  if (broken) throw new RestoreRefused(`the backup's ${broken}; nothing was restored`);
  const db = new TenantDb(sql, target.tenantId);
  for (const t of BOOKS) if ((await db.count(t)) > 0) throw new RestoreRefused("this company already holds data; restore into a new, empty company");
  const access = await accessNow(sql, data, target);
  // Every document is there and is what its hash says, before a single row is written.
  const documents = (data.documents ?? []) as { sha256: string }[];
  for (const d of documents) {
    const bytes = docs[d.sha256];
    if (!bytes) throw new RestoreRefused(`document ${d.sha256} is missing from the backup`);
    if ((await sha256Hex(bytes)) !== d.sha256) throw new RestoreRefused(`document ${d.sha256}: its bytes do not match its hash`);
  }
  const haveUsers = new Set((await db.select<{ id: string }>("users")).map((u) => u.id));
  const stmts: { sql: string; params: SqlValue[] }[] = [], keys: typeof stmts = [];
  for (const table of TENANT_TABLES) {
    if (NOT_RESTORED.has(table)) continue;
    for (const raw of (data[table] ?? []) as Record<string, SqlValue>[]) {
      const row = { ...raw };
      delete row.tenant_id;
      if (table === "users" && haveUsers.has(String(row.id))) continue;
      if (table === "documents") row.blob_key = docBlobKey(target.tenantId, String(row.sha256));
      // Raw mail is not in an export; its row is kept (what came in and what was done with it) and points at the new
      // company's place, where nothing is stored: mail still queued at the time of the backup must be sent again.
      if (table === "inbound_mail" && typeof row.blob_key === "string") row.blob_key = row.blob_key.replace(/^t\/[^/]+\//, `t/${target.tenantId}/`);
      // A mark was made under the backed-up company's own key: here it says nothing, so only the last four are known, and
      // that a full IBAN was given: four digits alone never make it the same account.
      if (table === "supplier_list" && typeof row.iban_sha256 === "string" && markedWith(row.iban_sha256) !== null) row.iban_sha256 = FULL_GIVEN;
      if ((table === "invoices" || table === "object_history") && typeof row.body_json === "string" && row.body_json.includes('"k1.')) {
        const body = jcs(withAccount(JSON.parse(row.body_json) as Record<string, unknown>, (v) => (markedWith(v) === null ? v : "")) as Json);
        if (body !== row.body_json) { row.body_json = body; row.body_sha256 = await sha256Hex(body); }
      }
      (table === "credentials" ? keys : stmts).push(db.insert(table, row));
    }
  }
  for (const d of documents) await blobs.put(docBlobKey(target.tenantId, d.sha256), docs[d.sha256]!, { kind: "document" });
  // In parts (D1 limits a batch's size); each part is a transaction. A failure part-way leaves a company that is
  // not empty, so a second attempt is refused: restore again into a new company.
  for (let i = 0; i < stmts.length; i += 50) await db.apply(stmts.slice(i, i + 50));
  // The passkeys last, in one transaction with what ends the old ones: a restore cut off before it lets nobody in.
  const ends = endAgainSql(access, { at: target.now.toISOString(), tables: await accessTables(sql), only: target.tenantId }).map((s) => ({ sql: s }));
  await sql.batch([...keys, ...ends]);
  return { rows: stmts.length + keys.length, documents: documents.length };
}
