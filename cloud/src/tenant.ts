// The tenant-scoped data layer: the only way routes reach tenant data. It is built from the authenticated caller's
// tenant and adds "tenant_id = ?" to every read, write and delete; table and column names come from a fixed allowlist,
// and every value is a bound parameter. A route cannot name another tenant, and cannot write SQL.

import { accountMarker, markerForSync, type Marker } from "./accountMarks.js";
import { openContents, openEach, sealContent, type Opened } from "./sealedContent.js";
import type { ContentColumn, ContentTable } from "./sealedContentColumns.js";
import type { Sql, SqlValue } from "./store.js";

const COLUMNS = {
  users: ["id", "display_name", "email", "role", "created_at", "erased_at", "session_gen", "language"],
  credentials: ["credential_id", "user_id", "x", "y", "counter", "created_at"],
  api_keys: ["id", "name", "scopes", "secret_sha256", "created_by", "created_by_user", "parent_key", "purpose", "created_at", "expires_at", "revoked_at", "last_used_at"],
  enrolments: ["id", "user_id", "token_sha256", "created_by", "created_by_kind", "created_by_user", "by_owner", "recovery", "created_at", "expires_at", "used_at", "cancelled_at"],
  vendors: ["id", "name", "status", "updated_at", "version", "body_json", "body_sha256"],
  invoices: ["id", "vendor", "invoice_no", "due_date", "currency", "total", "status", "doc_sha256", "received_at", "updated_at", "version", "body_json", "body_sha256"],
  payments: ["id", "invoice_id", "status", "updated_at", "version", "body_json", "body_sha256"],
  transactions: ["id", "sort_key", "at", "rail", "direction", "currency", "moved", "reconciliation", "version", "body_json", "body_sha256"],
  object_history: ["kind", "id", "version", "body_json", "body_sha256", "replaced_at"],
  documents: ["sha256", "filename", "mime", "size", "blob_key", "received_at"],
  ledger_entries: ["entry_id", "posting_date", "doc_date", "description", "entry_json", "prev_hash", "entry_hash"],
  ledger_lines: ["entry_id", "line_no", "posting_date", "account", "currency", "debit_cents", "credit_cents", "vat_code", "vat_cents", "party", "doc_ref", "due_date"],
  audit_rows: ["seq", "ts", "actor", "event", "subject", "payload_json", "prev_hash", "row_hash"],
  inbound_mail: ["id", "blob_key", "sha256", "size", "received_at", "status", "note", "filed", "left_json", "settled_at", "settled_by", "settled_as"],
  erasures: ["id", "subject", "done_at", "done_by", "detail"],
  push_log: ["id", "by_key", "at"],
  runner_health: ["id", "at", "status", "alerts_json"],
  authority_maps: ["id", "at", "policy_sha256", "body_json", "body_sha256", "received_at"],
  compliance_summaries: ["id", "at", "body_json", "body_sha256", "received_at"],
  money_loops: ["id", "at", "body_json", "body_sha256", "received_at"],
  webhooks: ["id", "url", "secret", "created_at", "created_by", "consecutive_failures", "last_attempt_at", "last_status", "disabled_at"],
  security_events: ["id", "at", "kind", "actor", "detail_json"],
  exports: ["id", "status", "created_at", "expires_at", "created_by", "parts_json", "bytes", "downloaded_at"],
  security_settings: ["id", "step_up", "updated_at", "updated_by"],
  alert_targets: ["id", "channel", "target", "created_at", "created_by"],
  alert_deliveries: ["id", "event_key", "invoice_id", "channel", "target_id", "target_mask", "status", "attempts", "http_status", "provider_ref", "created_at", "updated_at"],
  chat_hooks: ["id", "url", "created_at", "created_by", "consecutive_failures", "last_attempt_at", "last_status", "disabled_at"],
  books_pushes: ["provider", "organisation", "invoice_id", "remote_id", "pushed_at", "pushed_by"],
  identity_links: ["provider", "issuer", "subject", "user_id", "email", "account", "linked_at"],
  evidence_sinks: ["id", "endpoint", "bucket", "region", "prefix", "access_key_id", "credential", "created_at", "created_by", "seq", "head", "last_attempt_at", "last_status", "last_key", "consecutive_failures"],
  awx_accounts: ["id", "account_id", "status", "business_name", "country_code", "created_at", "created_by", "updated_at", "event_at", "request_id", "attempt", "consent_by", "consent_at", "consent_terms"],
  invoice_work: ["id", "invoice_id", "kind", "by_user", "at", "text"],
  tenant_keys: ["id", "mode", "provider", "key_ref", "kref", "enabled_at", "enabled_by", "enforced_at", "checked_at", "unavailable_since", "last_error"],
  sync_channel_keys: ["key_id", "pub_sha256", "ed25519", "ml_dsa_65", "pinned_at", "pinned_by"],
  sync_channel_nonces: ["pub_sha256", "nonce", "expires_at"],
  sync_channel_settings: ["id", "required", "updated_at", "updated_by"],
  pending_changes: ["id", "route", "params_json", "body", "body_mac", "confirm_challenge", "proposed_by", "proposed_by_user", "proposed_at", "expires_at", "status", "decided_by", "decided_at", "result_status"],
  key_ip_allowlist: ["id", "cidrs", "updated_at", "updated_by"],
  passkey_aaguid_policy: ["id", "aaguids", "updated_at", "updated_by"],
  security_choices: ["id", "idle_minutes", "mail_days", "updated_at", "updated_by"],
  ask_settings: ["id", "live", "updated_at", "updated_by"],
  pilot_feedback: ["id", "by_actor", "text", "at"],
  // What the platform's owner answered under such a note (28 Dec 2026; cloud/src/noteAnswers.ts).
  note_answers: ["note_id", "n", "text", "by_admin", "at", "mail"],
  // That an owner ticked that Purser and Claude may read its uploaded invoices (29 Dec 2026; cloud/src/ownReadConsent.ts).
  own_read_consents: ["user_id", "text_version", "language", "text_sha256", "given_at", "withdrawn_at", "withdrawn_by"],
  people_access: ["user_id", "deactivated_at", "deactivated_by", "last_sign_in_at", "updated_at"],
  console_pages: ["id", "non_ap", "updated_at", "updated_by"],
  supplier_list: ["id", "name", "name_key", "country", "iban_last4", "iban_sha256", "imported_at", "imported_by"],
  // The company's own accounts, cost centres and VAT codes (22 Dec; ./bookCodes.ts): one kind is replaced as a whole.
  book_codes: ["kind", "theirs", "ours", "name", "updated_at", "updated_by"],
  book_export_codes: ["kind", "key", "name", "code", "updated_at", "updated_by"],
  book_exports: ["n", "at", "by_user", "format", "what", "scope", "from_day", "to_day", "bills", "credits", "entries", "sha256", "items_json", "left_json"],
  // That a supplier was asked for a better invoice, the payment day, and what the company was told (31 Dec; ./questions.ts, ./payday.ts).
  supplier_questions: ["invoice_id", "n", "codes", "lang", "asked_by", "asked_at", "ask_again_on", "closed_at", "closed_by", "closed_why", "answer_invoice_id", "not_same", "no_other_at", "no_other_by"],
  payday_settings: ["weekday", "hour", "brief", "set_by", "set_at"],
  told_messages: ["key", "at"],
  // "Ask for the key": whether it is really a colleague in a call (1 Jan 2027; ./askKey.ts).
  key_checks: ["id", "answer_id", "stage_id", "asked_by", "asked_of", "code", "amount", "currency", "asked_at", "ends_at", "tries", "state", "ended_at", "why", "key_made", "warned", "seen_at", "told", "statement", "credential_id", "signature"],
  shadow_marks: ["id", "source", "invoice_id", "invoice_no", "did", "amount_cents", "paid_on", "by_user", "at"],
  // The pilot's own record (12 Dec; cloud/src/pilotProgram.ts, pilotReads.ts, pilotFigures.ts): read through this layer
  // too, so the company's export, the demo's reset, the hands-on sweep and the purge take them with the rest. Not restored
  // into another company (cloud/src/restore.ts NOT_RESTORED): a pilot's practice record does not carry over.
  pilot_program: ["id", "started_at", "started_by", "pace", "clock_ms", "clock_at", "total", "released", "stopped", "manual_minutes", "updated_at"],
  pilot_releases: ["seq", "released_at", "scenario", "fraud", "filed", "invoice_id", "status", "payable", "findings", "doc", "ms"],
  claude_reads: ["doc", "reader", "reason", "started_at", "ms", "practice"],
  sandbox_generated: ["invoice_id", "scenario", "fraud", "doc", "at"],
  // What the company says invoices cost it today (23 Dec; cloud/src/savings.ts).
  finder_answers: ["id", "scope", "kind", "answer", "currency", "basis", "cents", "claims_json", "by_user", "at"],
  time_told: ["id", "invoices", "invoices_per", "hours", "hours_per", "told_by", "told_at"],
  // What the company was shown about a data leak that touched it (24 Dec 2026, ./breach/store.ts).
  breach_notices: ["case_id", "version", "at", "body_json"],
  // What a company asked for at the end of its pilot, and its three answers (24 Dec; cloud/src/pilotNext.ts).
  pilot_next: ["id", "kind", "want", "reach", "contact", "suits", "question", "by_user", "at", "handled_at", "handled_by", "reminded_at"],
  pilot_answers: ["id", "miss", "missing", "quote_ok", "by_user", "at"],
  // The company's own say over Claude (17 Dec; cloud/src/pilotReads.ts): purged and exported with the rest; restored with
  // the company, so a company that turned Claude off keeps it off.
  company_claude: ["claude", "set_by", "set_at"],
  pilot_window: ["started_at", "ends_at", "invoice_limit", "extended_at", "extended_by"],
  // Agent passports and Purser's one spend counter for them (12 Dec; src/agentpass/, cloud/src/agentPass.ts). Written
  // only by reserveAgentSpend and the passport routes; never restored into another company (cloud/src/restore.ts).
  agent_passports: ["passport_id", "sha256", "agent_id", "body_json", "company_sig_json", "cfo_sig_json", "issued_at", "issued_by", "revoked_at", "revoked_by"],
  agent_spend_nonces: ["passport_sha256", "nonce", "amount_cents", "at", "request_sha256", "payee", "currency", "approved_by"],
  agent_spend_days: ["passport_sha256", "day", "cents", "limit_cents"],
  agent_spend_months: ["passport_sha256", "month", "cents", "limit_cents"],
  agent_spend_asks: ["id", "passport_sha256", "request_sha256", "request_json", "payee", "amount_cents", "currency", "reason", "status", "asked_at", "first_by", "first_at", "decided_at", "decided_by"],
  // Sub-passports registered under a company's passports, and each credential's index in its status list (20 Dec 2026;
  // src/agentpass/delegation.ts, vc.ts). Written only by the passport routes and reserveAgentChain; never restored.
  agent_delegations: ["sha256", "root_sha256", "parent_sha256", "depth", "agent_id", "body_json", "sig_json", "registered_at", "revoked_at", "revoked_by"],
  agent_status_entries: ["idx", "sha256", "kind", "assigned_at"],
  // The hands-on demo's invite for a second approver in another browser session (13 Dec 2026; cloud/src/try/agentsDemo.ts):
  // hashes only (the token, the CFO browser's mark, the second session's secret); never restored into another company.
  try_second_invites: ["id", "ask_id", "token_sha256", "mark_sha256", "created_by", "created_at", "expires_at", "opened_at", "session_sha256", "used_at", "credential_id"],
  // A hands-on test company's ask rule, switched by its visitor to the CFO alone (cloud/src/try/agentsDemo.ts).
  try_ask_rules: ["id", "cfo_alone_at", "set_by"],
  // Headless Purser (13 Dec 2026; cloud/src/headless/, docs/headless.md): asks, chat links, the ask-mail allow-list and
  // its quarantined notes, delegations, auditors' links, push devices, the sandbox KYB; never restored into another company.
  headless_asks: ["id", "kind", "source", "terms_json", "terms_sha256", "status", "proposed_by", "proposed_at", "expires_at", "filed_by", "filed_at", "engine_proposal_id", "decided_by", "decided_at"],
  headless_channel_links: ["id", "channel", "external_id", "linked_by", "linked_at", "removed_at"],
  headless_email_senders: ["id", "sender_sha256", "masked", "added_by", "added_at", "removed_at"],
  headless_quarantine: ["id", "channel", "sender_sha256", "reason", "at"],
  headless_delegations: ["id", "deputy_user", "max_cents", "currency", "starts_at", "ends_at", "terms_json", "terms_sha256", "cfo_user", "credential_id", "signed_at", "revoked_at", "revoked_by"],
  headless_delegation_proofs: ["id", "x", "y", "authenticator_data", "client_data_json", "signature", "signed_at"],
  headless_auditor_links: ["id", "label", "created_by", "created_at", "expires_at", "revoked_at"],
  headless_push_subs: ["id", "user_id", "endpoint", "p256dh", "auth", "created_at", "removed_at"],
  headless_kyb: ["id", "company_json", "ubos_json", "status", "updated_at", "updated_by"],
  // A2A tasks a supplier's agent started over POST /v1/a2a (21 Dec 2026; cloud/src/a2aCounterparty.ts): which supplier,
  // which key, the message's id and hash, and the invoice it filed. No invoice text; never restored into another company.
  a2a_tasks: ["id", "counterparty", "key_id", "message_id", "request_sha256", "skill", "state", "invoice_id", "invoice_no", "doc_sha256", "filed_kind", "failure", "created_at", "updated_at"],
  // The hosted engine's business events for the company's webhook, each one row before it is sent (24 Dec 2026; cloud/src/engine/events.ts).
  engine_events: ["id", "type", "invoice_id", "data_json", "created_at", "attempts", "tried_at", "sent_at"],
  // A supplier's agent's corrections of its own invoices (24 Dec 2026; cloud/src/a2aCorrections.ts): the old one is not proposed or approved while one is open.
  a2a_corrections: ["id", "counterparty", "old_task_id", "old_invoice_id", "new_task_id", "reason", "created_at", "ended_at", "ended_by"],
} as const;

/** A supplier's A2A caps (cloud/src/a2aCounterparty.ts capsOf): since the day's and the period's start. */
export interface A2aCaps { day: string; since: string; perDay: number; perPeriod: number; total: number }
/** filed_kind of a task still filing that was sent again: the stage "open" (cloud/src/a2aCounterparty.ts, the stages). */
export const A2A_RETRIED = "retried";
/** The caps as one condition, the task itself (by id) left out of its counts. */
function a2aCapSql(t: string, counterparty: string, id: string, caps: A2aCaps): Stmt {
  for (const n of [caps.perDay, caps.perPeriod, caps.total]) if (!Number.isSafeInteger(n) || n < 0) throw new Error("bad cap");
  return {
    sql: `(SELECT COUNT(*) FROM a2a_tasks WHERE tenant_id = ? AND counterparty = ? AND id <> ? AND created_at >= ?) < ?
      AND (SELECT COUNT(*) FROM a2a_tasks WHERE tenant_id = ? AND counterparty = ? AND id <> ? AND created_at >= ?) < ?
      AND (SELECT COUNT(*) FROM a2a_tasks WHERE tenant_id = ? AND id <> ? AND created_at >= ?) < ?`,
    params: [t, counterparty, id, caps.day, caps.perDay, t, counterparty, id, caps.since, caps.perPeriod, t, id, caps.since, caps.total],
  };
}

export type Table = keyof typeof COLUMNS;
export const TENANT_TABLES = Object.keys(COLUMNS) as Table[];

/** Tables whose rows may be deleted at all (a person's credentials on erasure, a removed webhook, alert target or chat
 *  hook, an unlinked sign-in identity, a sync proof's nonce once it has expired, an erased person's push devices, a leaving
 *  company's ask-mail senders; nothing else). */
// pilot_feedback (24 Dec 2026): what a person wrote to Purser about the pilot is not bookkeeping; it goes with their erasure.
const DELETABLE = new Set<Table>(["credentials", "webhooks", "alert_targets", "chat_hooks", "identity_links", "evidence_sinks", "sync_channel_nonces", "headless_push_subs", "headless_email_senders", "pilot_feedback", "book_codes", "book_export_codes", "pilot_next"]);

/** Longer than an invite's redemption takes, from its being marked used to its passkey's commit. */
const REDEEMING_MS = 5 * 60_000;

export type Cond = SqlValue | { op: ">=" | "<=" | ">" | "<" | "<>"; v: SqlValue } | { in: SqlValue[] } | { has: string };
export type Where = Record<string, Cond>;
export interface Stmt { sql: string; params: SqlValue[] }

function col(table: Table, c: string): string {
  if (!(COLUMNS[table] as readonly string[]).includes(c)) throw new Error(`no column ${c} on ${table}`);
  return c;
}

function whereSql(table: Table, tenantId: string, where: Where): Stmt {
  const parts = ["tenant_id = ?"];
  const params: SqlValue[] = [tenantId];
  for (const [k, v] of Object.entries(where)) {
    const c = col(table, k);
    if (v !== null && typeof v === "object" && "in" in v) {
      if (v.in.length === 0) { parts.push("0"); continue; }
      parts.push(`${c} IN (${v.in.map(() => "?").join(", ")})`);
      params.push(...v.in);
    } else if (v !== null && typeof v === "object" && "has" in v) {
      // The words a person typed in the search, anywhere in the column: its % and _ are letters, not wildcards.
      parts.push(`${c} LIKE ? ESCAPE '\\'`);
      params.push(`%${v.has.replace(/[\\%_]/g, "\\$&")}%`);
    } else if (v !== null && typeof v === "object" && "op" in v) {
      parts.push(`${c} ${v.op} ?`);
      params.push(v.v);
    } else if (v === null) {
      parts.push(`${c} IS NULL`);
    } else {
      parts.push(`${c} = ?`);
      params.push(v);
    }
  }
  return { sql: parts.join(" AND "), params };
}

/** The passkey while a signature with `counter` may still count: its counter is lower, or both are 0 (it never counts). */
const counterFree = (credentialId: string, counter: number): Where => ({ credential_id: credentialId, counter: counter === 0 ? 0 : { op: "<", v: counter } });

/**
 * A write that lost a race: another request for the same company committed first (a primary key or a guard row the
 * loser would have written already exists, or a guard's condition no longer holds). The whole batch was rolled back.
 */
export class WriteConflict extends Error {
  constructor(readonly detail: string) { super(`write conflict: ${detail}`); }
}

/** A write through a read-only handle (TenantDb.reader()): refused before it reaches the database. */
export class ReadOnlyRefused extends Error {
  constructor(what: string) { super(`read-only handle: ${what} is refused; nothing was written`); }
}

/** Leading comments and white space, which a statement may carry before its first word. */
const LEADING = /^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/;
/** A word that makes a WITH more than a read: SQLite lets WITH lead into INSERT, REPLACE, UPDATE or DELETE (and RETURNING). */
const WRITE_WORD = /\b(?:insert|update|delete|replace|returning)\b/i;

/**
 * Whether a statement only reads: one statement whose first word is SELECT, or WITH with no word of a write in it
 * (string literals set aside, so a value cannot hide one or make one up).
 */
export function isReadStatement(sql: string): boolean {
  const text = sql.replace(LEADING, "");
  const bare = text.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, '""');
  if (/;\s*\S/.test(bare)) return false; // a second statement
  const first = /^(\w+)/.exec(bare)?.[1]?.toLowerCase();
  if (first === "select") return !/\breturning\b/i.test(bare);
  return first === "with" && !WRITE_WORD.test(bare);
}

/**
 * The read-only capability (posture review, 4 Dec): the same database, through which only reads run. all and first take
 * a read statement and refuse anything else; run, batch and exec (the paths of a write) refuse everything.
 */
export function readOnlySql(sql: Sql): Sql {
  const read = (q: string) => { if (!isReadStatement(q)) throw new ReadOnlyRefused("a statement that is not a plain read"); };
  return {
    all: async (q, params) => { read(q); return sql.all(q, params); },
    first: async (q, params) => { read(q); return sql.first(q, params); },
    run: async () => { throw new ReadOnlyRefused("run"); },
    batch: async () => { throw new ReadOnlyRefused("a batch"); },
    exec: async () => { throw new ReadOnlyRefused("a script"); },
  };
}

/** SQLite's and D1's text for a failed constraint (PRIMARY KEY, UNIQUE, NOT NULL, CHECK). */
const CONSTRAINT = /constraint failed/i;

/** The rows one select gives at most. More is refused, never cut: a reader that needs them all pages through (upTo). */
export const SELECT_MAX = 1000;

export class TenantDb {
  constructor(private readonly sql: Sql, readonly tenantId: string) {
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId)) throw new Error("bad tenant id");
  }

  /**
   * The same company's data through a handle that only reads (posture review, 4 Dec): every write it is asked for
   * (apply, change, or any statement that is not a plain read) is refused with ReadOnlyRefused before it reaches the
   * database. What POST /mcp hands the MCP server's tools (cloud/src/claude/routes.ts).
   */
  reader(): TenantDb {
    return new TenantDb(readOnlySql(this.sql), this.tenantId);
  }

  /** How this company's account fingerprints are written (./accountMarks.ts); null: plain. */
  accountMarker(write = false): Promise<Marker | null> { return accountMarker(this.sql, this.tenantId, write); }
  markerForSync(): Promise<((v: string) => string) | null> { return markerForSync(this.sql, this.tenantId); }

  /** A paper or text of this company sealed for its row, and many of one column opened, null where one does not (./sealedContent.ts). */
  sealPaper<T extends ContentTable>(table: T, column: ContentColumn<T>, rowId: string, plain: string): Promise<string> { return sealContent(this.sql, table, column, this.tenantId, rowId, plain); }
  openPapersEach<T extends ContentTable>(table: T, column: ContentColumn<T>, rows: { id: string; v: string }[]): Promise<Opened[]> { return openEach(this.sql, table, column, this.tenantId, rows); }
  openPapers<T extends ContentTable>(table: T, column: ContentColumn<T>, rows: { id: string; v: string }[]): Promise<(string | null)[]> { return openContents(this.sql, table, column, this.tenantId, rows); }

  async select<T>(table: Table, where: Where = {}, opts: { order?: string[]; desc?: boolean; limit?: number } = {}): Promise<T[]> {
    const w = whereSql(table, this.tenantId, where);
    const order = (opts.order ?? []).map((c) => `${col(table, c)}${opts.desc ? " DESC" : ""}`);
    // 24 Dec 2026: this cut a larger limit to 1,000 without a word, and its callers took the part for the whole.
    if (opts.limit !== undefined && !(opts.limit < SELECT_MAX + 1)) throw new Error(`one read gives at most ${SELECT_MAX} rows of ${table}, not ${opts.limit}: page through with upTo`);
    const limit = opts.limit !== undefined ? ` LIMIT ${Math.max(0, Math.floor(opts.limit))}` : "";
    return this.sql.all<T>(`SELECT * FROM ${table} WHERE ${w.sql}${order.length ? ` ORDER BY ${order.join(", ")}` : ""}${limit}`, w.params);
  }

  /**
   * The rows in order, page by page until the end or `max`; `cut` says that there were more. The last column of `order`
   * must tell the rows apart (an id, a seq): each page starts after the last row of the one before it.
   */
  async upTo<T>(table: Table, where: Where, opts: { order: [string, ...string[]]; desc?: boolean; max: number }): Promise<{ rows: T[]; cut: boolean }> {
    const w = whereSql(table, this.tenantId, where), cols = opts.order.map((c) => col(table, c));
    const by = cols.map((c) => `${c}${opts.desc ? " DESC" : ""}`).join(", "), after = `(${cols.join(", ")}) ${opts.desc ? "<" : ">"} (${cols.map(() => "?").join(", ")})`;
    const rows: T[] = [];
    for (;;) {
      const last = rows[rows.length - 1] as Record<string, SqlValue> | undefined, n = Math.min(SELECT_MAX, opts.max + 1 - rows.length);
      const page = await this.sql.all<T>(`SELECT * FROM ${table} WHERE ${w.sql}${last ? ` AND ${after}` : ""} ORDER BY ${by} LIMIT ${n}`, [...w.params, ...(last ? cols.map((c) => last[c]!) : [])]);
      rows.push(...page);
      if (rows.length > opts.max) return { rows: rows.slice(0, opts.max), cut: true };
      if (page.length < n) return { rows, cut: false };
    }
  }

  /**
   * A few words of every invoice, read out of its stored body by the database itself: the whole bodies of a company's invoices are not
   * brought over to find the handful that belong together (./sameBill.ts). A body that cannot be read gives its columns alone.
   */
  async invoicePeers(): Promise<{ id: string; vendor: string; status: string; received_at: string; issue_date: string | null; account: string | null; credit: number }[]> {
    const of = (path: string) => `json_extract(b, '$.${path}')`;
    return this.sql.all(`SELECT id, vendor, status, received_at, ${of("issue_date")} AS issue_date, COALESCE(NULLIF(${of("reading.account_token")}, ''), NULLIF(${of("reading.account_sha256")}, '')) AS account,
      COALESCE(${of("doc_kind")} = 'credit_note', 0) OR COALESCE(${of("credit_note")}, 0) NOT IN (0, '') AS credit
      FROM (SELECT id, vendor, status, received_at, CASE WHEN json_valid(body_json) THEN body_json ELSE '{}' END AS b FROM invoices WHERE tenant_id = ?)`, [this.tenantId]);
  }

  async one<T>(table: Table, where: Where): Promise<T | null> {
    return (await this.select<T>(table, where, { limit: 1 }))[0] ?? null;
  }

  async count(table: Table, where: Where = {}): Promise<number> {
    const w = whereSql(table, this.tenantId, where);
    return (await this.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${w.sql}`, w.params))?.n ?? 0;
  }

  insert(table: Table, row: Record<string, SqlValue>): Stmt {
    const cols = Object.keys(row).map((c) => col(table, c));
    return { sql: `INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`, params: [this.tenantId, ...cols.map((c) => row[c]!)] };
  }

  update(table: Table, where: Where, set: Record<string, SqlValue>): Stmt {
    const cols = Object.keys(set).map((c) => col(table, c));
    if (cols.length === 0) throw new Error("nothing to update");
    const w = whereSql(table, this.tenantId, where);
    return { sql: `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE ${w.sql}`, params: [...cols.map((c) => set[c]!), ...w.params] };
  }

  delete(table: Table, where: Where): Stmt {
    if (!DELETABLE.has(table)) throw new Error(`rows of ${table} are never deleted`);
    const w = whereSql(table, this.tenantId, where);
    return { sql: `DELETE FROM ${table} WHERE ${w.sql}`, params: w.params };
  }

  /** Runs the statements as one transaction; a lost race (a failed constraint) comes back as WriteConflict. */
  async apply(stmts: Stmt[]): Promise<void> {
    if (!stmts.length) return;
    try {
      await this.sql.batch(stmts);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (CONSTRAINT.test(m)) throw new WriteConflict(m);
      throw e;
    }
  }

  /** One statement on its own; returns how many rows it changed (a conditional update that lost a race changes none). */
  async change(stmt: Stmt): Promise<number> {
    return (await this.sql.run(stmt.sql, stmt.params)).changes;
  }

  /**
   * Counts a passkey's verified signature once (24 Dec 2026): the write decides, not the read the verifier compared with.
   * True when this request moved the counter up (or it stays 0, for an authenticator that never counts); false when
   * another signature moved it meanwhile or the passkey is gone, and the caller then refuses.
   */
  async takeCounter(credentialId: string, counter: number): Promise<boolean> {
    return (await this.change(this.update("credentials", counterFree(credentialId, counter), { counter }))) === 1;
  }

  /**
   * As takeCounter, with what the signature signs for in the same transaction (24 Dec 2026): both are written, or neither.
   * False when another signature moved the counter meanwhile or the passkey is gone; any other lost race is a
   * WriteConflict, and the counter then stands where it was, so the same signed request may be sent again.
   */
  async applySigned(credentialId: string, counter: number, stmts: Stmt[]): Promise<boolean> {
    const free = counterFree(credentialId, counter), may = whereSql("credentials", this.tenantId, free);
    // The guard's row (as notStartedGuard's) fails the whole batch when the counter is taken; it is gone when it commits.
    const id = `s_${crypto.randomUUID()}`;
    try {
      await this.apply([
        { sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'passkey-counter' WHERE EXISTS (SELECT 1 FROM credentials WHERE ${may.sql})), '')`, params: [this.tenantId, id, ...may.params] },
        this.update("credentials", free, { counter }),
        { sql: "DELETE FROM push_log WHERE tenant_id = ? AND id = ?", params: [this.tenantId, id] },
        ...stmts,
      ]);
      return true;
    } catch (e) {
      if (e instanceof WriteConflict && (await this.count("credentials", free)) === 0) return false;
      throw e;
    }
  }

  /**
   * Purser's agent spend counter (money-path review, 12 Dec): in one transaction, the request's nonce under its
   * passport, then the amount added to the passport's day and month. The tables' CHECKs are the limits: a nonce seen
   * before (primary key), or a total that would pass its limit (within_day, within_month), fails the statement and
   * rolls back all three, so nothing is reserved. One count across every receiver and concurrent request; no read
   * before the write. What is left is read after, for the answer only (it may already be lower under concurrency).
   */
  async reserveAgentSpend(r: { passport_sha256: string; nonce: string; amount_cents: number; day: string; month: string; per_day_cents: number; per_month_cents: number; at: string; request_sha256?: string; payee?: string; currency?: string }):
    Promise<{ result: "reserved"; left_today_cents: number; left_month_cents: number } | { result: "replayed" | "over_day" | "over_month" | "revoked" }> {
    if (!/^[0-9a-f]{64}$/.test(r.passport_sha256) || !/^\d{4}-\d{2}-\d{2}$/.test(r.day) || r.month !== r.day.slice(0, 7)) throw new Error("bad reservation");
    if (![r.amount_cents, r.per_day_cents, r.per_month_cents].every((n) => Number.isSafeInteger(n) && n >= 1)) throw new Error("bad reservation");
    const t = this.tenantId;
    try {
      await this.sql.batch([
        // The passport is still live when this commits (money-path review, 12 Dec, finding 4): the nonce's time is NULL,
        // and the insert fails, unless the company's passport row is unrevoked.
        { sql: "INSERT INTO agent_spend_nonces (tenant_id, passport_sha256, nonce, amount_cents, at, request_sha256, payee, currency, approved_by) VALUES (?, ?, ?, ?, (SELECT ? WHERE EXISTS (SELECT 1 FROM agent_passports WHERE tenant_id = ? AND sha256 = ? AND revoked_at IS NULL)), ?, ?, ?, 'passport')", params: [t, r.passport_sha256, r.nonce, r.amount_cents, r.at, t, r.passport_sha256, r.request_sha256 ?? null, r.payee ?? null, r.currency ?? null] },
        { sql: "INSERT INTO agent_spend_days (tenant_id, passport_sha256, day, cents, limit_cents) VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, passport_sha256, day) DO UPDATE SET cents = agent_spend_days.cents + excluded.cents, limit_cents = excluded.limit_cents", params: [t, r.passport_sha256, r.day, r.amount_cents, r.per_day_cents] },
        { sql: "INSERT INTO agent_spend_months (tenant_id, passport_sha256, month, cents, limit_cents) VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, passport_sha256, month) DO UPDATE SET cents = agent_spend_months.cents + excluded.cents, limit_cents = excluded.limit_cents", params: [t, r.passport_sha256, r.month, r.amount_cents, r.per_month_cents] },
      ]);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/within_day/.test(m)) return { result: "over_day" };
      if (/within_month/.test(m)) return { result: "over_month" };
      if (/UNIQUE constraint failed: agent_spend_nonces|PRIMARY KEY.*agent_spend_nonces|agent_spend_nonces\.nonce/i.test(m)) return { result: "replayed" };
      if (/NOT NULL constraint failed: agent_spend_nonces\.at/i.test(m)) return { result: "revoked" };
      throw e;
    }
    const d = await this.sql.first<{ cents: number; limit_cents: number }>("SELECT cents, limit_cents FROM agent_spend_days WHERE tenant_id = ? AND passport_sha256 = ? AND day = ?", [t, r.passport_sha256, r.day]);
    const mo = await this.sql.first<{ cents: number; limit_cents: number }>("SELECT cents, limit_cents FROM agent_spend_months WHERE tenant_id = ? AND passport_sha256 = ? AND month = ?", [t, r.passport_sha256, r.month]);
    if (!d || !mo) throw new Error("the spend counter lost its own row");
    return { result: "reserved", left_today_cents: Math.max(0, d.limit_cents - d.cents), left_month_cents: Math.max(0, mo.limit_cents - mo.cents) };
  }

  /** A CFO-approved spend over its passport: its nonce reserved once (live passport, its ask still approved when this commits), the totals not raised. */
  async reserveAgentNonce(r: { passport_sha256: string; nonce: string; amount_cents: number; at: string; request_sha256?: string; payee?: string; currency?: string }): Promise<"reserved" | "replayed" | "revoked"> {
    const t = this.tenantId;
    try {
      await this.sql.run("INSERT INTO agent_spend_nonces (tenant_id, passport_sha256, nonce, amount_cents, at, request_sha256, payee, currency, approved_by) VALUES (?, ?, ?, ?, (SELECT ? WHERE EXISTS (SELECT 1 FROM agent_passports WHERE tenant_id = ? AND sha256 = ? AND revoked_at IS NULL) AND EXISTS (SELECT 1 FROM agent_spend_asks WHERE tenant_id = ? AND request_sha256 = ? AND status = 'approved')), ?, ?, ?, 'cfo_passkey')", [t, r.passport_sha256, r.nonce, r.amount_cents, r.at, t, r.passport_sha256, t, r.request_sha256 ?? null, r.request_sha256 ?? null, r.payee ?? null, r.currency ?? null]);
      return "reserved";
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/UNIQUE constraint failed: agent_spend_nonces/i.test(m)) return "replayed";
      if (/NOT NULL constraint failed: agent_spend_nonces\.at/i.test(m)) return "revoked";
      throw e;
    }
  }

  /**
   * Purser's agent spend counter for a delegation chain (20 Dec 2026; src/agentpass/delegation.ts checkChainSpend): in
   * one transaction, the request's nonce under the chain's last link, then the amount added to EVERY link's day and month
   * (the CFO's passport first). The nonce's time is NULL, and the whole batch fails, unless the root passport is
   * unrevoked and every sub-passport is registered under it and unrevoked when it commits. One link over its limit
   * (its CHECK) rolls back all of it. totals false: a CFO-approved spend, its nonce only (the CFO decided above them).
   */
  async reserveAgentChain(r: { links: readonly { passport_sha256: string; per_day_cents: number; per_month_cents: number }[]; nonce: string; amount_cents: number; day: string; month: string; at: string; totals: boolean; request_sha256?: string; payee?: string; currency?: string }):
    Promise<{ result: "reserved"; left_today_cents: number; left_month_cents: number } | { result: "replayed" | "over_day" | "over_month" | "revoked" }> {
    const hex = /^[0-9a-f]{64}$/;
    if (r.links.length < 2 || r.links.length > 4 || !r.links.every((l) => hex.test(l.passport_sha256) && Number.isSafeInteger(l.per_day_cents) && l.per_day_cents >= 1 && Number.isSafeInteger(l.per_month_cents) && l.per_month_cents >= 1)) throw new Error("bad reservation");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.day) || r.month !== r.day.slice(0, 7) || !Number.isSafeInteger(r.amount_cents) || r.amount_cents < 1) throw new Error("bad reservation");
    const t = this.tenantId, root = r.links[0]!.passport_sha256, subs = r.links.slice(1).map((l) => l.passport_sha256), leaf = subs[subs.length - 1]!;
    const live = `EXISTS (SELECT 1 FROM agent_passports WHERE tenant_id = ? AND sha256 = ? AND revoked_at IS NULL) AND (SELECT COUNT(*) FROM agent_delegations WHERE tenant_id = ? AND root_sha256 = ? AND revoked_at IS NULL AND sha256 IN (${subs.map(() => "?").join(", ")})) = ?`;
    const stmts: Stmt[] = [{
      sql: `INSERT INTO agent_spend_nonces (tenant_id, passport_sha256, nonce, amount_cents, at, request_sha256, payee, currency, approved_by) VALUES (?, ?, ?, ?, (SELECT ? WHERE ${live}${r.totals ? "" : " AND EXISTS (SELECT 1 FROM agent_spend_asks WHERE tenant_id = ? AND request_sha256 = ? AND status = 'approved')"}), ?, ?, ?, ?)`,
      params: [t, leaf, r.nonce, r.amount_cents, r.at, t, root, t, root, ...subs, new Set(subs).size, ...(r.totals ? [] : [t, r.request_sha256 ?? null]), r.request_sha256 ?? null, r.payee ?? null, r.currency ?? null, r.totals ? "passport" : "cfo_passkey"],
    }];
    if (r.totals) for (const l of r.links) {
      stmts.push({ sql: "INSERT INTO agent_spend_days (tenant_id, passport_sha256, day, cents, limit_cents) VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, passport_sha256, day) DO UPDATE SET cents = agent_spend_days.cents + excluded.cents, limit_cents = excluded.limit_cents", params: [t, l.passport_sha256, r.day, r.amount_cents, l.per_day_cents] });
      stmts.push({ sql: "INSERT INTO agent_spend_months (tenant_id, passport_sha256, month, cents, limit_cents) VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, passport_sha256, month) DO UPDATE SET cents = agent_spend_months.cents + excluded.cents, limit_cents = excluded.limit_cents", params: [t, l.passport_sha256, r.month, r.amount_cents, l.per_month_cents] });
    }
    try { await this.sql.batch(stmts); } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/within_day/.test(m)) return { result: "over_day" };
      if (/within_month/.test(m)) return { result: "over_month" };
      if (/UNIQUE constraint failed: agent_spend_nonces|PRIMARY KEY.*agent_spend_nonces|agent_spend_nonces\.nonce/i.test(m)) return { result: "replayed" };
      if (/NOT NULL constraint failed: agent_spend_nonces\.at/i.test(m)) return { result: "revoked" };
      throw e;
    }
    if (!r.totals) return { result: "reserved", left_today_cents: 0, left_month_cents: 0 };
    let today = Infinity, month = Infinity;
    for (const l of r.links) {
      const d = await this.sql.first<{ cents: number; limit_cents: number }>("SELECT cents, limit_cents FROM agent_spend_days WHERE tenant_id = ? AND passport_sha256 = ? AND day = ?", [t, l.passport_sha256, r.day]);
      const mo = await this.sql.first<{ cents: number; limit_cents: number }>("SELECT cents, limit_cents FROM agent_spend_months WHERE tenant_id = ? AND passport_sha256 = ? AND month = ?", [t, l.passport_sha256, r.month]);
      if (!d || !mo) throw new Error("the spend counter lost its own row");
      today = Math.min(today, Math.max(0, d.limit_cents - d.cents)); month = Math.min(month, Math.max(0, mo.limit_cents - mo.cents));
    }
    return { result: "reserved", left_today_cents: today, left_month_cents: month };
  }

  /**
   * A passport's or sub-passport's index in the company's status list: the one it has, or a new one drawn at random
   * among the free ones (so the list's set bits say nothing about how many credentials the company has, or in which
   * order), given once and never moved (unique per company: a draw that lost a race is drawn again). Null when no free
   * index was found (the list is full, or nearly).
   */
  async agentStatusIndex(sha256: string, kind: "passport" | "delegation", at: string): Promise<number | null> {
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("bad status entry");
    const t = this.tenantId;
    for (let attempt = 0; attempt < 16; attempt++) {
      const have = await this.sql.first<{ idx: number }>("SELECT idx FROM agent_status_entries WHERE tenant_id = ? AND sha256 = ?", [t, sha256]);
      if (have) return have.idx;
      const idx = crypto.getRandomValues(new Uint32Array(1))[0]! % 131_072;
      try {
        await this.sql.run("INSERT INTO agent_status_entries (tenant_id, idx, sha256, kind, assigned_at) VALUES (?, ?, ?, ?, ?)", [t, idx, sha256, kind, at]);
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        if (!CONSTRAINT.test(m)) throw e;
      }
    }
    return null;
  }

  /**
   * The status indexes drawn for sub-passports a registration then did not insert (refused, or rolled back after a lost
   * race): removed, but only where no sub-passport with that hash is registered, so a live entry is never dropped.
   */
  async dropOrphanAgentStatusIndexes(shas: readonly string[]): Promise<void> {
    const list = shas.filter((x) => /^[0-9a-f]{64}$/.test(x));
    if (!list.length) return;
    const t = this.tenantId;
    await this.sql.run(`DELETE FROM agent_status_entries WHERE tenant_id = ? AND kind = 'delegation' AND sha256 IN (${list.map(() => "?").join(", ")}) AND NOT EXISTS (SELECT 1 FROM agent_delegations d WHERE d.tenant_id = ? AND d.sha256 = agent_status_entries.sha256)`, [t, ...list, t]);
  }

  /**
   * Sub-passports registered under one passport, at most `cap` under it, in one transaction: each insert's registered_at
   * is NULL, and the whole batch fails, when the passport already has `cap` (counted at commit, so two concurrent
   * registrations cannot both pass). "conflict": a link was registered meanwhile (the same bytes; nothing to add).
   */
  async insertAgentDelegations(rows: readonly { sha256: string; root_sha256: string; parent_sha256: string; depth: number; agent_id: string; body_json: string; sig_json: string; registered_at: string }[], cap: number): Promise<"inserted" | "too_many" | "conflict"> {
    if (!rows.length) return "inserted";
    if (!Number.isSafeInteger(cap) || cap < 1) throw new Error("bad cap");
    const t = this.tenantId;
    try {
      await this.sql.batch(rows.map((r) => ({
        sql: "INSERT INTO agent_delegations (tenant_id, sha256, root_sha256, parent_sha256, depth, agent_id, body_json, sig_json, registered_at, revoked_at, revoked_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT ? WHERE (SELECT COUNT(*) FROM agent_delegations WHERE tenant_id = ? AND root_sha256 = ?) < ?), NULL, NULL)",
        params: [t, r.sha256, r.root_sha256, r.parent_sha256, r.depth, r.agent_id, r.body_json, r.sig_json, r.registered_at, t, r.root_sha256, cap],
      })));
      return "inserted";
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/NOT NULL constraint failed: agent_delegations\.registered_at/i.test(m)) return "too_many";
      if (CONSTRAINT.test(m)) return "conflict";
      throw e;
    }
  }

  /**
   * A supplier's A2A task, reserved against its caps in one statement (money-path review, 21 Dec 2026): created_at is
   * NULL, and the insert fails, when the supplier already has `perDay` tasks since `day`, or `perPeriod` since `since`, or
   * all suppliers together `total` since `since`; counted at commit, so two at once cannot both pass. "capped": a cap
   * holds. "conflict": the same messageId was reserved meanwhile.
   */
  async reserveA2aTask(r: { id: string; counterparty: string; key_id: string; message_id: string; request_sha256: string; invoice_no: string; doc_sha256: string; at: string }, caps: A2aCaps): Promise<"inserted" | "capped" | "conflict"> {
    const t = this.tenantId;
    const cond = a2aCapSql(t, r.counterparty, r.id, caps);
    try {
      await this.sql.run(`INSERT INTO a2a_tasks (tenant_id, id, counterparty, key_id, message_id, request_sha256, skill, state, invoice_id, invoice_no, doc_sha256, filed_kind, failure, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'invoice_submit', 'filing', NULL, ?, ?, NULL, NULL, (SELECT ? WHERE ${cond.sql}), ?)`,
      [t, r.id, r.counterparty, r.key_id, r.message_id, r.request_sha256, r.invoice_no, r.doc_sha256, r.at, ...cond.params, r.at]);
      return "inserted";
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/NOT NULL constraint failed: a2a_tasks\.created_at/i.test(m)) return "capped";
      if (CONSTRAINT.test(m)) return "conflict";
      throw e;
    }
  }

  /**
   * An A2A task reserved again before it is tried again (money-path review A2), in one statement: only while the supplier's
   * caps hold with it counted today and in this period (created_at becomes now), with the document as it is now, so a
   * later try finds the invoice by it. From `failed` to a new first try; from `filing`, one reserved before today, to open
   * (A2A_RETRIED). False: capped, or the row is no longer as said.
   */
  async rereserveA2aTask(task: { id: string; counterparty: string; from: "failed" | "filing"; doc_sha256: string }, at: string, caps: A2aCaps): Promise<boolean> {
    const t = this.tenantId;
    const cond = a2aCapSql(t, task.counterparty, task.id, caps);
    const stale = task.from === "filing";
    const r = await this.sql.run(`UPDATE a2a_tasks SET state = 'filing', failure = NULL, filed_kind = ?, doc_sha256 = ?, created_at = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND counterparty = ? AND state = ?${stale ? " AND created_at < ?" : ""} AND ${cond.sql}`,
      [stale ? A2A_RETRIED : null, task.doc_sha256, at, at, t, task.id, task.counterparty, task.from, ...(stale ? [caps.day] : []), ...cond.params]);
    return r.changes === 1;
  }

  /**
   * An A2A task's invoice found in the engine (a lost answer, a crash): the task filed, and the invoice counted once in
   * the quota of the month it was filed in (`quota`: the company has one; the try that filed it gave its slot back), in
   * one transaction. Whoever writes "filed" first counts it; a second finds nothing to change and counts nothing.
   */
  async adoptA2aTask(task: { id: string; created_at: string }, invoiceId: string, at: string, quota: boolean): Promise<void> {
    const t = this.tenantId, month = task.created_at.slice(0, 7);
    await this.apply([
      ...(quota ? [
        { sql: "INSERT OR IGNORE INTO intake_counts (tenant_id, month, channel, n, updated_at) VALUES (?, ?, 'upload', 0, ?)", params: [t, month, at] },
        { sql: "UPDATE intake_counts SET n = n + 1, updated_at = ? WHERE tenant_id = ? AND month = ? AND channel = 'upload' AND EXISTS (SELECT 1 FROM a2a_tasks WHERE tenant_id = ? AND id = ? AND state <> 'filed')", params: [at, t, month, t, task.id] },
      ] : []),
      { sql: "UPDATE a2a_tasks SET state = 'filed', invoice_id = ?, filed_kind = 'adopted', failure = NULL, updated_at = ? WHERE tenant_id = ? AND id = ? AND state <> 'filed'", params: [invoiceId, at, t, task.id] },
    ]);
  }

  // Guard rows: a statement put first in a batch whose NOT NULL column is filled by a condition read at commit time.
  // When the condition no longer holds (another request changed it after this one read), the value is NULL, the
  // insert fails, and so does the whole batch (D1 runs a batch as one transaction). That is the compare-and-swap D1
  // lacks across requests.

  /** A push's guard: the key it came with is still live (not revoked, not expired) when the push commits. */
  pushGuard(id: string, caller: { kind: "key" | "session"; principal: string }, at: string): Stmt {
    const live = caller.kind === "key"
      ? { sql: "(SELECT id FROM api_keys WHERE tenant_id = ? AND id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?))", params: [this.tenantId, caller.principal, at] }
      : { sql: "(SELECT 'session:' || id FROM users WHERE tenant_id = ? AND id = ? AND erased_at IS NULL)", params: [this.tenantId, caller.principal] };
    return { sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, ${live.sql}, ?)`, params: [this.tenantId, id, ...live.params, at] };
  }

  /**
   * A write's guard for who asks: the key is still live, or the signed-in person not erased, when the write commits
   * (red team round 4: a key minted while its person was being erased outlived the erasure). Same row as a push's.
   */
  callerGuard(caller: { kind: "key" | "session"; principal: string }, at: string): Stmt {
    return this.pushGuard(`g_${at}_${crypto.randomUUID()}`, caller, at);
  }

  /** A redeemed invite's guard: nothing cancelled it between its being taken and the new passkey's commit. */
  inviteStandsGuard(id: string, at: string): Stmt {
    const t = this.tenantId;
    return {
      sql: "INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'invite-stands' FROM enrolments WHERE tenant_id = ? AND id = ? AND cancelled_at IS NULL), ?)",
      params: [t, `i_${at}_${crypto.randomUUID()}`, t, id, at],
    };
  }

  /**
   * Cancels the invites a person opened: the unused ones, and one being redeemed now (an outside reading, 24 Dec 2026: it
   * is marked used before its passkey is written, and inviteStandsGuard then refuses that passkey). `but`: the invite
   * this same write redeems.
   */
  cancelInvitesOf(userId: string, at: string, but = ""): Stmt[] {
    const mine = { created_by_user: userId, cancelled_at: null, id: { op: "<>" as const, v: but } };
    return [this.update("enrolments", { ...mine, used_at: null }, { cancelled_at: at }),
      this.update("enrolments", { ...mine, used_at: { op: ">=", v: new Date(Date.parse(at) - REDEEMING_MS).toISOString() } }, { cancelled_at: at })];
  }

  /** An answer's guard (./questions.ts): the row still holds the answers this one was added to, when it commits. Another one came in between: WriteConflict, and it is read again. `asking`: and nobody said yet that no other one is coming. */
  sameAnswersGuard(invoiceId: string, n: number, notSame: string | null, at: string, asking = false): Stmt {
    const t = this.tenantId;
    return {
      sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'same-answers' FROM supplier_questions WHERE tenant_id = ? AND invoice_id = ? AND n = ? AND not_same IS ?${asking ? " AND no_other_at IS NULL" : ""}), ?)`,
      params: [t, `q_${at}_${crypto.randomUUID()}`, t, invoiceId, n, notSame, at],
    };
  }

  /** An owner enrolment's guard for a caller that is not a signed-in owner: no owner has a passkey when it commits. */
  noOwnerPasskeyGuard(at: string): Stmt {
    const t = this.tenantId;
    return {
      sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'no-owner-passkey' WHERE (SELECT COUNT(*) FROM credentials c
          JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id WHERE c.tenant_id = ? AND u.role = 'owner' AND u.erased_at IS NULL) = 0), ?)`,
      params: [t, `o_${at}_${crypto.randomUUID()}`, t, at],
    };
  }

  /**
   * A new start link's guard (./starterLink.ts): nobody at the company has, or ever had, a passkey when it commits, and
   * the company is open. `done`, last in the same batch, takes the guard's row away again: no runner pushed anything,
   * and the operator's page reads this table for the last push.
   */
  notStartedGuard(at: string): { check: Stmt; done: Stmt } {
    const t = this.tenantId, id = `n_${at}_${crypto.randomUUID()}`;
    return {
      check: { sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'not-started' WHERE NOT EXISTS (SELECT 1 FROM credentials WHERE tenant_id = ?)
          AND NOT EXISTS (SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'passkey.enrolled') AND EXISTS (SELECT 1 FROM tenants WHERE id = ? AND closed_at IS NULL)), ?)`, params: [t, id, t, t, t, at] },
      done: { sql: "DELETE FROM push_log WHERE tenant_id = ? AND id = ?", params: [t, id] },
    };
  }

  /** An owner recovery's guard: no other recovery key of the company is open (unrevoked, unexpired) when it commits. */
  noOpenRecoveryGuard(at: string): Stmt {
    const t = this.tenantId;
    return {
      sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'no-open-recovery' WHERE (SELECT COUNT(*) FROM api_keys
          WHERE tenant_id = ? AND purpose = 'recovery' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)) = 0), ?)`,
      params: [t, `v_${at}_${crypto.randomUUID()}`, t, at, at],
    };
  }

  /**
   * A passkey removal's guard, put after the delete in the same batch: some owner still has a passkey when it commits
   * (two owners removing each other's last passkeys at once leave one, never none).
   */
  ownerPasskeyRemainsGuard(at: string): Stmt {
    const t = this.tenantId;
    // A deactivated owner (./people.ts) cannot sign in: their passkey does not count (12 Dec 2026).
    return {
      sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'owner-passkey-left' WHERE (SELECT COUNT(*) FROM credentials c
          JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id WHERE c.tenant_id = ? AND u.role = 'owner' AND u.erased_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM people_access pa WHERE pa.tenant_id = u.tenant_id AND pa.user_id = u.id AND pa.deactivated_at IS NOT NULL)) > 0), ?)`,
      params: [t, `r_${at}_${crypto.randomUUID()}`, t, at],
    };
  }

  /**
   * A role change's guard (./people.ts) when the company's CFO leaves the role, put after the change in the same batch:
   * the company still has a CFO as ./auth.ts companyHasCfo counts one when it commits (money-path review, 12 Dec 2026).
   * Demoting the only CFO would hand the owners the approval on a key enrolled before the company had a CFO; two
   * demotions at once leave one CFO, never none.
   */
  cfoRemainsGuard(at: string): Stmt {
    const t = this.tenantId;
    // Counted exactly as ./auth.ts companyHasCfo counts: a CFO not erased with a passkey, a deactivated one included.
    return {
      sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'cfo-left' WHERE (SELECT COUNT(DISTINCT u.id) FROM users u
          JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.tenant_id = ? AND u.role = 'cfo' AND u.erased_at IS NULL) > 0), ?)`,
      params: [t, `f_${at}_${crypto.randomUUID()}`, t, at],
    };
  }

  /** One of these CFOs still has the role, access and a passkey that signs in: those another CFO's leaving was judged on (./cfoGone.ts cfoSay). */
  oneOfCfosGuard(at: string, ids: readonly string[]): Stmt {
    const t = this.tenantId;
    return {
      sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'cfo-signs' WHERE EXISTS (SELECT 1 FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id
          LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id WHERE u.tenant_id = ? AND u.id IN (SELECT value FROM json_each(?)) AND u.role = 'cfo' AND u.erased_at IS NULL AND a.deactivated_at IS NULL AND c.x <> '')), ?)`,
      params: [t, `f_${at}_${crypto.randomUUID()}`, t, JSON.stringify(ids), at],
    };
  }

  /**
   * The second signature's guard on an agent's ask (./agentPassRoutes.ts approveAsk): the one who signed first is still a
   * CFO of this company with access when the second signature is written.
   */
  firstSignerGuard(person: string, at: string): Stmt {
    const t = this.tenantId;
    return {
      sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'first-signer' WHERE EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = ? AND u.id = ? AND u.role = 'cfo' AND u.erased_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM people_access pa WHERE pa.tenant_id = u.tenant_id AND pa.user_id = u.id AND pa.deactivated_at IS NOT NULL))), ?)`,
      params: [t, `s_${at}_${crypto.randomUUID()}`, t, person, at],
    };
  }

  /**
   * A person change's guard (./people.ts: a deactivation, a role change), put after the change in the same batch: the
   * company still has an owner who can sign in (not erased, not deactivated, with a passkey) when it commits. Two
   * owners deactivating each other at once leave one, never none; an owner never takes away the last owner, themselves
   * included.
   */
  activeOwnerRemainsGuard(at: string): Stmt {
    const t = this.tenantId;
    return {
      sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'active-owner-left' WHERE (SELECT COUNT(DISTINCT u.id) FROM users u
          JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.tenant_id = ? AND u.role = 'owner' AND u.erased_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM people_access pa WHERE pa.tenant_id = u.tenant_id AND pa.user_id = u.id AND pa.deactivated_at IS NOT NULL)) > 0), ?)`,
      params: [t, `a_${at}_${crypto.randomUUID()}`, t, at],
    };
  }

  /**
   * An erasure's guard (the erasures row itself): the person is not erased yet, and is not the company's last owner,
   * when the erasure commits. Two owners erasing each other at once leave one owner, never none.
   */
  erasureGuard(row: { id: string; subject: string; done_at: string; done_by: string; detail: string }): Stmt {
    const t = this.tenantId;
    return {
      sql: `INSERT INTO erasures (tenant_id, id, subject, done_at, done_by, detail) VALUES (?, ?, ?, ?, ?, (SELECT ? WHERE
          EXISTS (SELECT 1 FROM users WHERE tenant_id = ? AND id = ? AND erased_at IS NULL)
          AND ((SELECT role FROM users WHERE tenant_id = ? AND id = ?) <> 'owner'
            OR (SELECT COUNT(*) FROM users u WHERE u.tenant_id = ? AND u.role = 'owner' AND u.erased_at IS NULL AND u.id <> ?
              AND NOT EXISTS (SELECT 1 FROM people_access pa WHERE pa.tenant_id = u.tenant_id AND pa.user_id = u.id AND pa.deactivated_at IS NOT NULL)) > 0)))`,
      params: [t, row.id, row.subject, row.done_at, row.done_by, row.detail, t, row.subject, t, row.subject, t, row.subject],
    };
  }
}

/** The tables and their columns, read-only (a copy: the allowlist col() checks is never handed out; test/cloud-list-caps.test.ts). */
export const tableColumns = (): Record<string, string[]> => Object.fromEntries(Object.entries(COLUMNS).map(([t, cols]) => [t, [...cols]]));

/**
 * What a person made with their passkey and that must not outlive it (24 Dec 2026): when they leave, change role, are
 * erased or recovered, or lose any passkey. The agent asks they signed and that let no spend through yet go back to the
 * CFO (./agentPassRoutes.ts approveAsk; written here, so a later reactivation or a second passkey does not bring the
 * signature back; the ask does not say which passkey signed), and their auditor's links end.
 */
export const signedByEnded = (db: TenantDb, userId: string, iso: string): Stmt[] => [{
  sql: `UPDATE agent_spend_asks SET status = 'waiting', first_by = NULL, first_at = NULL, decided_at = NULL, decided_by = NULL
    WHERE tenant_id = ? AND status IN ('first_approved', 'approved') AND (first_by = ? OR decided_by = ?)
    AND NOT EXISTS (SELECT 1 FROM agent_spend_nonces n WHERE n.tenant_id = agent_spend_asks.tenant_id AND n.request_sha256 = agent_spend_asks.request_sha256)`,
  params: [db.tenantId, userId, userId],
}, db.update("headless_auditor_links", { created_by: userId, revoked_at: null }, { revoked_at: iso })];
